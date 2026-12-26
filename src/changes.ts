// What changed in a coordinator's instructions, for a note. Its open chat only reads the files again when it's compacted or restarted.
import { createHash } from "node:crypto";
import type { Note, Source } from "./notes.ts";
import { changes } from "./patch.ts";
import { FILE_OF, fixedText, titleOf, type Page } from "./render.ts";
import type { Store } from "./store.ts";

/** More new wording than this is read from the files. */
const LONGEST = 1_500;
const PAGES: Page[] = ["ways", "project", "checklists"];
const END = "There's nothing to answer. End this turn with exactly `Nothing for you.`";
/** Said once to each coordinator that was there before the app looked for stuck work. */
const PAUSE = "The app now tells you when one of your threads fails, waits or goes silent, and it keeps T3 quiet. If you have a scheduled task that only looks for stuck work, pause it now. Don't snooze threads any more.";
/** The marks that say so. Those without files from the app have no others. */
const WATCHED = { stuck: "1" };
type Marks = Record<string, string>;

/** Which text of each page is in force. The fixed part counts without the project's own words, which its page already tells. */
function marksOf(store: Store, projectId: string): Marks {
  const blank = fixedText({ name: "", purpose: "", folder: "", home: "", threadId: "", t3ProjectId: "", coord: "" });
  return { fixed: createHash("sha256").update(blank).digest("hex"), ...WATCHED, ...Object.fromEntries(PAGES.map((page) => [page, String(store.pages.current(page, page === "project" ? projectId : null)?.id)])) };
}

const toldOf = (store: Store, projectId: string): Marks => Object.fromEntries(store.pages.all("SELECT page, mark FROM told WHERE projectId = ?", projectId).map(({ page, mark }) => [page, mark]));

/** Notes that a coordinator knows what's in force now. */
export const tell = (store: Store, projectId: string, marks = marksOf(store, projectId)) => store.pages.write(() => {
  for (const [page, mark] of Object.entries(marks)) store.pages.run("INSERT OR REPLACE INTO told VALUES (?, ?, ?)", projectId, page, mark);
});

type Changed = { title: string; file: string; /** Null if it isn't known any more. */ before: string | null; after: string };
export function noteFor(pages: Changed[], again: string[] = [], end = END): string | null {
  const parts = pages.flatMap(({ title, before, after }) => (before === null ? [] : changes(before, after)).map(({ heading, now, gone }) =>
    `${title}${heading === null ? "" : `, under “${heading}”,`} ${now.length > 0 ? "now says" : "no longer says"}:\n${(now.length > 0 ? now : gone).join("\n")}`));
  const files = [...again, ...pages.filter(({ before, after }) => before === null || changes(before, after).length > 0).map(({ file }) => file)];
  if (files.length === 0) return null;
  const whole = again.length === 0 && pages.every(({ before }) => before !== null) && parts.join("\n\n").length <= LONGEST;
  const said = whole ? parts.join("\n\n") : `Read ${files.length === 1 ? "this file" : "these files"} in your folder again now: ${files.join(", ")}.`;
  return `Your instructions changed. This is in force from now on, and your files already have it.\n\n${said}\n\n${end}`;
}

export class Changes implements Source {
  readonly kind = "changes";
  #store: Store;
  #wait: number;
  #since = new Map<string, { marks: string; at: number }>();

  /** `wait` is how long nothing may change before a note goes out, so that several quick saves make one. */
  constructor({ store, wait = 15_000 }: { store: Store; wait?: number }) {
    this.#store = store;
    this.#wait = wait;
  }

  next(projectId: string): Note | "soon" | null {
    const marks: Marks = this.#store.pages.home(projectId) === null ? WATCHED : marksOf(this.#store, projectId), is = JSON.stringify(marks), last = this.#since.get(projectId);
    if (last?.marks !== is) this.#since.set(projectId, { marks: is, at: Date.now() });
    const text = this.#text(projectId, marks);
    if (text === null) return null;
    if (last?.marks !== is || Date.now() - last.at < this.#wait) return "soon";
    if (text === "") tell(this.#store, projectId, marks);
    return text ? { text, about: marks } : null;
  }
  arrived(projectId: string, marks: Marks) {
    tell(this.#store, projectId, marks);
  }

  /** The coordinators that haven't been told about this page as it is now. */
  unheard(page: Page, projectId: string | null): string[] {
    const store = this.#store, ids = store.pages.homes().map((home) => home.projectId);
    return ids.filter((id) => (projectId === null || projectId === id) && toldOf(store, id)[page] !== marksOf(store, id)[page]);
  }

  /** Null if the coordinator knows everything, and empty if only things without a meaning changed. */
  #text(projectId: string, marks: Marks): string | null {
    const { pages } = this.#store, told = toldOf(this.#store, projectId), end = told.stuck === marks.stuck ? END : `${PAUSE}\n\n${END}`;
    if (marks.fixed !== undefined && told.fixed === undefined) return `This app now keeps your instructions in your folder. Read these files there now: AGENTS.md, ways-of-working.md, project.md, status.md. The app writes them all, also status.md and decisions.md, from what you store with \`coord\`. What was there before is in \`kept/\`.\n\n${end}`;
    if (Object.entries(marks).every(([page, mark]) => told[page] === mark)) return null;
    const changed = PAGES.filter((page) => marks[page] !== undefined && told[page] !== marks[page]).map((page) => {
      const now = pages.current(page, page === "project" ? projectId : null)!;
      return { title: titleOf(page, now.name ?? ""), file: FILE_OF[page], before: pages.version(Number(told[page]))?.body ?? null, after: now.body };
    });
    return noteFor(changed, told.fixed === marks.fixed ? [] : ["AGENTS.md"], end) ?? (end === END ? "" : end);
  }
}
