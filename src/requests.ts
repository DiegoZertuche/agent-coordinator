import { createHash } from "node:crypto";
import type { Reply } from "./gate.ts";

/** `named` marks the name of a character that a screen wouldn't draw. */
export type Part = { text: string; named?: true };
/** A request of T3 that can be shown exactly as it is, with the answers a card offers. */
export type Asked = {
  /** Stands for this exact request and everything shown of it. */
  id: string;
  requestId: string;
  kind: "allow" | "choose";
  question: string;
  /** Exactly what would be allowed. */
  detail: Part[] | null;
  why: string | null;
  /** What T3 says about each answer. */
  notes: { label: string; text: string }[];
  picks: { label: string; answer: Reply }[];
};

/** T3's own card stops here too, because a longer text takes a browser too long to lay out. */
const LIMIT = 100_000;
const PERMISSION = "It's asking for permission.";
/** Characters that draw as nothing or turn the text beside them around. Joined emoji are left as they are. */
const UNDRAWN = /(?<![\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f](?=[\u200d\ufe0f]))[\0-\x08\x0b-\x1f\x7f-\x9f\p{Zl}\p{Zp}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const NAMES: Record<string, string> = { "\r": "\\r", "\b": "\\b", "\u001b": "\\e" };
const nameOf = (character: string) => NAMES[character] ?? `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

function partsOf(text: string): Part[] {
  const parts: Part[] = [];
  let from = 0;
  for (const { 0: character, index } of text.matchAll(UNDRAWN)) {
    if (index > from) parts.push({ text: text.slice(from, index) });
    parts.push({ text: nameOf(character), named: true });
    from = index + character.length;
  }
  return from < text.length ? [...parts, { text: text.slice(from) }] : parts;
}
/** For the words around it, where a name in the text is enough. */
const plain = (text: string) => text.trim().replace(UNDRAWN, (character) => nameOf(character).replace("U+", "\\u"));

/**
 * What a thread is waiting for. A request becomes a card only if everything that would be allowed is known, word
 * for word. `line` is the first thing for which that isn't so, to be answered in T3.
 */
export function requestsOf(state: any, salt: string): { cards: Asked[]; line: string | null; /** What the line is for, in T3. */ lineId: string | null } {
  const p = state.projection, cards: Asked[] = [];
  if (p === null) return { cards, line: null, lineId: null };
  const rows: any[] = p.visibleTurnItems.map((row: any) => row.item);
  let line: string | null = null, lineId: string | null = null;
  for (const request of p.runtimeRequests) {
    if (request.status !== "pending") continue;
    const row = rows.find((entry) => entry.requestId === request.id && (entry.type === "approval_request" || entry.type === "user_input_request"));
    const answerable = request.responseCapability?.type === "live" || request.responseCapability?.type === "message";
    const card = !answerable || row === undefined ? null : row.type === "approval_request" ? permission(row, rows) : choice(row);
    if (card === null) lineId ??= request.id;
    if (card === null) line ??= request.kind === "user_input" ? plain(row?.questions?.[0]?.question ?? "") || "It has a question." : PERMISSION;
    else cards.push({ id: `r${createHash("sha256").update(JSON.stringify([salt, request.id, card])).digest("base64url").slice(0, 32)}`, requestId: request.id, ...card });
  }
  const other = line === null ? otherNeed(rows) : null;
  return { cards, line: line ?? other?.text ?? null, lineId: lineId ?? other?.id ?? null };
}

type Shown = Omit<Asked, "id" | "requestId">;

function permission(row: any, rows: any[]): Shown | null {
  const { nativeId } = row.nativeItemRef ?? {}, decisions = row.options?.map((option: any) => option.decision);
  if (!nativeId || row.pushHooks || (decisions && !(decisions.includes("accept") && decisions.includes("decline")))) return null;
  const call = rows.find((entry) => entry !== row && entry.nativeItemRef?.nativeId === nativeId);
  // T3's own text for a request can be a summary, so it has to match the call, or the call itself is shown.
  let text: string;
  if (call?.type === "command_execution" && call.input === row.prompt && call.input.trim() !== "") text = call.input;
  else if (call?.type === "dynamic_tool" && call.toolName && call.input !== undefined && !shortened(call.input)) text = `${call.toolName}\n${JSON.stringify(call.input, null, 2)}`;
  else return null;
  const detail = partsOf(text);
  if (text.length > LIMIT || detail.length > 2000) return null;
  return {
    kind: "allow", question: call.type === "command_execution" ? "Allow this command?" : "Allow this?", detail, why: plain(row.reason ?? "") || null, notes: [],
    picks: [{ label: "Allow once", answer: { decision: "accept" } }, { label: "Deny", answer: { decision: "decline" } }],
  };
}

/** Above 16 KB T3 sends only the first words of a tool's input, in this shape. */
const shortened = (input: any) => input?.truncated === true && typeof input.summary === "string";

function choice(row: any): Shown | null {
  const [question, ...more] = row.questions ?? [];
  if (!question || more.length > 0 || question.multiSelect) return null;
  const options: any[] = question.options ?? [], labels = options.map((option) => plain(option.label));
  if (options.length < 2 || options.length > 4 || new Set(labels).size < labels.length || options.some((option) => option.preview)) return null;
  return {
    kind: "choose", question: plain(question.question), detail: null, why: null,
    notes: options.flatMap((option, i) => (option.description && option.description !== option.label ? [{ label: labels[i], text: plain(option.description) }] : [])),
    picks: options.map((option, i) => ({ label: labels[i], answer: { answers: { [question.id]: option.value ?? option.label } } })),
  };
}

function otherNeed(rows: any[]): { id: string; text: string } | null {
  for (const row of rows) {
    const text = row.secretStatus === "pending" ? "It's asking for a password or code."
      : row.linkStatus === "pending" ? "It wants to link another computer."
      : row.feedbackStatus === "pending" ? "It has a report for T3 to approve."
      : row.handoffStatus === "pending" ? "It wants to move to another computer." : null;
    if (text !== null) return { id: row.id, text };
  }
  return null;
}
