// Scripted agents for a goal that comes with its plan. The coordinator makes a plan from "I want <name>", "Rather <name>" and "On top of that <name>", and an engineer adds the file <name>.txt. Anything else only gets read. No model.
import type { Context } from "../team/src/connectors/index.ts";
import talking from "./talking-engine.ts";

export default (ctx: Context) => talking(ctx, async ({ agent, id, run, sh }, text) => {
  if (agent === "coordinator") {
    const [, how, name] = text.match(/(I want|Rather|On top of that) (\w+)/) ?? [];
    if (!name || !/No goal is set now|^New goal from your person/m.test(text)) return /approved the plan/.test(text) || !/Every brief is done|the whole result/.test(text);
    // Whatever a coordinator tries, it can't set a goal by itself.
    await run(`goal "${name}"`).then(() => { throw new Error("it could set a goal"); }, () => {});
    await run("plan --begin");
    await run("plan -", JSON.stringify({ goal: `There is a file ${name}.`, ...(how === "On top of that" && { builds_on_last: true }), briefs: [{ key: name, role: "engineer", title: name, done: `${name}.txt is there`, files: [`${name}.txt`] }] }));
    return true;
  }
  if (agent.endsWith("-checker")) return true; // it has nothing to say
  if (!agent.startsWith("engineer") || !id) return false;
  const [, name] = text.match(/^\d+  working  \S+  (\w+)$/m)!;
  await sh(text.match(/`(git switch [^`]+)`/)![1]);
  await sh(`echo ${name} > ${name}.txt && git add -A && git commit -qm ${name}`);
  await run(`done ${id} "file is there"`);
  return true;
});
