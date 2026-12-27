import * as t3 from "../vendor/t3-client/client.js";

/** Another project's coordinator, and what it said. */
export type From = { name: string; project: string; text: string };
export type Item = {
  id: string;
  who: "me" | "them" | "note" | "from";
  text: string;
  at: string;
  /** Still growing. */
  live?: true;
  /** Longer text the coordinator wrote before its final reply. The page folds it. */
  earlier?: true;
  /** `queued` runs by itself after this turn, `held` only once the user says so. */
  waiting?: "queued" | "held";
  /** What was sent along. `picture` is one that the page can show. */
  files?: { name: string; picture: boolean }[];
  /** The task or thread the user wrote about. */
  about?: string;
  /** The other project whose coordinator said this: its name then, and its ID. */
  from?: string;
  project?: string;
};
export type Chat = {
  items: Item[];
  mood: "working" | "resting";
  /** The turn Stop would end. */
  runId: string | null;
  hasOlder: boolean;
  seenAt: string | null;
};

/** Something a turn told the user. `reply` is the item of its text, or null if the turn failed. It began at `startedAt`, or where the reply before it ended. `read` is what the user wrote in that turn and the agent had read before it, and when, or all of it if the turn failed. */
export type Ended = { key: string; reply: string | null; startedAt: number; endedAt: number; read: { id: string; at: number }[] };

/** What a coordinator ends a turn with when it has nothing for the user. The last two are older wordings. */
export const NOTHING = new Set(["Nothing for you.", "No response needed.", "No response requested."]);
export const WORKING = new Set(["preparing", "starting", "running", "waiting"]);
/**
 * Whether an agent goes on by itself once something in the background ends, as T3 decides it: a command or a monitor only
 * if the agent said so, because it may as well be a server it left running.
 */
export const isAwaited = (tasks: { kind: string; awaited?: boolean }[] = []) => tasks.some(({ kind, awaited }) => awaited === true || (kind !== "command" && kind !== "monitor"));
/** The app's first message to a new coordinator. */
const HELLO = /^coordinator-ui:[^:]+:hello$/;
/** How T3 marks a message that joined a running turn. */
const JOINED = new Set(["steer", "promoted_queued_to_steer"]);
const STOPPABLE = new Set(["preparing", "starting", "running"]);

const iso = (date: { epochMilliseconds: number }) => new Date(date.epochMilliseconds).toISOString();
const isLong = (text: string) => /\S\s*\n[^\S\n]*\n\s*\S/.test(text);

/** Everything the page shows of a thread, from T3's own copy of it. `delivered` is what the app itself brought from other coordinators, by T3's ID. */
export function chatOf(state: any, delivered: ReadonlyMap<string, From> = new Map()): Chat {
  return chatBy(state, (turn, run, byUser) => readTurn(turn, run, byUser, delivered));
}

/** T3 and a team may see the same moment at slightly different times. */
const SLACK = 2_000;
/**
 * The conversation with an agent of a team. What the user wrote to it from this page isn't in T3 as theirs, because the team's program hands it over, so
 * `reads` says when the agent got each message. What it says from then on shows, as an answer to the user. Of every other turn only the end does. What it
 * said before `since` only set it up. `began` is when each item started, and `starts` when each turn did.
 */
export function talkOf(state: any, reads: number[], since: number): Chat & { began: Map<string, number>; starts: number[] } {
  const at = (date: any): number => date?.epochMilliseconds ?? 0, began = new Map<string, number>(), starts = (run: any) => at(run.requestedAt ?? run.startedAt);
  const runs: any[] = (state.projection?.runs ?? []).filter((run: any) => run.status !== "queued").toSorted((a: any, b: any) => starts(a) - starts(b)), heard = new Map<string, number[]>();
  for (const read of reads) {
    const run = runs.findLast((one) => starts(one) <= read + SLACK);
    if (run) heard.set(run.id, [...(heard.get(run.id) ?? []), read]);
  }
  const chat = chatBy(state, (turn, run, byUser) => {
    const last = turn.at(-1), ended = run && WORKING.has(run.status) ? Infinity : at(run?.completedAt ?? last.completedAt ?? last.updatedAt), mine = (run && heard.get(run.id)) ?? [], first = byUser ? 0 : Math.min(...mine) - SLACK;
    if (ended < since && !byUser) return [];
    const { answered, final } = lastOf(turn), ends = (item: Item) => answered.has(item.id) || (item.id === final && ended !== Infinity);
    return readTurn(turn, run, byUser || mine.length > 0, NONE, mine).filter(([row, item]) => ends(item) || row.type === "dynamic_tool" || (mine.length > 0 || byUser ? at(row.startedAt ?? row.updatedAt) >= first : false));
  }, began);
  return { ...chat, began, starts: runs.map(starts) };
}
const NONE: ReadonlyMap<string, From> = new Map();

/** The messages that the user wrote to a linked thread in the app, by their ID in T3. */
export const FROM_APP = /^coordinator-ui:[^:]+:message:h\d+:/;
/**
 * What the user and a linked thread said to each other, here or in T3: every turn with something of the user's in it, from there on. The rest is
 * between the thread and its coordinator. `replying`: it's at work on what the user wrote.
 */
export function exchangeOf(state: any): Chat & { replying: boolean } {
  const chat = chatBy(state, (turn, run, byUser) => {
    const first = turn.findIndex(isOwn);
    return byUser ? readTurn(turn, run, true, NONE).filter(([row]) => turn.indexOf(row) >= first) : [];
  }), p = state.projection, live = new Set<string>((p?.runs ?? []).filter((run: any) => WORKING.has(run.status)).map((run: any) => run.id));
  // Pictures in there are shown by T3.
  const items = chat.items.map((item) => (item.files ? { ...item, files: item.files.map((file) => ({ ...file, picture: false })) } : item));
  return { ...chat, items, replying: live.size > 0 && [...p.visibleTurnItems.map((row: any) => row.item), ...p.messages].some((one: any) => isOwn(one) && live.has(one.runId ?? p.runs.find((run: any) => run.userMessageId === one.id)?.id)) };
}
/** The answers to what the user wrote to a thread in the app: for each message the first that came once it was read, or that its turn failed. */
export function answeredOf(state: any): Ended[] {
  const known = new Set<string>();
  return endedOf(state).filter(({ read }) => {
    const fresh = read.filter(({ id }) => FROM_APP.test(id) && !known.has(id));
    for (const { id } of fresh) known.add(id);
    return fresh.length > 0;
  });
}

function chatBy(state: any, of: (turn: any[], run: any, byUser: boolean) => [any, Item][], began = new Map<string, number>()): Chat {
  const p = state.projection;
  if (p === null) return { items: [], mood: "resting", runId: null, hasOlder: false, seenAt: null };

  const rows: any[] = p.visibleTurnItems.map((row: any) => row.item);
  const runs = new Map<string, any>(p.runs.map((run: any) => [run.id, run]));
  const messages = new Map<string, any>(p.messages.map((message: any) => [message.id, message]));
  const turns = new Map<string | null, any[]>();
  for (const row of rows) {
    const turn = turns.get(row.runId);
    if (turn) turn.push(row);
    else turns.set(row.runId, [row]);
  }

  const items: Item[] = [];
  const shown = new Map<any, Item[]>();
  for (const [runId, turn] of turns) {
    const run = runs.get(runId as string);
    const byUser = turn.some(isOwn) || isOwn(messages.get(run?.userMessageId));
    for (const [row, item] of of(turn, run, byUser)) shown.set(row, [...(shown.get(row) ?? []), item]);
  }
  for (const row of rows) {
    items.push(...(shown.get(row) ?? []));
    for (const { id } of shown.get(row) ?? []) began.set(id, (row.startedAt ?? row.updatedAt).epochMilliseconds);
  }

  // T3 keeps a waiting message out of the timeline until its turn starts.
  const waiting = p.runs.filter((run: any) => run.status === "queued");
  waiting.sort((a: any, b: any) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal));
  for (const run of waiting) {
    const message = messages.get(run.userMessageId);
    if (isOwn(message)) items.push({ ...ownItem(message, message.id, message.createdAt), waiting: run.queueHeld ? "held" : "queued" });
  }

  const active = p.runs.filter((run: any) => WORKING.has(run.status)).at(-1);
  return {
    items,
    mood: active ? "working" : "resting",
    runId: active && STOPPABLE.has(active.status) ? active.id : null,
    hasOlder: state.historyCursor !== null,
    seenAt: p.thread.lastVisitedAt ? iso(p.thread.lastVisitedAt) : null,
  };
}

/** The visible items of one turn, each with the row it belongs to. */
function readTurn(turn: any[], run: any, byUser: boolean, delivered: ReadonlyMap<string, From>, reads: number[] = []): [any, Item][] {
  const out: [any, Item][] = [];
  const running = run !== undefined && WORKING.has(run.status);
  const { says, entries, marked, answered, end, final } = lastOf(turn, reads);
  // Each marked text ends a part of the turn. Until a part that the user didn't start has ended, nobody knows if it has anything for them.
  const isSilent = (row: any) => {
    const ending = marked.find((one) => says.indexOf(one) >= says.indexOf(row)) ?? (running ? undefined : end);
    return !byUser && (ending ? isNothing(ending) : running);
  };
  const answers = answersToUser(entries, says);
  const kept = running ? new Set<string>() : t3.selectRetainedTurnFoldAssistantIds(entries);
  const last = entries.findLast((entry) => entry.kind !== "reasoning");

  for (const row of turn) {
    if (isOwn(row) && !HELLO.test(row.messageId)) out.push([row, ownItem(row, row.messageId, row.startedAt ?? row.updatedAt)]);
    // Only the ID counts. Whatever else looks like it was written by someone else.
    const from = row.type === "user_message" && !isOwn(row) ? delivered.get(row.messageId) : undefined;
    if (from) out.push([row, { id: row.messageId, who: "from", text: from.text, from: from.name, project: from.project, at: iso(row.startedAt ?? row.updatedAt) }]);
    const at = iso(row.completedAt ?? row.updatedAt);
    const sent = row.type === "dynamic_tool" ? t3.sentMessageFromToolItem(row) : undefined;
    if (sent !== undefined) out.push([row, { id: row.id, who: "them", text: sent, at }]);
    if (!says.includes(row) || isSilent(row)) continue;
    const item: Item = { id: row.id, who: "them", text: row.text, at, ...filesOf(row) };
    if (answered.has(row.id) || answers.has(row.id) || kept.has(row.id) || (row.id === final && !running)) out.push([row, item]);
    else if (running && last?.id === row.id && isLong(row.text)) out.push([row, { ...item, live: true }]);
    else if (isLong(row.text) && last?.id !== row.id) out.push([row, { ...item, earlier: true }]);
  }

  const ending = byUser && !running ? endingOf(turn, run) : null;
  if (ending !== null) {
    const row = turn.at(-1);
    out.push([row, { id: `end:${turn[0].runId}`, who: "note", text: ending, at: iso(row.completedAt ?? row.updatedAt) }]);
  }
  return out;
}

/**
 * What a turn says, and which message it ends with for the user. T3 can add something to a running turn, such as that a
 * thread has ended (since 0.1.18). If the agent has answered by then, T3 marks that answer, and what follows is about the addition.
 */
function lastOf(turn: any[], reads: number[] = []) {
  const says = turn.filter((row) => row.type === "assistant_message" && row.text.trim() !== "");
  const open = reads.toSorted((a, b) => a - b), began = (row: any) => (row.startedAt ?? row.updatedAt).epochMilliseconds + SLACK;
  /** What the user wrote reached the agent before this row, in a way that T3 doesn't know as theirs. */
  const joined = (row: any) => { const n = open.filter((read) => read <= began(row)).length; return open.splice(0, n).map(() => ({ kind: "steer" })); };
  const entries = turn.flatMap((row) => [...joined(row), ...entryOf(row)]);
  function entryOf(row: any): any[] {
    if (row.type === "user_message") return isOwn(row) && JOINED.has(row.inputIntent) ? [{ kind: "steer" }] : [];
    if (row.type !== "assistant_message") return [t3.turnItemFoldReplyEntry(row)];
    return row.text.trim() === "" ? [] : [{ kind: "assistant", id: row.id, text: row.text, phase: row.phase, delivery: row.delivery }];
  }
  const marked = says.filter((row) => row.phase === "final_answer" && !row.streaming), answers = marked.filter((row) => !isNothing(row));
  const end = says.find((row) => row.id === entries[t3.findTerminalTurnFoldAssistantIndex(entries)]?.id);
  const final = end && isNothing(end) ? (answers.at(-1) ?? end) : end;
  return { says, entries, marked, answered: new Set<string>(answers.map((row) => row.id)), end, final: final?.id as string | undefined };
}
/** When the agent read a message of the user's. One that joins a running turn waits there until then. */
const readAt = (row: any): number => (row.status === "pending" ? Infinity : (row.completedAt ?? row.startedAt ?? row.updatedAt)?.epochMilliseconds);
const isNothing = (row: any) => NOTHING.has(row.text.trim());

/**
 * What the user should hear about from the turns that T3 still lists: each answer that T3 marked, also while its turn goes
 * on, what a turn ends with, and that one of the user's failed.
 */
export function endedOf(state: any): Ended[] {
  const p = state.projection, turns = new Map<string, any[]>();
  if (p === null) return [];
  for (const { item } of p.visibleTurnItems) {
    const turn = turns.get(item.runId);
    if (turn) turn.push(item);
    else turns.set(item.runId, [item]);
  }
  const messages = new Map<string, any>(p.messages.map((message: any) => [message.id, message]));
  return p.runs.flatMap((run: any): Ended[] => {
    const turn = turns.get(run.id);
    if (!turn || run.status === "queued") return [];
    const { marked, answered, end } = lastOf(turn), at = (date: any) => date?.epochMilliseconds as number, last = turn.at(-1), own = turn.filter((row) => isOwn(row) && isWritten(row.messageId));
    const ended: Ended[] = [];
    let startedAt = at(run.startedAt ?? run.requestedAt);
    const add = (key: string, reply: any, endedAt: number) => {
      const read = own.map((row) => ({ id: row.messageId as string, at: readAt(row) })).filter((one) => reply === null || one.at <= at(reply.startedAt ?? reply.updatedAt));
      ended.push({ key, reply: reply?.id ?? null, startedAt, endedAt, read });
      startedAt = endedAt;
    };
    for (const row of marked) {
      const endedAt = at(row.completedAt ?? row.updatedAt);
      if (answered.has(row.id)) add(`reply:${row.id}`, row, endedAt);
      else startedAt = endedAt;
    }
    const endedAt = at(run.completedAt ?? last.completedAt ?? last.updatedAt);
    if (run.status === "failed" && (turn.some(isOwn) || isOwn(messages.get(run.userMessageId)))) add(`failed:${run.id}`, null, endedAt);
    else if ((run.status === "completed" || run.status === "failed") && end && !answered.has(end.id) && !isNothing(end)) add(`reply:${run.id}`, end, endedAt);
    return ended;
  });
}

/** The user's own messages that weren't written but tapped: Start, and an answer to one of T3's own cards, which T3 keeps as a message too. */
const TAPPED = /^(coordinator-ui:[^:]+:message:start-|async-answer:|approval-feedback:)/;
const isWritten = (id: string) => !HELLO.test(id) && !TAPPED.test(id);
/** The turn that this one goes on with, after a restart of T3, a usage limit, or the user's Continue there. */
const before = (run: any): string | undefined => run?.restartContinuationOfRunId ?? run?.usageLimitContinuationOfRunId ?? run?.manualContinuationOfRunId;

const ms = (date: any): number | undefined => date?.epochMilliseconds;
/** When a message was written that began a turn, or waited to. Its own time is a later one if it was pushed into a running turn. */
const sentAt = (p: any) => { const runs = new Map<string, number | undefined>(p.runs.map((run: any) => [run.userMessageId, ms(run.requestedAt)])); return (id: string) => runs.get(id); };

/**
 * What the user wrote that the coordinator is still busy with, and when they did: what waits for its turn, and what is in
 * a turn that goes on. An answer that T3 marked ends it before the turn does, if the coordinator had read it by then.
 */
export function handledOf(state: any): { id: string; at: number }[] {
  const p = state.projection, live = new Set<string>(), starts = new Set<string>(), at = (date: any) => date?.epochMilliseconds as number;
  if (p === null) return [];
  const runs = new Map<string, any>(p.runs.map((run: any) => [run.id, run])), messages = new Map<string, any>(p.messages.map((message: any) => [message.id, message]));
  for (const run of p.runs) {
    if (!WORKING.has(run.status) && !(run.status === "queued" && !run.queueHeld)) continue;
    for (let one = run; one && !live.has(one.id); one = runs.get(before(one)!)) { live.add(one.id); starts.add(one.userMessageId); }
  }
  const sent = sentAt(p), rows: any[] = p.visibleTurnItems.map((row: any) => row.item).filter((row: any) => live.has(row.runId)), marked = rows.filter((row) => row.type === "assistant_message" && row.phase === "final_answer" && !row.streaming);
  const items = rows.filter(isOwn), shown = new Set<string>(items.map((row) => row.messageId));
  // Of a long turn, and of one that waits, T3 has only the message.
  const others = [...messages.values()].filter((message) => !shown.has(message.id) && (live.has(message.runId) || starts.has(message.id)) && isOwn(message));
  return [
    ...items.map((row) => ({ id: row.messageId as string, at: sent(row.messageId) ?? at(messages.get(row.messageId)?.createdAt ?? row.startedAt ?? row.updatedAt), read: readAt(row) })),
    ...others.map((message) => ({ id: message.id as string, at: at(message.createdAt), read: at(message.createdAt) })),
  ].filter(({ id, read }) => isWritten(id) && !marked.some((row) => at(row.startedAt ?? row.updatedAt) >= read)).map(({ id, at }) => ({ id, at }));
}

/** A message that waits gets its turn this soon after the one before. */
const NEXT = 10_000;
/**
 * What the user wrote to the coordinator, as far as T3 has sent its chat, the latest first. Not what T3 holds back after Stop.
 * Of old turns T3 has only the timeline. That says when a message began its turn or joined one, and not how long it had waited.
 * So `at` is the earliest it can be then: nothing that was asked meanwhile may count as asked before.
 */
export function writtenOf(state: any): { id: string; at: number }[] {
  const p = state.projection, all = new Map<string, number>();
  if (p === null) return [];
  const sent = sentAt(p), rows: any[] = p.visibleTurnItems.map((row: any) => row.item), began = (row: any): number => ms(row.startedAt ?? row.updatedAt)!;
  const held = new Set<string>(p.runs.filter((run: any) => run.status === "queued" && run.queueHeld).map((run: any) => run.userMessageId));
  const earliest = (i: number) => {
    let from = began(rows[i]);
    for (let k = i - 1; k >= 0; from = Math.min(from, began(rows[k--]))) if (rows[k].runId !== rows[k + 1].runId && from - ms(rows[k].completedAt ?? rows[k].updatedAt)! > NEXT) return from;
    return state.historyCursor === null ? from : 0;
  };
  for (const message of p.messages) if (isOwn(message)) all.set(message.id, ms(message.createdAt)!);
  for (const [i, row] of rows.entries()) if (isOwn(row)) all.set(row.messageId, sent(row.messageId) ?? (row.inputIntent === "steer" ? began(row) : earliest(i)));
  return [...all].filter(([id]) => isWritten(id) && !held.has(id)).map(([id, at]) => ({ id, at })).sort((a, b) => b.at - a.at);
}

/**
 * The first real reply after each message the user sends during a turn. T3's own rule drops such an answer when
 * work follows it, which is exactly when the user would miss it.
 */
function answersToUser(entries: any[], says: any[]): Set<string> {
  const answers = new Set<string>();
  let open = false;
  for (const entry of entries) {
    if (entry.kind === "steer") open = true;
    if (!open || entry.kind !== "assistant" || t3.looksLikeInterimNarration(entry.text)) continue;
    const { streaming } = says.find((row) => row.id === entry.id);
    if (!streaming) answers.add(entry.id);
    open = false;
  }
  return answers;
}

export const FAILED = "This turn ended with an error.";
/** Old turns are no longer in T3's list of runs, so their items have to say how they ended. */
function endingOf(turn: any[], run: any): string | null {
  const has = (type: string) => turn.some((row) => row.type === type && row.status !== "cancelled" && row.parentItemId == null);
  if (run ? run.status === "failed" : has("error")) return FAILED;
  if (run ? run.status === "interrupted" || run.status === "cancelled" : has("run_interrupt_result")) return "Stopped.";
  return null;
}

/** Written by the user, here or in T3, and not by a worker, a schedule, a guest or T3 itself. */
function isOwn(message: any): boolean {
  return (
    message !== undefined &&
    (message.type === "user_message" || message.role === "user") &&
    message.createdBy === "user" &&
    message.senderThreadId === undefined &&
    t3.resolveUserMessagePresentation({ ...message, id: message.messageId ?? message.id, role: "user" }).attribution === null
  );
}

function ownItem(message: any, messageId: string, at: any): Item {
  const { text } = t3.resolveUserMessagePresentation({ ...message, role: "user" });
  const plain = t3.replaceComposerContextReferences(text, (reference: any) => reference.label);
  return { id: messageId, who: "me", text: plain, at: iso(at), ...filesOf(message) };
}

type Attached = { type: string; mimeType: string; name: string; id: string };
/** By T3's own word for it. What the bytes are is looked at once more when it's read. */
const isPicture = ({ type, mimeType }: Attached) => type === "image" && /^image\/(png|jpeg|gif|webp)$/i.test(mimeType);
/** T3's ID isn't there, because the page gets this. */
function filesOf({ attachments = [] }: { attachments?: Attached[] }): Pick<Item, "files"> {
  return attachments.length === 0 ? {} : { files: attachments.map((file) => ({ name: file.name, picture: isPicture(file) })) };
}
/** T3's ID for a picture: the one at place `n` of an item of the chat. Null if there's none. */
export function pictureOf(state: any, itemId: string, n: number): string | null {
  const p = state.projection;
  if (p === null) return null;
  const own = p.visibleTurnItems.find(({ item }: any) => (item.type === "user_message" ? item.messageId : item.id) === itemId)?.item ?? p.messages.find((message: any) => message.id === itemId);
  const files: Attached[] = own?.attachments ?? [];
  return Number.isInteger(n) && files[n] !== undefined && isPicture(files[n]) ? files[n].id : null;
}
