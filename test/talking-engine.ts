// agent-team's scripted agents, and what each of them was woken with, for the check that a message from the app gets there. No model.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../team/src/connectors/index.ts";
import scripted, { type Own } from "../team/test/scripted-engine.ts";

export default function talking(ctx: Context, own?: Own) {
  const engine = scripted(ctx, own);
  return { ...engine, async wake(id: string, text: string) { appendFileSync(join(ctx.dir, "woken.jsonl"), `${JSON.stringify({ id, text })}\n`); return engine.wake(id, text); } };
}
