// The app with a real team: what the user writes and taps gets there, and the team keeps working while the app is closed or cut off from T3.
// The team is the real program with its real board, git and hooks. Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { TeamView } from "../src/team-view.ts";
import { signInAsPerson } from "../team/test/person.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const missing = (() => { try { execFileSync("openboard", ["--version"], { stdio: "ignore" }); return false; } catch { return "openboard is not installed"; } })();
/** How long a tap waits for Undo. Far longer than a test takes, so that only `pass` makes it go by. */
const HOLD = 3_600_000;
const TEAM = join(import.meta.dirname, "../team/bin/team");

/** A repo with a team that runs, and the app next to it with nothing on its list yet. */
async function world(t: TestContext, engine: string) {
  const home = realpathSync(temp(t)), repo = join(home, "demo"), state = join(home, "state"), dir = join(home, "data");
  // Everything of its own: its folder, its T3, its home and the `t3` command.
  const env = { ...process.env, AGENT_TEAM_HOME: state, AGENT_TEAM_T3_HOME: join(home, "t3"), HOME: home, TEAM_NODE: process.execPath, TEAM_AS_PERSON: "1", PATH: `${join(home, "bin")}:${process.env.PATH}` };
  mkdirSync(repo);
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin/t3"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" });
  const run = (...args: string[]) => new Promise<string>((done, failed) => execFile(TEAM, args, { cwd: repo, env, encoding: "utf8" }, (error, out, err) => (error ? failed(new Error(err || out || error.message)) : done(out.trim()))).stdin!.end());
  const status = async () => JSON.parse(await run("status", "--json"));

  const store = new Store(dir), standin = new Standin();
  store.addProject(standin.add("mine", new Thread().ask("One").says("First.").end()));
  let app: Awaited<ReturnType<typeof begin>> | null = null;
  async function begin() {
    const app = parts({ store, connect: standin.connect, port: 0, dir, homes: join(home, "homes"), user: home, coord: "coord", teamHome: state, agentSession: false, teamEvery: 50, every: 20, talkEvery: 20, hold: HOLD, noteWait: 3_600_000, delay: () => new Promise((resolve) => setTimeout(resolve, 20)) });
    await app.web.listen();
    app.start();
    const leave = app.teams.watch(), view = new TeamView(() => "env");
    return { ...app, base: `http://127.0.0.1:${new URL(app.web.signInLink()).port}`, shown: () => view.of(store.teams()[0], app.teams.of(store.teams()[0].id)), async close() { leave(); await app.stop(); } };
  }
  const open = async () => (app = await begin()), close = async () => { await app?.close(); app = null; };
  t.after(async () => {
    await run("down").catch(() => {});
    await close();
    store.close();
  });

  git("init", "-qb", "main");
  writeFileSync(join(repo, "README.md"), "demo\n");
  git("add", ".");
  git("commit", "-qm", "start");
  await run("init", "--protect", "tests/**", "--check", '[ -z "$TEAM_KEY$TEAM_DIR" ] && ! grep -n BROKEN *.txt'); // the scripted agents count on this check
  const file = join(repo, ".team/config.json"), config = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...config, engine: { use: join(import.meta.dirname, engine) }, tick_ms: 100, alerts: false }));
  git("add", "-A");
  git("commit", "-qm", "team");
  assert.match(await run("up"), /^running$/m);

  const first = await open(), found = await first.teams.find(repo);
  assert.ok("place" in found);
  const { id } = store.addTeam({ name: "Demo", repo: found.repo, place: found.place });
  await until("the page shows the team", () => first.shown().state === "No goal yet");
  /** The time for Undo goes by, for every tap until now. */
  const pass = () => store.pages.run("UPDATE teamTaps SET due = due - ?", HOLD);
  return { first, open, close, pass, standin, run, status, git, repo, id, kept: join(state, "projects", found.place) };
}

test("a real team goes on while the app is closed or cut off from T3", { skip: missing, timeout: 300_000 }, async (t) => {
  const { first, open, close, standin, run, status, git, repo } = await world(t, "../team/test/scripted-engine.ts");
  let app = first;
  await run("goal", "add two files");
  await until("and its plan", () => app.shown().asks[0]?.kind === "plan");
  const [ask] = app.shown().asks;
  assert.equal(app.shown().goal, "add two files");
  assert.ok(ask.plan!.briefs.length >= 2 && ask.plan!.briefs.every((brief) => brief.title && brief.line));

  // T3 is gone for the app. What a team does shows all the same, and the app says nothing to it.
  standin.problem = new Error("cut");
  standin.drop();
  await until("the app has lost T3", () => app.link.status !== "connected");
  await run("pause");
  await until("it's paused on the page too", () => app.shown().line.startsWith("Paused."));
  await run("resume");
  await until("and goes on", () => !app.shown().line.startsWith("Paused."));

  // The app is closed, and the person says yes in the team's own board. The work is done without it.
  await close();
  const say = await signInAsPerson(await run("board")), plan = (await status()).asks[0];
  await say("approve", "team/demo", plan.thread);
  await until("the team is done", async () => (await status()).goal_state === "finished", 120_000);
  assert.match(git("log", "--format=%s", "team/result"), /\S/);

  app = await open();
  await until("the app shows what became of it", () => app.shown().state === "Goal met");
  assert.match(app.teams.of(app.shown().id).team!.reports.at(-1)!.text, /team\/result/);
  assert.deepEqual([...new Set(app.shown().briefs.map((brief) => brief.state))], ["done"]);
  assert.ok(app.shown().agents.some((agent) => agent.steps.length > 0));

  // It dies while the app is open. Then it's started again, and stopped as it should be.
  process.kill(Number(execFileSync("pgrep", ["-f", `daemon.ts ${repo}`], { encoding: "utf8" })), "SIGKILL");
  await until("the crash shows", () => app.shown().state === "Stopped by itself");
  assert.equal(app.shown().goal, "add two files");
  await run("up");
  await until("it's back", () => app.shown().state === "Goal met");
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
});

test("what the user writes reaches the agent of a real team, its answer shows, and only their tap approves a plan, once", { skip: missing, timeout: 300_000 }, async (t) => {
  const { first: app, pass, status, standin, run, repo, id, kept } = await world(t, "talking-engine.ts");
  const signin = await fetch(`${app.base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token }, post = async (action: string, body: object) => (await fetch(`${app.base}/api/teams/${id}/${action}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  const say = (key: string, text: string, about: string | null = null, agent = "coordinator") => post("say", { id: `a-message-${key}`, agent, text, about });
  const woken = (): { id: string; text: string }[] => (existsSync(join(kept, "woken.jsonl")) ? readFileSync(join(kept, "woken.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const got = (text: string) => woken().filter((one) => one.text.includes(text)), shows = (agent: string) => app.talks.of(id, agent)!.items.map((item) => `${item.who}: ${item.text}${item.waiting ? " (unread)" : ""}`);
  const planned = () => app.shown().asks.find((ask) => ask.kind === "plan")?.id, plan = async () => { await until("a plan", planned); return planned()!; };

  // The agents' sessions are threads in the stand-in, where each answers what it was woken with.
  standin.folders = [{ id: "t3-demo", workspaceRoot: repo }];
  const thread = Object.assign(new Thread(), { projectId: "t3-demo" });
  standin.threads.set("coordinator", thread);
  const answers = (text: string, answer: string) => { thread.now = Date.now(); thread.ask(got(text)[0].text, { from: "note" }).says(answer).end(); standin.push("coordinator"); };

  assert.equal(await say("goal", "add two files", `goal:${app.shown().goalId}`), 204);
  const one = await plan();
  assert.equal((await status()).goal, "add two files");

  // A message: once, also when it's sent again, in the session of the agent it's for, and with its answer in the app.
  assert.deepEqual([await say("how", "ok, how long will it take?"), await say("how", "ok, how long will it take?")], [204, 204]);
  await until("the coordinator has it", () => got("how long will it take?").length > 0);
  assert.deepEqual(got("how long will it take?").map((one) => one.id), ["coordinator"]);
  answers("how long will it take?", "An hour.");
  await until("its answer shows", () => shows("coordinator").slice(-2).join() === "me: ok, how long will it take?,them: An hour.");

  // Words don't approve, not even "ok" as a change. That takes the plan back, and its button counts for nothing any more.
  assert.equal(planned(), one);
  assert.equal(await say("ok", "ok", one), 204);
  await until("the plan is gone", () => !planned());
  assert.equal((await status()).tasks.length, 0);
  assert.equal(await post("answer", { card: one, pick: 0 }), 410);
  // Its script does nothing about that. So the team wakes it once more and then asks the user, and from then on nobody is in the middle of anything.
  await until("the team has gone quiet", () => app.shown().asks.some((ask) => ask.q.startsWith("The team has gone quiet")));
  assert.equal(await say("again", "Then add two files, as before."), 204);

  // The tap: two of them are one, and the work begins.
  const two = await plan();
  assert.notEqual(two, one);
  assert.deepEqual([await post("answer", { card: two, pick: 0 }), await post("answer", { card: two, pick: 0 })], [204, 204]);
  assert.equal((await status()).tasks.length, 0, "it waits for Undo");
  pass();
  await until("the work begins", async () => (await status()).tasks.length > 0);
  await until("the coordinator knows", () => got("approved the plan").length > 0);
  await pause(1000);
  assert.equal(got("approved the plan").length, 1);
  assert.equal(await post("answer", { card: two, pick: 0 }), 204, "the same tap again changes nothing");

  // Nothing is swallowed by a team that's stopped.
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
  assert.equal(await say("late", "Are you there?"), 409);
  assert.equal(got("Are you there?").length, 0);
});
