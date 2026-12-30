import { randomUUID } from "node:crypto";
import type { Due, Linked } from "./board.ts";
import { isAwaited } from "./chat.ts";
import { idOf } from "./home.ts";
import { isOffered, type Catalog, type Selection } from "./models.ts";
import type { Setup } from "./pages.ts";
import { startText } from "./render.ts";
import type { Project } from "./store.ts";
import { Declined } from "./t3.ts";
import { MOST, NotTaken, PICTURES } from "./uploads.ts";

/** What the connection to T3 offers. Only the gate calls it. */
export interface T3 {
  /** Resolves when the stream ends, rejects when it breaks. */
  follow(threadId: string, after: number | undefined, onItem: (item: any) => void): Promise<void>;
  history(threadId: string, cursor: string): Promise<any>;
  dispatch(command: Record<string, unknown>): Promise<void>;
  projects(fresh?: boolean): Promise<{ id: string; workspaceRoot: string }[]>;
  createProject(given: NewProject): Promise<void>;
  /** Marked as not from the user. Gives the ID of the message, if T3 said it. */
  note(threadId: string, text: string): Promise<string | null>;
  /** Hands T3 a file for a message that's still to come. Gives its ID there. */
  upload(file: NewFile, body: AsyncIterable<Uint8Array>): Promise<string>;
  /** Takes back a file that no message has taken. */
  discard(attachmentId: string): Promise<void>;
  /** A file of a message, or null if it's gone or larger than `limit`. */
  file(attachmentId: string, limit: number): Promise<Buffer | null>;
  /** Active and archived ones. `fresh` asks T3 even if it answered a moment ago. */
  threads(fresh?: boolean): Promise<Listed[]>;
  /** The models that T3 offers. Nothing about whose accounts they run on. */
  catalog(): Promise<Catalog>;
  /** All runs of a thread, also the ones its list leaves out, and all its messages. */
  whole(threadId: string): Promise<{ runs: Run[]; messages: Said[] }>;
}
type Run = { id: string; ordinal: number; status: string; startedAt?: Time; completedAt?: Time };
type Said = { role: string; createdBy: string; creationSource: string; createdAt: Time; notification?: { source: { kind: string }; outcome: string } };
export type NewProject = { commandId: string; projectId: string; title: string; folder: string };
/** A file on its way to T3. `picture` is one that T3 shows the agent as a picture. */
export type NewFile = { picture: boolean; name: string; type: string; size: number };
/** A thread as T3's list has it. */
export type Listed = { id: string; projectId: string; worktreePath: string | null; title: string; status: string; modelSelection?: Selection; pendingRuntimeRequest?: unknown; latestRunId?: string | null; pendingBackgroundTasks?: { kind: string; awaited?: boolean }[] } & Partial<Standings>;
/** What the list says about being settled, and what settling would end. A time is a text for an active thread, and T3's own kind of date for an archived one. */
type Time = string | { epochMilliseconds: number } | null;
type Standings = {
  settledOverride: string | null; unsettledAt: Time; snoozedUntil: Time; snoozedAt: Time; pinnedAt: Time; autoSettleDisabledAt: Time; archivedAt: Time; latestUserAuthoredMessageAt: Time;
  /** Something waits or runs, also what `status` doesn't show. */
  handoffBlocked: boolean; activityRunStatus: string | null; runningSubagentCount: number; pendingGuestMessageCount: number;
  lastErrorClass: string | null; usageLimitResetAt: Time; latestRunCompletedAt: Time; limitRecovery: { runId: string; autoResume: boolean } | null;
};
/** For a thread whose tasks are all done, or whose work is checked. `open`: something goes on or waits there, or the user keeps it. `left`: it's settled, or the user has come back to it. */
export type Standing = "free" | "open" | "left";
export type Verdict = { verdict: "ok" | "elsewhere" | "gone" | "team"; title: string; busy: boolean };
/** Allow once, deny, or the answer to each question by its ID. */
export type Reply = { decision: "accept" | "decline" } | { answers: Record<string, string> };

const LONGEST_SNOOZE = 5 * 60_000;
/** T3 looks every few seconds if it should go on after a usage limit. */
const DECIDES = 5 * 60_000;
const BUSY = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export class NotAllowed extends Error {}
/** T3 has a message's files no more, or this app was started again since. The page still has them. */
export class FilesGone extends Error {}
/** Why a linked thread can't get the user's words now: something in it waits for an answer, it's archived in T3, or it's a coordinator's own or that of a team's agent. */
export class Unwritable extends Error {
  why: "asks" | "archived" | "own" | "team";
  constructor(why: Unwritable["why"]) {
    super(why);
    this.why = why;
  }
}

/** What else the gate goes by. What isn't given isn't there. */
type Options = {
  links?: (projectId: string) => Linked[];
  setups?: () => Setup[];
  /** Whether all tasks of a thread are done or it's checked, and the app hasn't dealt with that yet. */
  due?: (threadId: string) => Due | undefined;
  /** Whose thread it is, if that's an agent of a team on the list. */
  member?: (teamId: string, name: string) => Member | null;
  crew?: Crew;
  now?: () => number;
};
/** Whether a thread is that of an agent of any team on the list, as last read. `look` reads all of them now. */
export type Crew = { has(threadId: string): boolean; look(): Promise<void> };
/** An agent of a team: its thread, and the folder its team works in. */
export type Member = { repo: string; threadId: string };

/** What T3 keeps for a message that's still to come. T3 clears it away after a day. */
type Kept = { attachment: { type: "image" | "file"; id: string; name: string; mimeType: string; sizeBytes: number }; at: number };
const KEPT_FOR = 23 * 3600_000;

/**
 * The only door to T3. T3's own permission covers every project on this Mac, so this is what keeps the
 * app to the allowed ones. Callers name a project by the app's own ID and never see or pass a thread ID.
 * A linked thread is named by its link. It can be read, its requests answered, T3 kept quiet about it for some minutes, and settled once its tasks are done or its work is checked.
 * What the user writes on its page goes there as theirs, and nothing else does. The thread of a team's agent is never taken for a linked one, whoever linked it.
 * An agent of a team is named by its team and its name. Its conversation can only be read.
 */
export class Gate {
  #t3: T3;
  #projects: () => Project[];
  /** Threads T3 has shown to sit in the expected T3 project. */
  #confirmed = new Set<string>();
  #links: (projectId: string) => Linked[];
  /** Links T3's list has shown to sit in their project's own T3 project, and those whose stream has shown it too. */
  #checked = new Set<string>();
  #shown = new Set<string>();

  #setups: () => Setup[];
  #due: (threadId: string) => Due | undefined;
  /** By project and the page's own ID, so a message can only take what was added to it here. */
  #files = new Map<string, Kept>();
  /** What was taken off, and when, because that can overtake the file itself. */
  #off = new Map<string, number>();
  #now: () => number;
  #member: (teamId: string, name: string) => Member | null;
  #crew: Crew;
  /** The threads of agents that T3 is showing to sit in the T3 project of their team's folder. */
  #agents = new Set<string>();

  constructor(t3: T3, projects: () => Project[], { links = () => [], setups = () => [], due = () => undefined, member = () => null, crew = { has: () => false, look: async () => {} }, now = Date.now }: Options = {}) {
    this.#t3 = t3;
    this.#projects = projects;
    this.#links = links;
    this.#setups = setups;
    this.#due = due;
    this.#member = member;
    this.#crew = crew;
    this.#now = now;
  }

  async follow(projectId: string, after: number | undefined, onItem: (item: any) => void): Promise<void> {
    const project = this.#find(projectId);
    await this.#t3.follow(project.threadId, after, (item) => {
      const at = item.kind === "snapshot" ? item.projection.thread.projectId : item.event?.payload?.projectId;
      if (at !== undefined && at !== project.threadProjectId) {
        this.#confirmed.delete(project.threadId);
        throw new NotAllowed("This thread sits in another T3 project.");
      }
      if (item.kind === "snapshot") this.#confirmed.add(project.threadId);
      onItem(item);
    });
  }

  async history(projectId: string, cursor: string): Promise<any> {
    return this.#t3.history(this.#confirmedThread(projectId), cursor);
  }

  /**
   * The same `id` always gives the same IDs, so T3 ignores a repeated send, also one with other uploads of its files.
   * `files` are the page's own IDs of what it uploaded.
   */
  async send(projectId: string, { id, text, files = [] }: { id: string; text: string; files?: string[] }): Promise<void> {
    const threadId = this.#confirmedThread(projectId);
    const kept = files.map((file) => this.#files.get(fileKey(projectId, file))).filter((one) => one !== undefined && one.at + KEPT_FOR > this.#now()) as Kept[];
    if (files.length > MOST || kept.reduce((sum, { attachment }) => sum + (attachment.type === "image" ? attachment.sizeBytes : 0), 0) > PICTURES) throw new NotTaken(413, "too many files");
    if (kept.length < files.length) throw new FilesGone("T3 doesn't have these files.");
    const command = {
      type: "message.dispatch",
      commandId: `coordinator-ui:${projectId}:send:${id}`,
      messageId: `coordinator-ui:${projectId}:message:${id}`,
      threadId,
      createdBy: "user",
      creationSource: "web",
      text,
      attachments: kept.map(({ attachment }) => attachment),
      deliveryIntent: "auto",
      dispatchMode: { type: "start_immediately" },
    };
    try {
      await this.#t3.dispatch(command);
    } catch (error) {
      if (!(error instanceof Declined) || files.length === 0) throw error;
      // T3 says no without a receipt if it has a file no more. With them uploaded again, the same ID counts.
      for (const file of files) await this.drop(projectId, file);
      throw new FilesGone("T3 didn't take these files.");
    }
    // The message has copies of its own.
    for (const { attachment } of kept) void this.#t3.discard(attachment.id).catch(() => {});
  }

  /**
   * What the user wrote on a linked thread's page. T3 is asked right before if it still sits in the project, and the same `id` is one message there.
   * While something in it waits for an answer nothing is sent: T3 would take it as that.
   */
  async write(projectId: string, linkId: number, { id, text }: { id: string; text: string }): Promise<void> {
    this.#link(projectId, linkId);
    const [threads] = await Promise.all([this.#t3.threads(true), this.#crew.look()]), { threadId } = this.#link(projectId, linkId), thread = threads.find((entry) => entry.id === threadId);
    if (thread?.projectId !== this.#find(projectId).t3ProjectId) throw new NotAllowed("This thread sits in another T3 project.");
    if (this.#isCrew(threadId)) throw new Unwritable("team");
    if (this.#projects().some((project) => project.threadId === threadId)) throw new Unwritable("own");
    if (thread.archivedAt != null) throw new Unwritable("archived");
    if (thread.pendingRuntimeRequest) throw new Unwritable("asks");
    await this.#t3.dispatch({
      type: "message.dispatch", commandId: `coordinator-ui:${projectId}:write:h${linkId}:${id}`, messageId: writtenId(projectId, linkId, id), threadId,
      createdBy: "user", creationSource: "web", text, attachments: [], deliveryIntent: "auto", dispatchMode: { type: "start_immediately" },
    });
  }

  /** Hands T3 a file for the next message. `fileId` is the page's own. */
  async upload(projectId: string, fileId: string, file: NewFile, body: AsyncIterable<Uint8Array>): Promise<void> {
    this.#confirmedThread(projectId);
    for (const [key, { at }] of this.#files) if (at + KEPT_FOR <= this.#now()) this.#files.delete(key);
    for (const [key, at] of this.#off) if (at + KEPT_FOR <= this.#now()) this.#off.delete(key);
    const id = await this.#t3.upload(file, body), key = fileKey(projectId, fileId), before = this.#files.get(key);
    if (this.#off.has(key)) return void (await this.#t3.discard(id).catch(() => {}));
    this.#files.set(key, { attachment: { type: file.picture ? "image" : "file", id, name: file.name, mimeType: file.type, sizeBytes: file.size }, at: this.#now() });
    if (before) await this.#t3.discard(before.attachment.id).catch(() => {});
  }

  /** The user took a file off again, for good. */
  async takeOff(projectId: string, fileId: string): Promise<void> {
    this.#find(projectId);
    this.#off.set(fileKey(projectId, fileId), this.#now());
    await this.drop(projectId, fileId);
  }

  /** Lets go of a file, which can be uploaded again. T3 gives up only what no message has taken. */
  async drop(projectId: string, fileId: string): Promise<void> {
    this.#find(projectId);
    const key = fileKey(projectId, fileId), kept = this.#files.get(key);
    this.#files.delete(key);
    if (kept) await this.#t3.discard(kept.attachment.id).catch(() => {});
  }

  /** A picture of the coordinator's thread. The caller has to have found its ID in that chat. */
  async picture(projectId: string, attachmentId: string, limit: number): Promise<Buffer | null> {
    this.#confirmedThread(projectId);
    return this.#t3.file(attachmentId, limit);
  }

  /** As T3's own Stop: messages that still wait are held until `resume` or the next message. */
  async stop(projectId: string, runId: string): Promise<void> {
    await this.#command(projectId, { type: "run.interrupt", runId, holdQueue: true });
  }

  async resume(projectId: string): Promise<void> {
    await this.#command(projectId, { type: "queue.resume" });
  }

  async seen(projectId: string, at: string): Promise<void> {
    await this.#command(projectId, { type: "thread.visit", visitedAt: at });
  }

  /**
   * Keeps T3 quiet about how a turn ends, for some minutes at most. Only during a turn, because T3 could tell about one
   * that has just ended after all. Fails when T3 says no, as it does while something waits for the user.
   */
  async snooze(projectId: string, linkId: number | null, until: number): Promise<"set" | "refused"> {
    if (!(until > Date.now() && until <= Date.now() + LONGEST_SNOOZE)) throw new NotAllowed("A snooze is for 5 minutes at most.");
    const threadId = this.#confirmedFor(projectId, linkId), thread = (await this.#t3.threads(true)).find((entry) => entry.id === threadId), project = this.#find(projectId);
    if (thread === undefined || thread.projectId !== (linkId === null ? project.threadProjectId : project.t3ProjectId)) throw new NotAllowed("This thread sits in another T3 project.");
    if (!BUSY.has(thread.status) || thread.status === "queued" || thread.pendingRuntimeRequest) return "refused";
    this.#confirmedFor(projectId, linkId);
    await this.#t3.dispatch({ type: "thread.snooze", commandId: `coordinator-ui:${randomUUID()}`, threadId, snoozedUntil: new Date(until).toISOString() });
    return "set";
  }

  /** How T3 has each linked thread that is due to be settled. One that isn't in the project's own T3 project is left out. */
  async standing(projectId: string): Promise<Map<number, Standing>> {
    this.#find(projectId);
    const [threads] = await Promise.all([this.#t3.threads(true), this.#crew.look()]), { t3ProjectId } = this.#find(projectId);
    return new Map(this.#links(projectId).flatMap(({ id, threadId }): [number, Standing][] => {
      const thread = threads.find((entry) => entry.id === threadId), due = this.#dueFor(threadId);
      return due && thread?.projectId === t3ProjectId ? [[id, standingOf(thread, due.at)]] : [];
    }));
  }

  /**
   * Settles a linked thread whose tasks are all done, or whose work is checked. T3 would end what an agent left running there, and drop the messages of other agents,
   * without a word. So nothing may be open, and T3 gets the newest run seen here and says no if another one has come since.
   * T3 does the same `attempt` for the same run only once. `workAt`: it worked on after it was checked, and nobody has checked that.
   */
  async settle(projectId: string, linkId: number, attempt: number): Promise<"settled" | "open" | "left" | { workAt: number }> {
    const look = async () => {
      this.#link(projectId, linkId);
      const [threads] = await Promise.all([this.#t3.threads(true), this.#crew.look()]), { threadId } = this.#link(projectId, linkId), thread = threads.find((entry) => entry.id === threadId), due = this.#dueFor(threadId);
      if (!due) throw new NotAllowed("This thread isn't due to be settled.");
      if (thread?.projectId !== this.#find(projectId).t3ProjectId) throw new NotAllowed("This thread sits in another T3 project.");
      return { threadId, due, standing: standingOf(thread, due.at) };
    };
    const first = await look();
    if (first.standing !== "free") return first.standing;
    const whole = await this.#t3.whole(first.threadId), { runs } = whole, newest = runs.toSorted((a, b) => a.ordinal - b.ordinal).at(-1);
    // Without a run to name, T3 couldn't notice another one.
    if (!newest || runs.some(({ status }) => BUSY.has(status))) return "open";
    // Once more, because a run may have come and gone since, and left something running. From here on nothing can change before the command is on its way.
    const { threadId, due, standing } = await look();
    if (standing !== "free") return standing;
    if (threadId !== first.threadId) return "open";
    const workAt = due.checkedAt === null ? null : workSince(whole, due.checkedAt);
    if (workAt !== null) return { workAt };
    await this.#t3.dispatch({ type: "thread.settle", commandId: `coordinator-ui:settle:${due.id}:${threadId}:${newest.id}:${attempt}`, threadId, expectedLatestRunId: newest.id });
    return "settled";
  }

  /** The models that T3 offers right now. */
  catalog(): Promise<Catalog> {
    return this.#t3.catalog();
  }

  /**
   * Gives a coordinator the model that the user chose. Only between turns, and only one that T3 offers. Its permissions stay as they are.
   * The same `id` changes it once.
   */
  async setModel(projectId: string, want: Selection, id: string): Promise<"set" | "busy" | "gone"> {
    this.#confirmedThread(projectId);
    const [threads, catalog] = await Promise.all([this.#t3.threads(true), this.#t3.catalog()]), threadId = this.#confirmedThread(projectId), thread = threads.find((entry) => entry.id === threadId), now = thread?.modelSelection ?? null;
    if (thread === undefined || thread.projectId !== this.#find(projectId).threadProjectId) throw new NotAllowed("This thread sits in another T3 project.");
    if (!isOffered(catalog, want, now)) return "gone";
    // A message on hold is no turn.
    if ((BUSY.has(thread.status) && thread.status !== "queued") || thread.pendingRuntimeRequest) return "busy";
    await this.#t3.dispatch({ type: now?.instanceId === want.instanceId ? "thread.model-selection.set" : "provider.switch", commandId: `coordinator-ui:${projectId}:model:${id}`, threadId, modelSelection: want });
    return "set";
  }

  /** False once the thread is deleted in T3. Fails when T3 can't answer. */
  async exists(projectId: string): Promise<boolean> {
    const { threadId } = this.#find(projectId);
    return (await this.#t3.threads(true)).some((thread) => thread.id === threadId);
  }

  /** The project's folder, its coordinator's folder, and the worktrees T3 itself reports for the project. */
  async folders(projectId: string): Promise<string[]> {
    const project = this.#find(projectId);
    const [projects, threads] = await Promise.all([this.#t3.projects(), this.#t3.threads()]);
    const root = (id: string) => projects.filter((entry) => entry.id === id).map((entry) => entry.workspaceRoot);
    const worktrees = threads.flatMap((thread) =>
      thread.projectId === project.t3ProjectId && thread.worktreePath !== null ? [thread.worktreePath] : [],
    );
    return [...new Set([...root(project.t3ProjectId), ...root(project.threadProjectId), ...worktrees])];
  }

  /** Asks T3 where each linked thread of a project sits. Only a thread that passes can be followed. */
  async check(projectId: string, fresh = true): Promise<Map<number, Verdict>> {
    this.#find(projectId);
    const threads = new Map((await this.#t3.threads(fresh)).map((thread) => [thread.id, thread]));
    const project = this.#find(projectId);
    return new Map(this.#links(projectId).map((link): [number, Verdict] => {
      const thread = threads.get(link.threadId), key = keyOf(projectId, link), isCrew = this.#isCrew(link.threadId);
      if (thread?.projectId === project.t3ProjectId && !isCrew) {
        this.#checked.add(key);
        return [link.id, { verdict: "ok", title: thread.title, busy: BUSY.has(thread.status) || Boolean(thread.pendingRuntimeRequest) || (thread.status !== "failed" && isAwaited(thread.pendingBackgroundTasks)) }];
      }
      this.#checked.delete(key);
      this.#shown.delete(key);
      return [link.id, { verdict: isCrew ? "team" : thread ? "elsewhere" : "gone", title: "", busy: false }];
    }));
  }

  /** Every item is checked again, because a thread can move and a link can be removed while it's followed. */
  async followLinked(projectId: string, linkId: number, after: number | undefined, onItem: (item: any) => void): Promise<void> {
    const link = this.#link(projectId, linkId), key = keyOf(projectId, link);
    if (!this.#checked.has(key)) throw new NotAllowed("T3 hasn't confirmed this thread's project.");
    try {
      await this.#t3.follow(link.threadId, after, (item) => {
        const { t3ProjectId } = this.#find(projectId);
        if (this.#link(projectId, linkId).threadId !== link.threadId) throw new NotAllowed("This link is another one now.");
        if (this.#isCrew(link.threadId)) throw new NotAllowed("This is an agent of a team.");
        const at = item.kind === "snapshot" ? item.projection.thread.projectId : item.event?.payload?.projectId;
        if (at !== undefined && at !== t3ProjectId) throw new NotAllowed("This thread sits in another T3 project.");
        if (item.kind === "snapshot") this.#shown.add(key);
        onItem(item);
      });
    } finally {
      this.#checked.delete(key);
      this.#shown.delete(key);
    }
  }

  /**
   * An older part of a linked thread, only while it's followed. T3's list is asked again once the part is there, so nothing is handed on
   * of a thread that has moved, was taken off or turned out to be a team's in between.
   */
  async linkedHistory(projectId: string, linkId: number, cursor: string): Promise<any> {
    const threadId = this.#confirmedFor(projectId, linkId), key = keyOf(projectId, this.#link(projectId, linkId)), page = await this.#t3.history(threadId, cursor);
    const [threads] = await Promise.all([this.#t3.threads(true), this.#crew.look()]);
    if (threads.find((thread) => thread.id === threadId)?.projectId !== this.#find(projectId).t3ProjectId) {
      this.#shown.delete(key);
      throw new NotAllowed("This thread sits in another T3 project.");
    }
    if (this.#confirmedFor(projectId, linkId) !== threadId) throw new NotAllowed("This link is another one now.");
    return page;
  }

  /** The conversation of an agent, to read. Whose thread it is and where it sits is checked again with every item. */
  async followAgent(teamId: string, name: string, onItem: (item: any) => void): Promise<void> {
    const { threadId, repo } = this.#agent(teamId, name), key = JSON.stringify([teamId, name, threadId]), homes = await this.#t3Projects(repo);
    this.#agent(teamId, name);
    try {
      await this.#t3.follow(threadId, undefined, (item) => {
        if (this.#agent(teamId, name).threadId !== threadId) throw new NotAllowed("This agent has another thread now.");
        const at = item.kind === "snapshot" ? item.projection.thread.projectId : item.event?.payload?.projectId;
        if (at !== undefined && !homes.includes(at)) throw new NotAllowed("This thread sits in another T3 project.");
        if (item.kind === "snapshot") this.#agents.add(key);
        onItem(item);
      });
    } finally {
      this.#agents.delete(key);
    }
  }
  /** Only while its conversation is followed. */
  async agentHistory(teamId: string, name: string, cursor: string): Promise<any> {
    const { threadId } = this.#agent(teamId, name);
    if (!this.#agents.has(JSON.stringify([teamId, name, threadId]))) throw new NotAllowed("T3 hasn't confirmed this thread's project.");
    return this.#t3.history(threadId, cursor);
  }

  /** Answers a request of the coordinator, or of a linked thread that is being followed. The same `id` answers once. */
  async respond(projectId: string, linkId: number | null, requestId: string, reply: Reply, id: string): Promise<void> {
    const threadId = this.#confirmedFor(projectId, linkId);
    if ("decision" in reply && reply.decision !== "accept" && reply.decision !== "decline") throw new NotAllowed("Only allow once and deny can be sent.");
    const answer = "decision" in reply ? { decision: reply.decision } : { answers: reply.answers };
    await this.#t3.dispatch({ type: "runtime-request.respond", commandId: `coordinator-ui:${projectId}:answer:${id}`, threadId, requestId, ...answer });
  }

  /** Where the project's work happens, and where its coordinator runs. */
  async roots(projectId: string): Promise<{ folder: string | null; home: string | null }> {
    const project = this.#find(projectId), projects = await this.#t3.projects();
    const root = (id: string) => projects.find((entry) => entry.id === id)?.workspaceRoot ?? null;
    return { folder: root(project.t3ProjectId), home: root(project.threadProjectId) };
  }

  /** The T3 project of a new project's folder, or of its coordinator's. T3 doesn't see that two paths lead to the same folder, so that's checked here. */
  async t3Project(setupId: string, which: "folder" | "home"): Promise<string> {
    const setup = this.#setup(setupId), folder = setup[which];
    const find = async () => (await this.#t3Projects(folder))[0];
    const before = await find();
    if (before !== undefined) return before;
    const projectId = `coordinator-ui-${setup.id}-${which}`;
    try {
      await this.#t3.createProject({ commandId: `coordinator-ui:${setup.id}:${which}:${setup.attempt}`, projectId, title: which === "folder" ? setup.name : coordinatorOf(setup), folder });
    } catch (error) {
      // T3 also says no when the folder has got a project in the meantime.
      const now = await find();
      if (now === undefined) throw error;
      return now;
    }
    return projectId;
  }

  /** The only place that starts a thread. Its permissions are fixed here. */
  async makeThread(setupId: string): Promise<void> {
    const setup = this.#setup(setupId);
    if (setup.homeT3ProjectId === null) throw new NotAllowed("This setup has no T3 project yet.");
    if ((await this.#t3.threads(true)).some((thread) => thread.id === setup.threadId)) return;
    await this.#t3.dispatch({
      type: "thread.create", commandId: `coordinator-ui:${setup.id}:thread:${setup.attempt}`, createdBy: "user", creationSource: "web",
      threadId: setup.threadId, projectId: setup.homeT3ProjectId, title: coordinatorOf(setup),
      modelSelection: setup.selection,
      runtimeMode: "auto", interactionMode: "default", branch: null, worktreePath: null,
    });
  }

  /** The first message of a new coordinator, unless a turn shows it's there. The page leaves it out by its ID. */
  async hello(setupId: string): Promise<void> {
    const setup = this.#setup(setupId);
    if ((await this.#t3.threads(true)).find((thread) => thread.id === setup.threadId)?.latestRunId) return;
    await this.#t3.dispatch({
      type: "message.dispatch", commandId: `coordinator-ui:${setup.id}:hello:${setup.attempt}`, messageId: `coordinator-ui:${setup.id}:hello`, threadId: setup.threadId,
      createdBy: "user", creationSource: "web", text: startText(), attachments: [], deliveryIntent: "auto", dispatchMode: { type: "start_immediately" },
    });
  }

  /**
   * Tells a coordinator something that isn't from the user, by itself or for another project's coordinator, which has to be on the list too.
   * During a turn or an open request it isn't sent: T3 would take it as the answer.
   */
  async note(projectId: string, text: string, from?: string): Promise<{ messageId: string | null } | "busy"> {
    if (from !== undefined) this.#find(from);
    const threadId = this.#confirmedThread(projectId), thread = (await this.#t3.threads(true)).find((entry) => entry.id === threadId);
    if (thread === undefined || thread.projectId !== this.#find(projectId).threadProjectId) throw new NotAllowed("This thread sits in another T3 project.");
    if (BUSY.has(thread.status) || thread.pendingRuntimeRequest) return "busy";
    if (from !== undefined) this.#find(from);
    return { messageId: await this.#t3.note(threadId, text) };
  }

  /** Only its team gives it work, tidies it and keeps T3 quiet about it. */
  #isCrew(threadId: string): boolean {
    return this.#crew.has(threadId);
  }

  /** A coordinator's own thread never is, and neither is that of a team's agent, whoever linked it. */
  #dueFor(threadId: string): Due | undefined {
    return this.#projects().some((project) => project.threadId === threadId) || this.#isCrew(threadId) ? undefined : this.#due(threadId);
  }

  /** T3's projects for a folder. It doesn't see that two paths lead to the same one. */
  async #t3Projects(folder: string): Promise<string[]> {
    const id = idOf(folder);
    return (await this.#t3.projects(true)).filter((entry) => { try { return idOf(entry.workspaceRoot) === id; } catch { return false; } }).map((entry) => entry.id);
  }
  #agent(teamId: string, name: string): Member {
    const member = this.#member(teamId, name);
    if (!member) throw new NotAllowed("This isn't an agent of a team on the list.");
    return member;
  }

  #setup(id: string): Setup {
    const setup = this.#setups().find((entry) => entry.id === id);
    if (!setup) throw new NotAllowed("This project isn't being set up.");
    return setup;
  }

  async #command(projectId: string, command: Record<string, unknown>) {
    const threadId = this.#confirmedThread(projectId);
    await this.#t3.dispatch({ commandId: `coordinator-ui:${randomUUID()}`, threadId, ...command });
  }

  #find(projectId: string): Project {
    const project = this.#projects().find((entry) => entry.id === projectId);
    if (!project) throw new NotAllowed("This project isn't on the list.");
    return project;
  }

  #link(projectId: string, linkId: number): Linked {
    this.#find(projectId);
    const link = this.#links(projectId).find((entry) => entry.id === linkId);
    if (!link) throw new NotAllowed("This thread isn't linked to this project.");
    return link;
  }

  /** The coordinator's thread, or a linked one that is being followed. */
  #confirmedFor(projectId: string, linkId: number | null): string {
    if (linkId === null) return this.#confirmedThread(projectId);
    const link = this.#link(projectId, linkId);
    if (!this.#shown.has(keyOf(projectId, link)) || this.#isCrew(link.threadId)) throw new NotAllowed("T3 hasn't confirmed this thread's project.");
    return link.threadId;
  }
  #confirmedThread(projectId: string): string {
    const { threadId } = this.#find(projectId);
    if (!this.#confirmed.has(threadId)) throw new NotAllowed("T3 hasn't confirmed this thread's project.");
    return threadId;
  }
}

/** T3 lists the coordinator's own folder as a project too, so its name says which one it is. */
const coordinatorOf = ({ name }: Setup) => `${name} (coordinator)`;
const fileKey = (projectId: string, fileId: string) => JSON.stringify([projectId, fileId]);
/** What T3 calls a message that the user wrote to a linked thread here. The page knows it by its end. */
export const writtenId = (projectId: string, linkId: number, id: string) => `coordinator-ui:${projectId}:message:h${linkId}:${id}`;
const keyOf = (projectId: string, link: Linked) => JSON.stringify([projectId, link.id, link.threadId]);

const timeOf = (time: Time | undefined): number => (time == null ? 0 : typeof time === "string" ? Date.parse(time) : time.epochMilliseconds);

/** A command that the thread left running has ended well, and T3 told it so. T3 wakes it for much else, such as failed tests or news of a pull request, and then it may work on. */
const isQuiet = ({ createdBy, creationSource, notification }: Said) => createdBy === "agent" && (creationSource === "provider" || creationSource === "server")
  && notification?.outcome === "completed" && (notification.source.kind === "command" || notification.source.kind === "background_command"); // one in T3's stream, the other in its other answers

/** When a thread last got something to work on, or failed at it, if that was at `since` or later. What this app can't tell apart counts. */
export function workSince({ runs, messages }: { runs: Run[]; messages: Said[] }, since: number): number | null {
  const at = Math.max(
    ...messages.filter((one) => one.role === "user" && !isQuiet(one)).map(({ createdAt }) => timeOf(createdAt)),
    ...runs.filter(({ status }) => status === "failed").map(({ startedAt, completedAt }) => timeOf(completedAt ?? startedAt)),
  );
  return at >= since ? at : null;
}

function standingOf(thread: Listed, doneAt: number): Standing {
  // Also T3's own settling, and a message that took it out again.
  if (thread.settledOverride != null || timeOf(thread.unsettledAt) >= doneAt || timeOf(thread.latestUserAuthoredMessageAt) > doneAt) return "left";
  if (BUSY.has(thread.status) || thread.handoffBlocked || thread.activityRunStatus != null || thread.pendingRuntimeRequest) return "open";
  if (thread.pendingBackgroundTasks?.length || thread.runningSubagentCount || thread.pendingGuestMessageCount) return "open";
  if (thread.pinnedAt != null || thread.autoSettleDisabledAt != null || thread.archivedAt != null) return "open";
  // T3 may go on by itself after a usage limit. It decides that soon after the turn ended, and the list says so from then on. What it says about an earlier turn stays there.
  if (thread.status === "failed" && thread.lastErrorClass === "usage_limit") {
    const { limitRecovery: again } = thread, decided = again?.runId === thread.latestRunId;
    if (decided ? again!.autoResume : (thread.usageLimitResetAt != null || again?.autoResume) && Date.now() < timeOf(thread.latestRunCompletedAt) + DECIDES) return "open";
  }
  // The app's own snoozes run out first, so that a T3 window that was away can't alert after all. Settling takes a thread out of a longer one.
  const until = timeOf(thread.snoozedUntil);
  return until > Date.now() && until - timeOf(thread.snoozedAt) <= LONGEST_SNOOZE ? "open" : "free";
}
