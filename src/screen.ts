// What the Instructions screen shows. It only reads.
import { factsOf } from "./files.ts";
import { blocks, render } from "./markdown.ts";
import type { Version } from "./pages.ts";
import { compare, type Difference } from "./patch.ts";
import { fixedText, startText, titleOf, type Page } from "./render.ts";
import type { Store } from "./store.ts";

/** One earlier version, or the one in use. `project` is whose coordinator suggested it. */
type Listed = { id: number; at: number; by: Version["by"]; project: string | null; label: string };
/** `outside` is the ID of the text on the card, so that an open card changes with it. `unheard` are the projects whose coordinator couldn't be told about this version. */
export type Feed = { page: Page; project: string | null; version: number; outside: number | null; unheard: string[] }[];
type Given = { store: Store; coord: string; environment: () => string; unheard: (page: Page, projectId: string | null) => string[] };

export class Screen {
  #store: Store;
  #coord: string;
  #environment: () => string;

  #unheard: Given["unheard"];

  constructor({ store, coord, environment, unheard }: Given) {
    this.#store = store;
    this.#coord = coord;
    this.#environment = environment;
    this.#unheard = unheard;
  }

  /** What was changed outside the app. In an archived project that waits until it's back. */
  #outside() { const away = this.#store.archived(); return this.#store.pages.outside().filter(({ projectId }) => !away.has(projectId)); }

  /** Every page there is, so that an open window notices a newer version. An archived project's isn't there. */
  feed(): Feed {
    const { pages } = this.#store, open = this.#outside(), away = this.#store.archived();
    const of = (page: Page, project: string | null) => ({ page, project, version: pages.current(page, project)?.id ?? 0, outside: open.find((entry) => entry.page === page && (project === null || entry.projectId === project))?.id ?? null, unheard: this.#unheard(page, project) });
    return [of("ways", null), of("checklists", null), ...pages.homes().flatMap(({ projectId }) => (!away.has(projectId) && pages.current("project", projectId) ? [of("project", projectId)] : []))];
  }

  page(page: Page, projectId: string | null) {
    const { pages } = this.#store, now = pages.current(page, projectId)!, title = titleOf(page, now.name ?? "");
    const outside = this.#outside().find((entry) => entry.page === page && (projectId === null || entry.projectId === projectId));
    return {
      version: now.id, title, body: now.body, html: this.#html(now.body), blocks: blocks(now.body), versions: pages.versions(page, projectId).map((version) => this.#listed(version)),
      outside: outside ? { id: outside.id, at: outside.seenAt, changes: renamed(now.name, outside.name, compare(now.body, outside.body)) } : null,
    };
  }

  version(page: Page, projectId: string | null, id: number) {
    const all = this.#store.pages.versions(page, projectId), i = all.findIndex((version) => version.id === id);
    if (i < 0) return null;
    const before = all[i + 1];
    return { ...this.#listed(all[i]), after: i, html: before ? null : this.#html(all[i].body), changes: before ? renamed(before.name, all[i].name, compare(before.body, all[i].body)) : [] };
  }

  /** What a save would change in the newer version that came in between. */
  difference(page: Page, projectId: string | null, body: string, name: string | null): Difference[] {
    const now = this.#store.pages.current(page, projectId)!;
    return renamed(now.name, name ?? now.name, compare(now.body, body));
  }

  /** What comes with the app, as this project's coordinator gets it, or another one's if it has no files yet. */
  fixed(projectId: string | null) {
    const { pages } = this.#store, homes = pages.homes(), id = homes.find((home) => home.projectId === projectId)?.projectId ?? homes[0]?.projectId;
    const facts = id === undefined ? null : factsOf(this.#store, id, this.#coord), blank = { name: "your project", purpose: "", home: "the coordinator’s own folder", folder: "the project’s folder", threadId: "", t3ProjectId: "", coord: "" };
    const text = `${fixedText(facts ?? blank)}\n${startText()}`;
    return { name: facts?.name ?? null, html: this.#html(text) };
  }

  #html = (text: string) => render(text, { environmentId: this.#environment(), noPictures: true }).html;
  #listed({ id, at, by, suggestedBy, label }: Version): Listed {
    return { id, at, by, label, project: suggestedBy === null ? null : this.#store.projects().find((project) => project.id === suggestedBy)?.name ?? null };
  }
}

const renamed = (was: string | null, is: string | null, changes: Difference[]): Difference[] => (was !== null && is !== null && was !== is ? [{ head: "Name", old: was, new: is }, ...changes] : changes);
