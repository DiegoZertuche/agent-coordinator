import type { Actor, Team } from "./team.ts";
import { Refused, STAMP } from "./team.ts";

type Args = Record<string, any>;
const id = (a: Args): number => {
  const n = Number(a.id);
  if (!Number.isInteger(n) || n < 1) throw new Refused("which task? Give its number");
  return n;
};
const text = (a: Args) => String(a.text ?? "");

/** These give work to someone else, so the person's latest word has to be heard first. */
const HANDS_IN = ["done", "pass", "fail", "brief", "edit", "plan", "report"];
/** A checker reads along and advises. It does no work and stops nobody. */
const CHECKER = ["whoami", "status", "tasks", "show", "log", "read", "search", "memory", "roles", "models", "branches", "note"];

/** What a call from the person can say here besides its text, so that another program knows it before it sends one. An earlier version of this program ignores what it does not know, and could take the word "ok" for a yes.
 *  once: its ID. of: which team it is for. at: when the question it answers was asked. yes: whether it approves. after: the goal it comes after. reads: whether the person sees the agent's session.
 *  board: the call `write`, with which it writes on the board as the person, which approves and answers nothing.
 *  goal: that a plan can bring its goal along, and that a yes to it can say in `start` what the person read about where its work begins.
 *  down: that `down` goes by its ID and by which team it is for too, and ends what is under way first. told: the call `told`, with which that program says that it tells the person what the team has for them. */
export const TAKES = ["once", "of", "at", "yes", "after", "reads", "down", "told", "board", "goal"];

/** The whole vocabulary of the `team` command. If it is not here, nobody can do it. A call from the person can have an ID in `once`, and then counts once. */
export async function command(team: Team, by: Actor, cmd: string, a: Args = {}): Promise<string> {
  if (by.role === "person") team.isMe(a.of);
  const go = () => (by.role === "person" && typeof a.once === "string" && a.once ? team.once(a.once, () => run(team, by, cmd, a)) : run(team, by, cmd, a));
  return by.role === "person" && !CHECKER.includes(cmd) ? team.spoke(typeof a.once === "string" || a.of !== undefined, go) : go();
}
async function run(team: Team, by: Actor, cmd: string, a: Args): Promise<string> {
  // Only the runner may use its stamp. In anything an agent writes, it is changed on the way in.
  if (by.role !== "person") a = JSON.parse(JSON.stringify(a).replaceAll(STAMP, "(team runner)"));
  if (by.role === "checker" && !CHECKER.includes(cmd)) throw new Refused("a checker only reads and sends notes, with `team note`");
  const advice = ["done", "report"].includes(cmd) && a.ran?.ok !== false && by.role !== "person" ? await team.lastLook(by, text(a), cmd === "done" ? id(a) : undefined) : ""; // work that fails the check comes back anyway
  const note = [HANDS_IN.includes(cmd) && team.first(by), advice].filter(Boolean).join("\n\n");
  if (note) throw new Refused(`not yet. This came in while you were working:\n\n${note}\n\nTake that into account, then send this again.`);
  const oneStep = (f: () => string) => team.oneStep(f), reads = a.reads === true;
  switch (cmd) {
    case "whoami": return `${by.name} (${by.role})`;
    case "status": return a.json ? JSON.stringify(team.state(), null, 2) : status(team);
    case "tasks": return team.store.tasks().map((t) => `${team.describe(t)}${t.files.length && !["done", "canceled"].includes(t.state) ? `  (${t.files.join(", ")})${t.target && ` into ${t.target}`}` : ""}`).join("\n") || "no tasks yet";
    case "show": return team.show(id(a));
    case "log": return team.store.all("select * from (select * from log order by id desc limit ?) order by id", Number(a.limit) || 40)
      .map((l) => `${new Date(l.at).toISOString().slice(11, 19)} ${l.actor} ${l.kind} ${l.data.slice(0, 240)}`).join("\n") || "nothing has happened yet";

    case "brief": {
      const t = team.oneStep(() => team.brief(by, a as any));
      return `asked as ${team.describe(t)}\nYou are woken with the result. If you need it before you can go on, end your turn.`;
    }
    case "edit": return oneStep(() => team.edit(by, id(a), a, reads));
    case "note": return team.note(by, text(a));
    case "check": return team.before(by, a.id === undefined ? undefined : id(a));
    case "branch": return oneStep(() => team.move(by, id(a), String(a.name ?? ""), reads));
    case "pr": return team.pr(by, String(a.name ?? ""), String(a.title ?? ""), a.url);
    case "branches": return team.branches();
    case "files": return oneStep(() => team.files(by, id(a), a.files ?? []));
    case "done": return team.done(by, id(a), text(a), a.ran, !!a.verify);
    case "memory":
      if (a.save && by.role !== "coordinator") throw new Refused("only the coordinator reports the result, and the notes go with it");
      return a.save ? team.memoryToSave() : team.memory();
    case "role": return team.role(by, String(a.name ?? ""), text(a));
    case "roles": return team.roles(a.name);
    case "model": return team.model(by, String(a.name ?? ""), String(a.model ?? ""), a.effort === undefined ? undefined : String(a.effort));
    case "models": return team.whichModels();
    case "remember": return oneStep(() => team.remember(by, text(a)));
    case "forget": return oneStep(() => team.forget(by, id(a), text(a)));
    case "pass": return team.pass(by, id(a), text(a));
    case "fail": return team.fail(by, id(a), text(a));
    case "block": return team.block(by, id(a), text(a));
    case "wait": return oneStep(() => team.wait(by, Number(a.minutes), text(a)));
    case "unblock": return oneStep(() => team.unblock(by, id(a), text(a)));
    case "cancel": return oneStep(() => team.cancel(by, id(a), text(a)));

    case "post": return team.post(by, text(a), a.thread);
    case "write": return team.write(by, text(a), typeof a.thread === "string" && a.thread ? a.thread : undefined);
    case "read": return team.read(by, a.thread);
    case "search": return team.search(by, text(a));
    case "ask": return team.ask(by, text(a), a.answers);
    case "plan": {
      if (a.begin === true) return team.plans(by);
      let p; try { p = JSON.parse(text(a)); } catch (e) { throw new Refused(`the plan is not valid JSON: ${(e as Error).message}`); }
      return team.plan(by, p);
    }
    case "report": return team.report(by, text(a), a.ran);

    case "goal": return oneStep(() => team.setGoal(by, text(a), a.after, reads));
    case "approve": return team.approve(by);
    case "answer": return team.answer(by, Number(a.id), text(a), typeof a.yes === "boolean" ? a.yes : undefined, a.at, reads, a.start);
    case "tell": return team.tell(by, String(a.agent), text(a), reads);
    case "told": return team.told(by, a);
    case "pause": return oneStep(() => team.pause(by));
    case "resume": return oneStep(() => team.resume(by));
    case "adopt": return oneStep(() => team.adopt(by, String(a.agent), String(a.session ?? "")));
    case "retry": return oneStep(() => team.retry(by, String(a.agent)));
    default: throw new Refused(`there is no command "${cmd}"`);
  }
}

function status(team: Team): string {
  const s = team.state();
  return [
    `goal (${s.goal_state}${s.paused ? ", paused" : ""}): ${s.goal ?? "none yet"}`, "",
    ...s.agents.map((a) => `${a.name}  ${a.role}  ${a.state}${a.activity ? `, ${a.activity}` : ""}${a.on ? `  ${a.on}` : ""}`), "",
    ...(s.tasks.length ? team.store.tasks().map((t) => team.describe(t)) : ["no tasks yet"]),
    ...(s.problems.length ? ["", "problems:", ...s.problems.map((p) => `  ${p}`)] : []),
    ...(s.asks.length ? ["", "waiting for you:", ...s.asks.map((q) => `  [${q.id}] ${q.from}: ${q.text}`)] : []),
  ].join("\n");
}
