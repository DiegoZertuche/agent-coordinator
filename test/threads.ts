// Builds T3 threads the way T3's own reducer leaves them, for tests and the stand-in.
import type { Selection } from "../src/models.ts";

let count = 0;
const date = (ms: number) => ({ epochMilliseconds: ms });
export const START = Date.parse("2026-12-01T09:00:00.000Z");

type Status = "preparing" | "queued" | "starting" | "running" | "waiting" | "completed" | "interrupted" | "failed" | "cancelled";
type From = "me" | "agent" | "note" | "schedule" | "t3" | "itself" | "guest";
/** What T3 says about something that woke the thread. It leaves it out of some. */
export type Notification = { source: { kind: string; [more: string]: unknown }; outcome: string };
/** `sender` is the thread that an agent wrote from. */
type Say = { from?: From; sender?: string; notification?: Notification; attachments?: { type: string; mimeType: string; name?: string; id?: string }[]; intent?: string };

export class Thread {
  now = START;
  runs: any[] = [];
  items: any[] = [];
  messages: any[] = [];
  requests: any[] = [];
  plans: any[] = [];
  seen: number | null = null;
  /** Until when T3 keeps it out of its list and quiet, and since when. */
  snoozed: { until: number; at: number } | null = null;
  /** Whether T3 has it under "settled", or the user took it out of there, and when that was. */
  settled: { override: "settled" | "active" | null; left: number | null } = { override: null, left: null };
  /** What else T3's list says about it. */
  listed: object = {};
  subagents: any[] = [];
  /** What runs on in the background, for each of Claude's own threads behind this one. */
  behind: any[] = [];
  /** What each turn said last about how full the provider's session is, and that session. */
  usages: any[] = [];
  session = "behind-1";
  /** The attempts that T3 ended to begin the same reply again. */
  restarted = new Set<string>();
  projectId = "p-home";
  /** What T3 runs it with. Each run keeps what it began with. */
  model: Selection = { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "high" }] };
  title = "A thread";
  /** Items before this one are older pages. */
  from = 0;
  #run: any = null;

  /** A user message that starts a turn. */
  ask(text: string, options: Say & { status?: Status } = {}) {
    const run = { id: `run-${++count}`, ordinal: this.runs.length + 1, status: options.status ?? "running", userMessageId: "", requestedAt: date(this.now), startedAt: date(this.now), modelSelection: this.model, providerInstanceId: this.model.instanceId };
    this.#run = run;
    this.runs.push(run);
    run.userMessageId = this.#user(text, { intent: "turn_start", ...options }).messageId;
    return this;
  }
  /** A user message that joins the running turn. */
  steer(text: string, options: Say = {}) {
    this.#user(text, { intent: "steer", ...options });
    return this;
  }
  /** The same, but Claude is still busy with something and hasn't read it. */
  unread(text: string, options: Say = {}) {
    this.steer(text, options);
    return this.update({ status: "pending", completedAt: null });
  }
  /** It has read it now, so what it says next is about it. T3 moves the message there. */
  read() {
    const at = this.items.findIndex(({ item }) => item.type === "user_message" && item.status === "pending"), [row] = this.items.splice(at, 1), now = date(this.#tick());
    this.items.push({ ...row, item: { ...row.item, status: "completed", completedAt: now, updatedAt: now } });
    return this;
  }
  /** A user message that waits for the running turn. T3 keeps it out of the timeline until it runs. */
  queue(text: string, options: Say & { held?: boolean; startedAt?: null } = {}) {
    const id = `message-${++count}`;
    this.messages.push({ id, role: "user", text, attachments: options.attachments ?? [], createdAt: date(this.#tick()), ...who(options.from, options.sender) });
    this.runs.push({ id: `run-${++count}`, ordinal: this.runs.length + 1, status: "queued", queueHeld: options.held, userMessageId: id, requestedAt: date(this.now), startedAt: null });
    return this;
  }
  /** The oldest message that waits gets its turn, right after the one before. */
  next() {
    const run = this.runs.find(({ status }) => status === "queued"), { text } = this.messages.find(({ id }) => id === run.userMessageId);
    this.#run = Object.assign(run, { status: "running", startedAt: date(this.now), modelSelection: this.model, providerInstanceId: this.model.instanceId });
    this.now -= 59_000;
    return this.#item({ type: "user_message", messageId: run.userMessageId, text, attachments: [], inputIntent: "turn_start", ...who() });
  }
  /** The user pushes the oldest message that waits into the running turn. T3 gives it a new time then. */
  push() {
    const run = this.runs.find(({ status }) => status === "queued"), at = this.messages.findIndex(({ id }) => id === run.userMessageId), [{ id, text }] = this.messages.splice(at, 1);
    run.status = "cancelled";
    this.steer(text, { intent: "promoted_queued_to_steer" });
    this.items.at(-1).item.messageId = this.messages.at(-1).id = id;
    return this;
  }
  says(text: string, more: object = {}) {
    return this.#item({ type: "assistant_message", messageId: `message-${++count}`, text, streaming: false, ...more });
  }
  /** Changes the latest item, as a growing reply does. */
  update(more: object) {
    const row = this.items.at(-1);
    row.item = { ...row.item, ...more };
    return this;
  }
  tool(more: object = {}) {
    return this.#item({ type: "command_execution", input: "ls", output: "SECRET TOOL OUTPUT", ...more });
  }
  /** T3 says in the running turn that a thread has ended. */
  notice() {
    return this.#item({ type: "notification", source: { kind: "system", launchedThreadId: "t-worker" }, outcome: "completed", summary: "SECRET NOTICE" });
  }
  /** An answer that ended Claude's turn, although T3's goes on for something that came in meanwhile. */
  answers(text: string) {
    return this.says(text, { phase: "final_answer" });
  }
  thinks(text = "SECRET THOUGHTS") {
    return this.#item({ type: "reasoning", text, streaming: false });
  }
  sendToUser(message: string) {
    return this.#item({
      type: "dynamic_tool", toolName: "mcp__t3-code__send_to_user", input: { message },
      output: { content: [{ type: "text", text: JSON.stringify({ sentMessage: message }) }], structuredContent: { sentMessage: message } },
    });
  }
  needs(type: string, more: object) {
    const id = `request-${++count}`;
    this.#item({ type, requestId: id, ...more });
    if (type === "user_input_request" || type === "approval_request") {
      this.requests.push({ id, kind: type === "user_input_request" ? "user_input" : "command", status: "pending", responseCapability: { type: "live" } });
    }
    return this;
  }
  /** Asks to run a tool, as Claude's threads do in T3: the tool call, and beside it the request with its text. */
  wants(call: { type?: string; input?: unknown; toolName?: string; fileName?: string }, more: { prompt?: string; reason?: string; options?: { decision: string; label: string }[]; pushHooks?: object } = {}) {
    const nativeItemRef = { driver: "claudeAgent", nativeId: `toolu_${++count}`, strength: "strong" }, tool = { type: "command_execution", ...call };
    this.#item({ ...tool, status: "running", nativeItemRef });
    return this.needs("approval_request", { status: "waiting", nativeItemRef, prompt: tool.type === "command_execution" ? call.input : "Claude wants to use a tool", ...more });
  }
  /** Asks one of T3's own questions. */
  wonders(question: string, options: { label: string; description?: string }[], more: object = {}) {
    return this.needs("user_input_request", { status: "waiting", questions: [{ id: question, header: "Question", question, options, multiSelect: false, ...more }] });
  }
  /** The thread's to-do list for the running turn. */
  plan(...steps: [string, "pending" | "running" | "completed"][]) {
    this.plans = [{ id: "plan", kind: "todo_list", status: "active", runId: this.#run.id, steps: steps.map(([text, status], i) => ({ id: `s${i}`, text, status })) }];
    return this;
  }
  /** Commands and the like that run on after a turn. `awaited`: the agent goes on once it ends. */
  background(...tasks: { taskId: string; kind: string; awaited?: true }[]) {
    this.behind = [{ id: "behind-1", pendingBackgroundTasks: tasks }];
    return this;
  }
  /** T3 says how full the session is, as the model reports it during the running or the latest turn. Without `max` it's not known how much fits. */
  uses(used: number, max: number | null = 1_000_000) {
    const { id } = this.#run ?? this.runs.at(-1), turn = { id: `turn-${id}`, providerThreadId: this.session, runAttemptId: `attempt-${id}`, tokenUsage: { usedTokens: used, maxTokens: max, updatedAt: new Date(this.now).toISOString() } };
    this.usages = [...this.usages.filter((one) => one.id !== turn.id), turn];
    return this;
  }
  /** The chat was compacted. `after` is how much is left, if the provider says it. */
  compacts(after?: number) {
    return this.#item({ type: "compaction", providerThreadId: this.session, ...(after !== undefined && { afterTokenCount: after }) });
  }
  /** The oldest request that still waits is answered or withdrawn. */
  resolve() {
    this.requests.find((request) => request.status === "pending").status = "resolved";
    return this;
  }
  end(status: Status = "completed") {
    Object.assign(this.#run, { status, completedAt: date(this.now) });
    this.#run = null;
    return this;
  }
  state(): any {
    // T3 sends only the recent messages too.
    const old = new Set(this.items.slice(0, this.from).map(({ item }) => item.type === "user_message" && item.messageId));
    return {
      projection: {
        thread: { id: "t-mine", title: this.title, projectId: this.projectId, modelSelection: this.model, lastVisitedAt: this.seen === null ? null : date(this.seen), snoozedUntil: this.snoozed && date(this.snoozed.until), snoozedAt: this.snoozed && date(this.snoozed.at), ...(this.usages.length > 0 && { activeProviderThreadId: this.session }) },
        runs: this.runs.filter(({ id, status }) => this.from === 0 || status === "queued" || this.items.slice(this.from).some(({ item }) => item.runId === id)).map((run) => ({ ...run })), attempts: this.usages.filter((one) => one.runAttemptId !== null).map(({ runAttemptId }) => ({ id: runAttemptId, runId: runAttemptId.slice("attempt-".length), status: this.restarted.has(runAttemptId) ? "superseded" : "completed" })), providerTurns: [...this.usages], messages: this.messages.filter(({ id }) => !old.has(id)), runtimeRequests: this.requests.map((request) => ({ ...request })),
        plans: this.plans, visibleTurnItems: this.items.slice(this.from), turnItems: [], subagents: this.subagents, providerThreads: this.behind,
      },
      sequence: 1, partial: null, historyCursor: this.from > 0 ? String(this.from) : null,
    };
  }

  /** All of it happened just now, so that a turn that goes on in real time doesn't last for weeks. */
  recent() {
    const by = Date.now() - this.now, seen = new Set<any>();
    const move = (of: any) => {
      if (of === null || typeof of !== "object" || seen.has(of)) return;
      seen.add(of);
      if (typeof of.epochMilliseconds === "number") of.epochMilliseconds += by;
      else Object.values(of).forEach(move);
    };
    [this.runs, this.items, this.messages].forEach(move);
    this.now += by;
    return this;
  }

  #tick() {
    return (this.now += 60_000);
  }
  #user(text: string, options: Say) {
    const messageId = `message-${++count}`;
    this.messages.push({ id: messageId, role: "user", text, attachments: options.attachments ?? [], createdAt: date(this.now), ...who(options.from, options.sender), ...(options.notification && { notification: options.notification }) });
    this.#item({ type: "user_message", messageId, text, attachments: options.attachments ?? [], inputIntent: options.intent, ...who(options.from, options.sender) });
    return this.items.at(-1).item;
  }
  #item(fields: any) {
    const at = date(this.#tick());
    const id = `item-${++count}`;
    this.items.push({
      position: this.items.length, visibility: "local", sourceThreadId: "t-mine", sourceItemId: id,
      item: { id, threadId: "t-mine", runId: this.#run?.id ?? null, status: "completed", ordinal: this.items.length, parentItemId: null, startedAt: at, completedAt: at, updatedAt: at, ...fields },
    });
    return this;
  }
}

function who(from: From = "me", sender = "t-worker") {
  if (from === "agent") return { createdBy: "agent", creationSource: "mcp", senderThreadId: sender };
  if (from === "note") return { createdBy: "agent", creationSource: "mcp" };
  if (from === "t3") return { createdBy: "agent", creationSource: "server" };
  if (from === "itself") return { createdBy: "agent", creationSource: "provider" }; // what Claude hears when a command of its own has ended
  if (from === "schedule") return { createdBy: "user", creationSource: "server", scheduledTaskId: "task" };
  if (from === "guest") return { createdBy: "user", creationSource: "web", context: { records: [], guest: { name: "Someone", text: "hi" } } };
  return { createdBy: "user", creationSource: "web" };
}
