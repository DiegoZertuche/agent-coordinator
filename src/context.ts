// How full a coordinator's session is: how much of its model's context is in use, as T3 said it last. It means what T3's own page means by it (contextWindow.ts there).
import { fitsTheSame, type Catalog, type Selection } from "./models.ts";

/** `says` has the numbers, such as "142k of 1M". */
export type Context = { percent: number; says: string };

/** As T3 writes them, but with a large M. */
function short(tokens: number): string {
  const tenths = (value: number) => String(Math.round(value * 10) / 10);
  return tokens < 1_000 ? String(Math.round(tokens)) : tokens < 10_000 ? `${tenths(tokens / 1_000)}k` : tokens < 999_500 ? `${Math.round(tokens / 1_000)}k` : `${tenths(tokens / 1_000_000)}M`;
}
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Null if T3 hasn't said it for the session that the thread has now and for the model it gets next. `next` is that model. T3's page goes on showing the
 * old model's numbers until the new one has said its own, and here there's nothing meanwhile. T3 also has `contextUsage` for the whole session, which
 * can still be about an earlier model without saying so, so it isn't used.
 */
export function contextOf({ projection: p }: any, catalog: Catalog | null, next: Selection): Context | null {
  const session = p?.thread.activeProviderThreadId ?? null;
  if (session === null) return null;
  const runs = new Map<string, any>(p.runs.map((run: any) => [run.id, run])), attempts = new Map<string, any>(p.attempts.map((attempt: any) => [attempt.id, attempt])), ranIn = (turn: any) => runs.get(attempts.get(turn?.runAttemptId)?.runId);
  let last: any = null;
  for (const turn of p.providerTurns ?? []) {
    if (turn.tokenUsage === undefined || turn.providerThreadId !== session || ranIn(turn)?.status === "rolled_back") continue;
    if (last === null || Date.parse(turn.tokenUsage.updatedAt) >= Date.parse(last.tokenUsage.updatedAt)) last = turn;
  }
  const run = ranIn(last), max = last?.tokenUsage.maxTokens;
  if (!run || !isCount(max) || max === 0) return null;
  // A reply that T3 began again can have another model since, and T3 notes that in the same run.
  if (attempts.get(last.runAttemptId).status === "superseded") return null;
  // T3 can go on with an earlier session when its provider is picked again. What that one said before another model had a turn is old.
  if (p.runs.some((one: any) => one.ordinal >= run.ordinal && one.startedAt != null && one.status !== "rolled_back" && !fitsTheSame(catalog, one.modelSelection, next))) return null;
  const compacted = p.visibleTurnItems.findLast(({ item }: any) => item.type === "compaction" && item.status === "completed" && (item.providerThreadId ?? session) === session)?.item;
  // What was said before a compaction is about what's gone.
  const isOver = compacted && (compacted.completedAt ?? compacted.updatedAt).epochMilliseconds > Date.parse(last.tokenUsage.updatedAt);
  const used = isOver ? compacted.afterTokenCount : last.tokenUsage.usedTokens;
  return isCount(used) ? { percent: Math.round(Math.min(100, (used / max) * 100)), says: `${short(used)} of ${short(max)}` } : null;
}
