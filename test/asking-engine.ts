// agent-team's scripted agents, whose coordinator also asks the user whatever a test wants, with the command that an agent has for it. No model.
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { Context } from "../team/src/connectors/index.ts";
import scripted from "../team/test/scripted-engine.ts";

export default function asking(ctx: Context) {
  const engine = scripted(ctx);
  return { ...engine, async wake(id: string, text: string) {
    for (const [, question] of text.matchAll(/Ask me: ([^\n]+)/g)) await new Promise((done) => execFile(join(ctx.dir, "agents", "coordinator", "team"), ["ask", question], done)); // or the team goes quiet before it's asked
    return engine.wake(id, text);
  } };
}
