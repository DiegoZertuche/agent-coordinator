// Brings a coordinator what the app has to tell it, as a note that isn't from the user. What there is to tell comes from the sources.
import type { Link } from "./link.ts";
import type { Store } from "./store.ts";

/** `about` is kept while the note is on its way, so that its source still knows after a restart what it was. `from` is the project that speaks, if it isn't the app. */
export type Note = { text: string; about: Record<string, string>; from?: string };
/** Something that has notes for coordinators. */
export interface Source {
  /** Tells its notes from the others'. Stored, so it never changes. */
  readonly kind: string;
  /** What this coordinator should hear now. Null if there's nothing, and "soon" if it's too early for it. Asked again until it has arrived. */
  next(projectId: string): Note | "soon" | null;
  /** The coordinator has it, as this message in T3. */
  arrived(projectId: string, about: Note["about"], messageId: string): void;
}
type Open = { projectId: string; text: string; marks: string; startedAt: number };
type Options = {
  store: Store; link: Link;
  /** The first one that has something goes first. */
  sources: Source[];
  /** How often it looks. */
  every?: number;
  /** How long it waits after a problem, and until a note that can't be found counts as lost. Longer than T3's command can take. */
  again?: number;
  onProblem?: (projectId: string, error: Error | null) => void;
};

/** One note at a time for each coordinator, only while it rests, and each of them once. */
export class Notes {
  #o: Required<Options>;
  #timer: NodeJS.Timeout | undefined;
  #work: Promise<void> | null = null;
  #notBefore = new Map<string, number>();
  /** Coordinators whose last note couldn't be sent, with its kind. */
  #failed = new Map<string, string>();

  constructor(options: Options) {
    const { every = 1_000, again = 60_000, onProblem = () => {} } = options;
    this.#o = { ...options, every, again, onProblem };
  }

  start() {
    // If even the app's own data can't be read, the next look tries again.
    this.#timer = setInterval(() => { this.#work ??= this.#look().catch(() => {}).finally(() => { this.#work = null; }); }, this.#o.every).unref();
  }
  /** Once a note that is being sent has gone out. */
  async stop() {
    clearInterval(this.#timer);
    await this.#work;
  }

  /** Whether telling this coordinator something of this kind didn't work, and it's not known that it arrived all the same. */
  isFailing(projectId: string, kind: string): boolean {
    const open = this.#open(projectId);
    return this.#failed.get(projectId) === kind && !(open && this.#find(open));
  }

  async #look() {
    const { store } = this.#o, making = new Set(store.pages.setups().map((setup) => setup.id));
    // A new coordinator's hello comes first. T3 would take a note for its first message. An archived one hears it once it's back, because each note starts a turn.
    for (const { id } of store.projects()) if (!making.has(id) && !store.isArchived(id)) await this.#bring(id).catch((error) => this.#failing(id, null, error)).catch(() => {}); // one that makes no sense holds no other up
  }

  async #bring(projectId: string) {
    const { store: { pages }, link, sources, again } = this.#o;
    if (!link.ready(projectId, null)) return;
    // They're asked at every look, also during a turn, because one may wait for a quiet moment of its own.
    const nexts = sources.map((source) => ({ source, note: source.next(projectId) })), next = nexts.find(({ note }) => note !== null && note !== "soon");
    // What couldn't be sent may have been taken back meanwhile.
    if (nexts.some(({ source, note }) => note === null && source.kind === this.#failed.get(projectId))) this.#ended(projectId, null);
    const open = this.#open(projectId), waits = () => {
      const { mood, items } = link.chat(projectId);
      // What the user has waiting there goes first. T3 holds it after a Stop, until they go on.
      return Date.now() < (this.#notBefore.get(projectId) ?? 0) || mood === "working" || items.some((item) => item.waiting) || link.requests(projectId, null).cards.length > 0;
    };
    if (open) {
      // Its answer was lost, or the app stopped. T3's command takes no ID, so only the thread can tell if it arrived.
      if (this.#settle(open)) return;
      if (waits() || Date.now() < open.startedAt + again) return;
      // While T3 can't show that part, it stays open: sending again could make it two.
      await link.reach(projectId, open.startedAt - SLACK);
      if (this.#settle(open)) return;
      this.#forget(projectId);
    }
    if (waits() || !next) return;
    const { source } = next, note = next.note as Note, started: Open = { projectId, text: note.text, marks: JSON.stringify({ kind: source.kind, ...note.about }), startedAt: Date.now() };
    pages.write(() => pages.run("INSERT INTO notes VALUES (?, ?, ?, ?)", projectId, started.text, started.marks, started.startedAt));
    try {
      const how = await link.gate.note(projectId, note.text, note.from);
      if (how === "busy") {
        this.#forget(projectId);
        this.#notBefore.set(projectId, Date.now() + Math.min(again, 5_000));
      } else if (how.messageId !== null) this.#arrived(started, how.messageId);
    } catch (error) {
      this.#failing(projectId, source.kind, error as Error);
    }
  }

  #open = (projectId: string): Open | undefined => this.#o.store.pages.get("SELECT * FROM notes WHERE projectId = ?", projectId);
  #forget = (projectId: string) => this.#o.store.pages.write(() => this.#o.store.pages.run("DELETE FROM notes WHERE projectId = ?", projectId));
  #find = ({ projectId, text, startedAt }: Open) => this.#o.link.heard(projectId, text, startedAt - SLACK);
  #settle(open: Open): boolean {
    const messageId = this.#find(open);
    if (messageId !== undefined) this.#arrived(open, messageId);
    return messageId !== undefined;
  }
  #arrived(open: Open, messageId: string) {
    const { projectId } = open;
    const { kind: _, ...about } = JSON.parse(open.marks), kind = kindOf(open);
    this.#o.store.pages.write(() => {
      this.#o.sources.find((source) => source.kind === kind)?.arrived(projectId, about, messageId);
      this.#forget(projectId);
    });
    this.#ended(projectId, null);
  }
  /** Leaves this coordinator alone for a while. Without a kind it's what is on its way, if anything. */
  #failing(projectId: string, kind: string | null, error: Error) {
    const open = this.#open(projectId), what = kind ?? (open && kindOf(open));
    if (what !== undefined) this.#failed.set(projectId, what);
    this.#notBefore.set(projectId, Date.now() + this.#o.again);
    this.#ended(projectId, error);
  }
  /** Also tells the open pages. */
  #ended(projectId: string, error: Error | null) {
    if (error === null) this.#failed.delete(projectId);
    this.#o.store.board.emit("change");
    this.#o.onProblem(projectId, error);
  }
}
/** Before there was more than one source, a note had no kind. */
const kindOf = ({ marks }: Open): string => JSON.parse(marks).kind ?? "changes";
/** T3 and the app may round the time in another way. */
const SLACK = 5_000;
