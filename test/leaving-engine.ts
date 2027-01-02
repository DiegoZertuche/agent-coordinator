// Scripted agents for a question that gets old. The coordinator plans one file and asks something beside it, and an engineer adds the file. The team can't finish while the question waits, and nothing here answers it. No model.
import type { Context } from "../team/src/connectors/index.ts";
import talking from "./talking-engine.ts";

export default (ctx: Context) => talking(ctx, async ({ agent, id, run, sh }, text) => {
  if (agent === "coordinator") {
    if (/There are apples\./.test(text) && !/approved the plan/.test(text)) await run("plan -", JSON.stringify({ briefs: [{ key: "a", role: "engineer", title: "apples", done: "apples.txt is there", files: ["apples.txt"] }] }));
    else if (/approved the plan/.test(text)) await run('ask "May I delete the old pictures too? I would." --answer Yes --answer No');
    else return !/Every brief is done|the whole result/.test(text);
    return true;
  }
  if (agent.endsWith("-checker")) return true; // it has nothing to say
  if (!agent.startsWith("engineer") || !id) return false;
  await sh(text.match(/`(git switch [^`]+)`/)![1]);
  await sh("echo apples > apples.txt && git add -A && git commit -qm apples");
  await run(`done ${id} "file is there"`);
  return true;
});
