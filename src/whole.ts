// All of a linked thread, as the page shows it: what the thread, its coordinator and the user wrote, and one line for the work in between.
// Its thoughts, commands, output and edits aren't in here, so they never leave the server. Who wrote something comes from T3's data alone.
import * as t3 from "../vendor/t3-client/client.js";
import { JOINED, WORKING, answersToUser, endingOf, filesOf, iso, isOwn, lastOf, ownItem, waitingOf, type Item } from "./chat.ts";

/** Another agent: a coordinator with its project, or a thread with its title. */
export type Sender = { name: string; project?: string };
export type Whole = { items: Item[]; hasOlder: boolean; /** It's in a turn. */ replying: boolean };
type Senders = (threadId: string) => Sender | undefined;

/** What isn't work: messages, what T3 says by itself, and how a turn ended. */
const NO_WORK = new Set(["user_message", "assistant_message", "notification", "system_notice", "error", "compaction", "run_interrupt_request", "run_interrupt_result"]);

/** `senderOf` names the threads that the app may name. */
export function wholeOf(state: any, senderOf: Senders): Whole {
  const p = state.projection, hasOlder = state.historyCursor !== null;
  if (p === null) return { items: [], hasOlder: false, replying: false };
  const runs = new Map<string, any>(p.runs.map((run: any) => [run.id, run])), messages = new Map<string, any>(p.messages.map((message: any) => [message.id, message])), latest = p.runs.findLast((run: any) => run.status !== "queued" && run.startedAt != null)?.id;
  // Only the message says that it's a notice, and only the row where it stands.
  const write = (message: any) => (messages.get(message.messageId)?.notification || messages.get(message.messageId)?.delegatedCompletion ? null : writtenBy(message, p.thread.id, senderOf));

  // What a sub-agent of the thread did or said isn't the thread's own.
  const turns = new Map<string, any[]>(), rows: any[] = p.visibleTurnItems.map((row: any) => row.item).filter((row: any) => row.parentItemId == null);
  let alone = "";
  for (const row of rows) {
    // What T3 took over from an older version has no turns, so each message begins one.
    if (row.runId === null && row.type === "user_message") alone = row.id;
    const id = row.runId ?? `alone:${alone}`, turn = turns.get(id);
    turn ? turn.push(row) : turns.set(id, [row]);
  }

  const shown = new Map<any, Item[]>();
  for (const [id, turn] of turns) {
    const run = runs.get(id), begins = !hasOlder || turn[0] !== rows[0] || (turn[0].type === "user_message" && !JOINED.has(turn[0].inputIntent));
    // T3 leaves a stopped turn open until another one begins.
    const isOpen = run !== undefined && (WORKING.has(run.status) || (id === latest && (run.status === "interrupted" || run.status === "cancelled")));
    readTurn(id, turn, run, { isOpen, begins, write, add: (row, item) => { const of = shown.get(row); of ? of.push(item) : shown.set(row, [item]); } });
  }
  const items = rows.flatMap((row) => shown.get(row) ?? []);
  if (!hasOlder && items[0]?.who === "from") items[0] = { ...items[0], brief: true };
  for (const { message, waiting } of waitingOf(p)) {
    const item = write({ ...message, messageId: message.id, startedAt: message.createdAt });
    if (item) items.push({ ...item, waiting });
  }
  return { items, hasOlder, replying: p.runs.some((run: any) => WORKING.has(run.status)) };
}

type Turn = { isOpen: boolean; /** Its beginning is loaded. */ begins: boolean; write: (message: any) => Item | null; add: (row: any, item: Item) => void };

function readTurn(id: string, turn: any[], run: any, { isOpen, begins, write, add }: Turn) {
  const written = new Map<any, Item>();
  for (const row of turn) if (row.type === "user_message") { const item = write(row); if (item) written.set(row, item); }
  const { says, entries, answered, final } = lastOf(turn, [], (row) => written.has(row) && JOINED.has(row.inputIntent));
  const kept: Set<string> = new Set([...answered, ...answersToUser(entries, says), ...t3.selectRetainedTurnFoldAssistantIds(entries), ...(final === undefined ? [] : [final])]);

  // A message that joins the turn parts it, once there's something above. Of several in a row the last one does.
  const parts: { id: string; by: any; rows: any[] }[] = [{ id: `work:${id}`, by: null, rows: [] }];
  for (const row of turn) {
    if (!written.has(row)) { if (row.type !== "user_message") parts.at(-1)!.rows.push(row); continue; }
    if (!JOINED.has(row.inputIntent)) continue;
    const next = { id: `work:${row.messageId}`, by: row, rows: [] };
    if (parts.at(-1)!.rows.some(isOutput)) parts.push(next);
    else if (parts.length > 1) parts[parts.length - 1] = next;
  }

  for (const [row, item] of written) add(row, item);
  for (const part of parts) {
    const isBehind = (row: any) => !isOpen && says.includes(row) && !kept.has(row.id), folds = part.rows.some(isBehind);
    if (!isOpen && begins && (folds || part.rows.some((row) => !NO_WORK.has(row.type) && sentBy(row) === undefined))) {
      const row = part.rows.find(isOutput)!;
      add(row, { id: part.id, who: "work", text: `${part.by ? "Continued" : "Worked"} for ${lasted(part.by ? spanOf([part.by, ...part.rows]) : spanOf(turn, run))}`, at: iso(row.startedAt ?? row.updatedAt), ...(folds && { folds: true as const }) });
    }
    for (const row of part.rows) {
      const at = iso(row.completedAt ?? row.updatedAt), sent = sentBy(row);
      if (sent !== undefined) add(row, { id: row.id, who: "them", text: sent, at });
      if (!says.includes(row) || (isBehind(row) && !begins)) continue;
      add(row, { id: row.id, who: "them", text: row.text, at, ...named(row), ...(isBehind(row) && { behind: part.id }) });
    }
  }
  const ending = run && WORKING.has(run.status) ? null : endingOf(turn, run), last = turn.at(-1);
  if (ending !== null) add(last, { id: `end:${id}`, who: "note", text: ending, at: iso(last.completedAt ?? last.updatedAt) });
}

/** Anything of the thread's own, so that a line about work stands above it. */
const isOutput = (row: any) => !NO_WORK.has(row.type) || (row.type === "assistant_message" && row.text.trim() !== "");
/** What the thread sent to the user on purpose, with T3's tool for that. */
const sentBy = (row: any): string | undefined => (row.type === "dynamic_tool" ? t3.sentMessageFromToolItem(row) : undefined);

/**
 * A message with who it's from, or null for what T3 says by itself: how something in the background ended, that a thread is done, or a command of its own.
 * T3 names itself or the thread's own program as their source, and some carry the ID of a thread, even of this one.
 */
function writtenBy(message: any, threadId: string, senderOf: Senders): Item | null {
  if (message.idleCompaction || message.senderThreadId === threadId || (message.createdBy === "agent" && (message.creationSource === "server" || (message.creationSource === "provider" && message.senderThreadId === undefined)))) return null;
  const read = (one: any): Item => ({ ...ownItem(one, message.messageId, message.startedAt ?? message.updatedAt), ...named(message) });
  if (isOwn(message)) return read(message);
  const from = (sender: Sender, item = read(message)): Item => ({ ...item, who: "from", from: sender.name, ...(sender.project !== undefined && { project: sender.project }) });
  if (message.context?.guest !== undefined) return from({ name: "a guest" });
  // One of an older version has no ID of a schedule, but isn't an agent's. In an agent's words T3 would take a certain beginning for a schedule's and cut it off.
  if (message.scheduledTaskId !== undefined || message.createdBy !== "agent") return from({ name: "a scheduled task" });
  return from((message.senderThreadId !== undefined && senderOf(message.senderThreadId)) || { name: "another agent" }, read({ ...message, id: undefined, createdBy: "user" }));
}

/** The names of what was sent along. T3 shows it. */
function named(row: any): Pick<Item, "files"> {
  const { files } = filesOf(row);
  return files ? { files: files.map((file) => ({ ...file, picture: false })) } : {};
}

const ms = (date: any): number | undefined => date?.epochMilliseconds;
/** T3 still knows when its latest turns began and ended. Of others that comes from their rows. */
function spanOf(rows: any[], run?: any): number {
  const began = ms(run?.startedAt) ?? ms(rows[0].startedAt ?? rows[0].updatedAt)!, ended = ms(run?.completedAt) ?? Math.max(...rows.map((row) => ms(row.completedAt ?? row.updatedAt)!));
  return Math.max(0, ended - began);
}
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
function lasted(span: number): string {
  const seconds = Math.max(1, Math.round(span / 1000)), minutes = Math.max(1, Math.round(span / 60_000)), rest = minutes % 60;
  return seconds < 60 ? count(seconds, "second") : minutes < 60 ? count(minutes, "minute") : `${count(Math.floor(minutes / 60), "hour")}${rest === 0 ? "" : ` ${count(rest, "minute")}`}`;
}
