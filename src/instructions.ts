// The only place where a text comes into force. The server uses it for a signed-in person's taps and saves, and nothing else loads it.
import { Problem, fit } from "./board.ts";
import { HOLD } from "./answers.ts";
import type { Suggestion, Version } from "./pages.ts";
import { labelOf, patch } from "./patch.ts";
import { sameText, type Page } from "./render.ts";
import type { Store } from "./store.ts";

type Result = { version: number } | { newer: number };
const LIMIT = 60_000;
const date = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

export class Instructions {
  #store: Store;
  #timer: NodeJS.Timeout | undefined;

  #hold: number;

  constructor({ store, hold = HOLD }: { store: Store; hold?: number }) {
    this.#store = store;
    this.#hold = hold;
  }

  start() {
    this.#timer = setInterval(() => { try { this.#look(); } catch {} }, 200).unref(); // a locked database can be read at the next look
  }
  stop() {
    clearInterval(this.#timer);
  }

  /** `base` is the version the person started from. A newer one is never overwritten. */
  save(page: Page, projectId: string | null, { base, body, name }: { base: number; body: string; name?: string }): Result {
    return this.#on(page, projectId, base, (current) => {
      const text = `${body.replaceAll("\r\n", "\n").trimEnd()}\n`, title = page === "project" ? this.#name(current, name ?? current.name!) : null;
      if (text.trim() === "") throw new Problem("The text can't be empty.");
      if (text.length > LIMIT) throw new Problem(`The text can have ${LIMIT.toLocaleString("en-US")} characters.`);
      const same = sameText(text, current.body);
      if (same && title === current.name) return current.id;
      return this.#add(current, { body: same ? current.body : text, name: title, by: "user", label: same ? "Changed the name" : labelOf(current.body, text) });
    });
  }

  /** Takes accepted suggestions over into a text that isn't saved yet. It stops at the first change that is none, or that no longer fits. */
  follow(page: Page, projectId: string | null, { base, body }: { base: number; body: string }): { base: number; body: string } {
    const { pages } = this.#store;
    for (const version of pages.versions(page, projectId).filter((entry) => entry.id > base).reverse()) {
      const one = pages.get("SELECT * FROM suggestions WHERE versionId = ?", version.id) as Suggestion | undefined, next = one ? patch(body, one) : null;
      if (next === null) break;
      [base, body] = [version.id, next];
    }
    return { base, body };
  }

  restore(page: Page, projectId: string | null, { base, version }: { base: number; version: number }): Result {
    return this.#on(page, projectId, base, (current) => {
      const old = this.#store.pages.versions(page, projectId).find((entry) => entry.id === version);
      if (!old) throw new Problem("That isn't a version of this page.");
      return this.#add(current, { body: old.body, name: current.name, by: "user", label: `Went back to ${date(old.at)}` });
    });
  }

  /** Undo of what was just saved or chosen. Later it's another version that goes back. */
  takeBack(page: Page, projectId: string | null, { version, outside }: { version?: number; outside?: number }): boolean {
    const { pages } = this.#store;
    return pages.write(() => {
      if (version !== undefined) {
        const current = pages.current(page, projectId);
        if (current?.id !== version || (current.by !== "user" && current.by !== "outside") || Date.now() - current.at > 60_000) return false;
        pages.run("DELETE FROM versions WHERE id = ?", version);
        const [before] = pages.versions(page, projectId);
        if (page === "project") pages.run("UPDATE projects SET name = ? WHERE id = ?", before.name, projectId);
      }
      if (outside !== undefined) pages.run("UPDATE OR IGNORE outside SET state = 'open' WHERE id = ? AND page = ?", outside, page);
      return true;
    });
  }

  /** The person chose between the app's text and one that someone else left in a file. */
  keep(outsideId: number, which: "outside" | "app", base: number): Result {
    const { pages } = this.#store, found = pages.outside().find((entry) => entry.id === outsideId);
    if (!found) throw new Problem("That text isn't waiting any more.");
    const projectId = found.page === "project" ? found.projectId : null;
    return this.#on(found.page, projectId, base, (current) => {
      pages.run("UPDATE outside SET state = ? WHERE id = ?", which === "outside" ? "taken" : "left", outsideId);
      if (which === "app") return current.id;
      return this.#add(current, { body: found.body, name: projectId === null ? null : this.#name(current, found.name ?? current.name!), by: "outside", label: "Changed outside the app" });
    });
  }

  fits(one: Suggestion): boolean {
    return patch(this.#pageOf(one).body, one) !== null;
  }

  /** The card's ID names the suggestion and the version it was drawn from. `changed` means that this card isn't on the page any more. */
  tap(projectId: string, card: string, pick: number): "held" | "same" | "other" | "changed" {
    const { pages } = this.#store, [, id, version] = /^s(\d+)-v(\d+)$/.exec(card) ?? [];
    return pages.write(() => {
      const one = pages.suggestions(projectId).find((entry) => entry.id === Number(id));
      if (!one || (pick !== 0 && pick !== 1)) return "changed";
      if (one.state !== "open") return one.pick === pick ? "same" : "other";
      if (this.#pageOf(one).id !== Number(version)) return "changed";
      if (!this.fits(one)) this.#end(one, "stale");
      else pages.run("UPDATE suggestions SET state = 'held', pick = ?, due = ? WHERE id = ?", pick, Date.now() + this.#hold, one.id);
      return "held";
    });
  }

  undo(projectId: string, id: string): boolean {
    const { pages } = this.#store;
    return pages.write(() => pages.run("UPDATE suggestions SET state = 'open', pick = NULL, due = NULL WHERE projectId = ? AND state = 'held' AND 's' || id = ?", projectId, id) > 0);
  }

  #look() {
    const { pages } = this.#store, due = (id?: number): Suggestion[] => pages.all("SELECT * FROM suggestions WHERE state = 'held' AND due <= ? AND id = coalesce(?, id)", Date.now(), id ?? null);
    for (const { id } of due()) try { pages.write(() => {
      // Read again inside the write, so that two programs can't both apply it.
      for (const one of due(id)) {
        if (one.pick !== 0) { this.#end(one, "declined"); continue; }
        const current = this.#pageOf(one), body = patch(current.body, one);
        if (body === null) this.#end(one, "stale");
        else this.#end(one, "applied", this.#add(current, { body, name: current.name, by: "suggestion", suggestedBy: one.projectId, label: labelOf(current.body, body) }));
      }
    }); } catch {} // it holds no other up, and is tried again
  }

  #end(one: Suggestion, state: Suggestion["state"], versionId: number | null = null) {
    this.#store.pages.run("UPDATE suggestions SET state = ?, versionId = ?, endedAt = ? WHERE id = ?", state, versionId, Date.now(), one.id);
  }

  #pageOf = (one: Suggestion): Version => this.#store.pages.current(one.page, one.page === "project" ? one.projectId : null)!;

  #on(page: Page, projectId: string | null, base: number, work: (current: Version) => number): Result {
    const { pages } = this.#store;
    return pages.write(() => {
      const current = pages.current(page, projectId);
      if (current === null) throw new Problem("There's no such page.");
      return current.id === base ? { version: work(current) } : { newer: current.id };
    });
  }

  #add(current: Version, given: Pick<Version, "body" | "name" | "by" | "label"> & { suggestedBy?: string }): number {
    const { pages } = this.#store, { page, projectId } = current;
    if (projectId !== null && given.name !== current.name) pages.run("UPDATE projects SET name = ? WHERE id = ?", given.name, projectId);
    return pages.addVersion({ page, projectId, suggestedBy: null, ...given }).id;
  }

  /** One from an earlier stage may be longer, or like another one. It stays as long as it isn't changed. */
  #name(current: Version, given: string): string {
    if (given === current.name) return given;
    const name = fit(given, "name", 40).normalize(), taken = nameTaken(this.#store, name, current.projectId!);
    if (taken) throw new Problem(taken);
    return name;
  }
}

/** What to say if a project already has this name, however it's written. */
export function nameTaken(store: Store, name: string, except?: string): string | undefined {
  const same = (other: string) => other.normalize().toLowerCase() === name.normalize().toLowerCase();
  const found = [...store.projects(), ...store.pages.setups(), ...store.teamSetups(), ...store.teams()].find((entry) => entry.id !== except && same(entry.name));
  return found && taken(store, found);
}
export const taken = (store: Store, { id, name }: { id: string; name: string }) => `There is already ${store.isArchived(id) ? "an archived" : "a"} project called ${name}.`;
