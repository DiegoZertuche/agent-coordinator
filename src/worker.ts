import { FROM_APP, isAwaited, NOTHING, WORKING } from "./chat.ts";
import { requestsOf } from "./requests.ts";

export type Step = { text: string; state: "done" | "now" | "next" };
/** A linked thread as the page shows it. Never its commands, edits or brief. */
export type Worker = { title: string; state: "needs" | "working" | "done"; steps: Step[] | null; says: string | null; /** Its latest turn ended with an error. */ failed: boolean };

const STEPS: Record<string, Step["state"]> = { completed: "done", running: "now", pending: "next" };

/** What its latest turn left running, if the thread goes on once that ends. After an error it doesn't. */
function awaitedBy(p: any, latest: any): string[] {
  if (latest === undefined || latest.status === "failed" || p.runs.some((run: any) => WORKING.has(run.status))) return [];
  const active = p.thread.activeProviderThreadId ?? null, behind: any[] = (p.providerThreads ?? []).filter((one: any) => active === null || one.id === active), rewound = new Set<string>(p.runs.filter((run: any) => run.status === "rolled_back").map((run: any) => run.id));
  // T3's list of threads has all of these in one, by the same rules: derivePendingBackgroundWork in its orchestrationV2PendingBackgroundWork.ts.
  const handed: any[] = (p.turnItems ?? []).filter((item: any) => !rewound.has(item.runId) && (item.type === "subagent" || (item.type === "dynamic_tool" && item.input?.persistent !== true)) && ["pending", "running", "waiting"].includes(item.status));
  const watched: any[] = (p.thread.pullRequests ?? []).filter(({ watch, source, snapshot }: any) => watch && source !== "stack-dismissed" && (watch.checksPending !== false || watch.until === "merged" || snapshot?.state === "merged"));
  const left = rewound.has(latest.id) ? [] : [...behind.flatMap((one) => one.pendingBackgroundTasks ?? []).filter((task) => isAwaited([task])).map((task) => task.taskId), ...handed.map((item) => item.id)];
  return [...left, ...watched.map(({ repository, number }) => `${repository}#${number}`)];
}

export function workerOf(state: any): Worker {
  const p = state.projection;
  if (p === null) return { title: "", state: "done", steps: null, says: null, failed: false };
  const { cards, line } = requestsOf(state, ""), latest = p.runs.filter((run: any) => run.status !== "queued").at(-1);
  const list = p.plans.findLast((plan: any) => plan.kind === "todo_list" && plan.status !== "superseded" && plan.runId === latest?.id);
  const steps: Step[] | null = list?.steps.length ? list.steps.map((step: any) => ({ text: step.text, state: STEPS[step.status] })) : null;
  const text = p.visibleTurnItems.map((row: any) => row.item)
    .findLast((row: any) => row.type === "assistant_message" && !row.streaming && row.parentItemId == null && row.text.trim() !== "" && !NOTHING.has(row.text.trim()))?.text;
  return {
    title: p.thread.title,
    state: cards.length > 0 || line !== null ? "needs" : p.runs.some((run: any) => WORKING.has(run.status)) || awaitedBy(p, latest).length > 0 ? "working" : "done",
    steps, says: steps === null ? (text ?? null) : null, failed: latest?.status === "failed",
  };
}

/** The latest turn of a thread. `mark` changes with everything it does, and `changedAt` is when it last did something. `awaits` names what it left running and waits for. */
export type Latest = { runId: string; state: "working" | "failed" | "ended"; startedAt: number; endedAt: number; changedAt: number; mark: string; awaits: string[] };
const at = (date: any): number => date?.epochMilliseconds ?? 0;

/**
 * Null before its first turn, and while more waits to run. A turn that the user started in the app, and that has ended well, was between them and the
 * thread, so then it's the one before. Not if that one had failed: the user has got the thread going again, so that's no news for anyone.
 */
export function latestOf(state: any): Latest | null {
  const p = state.projection, all: any[] = p?.runs.filter((one: any) => one.status !== "queued") ?? [], latest = all.at(-1);
  const isOver = latest && !WORKING.has(latest.status) && latest.status !== "failed" && awaitedBy(p, latest).length === 0;
  const run = isOver ? all.findLast((one) => !FROM_APP.test(one.userMessageId ?? "")) : latest;
  if (!run || (run !== latest && run.status === "failed")) return null;
  const rows: any[] = p.visibleTurnItems.map((row: any) => row.item), own = rows.filter((row) => row.runId === run.id), agents: any[] = p.subagents ?? [];
  // It goes on once the work it handed to others is done.
  const handed = run.delegatedCompletion?.disposition === "open" && agents.some((one) => ["pending", "running", "waiting"].includes(one.status));
  const awaits = awaitedBy(p, run), working = handed || awaits.length > 0 || p.runs.some((one: any) => WORKING.has(one.status));
  if (!working && p.runs.some((one: any) => one.status === "queued" && !one.queueHeld)) return null;
  const changedAt = Math.max(at(run.startedAt), ...own.map((row) => at(row.updatedAt)), ...agents.map((one) => at(one.updatedAt)));
  return {
    runId: run.id, state: working ? "working" : run.status === "failed" ? "failed" : "ended", startedAt: at(run.startedAt ?? run.requestedAt), endedAt: at(run.completedAt) || changedAt, changedAt,
    mark: JSON.stringify([run.id, own.length, changedAt, own.at(-1)?.text?.length, p.plans.map((plan: any) => plan.steps?.map((step: any) => step.status)), agents.map((one) => one.status), awaits]), awaits,
  };
}

/** T3 and the app may see an end at slightly different times. */
const SLACK = 5_000;
/**
 * Whether a coordinator knows how a thread's turn ended: T3 told it, the thread wrote to it during that turn, or it
 * looked at the thread since. Null if T3 hasn't sent its chat back to when that turn began.
 */
export function heardOf(state: any, threadId: string, { runId, state: how, startedAt, endedAt }: Latest): boolean | null {
  const p = state.projection;
  if (p === null) return null;
  const rows: any[] = p.visibleTurnItems.map((row: any) => row.item), notice = `message:launch-notice:here:${threadId}:${runId}`;
  // What waits for its turn is only among the messages.
  const messages = [...rows.filter((row) => row.type === "user_message"), ...p.messages.filter((one: any) => one.role === "user")];
  const told = messages.some((one) => (one.messageId ?? one.id) === notice || (how === "ended" && one.senderThreadId === threadId && at(one.createdAt ?? one.startedAt ?? one.updatedAt) >= startedAt));
  const delegated = (p.subagents ?? []).some((one: any) => one.childThreadId === threadId && at(one.completedAt) >= startedAt && ["acknowledged", "delivered"].includes(one.completionDelivery?.state));
  const looked = rows.some((row) => row.type === "dynamic_tool" && /t3_thread_\w+$/.test(row.toolName ?? "") && row.input?.threadId === threadId && at(row.completedAt) >= endedAt - SLACK);
  if (told || delegated || looked) return true;
  return state.historyCursor === null || (rows.length > 0 && at(rows[0].startedAt ?? rows[0].updatedAt) < startedAt) ? false : null;
}
