import { EventEmitter } from "node:events";
import * as client from "../vendor/t3-client/client.js";
import type { Due, Linked } from "./board.ts";
import { WORKING, answeredOf, chatOf, endedOf, handledOf, pictureOf, writtenOf, type Chat, type Ended, type From, type Item } from "./chat.ts";
import { contextOf, type Context } from "./context.ts";
import { SignedOut } from "./device.ts";
import { Gate, NotAllowed, workSince, type Crew, type Member, type T3, type Verdict } from "./gate.ts";
import type { Catalog, Selection } from "./models.ts";
import { requestsOf } from "./requests.ts";
import type { Setup } from "./pages.ts";
import type { Project } from "./store.ts";
import { Declined, NotPaired, Refused, TESTED, Unreachable, type Connection } from "./t3.ts";
import { wholeOf, type Sender, type Whole } from "./whole.ts";
import { heardOf, latestOf, workerOf, type Latest, type Worker } from "./worker.ts";

/** `connecting` also means a dropped connection that is being restored, `offline` that T3 isn't running. */
export type Status = "connecting" | "connected" | "offline" | "signed-out" | "refused" | "not-paired";
/** Why a thread can't be shown: it sits in another T3 project now, it was deleted, or T3 fails to send it. */
export type Lost = "moved" | "gone" | "trouble" | null;
/** `loaded` is false for finished work nobody has opened. `t3` opens it in T3. */
export type LinkedWorker = Worker & { loaded: boolean; t3: string | null };
type Requests = ReturnType<typeof requestsOf>;
export type LinkedChat = Chat & { loaded: boolean; refused: Lost };

const WAITS = [1000, 2000, 4000, 8000, 10_000];
const OLDER = 20;
/** `npm run add` can change the list of projects while the app runs. */
const LIST_EVERY = 1000;
/** Finished threads aren't followed, so T3's list is asked now and then if one woke up. */
const CHECK_EVERY = 60_000;

type Delivered = ReadonlyMap<string, From>;
type Followed = { state: any; refused: Lost; chat: { of: any; with: Delivered; is: Chat } | null; ended?: { of: any; is: Ended[] }; handles?: { of: any; is: ReturnType<typeof handledOf> }; written?: { of: any; is: ReturnType<typeof writtenOf> }; older: Promise<void> | null; filling: boolean };
type Watched = {
  threadId: string; state: any; verdict: Verdict["verdict"] | null; title: string; busy: boolean; opened: boolean;
  /** `fresh` once this connection has shown its present state. */
  following: boolean; fresh: boolean; /** The latest whole picture from T3. */ sent: any; tries: number; again: number; memo: { of: any; is: Worker } | null; latest: { of: any; is: Latest | null } | null;
  /** All of it, for a page that shows it. `filling`: parts that were loaded before a break are on their way again, and until then it stays as it was. */
  whole?: { of: any; by: string; is: Whole }; filling: boolean; older: Promise<void> | null; answered?: { of: any; is: (Ended & { text: string })[] };
};
type Options = {
  connect: () => Promise<Connection>;
  projects: () => Project[];
  delay?: (ms: number) => Promise<void>;
  links?: (projectId: string) => Linked[];
  setups?: () => Setup[];
  /** The links whose task isn't done. */
  active?: (projectId: string) => number[];
  /** What the board says about a thread whose tasks are all done, or whose work is checked. */
  due?: (threadId: string) => Due | undefined;
  /** The thread of an agent of a team on the list. */
  member?: (teamId: string, name: string) => Member | null;
  crew?: Crew;
  onProblem?: (linkId: number, problem: Linked["problem"]) => void;
  /** What the app brought a coordinator from others, by its ID in T3. Another map once there's more. */
  delivered?: (projectId: string) => Delivered;
  now?: () => number;
  onFolders?: (projectId: string, roots: { folder: string | null; home: string | null }) => void;
  tendEvery?: number;
  checkEvery?: number;
};

/** The latest of these by `when`, or 0. They come with the latest first, by T3's time. */
const lastOf = (written: { id: string; at: number }[], when: (message: { id: string; at: number }) => number): number => {
  let last = 0;
  for (const one of written) { if (one.at <= last) break; last = Math.max(last, when(one)); }
  return last;
};
const statusOf = (error: unknown): Status =>
  error instanceof Unreachable ? "offline"
  : error instanceof SignedOut ? "signed-out"
  : error instanceof Refused ? "refused"
  : error instanceof NotPaired ? "not-paired"
  : "connecting";

/** Keeps the allowed threads up to date, whatever happens to the connection. Emits "change". */
export class Link extends EventEmitter {
  status: Status = "connecting";
  /** T3's version, if the app wasn't tested with it. */
  versionNote: string | null = null;
  environmentId = "";
  /** The models that T3 offers, as it last said. Null until it has. */
  catalog: Catalog | null = null;
  readonly gate: Gate;
  #connect: () => Promise<Connection>;
  #projects: () => Project[];
  #delay: (ms: number) => Promise<void>;
  #connection: Connection | null = null;
  #followed = new Map<string, Followed>();
  #watch: NodeJS.Timeout | undefined;
  #stopped = false;
  /** Ends the present connection, if no stream is there to do it. */
  #lose: (error: unknown) => void = () => {};
  #options: Options;
  #links: (projectId: string) => Linked[];
  #watched = new Map<string, Watched>();
  #asked = new Map<string, { of: any; is: Requests }>();
  #tender: NodeJS.Timeout | undefined;

  constructor(options: Options) {
    super();
    this.#options = options;
    this.#links = options.links ?? (() => []);
    this.#connect = options.connect;
    this.#projects = options.projects;
    this.#delay = options.delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()));
    // The gate outlives each connection, so it keeps what T3 has confirmed.
    const now = (): T3 => {
      if (this.#connection === null) throw new Error("There's no connection to T3.");
      return this.#connection.t3;
    };
    // With nothing followed, no stream ends when the connection does, so a question without an answer has to tell.
    const ask = async <T>(work: (t3: T3) => Promise<T>): Promise<T> => {
      const lose = this.#lose;
      try {
        return await work(now());
      } catch (error) {
        if (!(error instanceof Declined)) lose(error);
        throw error;
      }
    };
    this.gate = new Gate({
      follow: async (...args) => now().follow(...args),
      history: async (...args) => now().history(...args),
      dispatch: (...args) => ask((t3) => t3.dispatch(...args)),
      projects: (...args) => ask((t3) => t3.projects(...args)),
      createProject: (...args) => ask((t3) => t3.createProject(...args)),
      note: async (...args) => now().note(...args),
      upload: async (...args) => now().upload(...args),
      discard: async (...args) => now().discard(...args),
      file: async (...args) => now().file(...args),
      threads: (...args) => ask((t3) => t3.threads(...args)),
      whole: (...args) => ask((t3) => t3.whole(...args)),
      catalog: async () => now().catalog(),
    }, this.#projects, { links: this.#links, setups: options.setups, due: options.due, member: options.member, crew: options.crew, now: options.now });
  }

  start() {
    void this.#run();
  }

  async stop() {
    this.#stopped = true;
    clearInterval(this.#watch);
    clearInterval(this.#tender);
    await this.#connection?.close();
  }

  chat(projectId: string): LinkedChat {
    const entry = this.#entry(projectId);
    const delivered = this.#delivered(projectId);
    if (!entry.filling && (entry.chat?.of !== entry.state || entry.chat.with !== delivered)) entry.chat = { of: entry.state, with: delivered, is: chatOf(entry.state, delivered) };
    return { ...entry.chat!.is, loaded: entry.state.projection !== null, refused: entry.refused };
  }

  /** A linked thread as T3 has it now, or null if T3 hasn't confirmed that it belongs to this project. */
  worker(projectId: string, linkId: number): LinkedWorker | null {
    const entry = this.#linked(projectId, linkId);
    const loaded = entry !== undefined && entry.state.projection !== null;
    // While the connection is restored, it stays as T3 last confirmed and showed it.
    if (!entry || (entry.verdict !== "ok" && !(entry.verdict === null && loaded))) return null;
    const t3 = this.threadLink(entry.threadId);
    if (!loaded) return { title: entry.title, state: entry.busy ? "working" : "done", steps: null, says: null, loaded, t3 };
    if (entry.memo?.of !== entry.state) entry.memo = { of: entry.state, is: workerOf(entry.state) };
    return { ...entry.memo!.is, loaded, t3 };
  }

  /** What the coordinator, or a linked thread, is waiting for. */
  requests(projectId: string, linkId: number | null): Requests {
    const key = `${projectId} ${linkId ?? ""}`;
    // Another program can remove the link at any moment.
    const state = linkId === null ? this.#entry(projectId).state : this.worker(projectId, linkId) && this.#linked(projectId, linkId)?.state;
    if (!state) return { cards: [], line: null, lineId: null };
    let asked = this.#asked.get(key);
    if (asked?.of !== state) this.#asked.set(key, (asked = { of: state, is: requestsOf(state, key) }));
    return asked!.is;
  }

  /** The latest turn of a linked thread, as far as it's known. */
  latest(projectId: string, linkId: number): Latest | null {
    const entry = this.#linked(projectId, linkId);
    if (!entry || entry.verdict !== "ok") return null;
    if (entry.latest?.of !== entry.state) entry.latest = { of: entry.state, is: latestOf(entry.state) };
    return entry.latest!.is;
  }
  /** When a linked thread last got something to work on, or failed at it, if it's known and that was at `since` or later. */
  workSince(projectId: string, linkId: number, since: number): number | null {
    const projection = this.worker(projectId, linkId) && this.#linked(projectId, linkId)?.state.projection;
    return projection ? workSince(projection, since) : null;
  }
  /** Whether the coordinator knows how that turn ended. Null if its chat isn't loaded that far back. */
  heardOf(projectId: string, linkId: number): boolean | null {
    const latest = this.latest(projectId, linkId);
    return latest === null ? null : heardOf(this.#entry(projectId).state, this.#linked(projectId, linkId)!.threadId, latest);
  }
  /** Whether a thread is in a turn, whether something in it waits for someone, and until when T3 snoozes it. */
  rest(projectId: string, linkId: number | null): { working: boolean; waits: boolean; snoozedUntil: number } {
    const p = (linkId === null ? this.#entry(projectId).state : this.#linked(projectId, linkId)?.state)?.projection;
    if (!p) return { working: false, waits: false, snoozedUntil: 0 };
    return {
      working: p.runs.some((run: any) => WORKING.has(run.status)), snoozedUntil: p.thread.snoozedUntil?.epochMilliseconds ?? 0,
      waits: p.runtimeRequests.some((one: any) => one.status === "pending") || p.runs.some((run: any) => run.status === "queued"),
    };
  }

  /** What T3 runs the coordinator with from its next turn on. Null if its thread isn't loaded. */
  selection(projectId: string): Selection | null {
    const now = this.#entry(projectId).state.projection?.thread.modelSelection;
    return now ? { instanceId: now.instanceId, model: now.model, options: now.options ?? [] } : null;
  }
  /** How full its session is, for the model it gets next, as T3 said it last. Null if T3 hasn't. */
  context(projectId: string, next: Selection): Context | null {
    return contextOf(this.#entry(projectId).state, this.catalog, next);
  }
  /** Whose model its latest turn ran on, as far as it's known. */
  ranOn(projectId: string): string | null {
    return this.#entry(projectId).state.projection?.runs.findLast((run: any) => run.startedAt != null)?.providerInstanceId ?? null;
  }
  /** Asks T3 what it offers now. If T3 can't say, what it said last stays. */
  async askCatalog(): Promise<void> {
    try {
      const catalog = await this.gate.catalog();
      if (JSON.stringify(catalog) === JSON.stringify(this.catalog)) return;
      this.catalog = catalog;
      this.emit("change");
    } catch {}
  }

  /** What the coordinator's turns ended with, the oldest first. */
  ended(projectId: string): Ended[] {
    const entry = this.#entry(projectId);
    if (entry.ended?.of !== entry.state) entry.ended = { of: entry.state, is: endedOf(entry.state) };
    return entry.ended!.is;
  }
  /** What the user wrote that the coordinator is still busy with. */
  handles(projectId: string): { id: string; at: number }[] {
    const entry = this.#followed.get(projectId);
    if (!entry) return [];
    if (entry.handles?.of !== entry.state) entry.handles = { of: entry.state, is: handledOf(entry.state) };
    return entry.handles!.is;
  }
  /** When the user last wrote to the coordinator, as far as T3 has sent its chat, or 0. `when` gives the time of a message, which is never later than T3's, and 0 for what they only tapped. */
  wroteAt(projectId: string, when: (message: { id: string; at: number }) => number): number {
    const entry = this.#followed.get(projectId);
    if (!entry) return 0;
    if (entry.written?.of !== entry.state) entry.written = { of: entry.state, is: writtenOf(entry.state) };
    return lastOf(entry.written!.is, when);
  }
  /** When someone last had the coordinator's or a linked thread open in T3. */
  seenAt(projectId: string, linkId: number | null): number {
    const state = linkId === null ? this.#entry(projectId).state : this.#linked(projectId, linkId)?.state;
    return state?.projection?.thread.lastVisitedAt?.epochMilliseconds ?? 0;
  }

  /** What a linked thread, its coordinator and the user wrote in it, as far as it's loaded. Null for one that nobody has opened, or that T3 doesn't confirm. */
  whole(projectId: string, linkId: number): (Whole & { loaded: boolean; t3: string | null; /** The present step of its to-do list. */ step: string | null }) | null {
    const entry = this.#linked(projectId, linkId), worker = this.worker(projectId, linkId);
    if (!entry?.opened || !worker) return null;
    const is = this.#whole(projectId, entry), now = worker.steps?.find(({ state }) => state === "now")?.text;
    return { ...is, loaded: worker.loaded, t3: worker.t3, step: (is.replying && now) || null };
  }
  #whole(projectId: string, entry: Watched): Whole {
    const senders = this.#senders(projectId), by = JSON.stringify([...senders]);
    if (!(entry.filling && entry.whole) && (entry.whole?.of !== entry.state || entry.whole.by !== by)) entry.whole = { of: entry.state, by, is: wholeOf(entry.state, (id) => senders.get(id)) };
    return entry.whole!.is;
  }
  /** Who the app can name in a project's threads: the coordinators on the list, and the threads that T3 confirms for this project. */
  #senders(projectId: string): Map<string, Sender> {
    const threads = this.#links(projectId).flatMap(({ id, threadId }): [string, Sender][] => { const worker = this.worker(projectId, id); return worker?.title ? [[threadId, { name: worker.title }]] : []; });
    return new Map([...threads, ...this.#projects().map(({ id, name, threadId }): [string, Sender] => [threadId, { name, project: id }])]);
  }
  /** What a linked thread answered to what the user wrote to it in the app, the oldest first. */
  answered(projectId: string, linkId: number): (Ended & { text: string })[] {
    const entry = this.#linked(projectId, linkId);
    if (!entry) return [];
    const textOf = (id: string | null) => entry.state.projection.visibleTurnItems.find(({ item }: any) => item.id === id)?.item.text ?? "";
    if (entry.answered?.of !== entry.state) entry.answered = { of: entry.state, is: answeredOf(entry.state).map((one) => ({ ...one, text: textOf(one.reply) })) };
    return entry.answered!.is;
  }
  /** When the user last wrote to a linked thread, here or in T3, or 0. `when` is as in `wroteAt`. */
  wroteTo(projectId: string, linkId: number, when: (message: { id: string; at: number }) => number): number {
    const entry = this.#linked(projectId, linkId);
    return entry ? lastOf(writtenOf(entry.state), when) : 0;
  }
  /** Whether T3 shows a message in a linked thread. */
  has(projectId: string, linkId: number, messageId: string): boolean {
    const p = this.#linked(projectId, linkId)?.state.projection;
    return Boolean(p) && (p.messages.some((one: any) => one.id === messageId) || p.visibleTurnItems.some(({ item }: any) => item.messageId === messageId));
  }

  /** True if what's shown of it is what T3 has right now. */
  ready(projectId: string, linkId: number | null): boolean {
    // One look at the list is enough: another program can take the project off it at any moment.
    if (this.status !== "connected" || !this.#projects().some((project) => project.id === projectId)) return false;
    const own = this.#followed.get(projectId);
    if (linkId === null) return own !== undefined && own.refused === null && own.state.projection !== null;
    const entry = this.#linked(projectId, linkId);
    return entry !== undefined && entry.verdict === "ok" && entry.fresh;
  }

  /** The ID of a note with this text: from neither the user nor a thread, and not one that's known already. */
  heard(projectId: string, text: string, since: number): string | undefined {
    const projection = this.#followed.get(projectId)?.state.projection ?? null, known = this.#delivered(projectId);
    // T3 sends old messages only as items of the timeline, and waiting ones only as messages.
    const all = projection === null ? [] : [...projection.visibleTurnItems.map(({ item }: any) => item).filter((item: any) => item.type === "user_message"), ...projection.messages.filter((message: any) => message.role === "user")];
    const found = all.find((one) => one.createdBy !== "user" && one.senderThreadId === undefined && one.text.trim() === text.trim() && (one.createdAt ?? one.startedAt ?? one.updatedAt).epochMilliseconds >= since && !known.has(one.messageId ?? one.id));
    return found && (found.messageId ?? found.id);
  }
  /** Loads the chat back to a time. After a break T3 sends only the latest turns. */
  async reach(projectId: string, at: number) {
    const entry = this.#entry(projectId);
    await entry.older;
    await this.#load(projectId, entry, () => this.reaches(projectId, at));
  }
  /** Whether the chat is loaded back to that time, or whole. */
  reaches(projectId: string, at: number): boolean {
    const { state } = this.#entry(projectId), first = state.projection?.visibleTurnItems[0]?.item;
    return state.historyCursor === null || (first !== undefined && (first.startedAt ?? first.updatedAt).epochMilliseconds < at);
  }

  /** False once T3 has said that a linked thread isn't in the project any more, or the link was removed. */
  belongs(projectId: string, linkId: number): boolean {
    // After a start, a link that T3 hasn't been asked about yet is only unknown.
    const verdict = this.#linked(projectId, linkId)?.verdict ?? null;
    return this.#links(projectId).some((link) => link.id === linkId) && (verdict === "ok" || verdict === null);
  }

  /** Someone looks at a linked thread, so it's followed even if its work is done. */
  open(projectId: string, linkId: number) {
    const entry = this.#linked(projectId, linkId);
    if (!entry) throw new NotAllowed("This thread isn't linked to this project.");
    entry.opened = true;
  }

  /** Nobody looks at it any more. After the next break it has only its recent part again, and it's followed only if its work isn't done. */
  shut(projectId: string, linkId: number) {
    const entry = this.#linked(projectId, linkId);
    if (entry) Object.assign(entry, { opened: false, whole: undefined, filling: false });
  }

  /** Opens a thread in T3 on this Mac. */
  threadLink(threadId: string): string | null {
    return this.environmentId === "" ? null : `t3code://threads/${this.environmentId}/${encodeURIComponent(threadId)}`;
  }

  respond(...args: Parameters<Gate["respond"]>) {
    return this.gate.respond(...args);
  }
  send(projectId: string, message: { id: string; text: string; files?: string[] }) {
    return this.gate.send(projectId, message);
  }
  write(projectId: string, linkId: number, message: { id: string; text: string }) {
    return this.gate.write(projectId, linkId, message);
  }
  /** A picture that a message on the page has, by its place there. Null if there's none, or T3 has it no more. */
  async picture(projectId: string, itemId: string, n: number, limit: number): Promise<Buffer | null> {
    const id = this.chat(projectId).items.some((item) => item.id === itemId) ? pictureOf(this.#entry(projectId).state, itemId, n) : null;
    return id === null ? null : this.gate.picture(projectId, id, limit);
  }
  stopTurn(projectId: string, runId: string) {
    return this.gate.stop(projectId, runId);
  }
  resume(projectId: string) {
    return this.gate.resume(projectId);
  }
  seen(projectId: string, at: string) {
    return this.gate.seen(projectId, at);
  }

  /** Loads earlier messages, of the coordinator's chat or of a linked thread that's open. Hidden turns can fill whole pages, so it goes on until something shows. */
  older(projectId: string, linkId: number | null = null): Promise<void> {
    if (linkId !== null) return this.#olderOf(projectId, linkId);
    const entry = this.#entry(projectId);
    const before = this.chat(projectId).items.length;
    entry.older ??= this.#load(projectId, entry, (items) => items.length >= before + OLDER).finally(() => {
      entry.older = null;
    });
    return entry.older;
  }

  /** After a long interruption T3 sends only the recent part again. Until the rest is back, the chat stays as it was. */
  #refill(projectId: string, entry: Followed, first: string) {
    const has = (items: Item[]) => items.some((item) => item.id === first);
    if (entry.state.historyCursor === null || has(chatOf(entry.state, this.#delivered(projectId)).items)) return;
    entry.filling = true;
    void this.#load(projectId, entry, has).catch(() => {}).finally(() => {
      entry.filling = false;
      this.emit("change");
    });
  }

  async #load(projectId: string, entry: Followed, enough: (items: Item[]) => boolean) {
    while (entry.state.historyCursor !== null && !enough(chatOf(entry.state, this.#delivered(projectId)).items)) {
      const cursor = entry.state.historyCursor;
      const page = await this.gate.history(projectId, cursor);
      entry.state = client.applyThreadHistoryPage(entry.state, cursor, page);
    }
    this.emit("change");
  }

  async #olderOf(projectId: string, linkId: number): Promise<void> {
    const entry = this.#linked(projectId, linkId);
    if (!entry || !this.#links(projectId).some(({ id }) => id === linkId)) throw new NotAllowed("This thread isn't linked to this project.");
    if (entry.verdict !== "ok" && entry.verdict !== null) throw new NotAllowed("This thread isn't one of this project's.");
    if (!entry.opened) throw new Error("No page has this thread open.");
    if (entry.filling) return;
    if (entry.verdict === null || !entry.fresh) throw new Error("T3 has to confirm this thread first.");
    if (entry.state.historyCursor === null) return;
    const count = ({ items }: Whole) => items.filter((item) => !item.behind).length, before = count(this.#whole(projectId, entry));
    entry.older ??= this.#loadLinked(projectId, linkId, entry, (whole) => count(whole) >= before + OLDER).finally(() => { entry.older = null; });
    return entry.older;
  }
  /** T3 has sent a linked thread anew, and only its recent part. What was loaded before comes again, and it stays as it was until then. */
  async #refillLinked(connection: Connection, projectId: string, linkId: number, entry: Watched, first: string) {
    const has = ({ items }: Whole) => items.some((item) => item.id === first), sent = entry.state;
    const isDone = () => entry.state.historyCursor === null || has(wholeOf(entry.state, () => undefined));
    if (isDone()) { entry.filling = false; return; }
    entry.filling = true;
    for (let tries = 0; !isDone() && tries < 3; tries++) {
      try { await this.#loadLinked(projectId, linkId, entry, has); } catch { await this.#delay(WAITS[tries]); }
      // Without the connection the next one begins with this again.
      if (this.#connection !== connection || !entry.fresh || entry.sent !== sent) return;
    }
    entry.filling = false;
    this.emit("change");
  }
  async #loadLinked(projectId: string, linkId: number, entry: Watched, enough: (whole: Whole) => boolean) {
    try {
      while (entry.state.historyCursor !== null && !enough(wholeOf(entry.state, () => undefined))) {
        // T3 may send the thread anew before it answers, so what it has by then counts.
        const cursor = entry.state.historyCursor, page = await this.gate.linkedHistory(projectId, linkId, cursor);
        entry.state = client.applyThreadHistoryPage(entry.state, cursor, page);
      }
    } catch (error) {
      // T3 may have it in another project now, so where it sits is asked at once.
      if (error instanceof NotAllowed && entry.verdict === "ok") Object.assign(entry, { verdict: null, again: 0 });
      throw error;
    }
    this.emit("change");
  }

  async #run() {
    let tries = 0;
    while (!this.#stopped) {
      try {
        this.#connection = await this.#connect();
        if (this.#stopped) return await this.#connection.close();
        const { version, environmentId } = this.#connection;
        this.environmentId = environmentId;
        this.versionNote = TESTED.has(version) ? null : version;
        this.#tend(this.#connection);
        await this.#follow(() => {
          tries = 0;
          this.#become("connected");
        });
        this.#become("connecting");
      } catch (error) {
        this.#become(statusOf(error));
      }
      const connection = this.#connection;
      this.#connection = null;
      clearInterval(this.#tender);
      for (const entry of this.#watched.values()) entry.fresh = false;
      await connection?.close().catch(() => {});
      if (!this.#stopped) await this.#delay(WAITS[Math.min(tries++, WAITS.length - 1)]);
    }
  }

  /** Runs until the first stream ends, which means the connection is gone. */
  #follow(ready: () => void): Promise<void> {
    const connection = this.#connection, pending = new Set<string>();
    const settle = (id: string) => {
      if (pending.delete(id) && pending.size === 0) ready();
    };
    const follow = async (id: string, tries = 0): Promise<void> => {
      const entry = this.#entry(id);
      const after = entry.state.projection === null ? undefined : entry.state.sequence;
      const lose = (why: Lost) => {
        entry.state = client.initialThreadStreamState;
        entry.refused = why;
        settle(id);
        this.emit("change");
      };
      let problem: unknown = new Error("T3 ended the stream.");
      try {
        await this.gate.follow(id, after, (item) => {
          if (item.event?.type === "thread.deleted") return lose("gone");
          entry.refused = null;
          const first = item.kind === "snapshot" ? this.chat(id).items[0]?.id : undefined;
          entry.state = client.applyThreadStreamItem(entry.state, item);
          if (first !== undefined) this.#refill(id, entry, first);
          if (item.kind === "synchronized") settle(id);
          else this.emit("change");
        });
      } catch (error) {
        problem = error;
      }
      // Trouble with one thread must not end the connection the other projects use.
      if (problem instanceof NotAllowed) lose("moved");
      else if (entry.refused === "gone" || !(await this.#exists(id, problem))) lose("gone");
      else {
        lose("trouble");
        await this.#delay(WAITS[Math.min(tries, WAITS.length - 1)]);
        if (this.#connection === connection) return follow(id, tries + 1);
      }
      await new Promise(() => {});
    };
    clearInterval(this.#watch);
    return new Promise((resolve, reject) => {
      let list = "";
      const followed = new Set<string>();
      this.#lose = (error) => { if (followed.size === 0) reject(error); };
      const update = () => {
        const projects = this.#projects(), now = JSON.stringify(projects);
        if (now === list) return;
        list = now;
        for (const { id, threadProjectId } of projects) {
          const key = `${id} ${threadProjectId}`;
          if (followed.has(key)) continue;
          followed.add(key);
          pending.add(id);
          follow(id).then(resolve, reject);
        }
        this.emit("change");
      };
      update();
      if (pending.size === 0) ready();
      this.#watch = setInterval(() => { try { update(); } catch {} }, LIST_EVERY).unref(); // a locked database can be read at the next look
    });
  }

  /** Looks after the linked threads of one connection: which T3 confirms, and which are worth following. */
  #tend(connection: Connection) {
    const checked = new Map<string, { links: string; at: number }>();
    let busy = false, offered = -Infinity;
    const tend = async () => {
      for (const { id } of this.#projects()) {
        const links = this.#links(id), list = JSON.stringify(links.map((link) => [link.id, link.threadId, this.#options.crew?.has(link.threadId)])), last = checked.get(id);
        for (const link of links) this.#linked(id, link.id) ?? this.#watched.set(`${id} ${link.id}`, blank(link.threadId));
        // A stream that ended has to be confirmed again before it's followed again.
        const lost = links.some((link) => { const entry = this.#linked(id, link.id)!; return entry.verdict === null && Date.now() >= entry.again; });
        if (last?.links !== list || lost || Date.now() - last.at >= (this.#options.checkEvery ?? CHECK_EVERY)) {
          checked.set(id, { links: list, at: Date.now() });
          if (this.#connection !== connection) return;
          const [verdicts, roots] = await Promise.all([this.gate.check(id), this.gate.roots(id)]);
          if (this.#connection !== connection) return;
          if (roots.folder !== null || roots.home !== null) this.#options.onFolders?.(id, roots);
          for (const link of this.#links(id)) {
            const verdict = verdicts.get(link.id), entry = this.#linked(id, link.id);
            if (verdict && entry) this.#judge(link, entry, verdict);
          }
          this.emit("change");
        }
        const active = new Set(this.#options.active?.(id) ?? []);
        for (const link of this.#links(id)) {
          const entry = this.#linked(id, link.id);
          if (entry?.verdict === "ok" && !entry.following && (active.has(link.id) || entry.busy || entry.opened)) void this.#followLinked(connection, id, link.id, entry);
        }
      }
    };
    const run = () => {
      if (performance.now() - offered >= (this.#options.checkEvery ?? CHECK_EVERY)) {
        offered = performance.now();
        void this.askCatalog();
      }
      if (busy) return;
      busy = true;
      // Trouble here is the connection's, which the coordinators' streams notice too, or passes by itself.
      void tend().catch(() => {}).finally(() => { busy = false; });
    };
    clearInterval(this.#tender);
    this.#tender = setInterval(run, this.#options.tendEvery ?? LIST_EVERY).unref();
    run();
  }

  #judge(link: Linked, entry: Watched, { verdict, title, busy }: Verdict) {
    Object.assign(entry, { verdict, title, busy });
    if (verdict !== "ok") Object.assign(entry, { state: client.initialThreadStreamState, fresh: false, filling: false });
    const problem = verdict === "ok" ? null : verdict;
    if (link.problem !== problem) this.#options.onProblem?.(link.id, problem);
  }

  /** Always from the start, because only a full picture tells the gate again where the thread sits. */
  async #followLinked(connection: Connection, projectId: string, linkId: number, entry: Watched) {
    entry.following = true;
    try {
      await this.gate.followLinked(projectId, linkId, undefined, (item) => {
        if (item.event?.type === "thread.deleted") throw new NotAllowed("This thread was deleted.");
        const first = item.kind === "snapshot" && entry.opened ? this.#whole(projectId, entry).items[0]?.id : undefined;
        entry.state = client.applyThreadStreamItem(entry.state, item);
        if (item.kind === "snapshot") Object.assign(entry, { fresh: true, tries: 0, sent: entry.state });
        if (first !== undefined) void this.#refillLinked(connection, projectId, linkId, entry, first);
        this.emit("change");
      });
    } catch (error) {
      if (error instanceof NotAllowed) Object.assign(entry, { state: client.initialThreadStreamState, filling: false });
    }
    entry.following = entry.fresh = false;
    if (this.#connection === connection) Object.assign(entry, { verdict: null, again: Date.now() + (entry.tries === 0 ? 0 : WAITS[Math.min(entry.tries - 1, WAITS.length - 1)]), tries: entry.tries + 1 });
    this.emit("change");
  }

  /** What is known of a link, as long as it's on the board and stands for the same thread. */
  #linked(projectId: string, linkId: number): Watched | undefined {
    const key = `${projectId} ${linkId}`, entry = this.#watched.get(key);
    if (!entry || this.#links(projectId).some((link) => link.id === linkId && link.threadId === entry.threadId)) return entry;
    this.#watched.delete(key);
    return undefined;
  }

  /** Asks T3 over the same connection. If that gets no answer either, the connection is gone, which `problem` tells. */
  async #exists(projectId: string, problem: unknown): Promise<boolean> {
    const late = new Promise<never>((_resolve, reject) => setTimeout(reject, 3_000).unref());
    return Promise.race([this.gate.exists(projectId), late]).catch(() => { throw problem; });
  }

  #delivered = (projectId: string): Delivered => this.#options.delivered?.(projectId) ?? NONE;
  #entry(projectId: string): Followed {
    if (!this.#projects().some((project) => project.id === projectId)) throw new NotAllowed("This project isn't on the list.");
    let entry = this.#followed.get(projectId);
    if (!entry) {
      entry = { state: client.initialThreadStreamState, refused: null, chat: null, older: null, filling: false };
      this.#followed.set(projectId, entry);
    }
    return entry;
  }

  #become(status: Status) {
    if (this.#stopped) return;
    this.status = status;
    this.emit("change");
  }
}

const NONE: Delivered = new Map();
const blank = (threadId: string): Watched => ({
  threadId, state: client.initialThreadStreamState, verdict: null, title: "", busy: false, opened: false,
  following: false, fresh: false, sent: null, filling: false, older: null, tries: 0, again: 0, memo: null, latest: null,
});
