// Stands in for T3: threads built in memory, and a connection that can be cut.
import * as t3 from "../vendor/t3-client/client.js";
import type { NewProject } from "../src/gate.ts";
import { Declined, type Connection } from "../src/t3.ts";
import type { Project } from "../src/store.ts";
import { catalogOf } from "../src/models.ts";
import { providers } from "./catalog.ts";
import { Thread } from "./threads.ts";

export class Standin {
  threads = new Map<string, Thread>();
  /** What reached T3, in order. */
  calls: any[] = [];
  /** Thrown by the next connection attempts. */
  problem: Error | null = null;
  version = "0.1.18";
  folders: { id: string; workspaceRoot: string }[] = [];
  worktrees: { id: string; projectId: string; worktreePath: string | null; title: string; status: string }[] = [];
  /** Lets a command arrive but breaks the connection before the answer. */
  dropAfterDispatch = false;
  /** Breaks the connection before a command arrives. */
  dropBeforeDispatch = false;
  /** T3's no: `always` refuses for good, `after` takes the command and still says no once. */
  refuse: "always" | "after" | null = null;
  /** In these words. */
  why = "T3 says no.";
  connections = 0;
  /** What the user added and no message has taken yet, by T3's ID, and the files of messages. T3 copies the first into the second. */
  files = new Map<string, Buffer>();
  /** Runs while T3 takes a file: once at its beginning and after each part. */
  taking: (name: string, bytes: number) => unknown = () => {};
  /** Runs once T3 has all of a file, before it says so. */
  allThere: () => unknown = () => {};
  uploads: { name: string; type: string; size: number; picture: boolean }[] = [];
  /** How many files T3 is taking right now. */
  uploading = 0;
  /** Runs before each step that makes something, and can throw. */
  before: (what: string) => void = () => {};
  /** What a command waits for on its way to T3. */
  onTheWay: ((command: any) => Promise<unknown>) | null = null;
  /** Runs when a note has arrived, before its command ends. */
  afterNote: () => void = () => {};
  /** What happens right before T3 answers with a whole thread. */
  beforeRuns: () => void = () => {};
  /** Notes that aren't from the user, with their thread. */
  notes: [threadId: string, text: string][] = [];
  /** What T3 offers, how often it was asked, and what happens before it answers. */
  providers = providers();
  asked = 0;
  beforeCatalog: () => unknown = () => {};
  /** What happens after T3 was asked for older parts of a thread and before it answers. */
  beforeHistory: (threadId: string) => unknown = () => {};
  /** Threads whose stream T3 refuses, although they exist. */
  broken = new Set<string>();
  #cut = 0;
  taken: any[] = [];
  #seen = new Set<string>();
  #refused = new Set<string>();
  #sequence = 1;
  #files = 0;
  #followers = new Set<{ threadId: string; onItem: (item: any) => void; end: (error: Error) => void }>();

  /** A thread that works for a project, in the project's own T3 project. */
  work(id: string, name: string, thread: Thread): string {
    thread.projectId = `t3-${id}`;
    this.threads.set(`thread-${name}`, thread);
    return `thread-${name}`;
  }

  /** The commands of one kind that T3 took. */
  took(type: string) {
    return this.taken.filter((command) => command.type === type);
  }

  /** The project the tests allow, with its thread. */
  add(id: string, thread: Thread): Project {
    thread.projectId = `home-${id}`;
    this.threads.set(`thread-${id}`, thread);
    return { id, name: id, t3ProjectId: `t3-${id}`, threadId: `thread-${id}`, threadProjectId: `home-${id}` };
  }

  /** T3 is about to list its threads, `fresh` if it was asked for them as they are right now. The list goes out once this is done. */
  listing: (fresh: boolean) => unknown = () => {};

  /** Tells followers that a thread changed. */
  push(id: string) {
    this.#sequence++;
    for (const follower of [...this.#followers]) if (follower.threadId === `thread-${id}` || follower.threadId === id) this.#send(follower);
  }

  /** Deletes a thread, as the user can do in T3. */
  remove(id: string) {
    const threadId = this.threads.has(id) ? id : `thread-${id}`, item = { kind: "event", sequence: ++this.#sequence, event: { type: "thread.deleted", threadId, payload: {} } };
    this.threads.delete(threadId);
    for (const follower of [...this.#followers]) if (follower.threadId === threadId) { try { follower.onItem(item); } catch (error) { follower.end(error as Error); } }
  }

  drop() {
    this.#cut++;
    for (const follower of [...this.#followers]) follower.end(new Error("cut"));
  }

  connect = async (): Promise<Connection> => {
    this.calls.push(["connect"]);
    if (this.problem) throw this.problem;
    this.connections++;
    const mine = this.#cut;
    const live = () => { if (this.problem || mine !== this.#cut) throw new Error("cut"); };
    return {
      environmentId: "env-1",
      version: this.version,
      close: async () => {},
      t3: {
        follow: (threadId, after, onItem) => new Promise<void>((_resolve, reject) => {
          this.calls.push(["follow", threadId, after]);
          if (!this.threads.has(threadId) || this.broken.has(threadId)) return reject(new Error("Thread was not found."));
          const follower = { threadId, onItem, end: (error: Error) => { this.#followers.delete(follower); reject(error); } };
          this.#followers.add(follower);
          setImmediate(() => {
            if (after === undefined || after < this.#sequence) this.#send(follower);
            try { onItem({ kind: "synchronized", sequence: this.#sequence }); } catch (error) { follower.end(error as Error); }
          });
        }),
        history: async (threadId, cursor) => {
          live();
          this.calls.push(["history", threadId, cursor]);
          await this.beforeHistory(threadId);
          live();
          const end = Number(cursor), start = Math.max(0, end - 30);
          return {
            snapshotSequence: this.#sequence, items: this.threads.get(threadId)!.items.slice(start, end),
            nextCursor: start > 0 ? String(start) : null, hasMoreHistory: start > 0,
          };
        },
        dispatch: async (command: any) => {
          live();
          if (this.onTheWay) { await this.onTheWay(command); live(); }
          this.before(command.type);
          if (this.dropBeforeDispatch) { this.dropBeforeDispatch = false; this.drop(); throw new Error("cut"); }
          this.calls.push(["dispatch", command]);
          // As T3 does: a receipt for each ID, also for a no.
          if (this.#refused.has(command.commandId) || this.refuse === "always") { this.#refused.add(command.commandId); throw new Declined(this.why); }
          if (!this.#seen.has(command.commandId)) {
            // Without a receipt, so the same ID can be tried again with the files.
            const lost = command.attachments?.find((one: any) => !this.files.has(one.id));
            if (lost) throw new Declined(`Attachment '${lost.name}' cannot be sent: attachment not found (removed or expired).`);
            if (command.type === "runtime-request.respond" && !this.threads.get(command.threadId)!.requests.some((request) => request.id === command.requestId && request.status === "pending")) {
              this.#refused.add(command.commandId);
              throw new Declined("This request isn't pending.");
            }
            if (command.type === "thread.snooze") {
              const thread = this.threads.get(command.threadId)!, why = thread.requests.some((one) => one.status === "pending" && one.kind !== "user_input") ? "has a pending approval" : thread.runs.some((run) => run.status === "queued") ? "has a queued run" : null;
              if (why) { this.#refused.add(command.commandId); throw new Declined(`Thread ${why} and cannot be snoozed.`); }
            }
            // Another provider can't take over in the middle of a turn.
            const { model, runs } = this.threads.get(command.threadId) ?? {}, switches = command.modelSelection && model && command.type !== "message.dispatch" && command.modelSelection.instanceId !== model.instanceId;
            if (switches && runs!.some((run) => run.status === "running")) { this.#refused.add(command.commandId); throw new Declined(`Thread ${command.threadId} has an active turn. Wait for it to finish, then retry the provider selection change.`); }
            const no = command.type === "thread.settle" && this.#keeps(command);
            if (no) { this.#refused.add(command.commandId); throw new Declined(no); }
            this.#seen.add(command.commandId);
            this.taken.push(command);
            this.onCommand(command);
          }
          if (this.refuse === "after") { this.refuse = null; throw new Declined("T3 had trouble."); }
          if (this.dropAfterDispatch) { this.dropAfterDispatch = false; this.drop(); throw new Error("cut"); }
        },
        upload: async (file, body) => {
          live();
          const id = `pending-${++this.#files}`, chunks: Uint8Array[] = [];
          this.calls.push(["upload", file]);
          this.uploading++;
          try {
            await this.taking(file.name, 0);
            for await (const chunk of body) { live(); chunks.push(chunk); await this.taking(file.name, Buffer.concat(chunks).length); }
            live();
            const all = Buffer.concat(chunks);
            if (all.length !== file.size || all.length === 0 || all.length > (file.picture ? 10 : 50) * 1024 * 1024) throw new Error("T3 didn't take the file.");
            this.files.set(id, all);
            this.uploads.push(file);
            await this.allThere();
            return id;
          } finally {
            this.uploading--;
          }
        },
        discard: async (id) => { live(); if (id.startsWith("pending-")) this.files.delete(id); },
        file: async (id, limit) => { live(); this.calls.push(["file", id]); const all = this.files.get(id); return all && all.length <= limit ? all : null; },
        // As T3 does: one project for a path as it's written, and a remembered answer for each command ID.
        createProject: async (given: NewProject) => {
          live();
          this.before("project");
          if (this.dropBeforeDispatch) { this.dropBeforeDispatch = false; this.drop(); throw new Error("cut"); }
          this.calls.push(["project", given]);
          if (this.#refused.has(given.commandId) || this.refuse === "always") { this.#refused.add(given.commandId); throw new Declined("T3 says no."); }
          if (!this.#seen.has(given.commandId)) {
            if (this.folders.some((entry) => entry.workspaceRoot === given.folder || entry.id === given.projectId)) { this.#refused.add(given.commandId); throw new Declined("T3 has it already."); }
            this.#seen.add(given.commandId);
            this.folders.push({ id: given.projectId, workspaceRoot: given.folder });
          }
          if (this.dropAfterDispatch) { this.dropAfterDispatch = false; this.drop(); throw new Error("cut"); }
        },
        note: async (threadId: string, text: string) => {
          live();
          this.before("note");
          this.notes.push([threadId, text]);
          const thread = this.threads.get(threadId)!;
          thread.now = Date.now();
          thread.ask(text, { from: "note" });
          thread.snoozed = null;
          this.#wake(thread);
          this.push(threadId.replace("thread-", ""));
          const { id } = thread.messages.at(-1);
          this.afterNote();
          return id;
        },
        catalog: async () => { live(); this.asked++; await this.beforeCatalog(); live(); return catalogOf(this.providers); },
        projects: async () => { live(); return this.folders; },
        whole: async (threadId) => {
          live();
          this.beforeRuns();
          const { runs, messages } = this.threads.get(threadId)!;
          return {
            runs: runs.map(({ id, ordinal, status, startedAt, completedAt }) => ({ id, ordinal, status, startedAt: iso(startedAt?.epochMilliseconds), completedAt: iso(completedAt?.epochMilliseconds) })),
            messages: messages.map(({ role, createdBy, creationSource, createdAt, notification }) => ({ role, createdBy, creationSource, createdAt: iso(createdAt.epochMilliseconds)!, notification })),
          };
        },
        // As in T3, the latest run isn't one that waits on hold or was taken back. T3 does name one that was taken back after the turn had ended.
        threads: async (fresh) => { live(); await this.listing(fresh === true); live(); return [...[...this.threads].map(([id, thread]) => ({
          id, projectId: thread.projectId, worktreePath: null, title: thread.title, latestRunId: thread.runs.findLast(({ status, queueHeld, startedAt }) => !(status === "queued" && queueHeld) && !(status === "cancelled" && startedAt === null))?.id ?? null, status: thread.runs.some((run) => run.status === "running") ? "running" : "idle", modelSelection: thread.model, ...listed(thread),
        })), ...this.worktrees]; },
      },
    };
  };

  /** What T3 does with a command. Tests and the browser check can replace it. */
  onCommand = (command: any) => {
    if (command.type === "thread.create") {
      const thread = new Thread();
      Object.assign(thread, { projectId: command.projectId, title: command.title, model: command.modelSelection });
      this.threads.set(command.threadId, thread);
      return;
    }
    const thread = this.threads.get(command.threadId)!;
    if (command.type === "message.dispatch") {
      const busy = thread.runs.some((run) => run.status === "running");
      thread.now = Math.max(thread.now, Date.now());
      const attachments = (command.attachments ?? []).map((one: any) => { const id = one.id.replace("pending", "thread"); this.files.set(id, this.files.get(one.id)!); return { ...one, id }; });
      busy ? thread.steer(command.text, { attachments }) : thread.ask(command.text, { attachments });
      thread.items.at(-1).item.messageId = command.messageId;
      Object.assign(thread.messages.at(-1), { id: command.messageId, createdAt: { epochMilliseconds: Date.now() } }); // its items run ahead of the clock
      if (!busy) thread.runs.at(-1).userMessageId = command.messageId;
      thread.snoozed = null; // as every message does
      this.#wake(thread);
    }
    if (command.type === "thread.model-selection.set" || command.type === "provider.switch") thread.model = command.modelSelection;
    if (command.type === "run.interrupt") thread.end("interrupted");
    if (command.type === "runtime-request.respond") {
      const request = thread.requests.find((entry) => entry.id === command.requestId);
      Object.assign(request, { status: "resolved", decision: command.decision, answers: command.answers });
    }
    if (command.type === "thread.snooze") thread.snoozed = { until: Date.parse(command.snoozedUntil), at: Date.now() };
    if (command.type === "thread.settle") {
      thread.settled = { ...thread.settled, override: "settled" };
      thread.snoozed = null;
      thread.behind = []; // T3 ends them, except the ones that made it refuse
      for (const run of thread.runs) if (run.status === "queued") run.status = "cancelled";
    }
    if (command.type === "thread.visit") thread.seen = Date.parse(command.visitedAt);
    this.push(command.threadId.replace("thread-", ""));
  };

  /** The user takes a thread out of "settled". */
  unsettle(id: string) {
    this.threads.get(id)!.settled = { override: "active", left: Date.now() };
    this.push(id);
  }
  /** Every message takes it out of there. */
  #wake(thread: Thread) {
    thread.settled = { override: null, left: thread.settled.override === "settled" ? Date.now() : thread.settled.left };
  }
  /** Why T3 0.1.18 doesn't settle a thread. For everything else it loses, it says nothing. */
  #keeps({ threadId, expectedLatestRunId }: any): string | null {
    const { runs, requests, messages, behind } = this.threads.get(threadId)!, mine = (run: any) => messages.find(({ id }) => id === run.userMessageId)?.createdBy === "user";
    return expectedLatestRunId !== undefined && runs.at(-1)?.id !== expectedLatestRunId ? "The thread received another run before settlement."
      : requests.some((one) => one.status === "pending") ? "is waiting on an approval or question."
      : runs.some((run) => run.status === "running") ? "is still running."
      : runs.some((run) => run.status === "queued" && mine(run)) ? "has a queued message."
      : behind.some(({ pendingBackgroundTasks }) => pendingBackgroundTasks.some(({ awaited }: any) => awaited)) ? "is still running background agents or commands."
      : null;
  }

  #send(follower: { threadId: string; onItem: (item: any) => void; end: (error: Error) => void }) {
    const { projection, historyCursor } = this.threads.get(follower.threadId)!.state();
    try {
      follower.onItem({ kind: "snapshot", snapshotSequence: this.#sequence, projection, historyCursor, hasMoreHistory: historyCursor !== null, latestLocalTurnOrdinal: null });
    } catch (error) {
      follower.end(error as Error);
    }
  }
}

const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
/** The part of T3's list that says what's open in a thread, and where the thread stands there. */
const listed = (thread: Thread) => ({
  settledOverride: thread.settled.override, unsettledAt: iso(thread.settled.left), snoozedUntil: iso(thread.snoozed?.until), snoozedAt: iso(thread.snoozed?.at),
  pendingBackgroundTasks: thread.behind.flatMap(({ pendingBackgroundTasks }) => pendingBackgroundTasks),
  pendingRuntimeRequest: thread.requests.find((one) => one.status === "pending") ?? null,
  ...(thread.runs.some((run) => run.status === "running" || run.status === "queued") ? { handoffBlocked: true } : {}),
  latestUserAuthoredMessageAt: iso(thread.messages.findLast(({ createdBy }) => createdBy === "user")?.createdAt.epochMilliseconds), ...thread.listed,
});
export { t3 };
