// Keeps the files in each coordinator's folder the same as what the user approved and what `coord` stores.
import { createHash } from "node:crypto";
import { FILES, Home } from "./home.ts";
import type { Home as Known } from "./pages.ts";
import { bodyOf, decisionsText, FILE_OF, fileOf, fixedText, LOADER, projectText, purposeOf, readProject, sameText, statusText, type Facts, type FileName, type Page } from "./render.ts";
import type { Store } from "./store.ts";

/** A file someone is writing is left alone until it has been the same for this long. */
const STILL = 2_000;
/** Twice as often, so a look that comes a hair early doesn't cost a whole round. */
const EVERY = STILL / 2;
/** What `coord` changes. */
const LISTS: FileName[] = ["status.md", "decisions.md"];
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const PAGES = Object.entries(FILE_OF).map(([page, name]) => [name, page] as [FileName, Page]);

/** What a project's coordinator has to know about itself. Null without a folder of its own. */
export function factsOf(store: Store, projectId: string, coord: string): Facts | null {
  const { pages } = store, project = store.projects().find((entry) => entry.id === projectId), home = pages.home(projectId), page = pages.current("project", projectId);
  if (!project || home === null || page === null) return null;
  return { name: project.name, purpose: purposeOf(page.body), folder: store.folders(projectId).folder ?? "", home: home.folder, threadId: project.threadId, t3ProjectId: project.t3ProjectId, coord };
}

export class Files {
  static hashOf = hashOf;
  #store: Store;
  #coord: string;
  #problem: (projectId: string, error: Error | null) => void;
  #timer: NodeJS.Timeout | undefined;
  /** Files known to be right, by what they looked like then, and since when another one has looked the same. */
  #right = new Map<string, string>();
  #since = new Map<string, { mark: string; at: number }>();
  #writeSoon = () => { this.#soon ??= setImmediate(() => { this.#soon = null; this.writeAll(); }); };
  #soon: NodeJS.Immediate | null = null;

  constructor({ store, coord, onProblem = () => {} }: { store: Store; coord: string; onProblem?: (projectId: string, error: Error | null) => void }) {
    this.#store = store;
    this.#coord = coord;
    this.#problem = onProblem;
  }

  start() {
    this.#store.board.on("change", this.#writeSoon);
    this.writeAll();
    this.look();
    this.#timer = setInterval(() => this.look(), EVERY).unref();
  }
  stop() {
    this.#store.board.off("change", this.#writeSoon);
    clearInterval(this.#timer);
    if (this.#soon) clearImmediate(this.#soon);
    this.#soon = null;
  }

  /** Writes what the app itself has changed. A file that someone else changed waits for `look`. */
  writeAll() {
    this.#each((known) => this.#bring(known, FILES, () => false));
  }
  /** For a new coordinator, whose first turn needs them. */
  write(projectId: string) {
    const known = this.#store.pages.home(projectId);
    if (!known || !Home.open(known)) throw new Error("This coordinator has no folder of its own.");
    this.#bring(known, FILES, () => false);
  }
  /** For `coord`, right after a command. It can't wait and look again, so a list changed by hand is kept as it is now. */
  writeLists(projectId: string) {
    const known = this.#store.pages.home(projectId);
    if (known) this.#bring(known, LISTS, () => true);
  }
  /** Looks for files that someone else changed. */
  look(now = Date.now()) {
    this.#each((known, home) => this.#bring(known, FILES, (name) => {
      const key = `${known.projectId} ${name}`, mark = home.mark(name), last = this.#since.get(key);
      if (last?.mark !== mark) this.#since.set(key, { mark, at: now });
      return last?.mark === mark && now - last.at >= STILL;
    }));
  }

  #each(work: (known: Known, home: Home) => void) {
    let all: Known[] = [];
    try { all = this.#store.pages.homes(); } catch {} // a locked database can be read at the next look
    for (const known of all) {
      try {
        const home = Home.open(known);
        if (home === null) throw new Error(`${known.folder} isn't there any more, or is another folder now.`);
        work(known, home);
        this.#problem(known.projectId, null);
      } catch (error) {
        this.#problem(known.projectId, error as Error);
      }
    }
  }

  /** What each file should say now. */
  #texts(projectId: string): Map<FileName, string> | null {
    const { pages, board } = this.#store, facts = factsOf(this.#store, projectId, this.#coord);
    if (facts === null) return null;
    return new Map<FileName, string>([
      ["AGENTS.md", fixedText(facts)], ["CLAUDE.md", LOADER],
      ["ways-of-working.md", fileOf("ways", pages.current("ways")!.body)], ["checklists.md", fileOf("checklists", pages.current("checklists")!.body)],
      ["project.md", projectText(facts, pages.current("project", projectId)!.body)],
      ["status.md", statusText(facts, { tasks: board.tasks(projectId), links: board.links(projectId), checks: board.checks(projectId), questions: board.questions(projectId), suggestions: pages.suggestions(projectId), kept: pages.kept(projectId), written: this.#store.written.of(projectId) })],
      ["decisions.md", decisionsText(board.decisions(projectId))],
    ]);
  }

  #bring(known: Known, names: FileName[], mayTake: (name: FileName) => boolean) {
    const { pages } = this.#store, { projectId } = known, home = Home.open(known);
    if (home === null) return;
    const key = (name: FileName) => `${projectId} ${name}`, wrong = () => {
      const texts = this.#texts(projectId);
      return texts === null ? [] : names.flatMap((name) => {
        const text = texts.get(name)!, right = `${home.mark(name)} ${hashOf(text)}`;
        if (this.#right.get(key(name)) === right) return [];
        const is = home.read(name);
        if (typeof is === "object" && is.text === text && this.#written(projectId, name) === hashOf(text)) { this.#right.set(key(name), right); return []; }
        return [{ name, text, is }];
      });
    };
    // Without a reason to write, the data isn't held up.
    if (!wrong().some(({ name, text, is }) => this.#own(projectId, name, is) || (typeof is === "object" && is.text === text) || mayTake(name))) return;
    pages.write(() => {
      // Again inside, so an older state never lands on a newer one. A second round, because keeping a file changes status.md,
      // and because only what's read back counts as right: someone may have changed it in between.
      for (let round = 0; round < 2; round++) {
        for (const { name, text, is } of wrong()) {
          if (!this.#own(projectId, name, is) && !(typeof is === "object" && is.text === text)) {
            if (!mayTake(name)) continue;
            if (typeof is === "object") this.#take(home, projectId, name, is.text, text);
            else this.#note(projectId, name, home.keep(name, null, new Date()));
          }
          home.write(name, text);
          pages.run("INSERT OR REPLACE INTO files VALUES (?, ?, ?)", projectId, name, hashOf(text));
          this.#since.delete(key(name));
        }
      }
    });
  }

  #written = (projectId: string, name: FileName): string | undefined => this.#store.pages.get("SELECT hash FROM files WHERE projectId = ? AND name = ?", projectId, name)?.hash;
  /** Whether nothing of anyone else's is lost by writing over it. */
  #own(projectId: string, name: FileName, is: ReturnType<Home["read"]>): boolean {
    return is === "missing" || is === "link" || (typeof is === "object" && hashOf(is.text) === this.#written(projectId, name));
  }

  /** Puts someone else's text aside before the app's own goes back. */
  #take(home: Home, projectId: string, name: FileName, theirs: string, ours: string) {
    if (sameText(theirs, ours)) return;
    const { pages } = this.#store, page = PAGES.find(([file]) => file === name)?.[1];
    const read = page === undefined ? null : page === "project" ? readProject(theirs, factsOf(this.#store, projectId, this.#coord)!) : { name: null, body: bodyOf(page, theirs) };
    if (page !== undefined && read !== null) {
      const current = pages.current(page, page === "project" ? projectId : null)!;
      if (sameText(read.body, current.body) && read.name === current.name) return;
      const open = pages.outside(projectId).find((entry) => entry.page === page);
      if (open?.body === read.body && open.name === read.name) return;
      // Another text is another card with an ID of its own, so a tap on the old one can't take the new one over.
      if (open) pages.run("DELETE FROM outside WHERE id = ?", open.id);
      pages.run("INSERT INTO outside (projectId, page, name, body, seenAt, state) VALUES (?, ?, ?, ?, ?, 'open')", projectId, page, read.name, read.body, Date.now());
      return;
    }
    const before = pages.kept(projectId).some((entry) => entry.name === name && home.kept(entry.file) === theirs);
    if (!before) this.#note(projectId, name, home.keep(name, theirs, new Date()));
  }
  #note(projectId: string, name: FileName, file: string) {
    this.#store.pages.run("INSERT INTO kept (projectId, name, file, at) VALUES (?, ?, ?, ?)", projectId, name, file, Date.now());
  }
}
