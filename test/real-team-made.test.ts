// The app makes a real team, stops it in the middle of its work, starts it, and it finishes. agent-team's own programs do it, with its real board, git and hooks.
// Only the agents are scripted, so no model is asked, and T3 is the stand-in.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { acts, type Acted } from "../src/teams.ts";
import { TeamView } from "../src/team-view.ts";
import { Store as Keeps } from "../team/src/core/store.ts";
import { whatFailed } from "../team/test/heard.ts";
import { needs } from "../team/test/on-a-mac.ts";
import { pidsOf } from "../team/test/pids.ts";
import { program } from "../team/test/program.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { stepsOf, WHOLE } from "./real-team-world.ts";
import { pause, until, untilSteps } from "./until.ts";

const missing = needs((() => { try { execFileSync("openboard", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })(), "openboard");
const LONG = 180_000;
/** The scripted agents. A real one finishes its turn also while the team is stopped, but theirs ends in the middle with the team's program and never goes on. So while there's a file `hold`, whoever does a task
 *  is only busy with it, and begins once that's gone. A turn that was cut counts as over. */
const engine = (agents: string) => `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import talking from ${JSON.stringify(join(import.meta.dirname, agents))};
export default (ctx) => {
  const engine = talking(ctx), file = join(ctx.dir, "held.json"), held = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, here = new Set();
  const holds = () => existsSync(join(process.env.HOME, "hold")), save = () => writeFileSync(file, JSON.stringify(held));
  const wake = (id, text) => { here.add(id); return engine.wake(id, text); };
  return { ...engine,
    async wake(id, text) {
      if (id === "coordinator" || id.endsWith("-checker") || !holds()) return wake(id, text);
      held[id] = text;
      save();
    },
    async status(id) {
      const now = await engine.status(id), text = held[id];
      if (text === undefined) return now.state === "busy" && !here.has(id) ? { ...now, state: "idle" } : now;
      if (holds()) return { ...now, state: "busy" };
      delete held[id];
      save();
      await wake(id, text);
      return engine.status(id);
    } };
};`;

/** The app as it is, with a home folder of its own. The tests act as the person on made-up data, in the way agent-team has for that. */
async function world(t: TestContext, agents = "talking-engine.ts") {
  const home = realpathSync(temp(t)), state = join(home, "state"), t3 = join(home, "t3");
  mkdirSync(join(home, "bin"));
  mkdirSync(join(t3, "userdata"), { recursive: true });
  program(join(home, "bin/t3"), "#!/bin/sh\n");
  writeFileSync(join(home, "engine.mjs"), engine(agents));
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  const before = { ...process.env };
  Object.assign(process.env, { HOME: home, TEAM_AS_PERSON: "1", TEAM_NODE: process.execPath, PATH: `${join(home, "bin")}:${process.env.PATH}` });
  const homes = { home: state, t3Home: t3 }, git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  /** As the app does it, but the team that was just set up gets scripted agents. */
  const act = async (what: Parameters<typeof acts>[0]) => {
    const done = await acts(what, homes);
    if (what.do !== "setup" || done.no) return done;
    const { repo } = done as Acted, file = join(repo!, ".team/config.json"), config = JSON.parse(readFileSync(file, "utf8"));
    if (added.length) return done;
    added.push(git(repo!, "show", "--name-only", "--format=%an: %s", "HEAD"));
    writeFileSync(file, JSON.stringify({ ...config, check: '[ -z "$TEAM_KEY$TEAM_DIR" ] && ! grep -n BROKEN *.txt', engine: { use: join(home, "engine.mjs") }, tick_ms: 100, alerts: false }));
    git(repo!, "commit", "-qm", "scripted agents", "--", ".team/config.json");
    return done;
  };
  const added: string[] = [], dir = join(home, "data"), store = new Store(dir), standin = new Standin();
  const begin = async () => {
    const app = parts({ store, connect: standin.connect, port: 0, dir, homes: join(home, "homes"), user: home, coord: "coord", teamHome: state, t3Home: t3, act, agentSession: false, teamEvery: 50, every: 20, talkEvery: 20, hold: 300, noteWait: 3_600_000, delay: () => pause(20) });
    await app.web.listen();
    app.start();
    const leave = app.teams.watch(), view = new TeamView(() => "env"), base = `http://127.0.0.1:${new URL(app.web.signInLink()).port}`;
    const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) }), headers = { "x-page-token": (await signin.json() as { token: string }).token };
    const post = async (path: string, body: object = {}) => { const response = await fetch(`${base}/api/${path}`, { method: "POST", headers, body: JSON.stringify(body) }); return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) as any }; };
    return { ...app, post, shown: () => view.of(store.teams()[0], app.teams.of(store.teams()[0].id), undefined, app.teamCare.of(store.teams()[0].id)), async close() { leave(); await app.stop(); } };
  };
  let app = await begin();
  t.after(async () => {
    whatFailed(t, home);
    if (store.teams().length) { app.teamCare.turn(store.teams()[0].id, "down", app.shown().self); await until("nothing of the team runs", async () => (await daemons(store.teams()[0].repo)).length === 0).catch(() => {}); }
    await app.close();
    store.close();
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  const kept = () => join(state, "projects", store.teams()[0].place);
  return { home, store, standin, added, git, get app() { return app; }, again: async () => { await app.close(); app = await begin(); return app; },
    /** What the team has written down, read while nobody else writes. */
    keeps: <T>(read: (s: Keeps) => T): T => { const s = new Keeps(join(kept(), "team.db"), true); try { return read(s); } finally { s.close(); } },
    woken: (): { id: string; text: string }[] => (existsSync(join(kept(), "woken.jsonl")) ? readFileSync(join(kept(), "woken.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []) };
}
const daemons = (repo: string) => pidsOf(`daemon.ts ${repo}`);

describe("a team made, stopped and started by the app", { skip: missing }, () => {
  for (const kind of ["new", "existing"] as const) test(`in a folder that is ${kind}: what waits and what was done is all there after a stop`, { timeout: WHOLE }, async (t) => {
    const w = await world(t), { home, store, git } = w, folder = join(home, "Projects", "demo");
    if (kind === "existing") {
      mkdirSync(folder, { recursive: true });
      git(folder, "init", "-q");
      writeFileSync(join(folder, "README.md"), "demo\n");
      git(folder, "add", ".");
      git(folder, "commit", "-qm", "start");
      writeFileSync(join(folder, "mine.md"), "Not committed.\n");
    }
    // The form: a look, and then the tap, twice.
    let app = w.app;
    const looked = (await app.post("new/look", { folder })).body, id = crypto.randomUUID(), form = { id, name: "Demo", goal: "add two files", folder, mark: looked.mark };
    assert.equal(looked.no, null);
    assert.equal(existsSync(join(folder, ".team")), false, "a look changes nothing");
    const [one, two] = await Promise.all([app.post("new/team", form), app.post("new/team", form)]);
    assert.deepEqual([one.status, two.status], [204, 204]);
    await until("the team has its goal and makes a plan", () => store.teams().length === 1 && store.teamSetups().length === 0 && app.shown().asks[0]?.kind === "plan", LONG);
    assert.deepEqual(w.added, ["t: Set up the agent team\n\n.claude/settings.json\n.team/config.json"]);
    assert.equal(git(folder, "status", "--porcelain"), kind === "existing" ? "?? mine.md" : "");
    assert.equal(git(folder, "remote"), "");
    const { repo } = store.teams()[0], path = `teams/${id}`, stop = async () => {
      assert.equal((await app.post(`${path}/stop`, { of: app.shown().self })).status, 204);
      await until("it's stopped", () => app.shown().power.is === "stopped");
      await until("nothing of it runs", async () => (await daemons(repo)).length === 0);
    }, start = async () => {
      await Promise.all([app.post(`${path}/start`, { of: app.shown().self }), app.post(`${path}/start`, { of: app.shown().self })]);
      try { await until("it runs", () => app.shown().power.is === "up", LONG); }
      catch (error) { throw new Error(`${(error as Error).message}. ${JSON.stringify(app.shown().power)}, ${app.teams.of(id).run}, programs: ${await daemons(repo)}`); }
      assert.equal((await daemons(repo)).length, 1);
    };
    assert.equal(w.keeps((s) => s.all("select 1 from log where kind='goal'").length), 1);

    // A plan that waits is still there, and a stopped team takes no yes to it.
    const [plan] = app.shown().asks, yes = () => app.post(`${path}/answer`, { card: plan.id, pick: 0 });
    await stop();
    assert.equal((await yes()).status, 409);
    await start();
    // Archived, it's stopped first. Back on the list it's as it was, and starts only with a tap.
    assert.equal((await app.post(`${path}/archive`, { of: app.shown().self })).status, 204);
    await until("it's archived", () => store.isArchived(id));
    await until("nothing of it runs", async () => (await daemons(repo)).length === 0);
    assert.equal((await app.post(`${path}/start`, { of: app.shown().self })).status, 410);
    assert.equal((await app.post(`${path}/back`, {})).status, 204);
    await until("the app knows that it's stopped", () => app.shown().power.is === "stopped");
    assert.deepEqual([store.isArchived(id), app.shown().power, (await daemons(repo)).length], [false, { is: "stopped", sure: true, paused: false, problem: null }, 0]);
    await start();
    assert.deepEqual([app.shown().asks[0].id, w.keeps((s) => s.tasks().length)], [plan.id, 0]);
    writeFileSync(join(home, "hold"), "");
    assert.equal((await yes()).status, 204);
    await until("the work begins, and the coordinator has said what else there is to do", () => app.shown().briefs.length === 4 && app.shown().briefs.some((brief) => brief.state === "working"), LONG);

    // In the middle of work, with a message on its way. The app is closed and opened again while the team is stopped.
    assert.equal((await app.post(`${path}/say`, { id: "a-message-in-between", agent: "coordinator", text: "Keep both names short.", about: null })).status, 204);
    await stop();
    const was = w.keeps((s) => ({ tasks: s.tasks(), wakes: s.all("select id, delivered from wakes"), agents: s.agents().length, log: s.all("select id from log").length })), heard = w.woken().length;
    assert.ok(was.tasks.some((task: any) => task.state !== "done"), "it isn't finished yet");
    app = await w.again();
    await until("the app sees it", () => app.shown().state === "Stopped");
    await pause(1000);
    assert.deepEqual([w.woken().length, w.keeps((s) => s.all("select id from log").length)], [heard, was.log], "nothing moves while it's stopped");
    rmSync(join(home, "hold"));
    await start();
    await untilSteps("it finishes", () => app.shown().state === "Goal met", () => stepsOf(join(home, "state/projects", store.teams()[0].place)));

    const after = w.keeps((s) => ({ tasks: s.tasks(), goals: s.all("select 1 from log where kind='goal'").length, approved: s.all("select 1 from log where kind='plan.approved'").length, waits: s.all("select 1 from wakes where delivered is null").length }));
    for (const task of was.tasks) assert.equal(after.tasks.filter((one: any) => one.title === task.title).length, 1, `“${task.title}” is there once`);
    assert.ok(after.tasks.every((task: any) => task.state === "done"));
    assert.deepEqual([after.goals, after.approved], [1, 1]);
    assert.equal(w.woken().filter(({ text }) => text.includes("Keep both names short.")).length, 1, "the message came once");
    assert.deepEqual(["one.txt", "two.txt"].map((file) => git(folder, "show", `team/result:${file}`)), ["one", "two"]);
    assert.equal(git(folder, "status", "--porcelain"), kind === "existing" ? "?? mine.md" : "");
  });

  test("without a goal it starts and nobody works, until the user writes what they want and taps Start", { timeout: WHOLE }, async (t) => {
    const w = await world(t, "wishing-engine.ts"), { home, store, git } = w, folder = join(home, "Projects", "demo"), id = crypto.randomUUID();
    const { mark } = (await w.app.post("new/look", { folder })).body;
    assert.equal((await w.app.post("new/team", { id, name: "Demo", goal: " ", folder, mark })).status, 204);
    // The app is closed and opened again while the team's program starts.
    await until("its program starts", () => store.teamSetups()[0]?.step === "coordinator");
    const app = await w.again();
    await until("it's made", () => store.teams().length === 1 && store.teamSetups().length === 0, LONG);
    await until("it runs and waits for the user", () => app.shown().power.is === "up" && app.shown().state === "No goal yet", LONG);
    const quiet = () => w.keeps((s) => ({ goal: s.get("goal") ?? null, goals: s.all("select 1 from log where kind='goal'").length, sessions: s.agents().filter((agent) => agent.session).length, wakes: s.all("select 1 from wakes").length, tasks: s.tasks().length, asks: s.all("select 1 from asks").length }));
    await pause(2000); // the team's program looks around every 100 ms, and there's nothing for anyone to do
    assert.deepEqual([w.woken(), quiet()], [[], { goal: null, goals: 0, sessions: 0, wakes: 0, tasks: 0, asks: 0 }]);
    assert.deepEqual([(await daemons(store.teams()[0].repo)).length, w.added.length, app.shown().asks], [1, 1, []]);
    assert.equal(app.shown().line, "The team has no goal yet. Write what you want, and you get a plan.");

    // What the user writes brings one card with the goal and the plan. Only a tap on it sets the goal.
    const path = `teams/${id}`;
    assert.equal((await app.post(`${path}/say`, { id: "the-first-words", agent: "coordinator", text: "I want apples", about: null })).status, 204);
    const lines = new Set<string>();
    await until("the card", () => { lines.add(app.shown().line); return app.shown().asks[0]?.kind === "plan"; }, LONG);
    assert.equal([...lines].some((line) => line.includes("no goal yet")), false, `once the user has written, it isn't asked for any more: ${[...lines].join(" | ")}`);
    const { asks } = app.shown();
    assert.deepEqual([asks.length, asks[0].plan!.goal, quiet().goals, quiet().tasks], [1, "There is a file apples.", 0, 0]);
    assert.equal((await app.post(`${path}/answer`, { card: asks[0].id, pick: 0, says: asks[0].says })).status, 204);
    await untilSteps("it finishes", () => app.shown().state === "Goal met", () => stepsOf(join(home, "state/projects", store.teams()[0].place)));
    assert.deepEqual([quiet().goal, quiet().goals, git(folder, "show", "team/result:apples.txt")], ["There is a file apples.", 1, "apples"]);
  });
});
