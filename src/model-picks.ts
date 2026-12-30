// The user's choice of another model for a coordinator, until T3 has it. T3 would change the effort of a reply that's running, so a choice waits here until it's over.
import { randomUUID } from "node:crypto";
import { NOTE } from "./answers.ts";
import { NotAllowed } from "./gate.ts";
import type { Link } from "./link.ts";
import { chosen, isSame, shownOf, type Catalog, type Choice, type Selection } from "./models.ts";
import type { Store } from "./store.ts";
import { Declined } from "./t3.ts";

/** `was` is what T3 may show until it has this one, `tried` whether T3 may have got it, and `again` that T3 gets it even if it shows it, because an earlier choice may still arrive there. `said` is the effort that the user tapped, as long as it has that one. */
export type ModelPick = { projectId: string; id: string; was: Selection[]; want: Selection; state: "waiting" | "sending" | "sent" | "refused"; tried: boolean; again: boolean; said: string | null; why: string | null; at: number };

/** How long T3 can take to show what it took. After that the page shows what T3 has, whatever that is. */
const SHOWS = 10_000;
/** How long a message waits for a choice that's on its way. */
const PATIENCE = 5_000;

/** How T3 0.1.18 says that another provider can't take over in the middle of a turn. */
const isBusy = ({ message }: Declined) => /active turn/.test(message);

/** And that the session would have to start afresh, while something still runs in the background there. */
const wouldEnd = ({ message }: Declined) => /still running background/.test(message);

/** The model that T3 has anyway, after another one that hasn't started. What that one lacked, such as fast mode, is still set in T3. Only an effort that the user chose for the other one goes along. */
function back(catalog: Catalog | null, { provider, model, effort }: Choice, now: Selection, said: string | null): Selection | null {
  const has = shownOf(catalog, now);
  if (effort !== undefined || has.provider !== provider || has.model !== model) return null;
  return said !== null && said !== has.effort && has.levels.includes(said) ? chosen(catalog, { provider, model, effort: said }, now) : now;
}

/** Every step is stored first, and what T3 may already have goes out again under the same ID, so closing the page or the app loses nothing and T3 takes each choice once. */
export class ModelPicks {
  #store: Store;
  #link: Link;
  #every: number;
  #again: number;
  #timer: NodeJS.Timeout | undefined;
  /** The projects with one that's being sent right now, and when to try the others again. */
  #busy = new Set<string>();
  #next = new Map<string, number>();

  constructor({ store, link, every = 200, again = 1000 }: { store: Store; link: Link; every?: number; again?: number }) {
    this.#store = store;
    this.#link = link;
    this.#every = every;
    this.#again = again;
  }

  start() {
    this.#timer = setInterval(this.#look, this.#every).unref();
    this.#link.on("change", this.#look);
  }
  stop() {
    clearInterval(this.#timer);
    this.#link.off("change", this.#look);
  }

  /** What the user chose and T3 doesn't show yet, or didn't take. */
  of(projectId: string): ModelPick | null {
    return this.#all().find((pick) => pick.projectId === projectId) ?? null;
  }

  /** `changed`: the effort is for another model than the coordinator has by now. `gone`: T3 doesn't offer this. `away`: nobody can say what T3 has. */
  tap(projectId: string, pick: Choice): "held" | "same" | "changed" | "gone" | "away" {
    const { pages } = this.#store, link = this.#link, now = link.selection(projectId);
    if (now === null || !link.ready(projectId, null)) return "away";
    const result = pages.write(() => {
      const last = this.of(projectId), before = last && last.state !== "refused" ? last : null, base = before?.want ?? now, shown = shownOf(link.catalog, base);
      if (pick.effort !== undefined && (shown.provider !== pick.provider || shown.model !== pick.model)) return "changed";
      const want = back(link.catalog, pick, now, before?.said ?? null) ?? chosen(link.catalog, pick, base);
      if (want === null) return "gone";
      if (isSame(want, base)) return "same";
      pages.run("DELETE FROM modelPicks WHERE projectId = ?", projectId);
      const said = pick.effort ?? (before?.said === shownOf(link.catalog, want).effort ? before!.said : null);
      // T3 may have got the one before, or get it yet.
      const late = before !== null && (before.tried || this.#busy.has(projectId));
      if (late || !isSame(want, now)) pages.run("INSERT INTO modelPicks (projectId, id, was, want, state, again, said, at) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?)", projectId, randomUUID(), JSON.stringify([now, ...(late ? [...before!.was, before!.want] : [])]), JSON.stringify(want), late ? 1 : 0, said, Date.now());
      return "held";
    });
    this.#next.delete(projectId);
    this.#look();
    return result;
  }

  /** Once no choice is on its way that a message could overtake. One that waits for the end of a reply holds nothing up. */
  async settled(projectId: string): Promise<void> {
    const flies = () => { const state = this.of(projectId)?.state; return (state === "waiting" || state === "sending") && this.#link.ready(projectId, null) && !this.#link.rest(projectId, null).working; };
    for (const end = performance.now() + PATIENCE; performance.now() < end && flies(); ) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  #all(): ModelPick[] {
    return this.#store.pages.all("SELECT modelPicks.* FROM modelPicks JOIN projects ON projects.id = projectId").map((row) => ({ ...row, was: JSON.parse(row.was), want: JSON.parse(row.want), tried: row.tried === 1, again: row.again === 1 }));
  }

  #look = () => {
    try {
      const all = this.#all(), away = all.length > 0 ? this.#store.archived() : null;
      for (const pick of all) if (!away!.has(pick.projectId)) try { this.#move(pick); } catch {} // one that makes no sense holds no other up
    } catch {} // a locked database can be read at the next look
  };

  #move(pick: ModelPick) {
    const { projectId, want, state } = pick, link = this.#link, now = Date.now();
    if (state === "refused") return void (now >= pick.at + NOTE && this.#end(pick));
    const has = link.selection(projectId);
    if (this.#busy.has(projectId) || has === null || !link.ready(projectId, null)) return;
    const isThere = isSame(has, want);
    if (isThere && (!pick.again || state === "sent")) return this.#end(pick);
    // Something else since: the user changed it in T3, and that's later.
    if (!isThere && !pick.was.some((one) => isSame(one, has))) return this.#end(pick);
    if (state === "sent") return void (now >= pick.at + SHOWS && this.#end(pick));
    if (link.rest(projectId, null).working || (this.#next.get(projectId) ?? 0) > now) return;
    if (!this.#set(pick, "state = 'sending', tried = 1")) return;
    this.#busy.add(projectId);
    void this.#send(pick).catch(() => {}).finally(() => {
      this.#busy.delete(projectId);
      this.#next.set(projectId, Date.now() + this.#again);
      this.#look();
    });
  }

  async #send(pick: ModelPick) {
    const { projectId, want, id } = pick, send = () => this.#link.gate.setModel(projectId, want, id);
    try {
      // T3 can say no although it took it. Asked again with the same ID, it tells which.
      const result = await send().catch((error) => { if (error instanceof Declined && !isBusy(error)) return send(); throw error; });
      if (result === "set") this.#set(pick, "state = 'sent', at = ?", Date.now());
      else if (result === "busy") this.#set(pick, "state = 'waiting'");
      else this.#refuse(pick, "T3 doesn’t offer this model any more.");
    } catch (error) {
      if (error instanceof NotAllowed) this.#end(pick);
      // A turn began just before. T3 remembers its no by the ID, so the next try needs another one.
      else if (error instanceof Declined && (isBusy(error) || this.#link.rest(projectId, null).working)) this.#set(pick, "state = 'waiting', id = ?", randomUUID());
      else if (error instanceof Declined) this.#refuse(pick, wouldEnd(error) ? "Work is still running in the background, and this would end it. Try again once it’s done." : "T3 didn’t change the model.");
      // Anything else is the connection. It stays on its way and is sent again with the same ID.
    }
  }

  #refuse(pick: ModelPick, why: string) { this.#set(pick, "state = 'refused', why = ?, at = ?", why, Date.now()); }
  /** Only the very same choice: the user may have made another one since. */
  #set({ projectId, id }: ModelPick, sql: string, ...values: any[]): boolean {
    return this.#store.pages.write(() => this.#store.pages.run(`UPDATE modelPicks SET ${sql} WHERE projectId = ? AND id = ?`, ...values, projectId, id)) > 0;
  }
  #end({ projectId, id }: ModelPick) {
    this.#store.pages.write(() => this.#store.pages.run("DELETE FROM modelPicks WHERE projectId = ? AND id = ?", projectId, id));
  }
}
