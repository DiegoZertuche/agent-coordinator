import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../src/client.ts";
import { TAKES } from "../src/core/commands.ts";
import { Store } from "../src/core/store.ts";
import { git, project } from "../src/project.ts";
import { alive, isStarting, isOn, runs, stateOf } from "../src/runs.ts";
import { end } from "../src/start.ts";
import { e1, lead, running, team, wakes, you } from "./helpers.ts";

const B = (title: string, more: object = {}) => ({ to: "engineer", title, done: "it works", files: [`${title}.ts`], ...more });
const HOUR = 3600_000;

// ---- the runner ----

test("a team that stops ends what it is in the middle of, and starts nothing new", async () => {
  const x = await team(); x.t.setGoal(you, "ship it");
  let go = () => {}; const slow = new Promise<void>((ok) => (go = ok)), start = x.engine.start.bind(x.engine); let begun = 0;
  x.engine.start = async (a) => { begun++; await slow; return start(a); };
  const tick = x.runner.tick(); while (!begun) await new Promise((r) => setImmediate(r));
  let over = false; const rest = x.runner.rest().then(() => (over = true)); await new Promise((r) => setImmediate(r)); assert.equal(over, false, "it waits for the session that is being made");
  go(); await rest; await tick;
  assert.equal(begun, 1); assert.deepEqual(x.store.agents().filter((a) => a.session).map((a) => a.name), ["coordinator"]); // it is written down, so nobody makes a second one
  await x.runner.tick(); assert.equal(begun, 1);
});
test("a message that is on its way when the team stops is written down as delivered, and the others wait", async () => {
  const x = await running(); x.t.tell(you, "engineer-1", "one"); x.t.tell(you, "engineer-2", "two");
  let go = () => {}, sent = 0; const slow = new Promise<void>((ok) => (go = ok)), wake = x.engine.wake.bind(x.engine), all: string[] = [];
  x.engine.wake = async (id, text) => { sent++; all.push(text); if (text.includes("one")) await slow; return wake(id, text); };
  const status = x.engine.status.bind(x.engine); x.engine.status = async (id) => { if (x.engine.sessions.get(id)!.agent === "engineer-2") await slow; return status(id); };
  void x.runner.tick(); while (!sent) await new Promise((r) => setImmediate(r));
  const rest = x.runner.rest(); go(); await rest;
  assert.equal(sent, 1); assert.deepEqual(wakes(x, "engineer-1"), []); assert.match(wakes(x, "engineer-2").join(), /two/);
});
/** Lets the first call of that name begin and not end, until `go`. */
function holds<T extends object>(o: T, name: keyof T) { let go = () => {}, begun = 0; const slow = new Promise<void>((ok) => (go = ok)), was = (o[name] as Function).bind(o); o[name] = (async (...a: unknown[]) => { begun++; await slow; return was(...a); }) as T[keyof T]; return { go: () => go(), begun: async () => { while (!begun) await new Promise((r) => setImmediate(r)); } }; }
test("a team that is told to stop while it reads the board gives out no work after that", async () => {
  const x = await running(); x.t.brief(lead, B("one")); const board = holds(x.board, "since"), tick = x.runner.tick(); await board.begun(); const rest = x.runner.rest(); board.go(); await rest; await tick;
  assert.deepEqual(x.store.tasks().map((k) => [k.state, k.holder]), [["ready", null]]);
});
test("a team that is told to stop while an agent gets its login begins no session for it", async () => {
  const x = await team(); x.t.setGoal(you, "ship it"); let begun = 0; const start = x.engine.start.bind(x.engine); x.engine.start = async (a) => { begun++; return start(a); };
  const board = holds(x.board, "setup"), tick = x.runner.tick(); await board.begun(); const rest = x.runner.rest(); board.go(); await rest; await tick; assert.equal(begun, 0);
});
test("nobody is woken once the team was told to stop", async () => {
  const x = await running(), n = x.engine.of("engineer-1").inbox.length; x.t.tell(you, "engineer-1", "one"); await x.runner.rest();
  await (x.runner as unknown as { deliver(a: unknown): Promise<void> }).deliver(x.store.agent("engineer-1")); assert.equal(x.engine.of("engineer-1").inbox.length, n); assert.match(wakes(x, "engineer-1").join(), /one/); // it waits for the next start
});
test("work that is being handed in when the team stops goes in, and does not wait for a checker any more", async () => {
  const x = await running({ seconds_for_checker: 60 }, ["engineer-1"]); x.t.brief(lead, B("one")); await x.runner.tick();
  x.t.addAgent("engineer-1-checker", "checker", "engineer-1"); x.store.run("update agents set state='active', session='c' where name='engineer-1-checker'");
  const look = x.t.lastLook(e1, "all good", 1); await x.runner.rest();
  assert.equal(await look, ""); assert.equal(x.store.get("look:engineer-1"), null);
});
test("an agent whose session began while the team stopped gets a new one, because nobody heard whether its hooks ran", async () => {
  const x = await team({}, ["engineer-1"]); x.engine.workdir = (a) => `/w/${a}`; x.engine.tidies = true; x.t.goesOn(); x.t.setGoal(you, "ship it");
  await x.runner.tick(); x.t.goesOn(); await x.runner.tick(); // the team was off when their hooks ran
  assert.deepEqual([x.store.agent("engineer-1")!.state, x.t.openAsks()], ["new", []], "nobody has to do anything about that"); assert.ok(x.engine.tidied.includes("engineer-1 over"));
  const old = x.engine.of("engineer-1"); await x.runner.tick(); assert.notEqual(x.engine.of("engineer-1"), old);
  await x.runner.tick(); assert.equal(x.store.agent("engineer-1")!.state, "unguarded", "the new one has to prove itself as always"); assert.match(x.t.openAsks()[0].text, /I did not start/);
});
test("a stop and a start after it are written down as the person's, and the first start is not", async () => {
  const x = await running(), kinds = () => x.store.all("select kind from log where actor='you' and kind in ('up','down')").map((l) => l.kind);
  x.t.goesOn(); assert.deepEqual(kinds(), []); x.store.log("you", "down"); x.t.goesOn(); assert.deepEqual(kinds(), ["down", "up"]);
});
test("the time a team is stopped does not count for the hours of its goal", async () => {
  const x = await running({ hours_per_goal: 2 }), now = Date.now(), at = (h: number) => now + h * HOUR;
  x.store.set("started", String(now)); x.t.breathe(at(1)); x.t.goesOn(at(50));
  assert.equal(Number(x.store.get("started")), at(49)); // one hour is used, as before
  x.t.goesOn(at(51)); assert.equal(Number(x.store.get("started")), at(50));
  const y = await running(); const was = y.store.get("started"); y.t.goesOn(Date.now() + HOUR); assert.equal(y.store.get("started"), was, "nobody knows how long it was off");
  y.t.breathe(5); y.store.set("started", String(now)); y.t.goesOn(now + HOUR); assert.equal(Number(y.store.get("started")), now + HOUR, "a goal is never older than it was");
});

// ---- the program itself, with a board and agents that only record ----

/** A repo with a team whose board and agents are stand-ins, and its own home for teams. */
function place(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-stop-"))), repo = join(home, "demo"), state = join(home, "state"); mkdirSync(repo);
  const fake = (kind: string, name: string, more = "") => { const use = join(home, `${kind}.ts`); writeFileSync(use, `import { ${name} } from ${JSON.stringify(join(import.meta.dirname, `../src/connectors/${kind}/fake.ts`))};\n${more}export default () => ${more ? "made" : `new ${name}()`};\n`); return { use }; };
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n"); mkdirSync(join(repo, ".team"));
  const { AGENT_TEAM_HOME: _h, TEAM_KEY: _k, TEAM_DIR: _d, CLAUDECODE: _c, TEAM_AS_PERSON: _p, ...rest } = process.env;
  const env: NodeJS.ProcessEnv = { ...rest, HOME: home, AGENT_TEAM_HOME: state, TEAM_NODE: process.execPath };
  const engine = `import { existsSync, writeFileSync } from "node:fs";\nconst made = new FakeEngine(); const wake = made.wake.bind(made); made.wake = async (id, text) => { if (process.env.SLOW) { writeFileSync(process.env.SLOW, ""); while (!existsSync(process.env.SLOW + "-go")) await new Promise((r) => setTimeout(r, 20)); } return wake(id, text); };\n`;
  writeFileSync(join(repo, ".team/config.json"), JSON.stringify({ messages: fake("messages", "FakeMessages"), engine: fake("engine", "FakeEngine", engine), alerts: false, tick_ms: 50 }));
  const command = (more: object, ...a: string[]) => new Promise<string>((ok, bad) => execFile(join(import.meta.dirname, "../bin/team"), a, { cwd: repo, env: { ...env, ...more }, encoding: "utf8" }, (e, o, r) => (e ? bad(new Error(r || o)) : ok(o.trim()))).stdin!.end());
  process.env.AGENT_TEAM_HOME = state; git(repo, "init", "-q"); const { dir } = project(repo); delete process.env.AGENT_TEAM_HOME;
  const pids = () => new Promise<string[]>((ok) => execFile("pgrep", ["-f", `daemon.ts ${repo}`], (_e, o) => ok(o.trim().split("\n").filter(Boolean))));
  const until = async (what: string, f: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await f()) return; throw new Error(`gave up waiting: ${what}`); };
  t.after(async () => { for (const pid of await pids()) process.kill(Number(pid), "SIGKILL"); rmSync(home, { recursive: true, force: true }); });
  return { home, repo, dir, env, command, team: (...a: string[]) => command({}, ...a), pids, until, kept: () => new Store(join(dir, "team.db"), true) };
}

/** Only ends a test that hangs. Four at a time, and next to other tests, one that starts teams can take a minute. */
const LONG = 240_000;
describe("stopping and starting the program itself", { concurrency: 4 }, () => {
test("two that start a team at the same time start one", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup");
  for (const said of await Promise.all([p.team("up"), p.team("up"), p.team("up")])) assert.match(said, /running/);
  await p.until("only one is left", async () => (await p.pids()).length === 1); assert.equal(await runs(p.dir), "up");
  await p.team("goal", "g"); await p.until("one coordinator", () => { const s = p.kept(); try { return s.agent("coordinator")?.session; } finally { s.close(); } });
  await p.team("down"); await p.until("it has ended", async () => (await p.pids()).length === 0); assert.equal(await runs(p.dir), "stopped");
});
test("a team that is started again while the last one still ends waits for it", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); const slow = join(p.home, "waking"); await p.command({ SLOW: slow }, "up"); await p.team("goal", "g");
  await p.until("it is in the middle of something", () => existsSync(slow));
  await p.team("down"); await p.until("it takes no more calls", async () => (await runs(p.dir)) === "stopped"); assert.equal((await p.pids()).length, 1, "it still ends what it began");
  const up = p.team("up"); await p.until("the next one is there and waits", async () => (await p.pids()).length === 2 && (await runs(p.dir)) === "starting");
  // It says again and again that it waits, and whoever looks finds that each time.
  let missed = 0; for (const end = Date.now() + 1500; Date.now() < end; await new Promise((r) => setImmediate(r))) for (let i = 0; i < 100; i++) if (!isStarting(p.dir)) missed++;
  assert.deepEqual([missed, (await p.pids()).length, await runs(p.dir)], [0, 2, "starting"], "it takes no calls while the first is at work"); writeFileSync(`${slow}-go`, "");
  assert.match(await up, /running/); assert.equal((await p.pids()).length, 1);
  const s = p.kept(); try { assert.equal(s.agents().filter((a) => a.name === "coordinator" && a.session).length, 1); assert.ok(Number(s.get("alive")) > 0); } finally { s.close(); }
});
test("a stop with an ID counts once, also when the team runs again by then", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up");
  const down = async (args: object = {}) => (await fetch(`http://127.0.0.1:${readFileSync(join(p.dir, "port"), "utf8")}/rpc`, { method: "POST", headers: { "x-agent-team": "1" }, body: JSON.stringify({ key: readFileSync(join(p.dir, "person.key"), "utf8").trim(), cmd: "down", args: { once: "tap-1", ...args } }) })).status;
  const s = p.kept(), of = s.get("self"); s.close();
  assert.equal(await down({ once: "tap-0", of: "0123456789abcdef" }), 409, "it was for a team that was started over since"); assert.equal(await down({ once: "tap-0", of: null }), 409); await new Promise((r) => setTimeout(r, 300)); assert.equal(await runs(p.dir), "up"); assert.ok(TAKES.includes("down"));
  assert.equal(await down({ of }), 200); await p.until("it has ended", async () => (await p.pids()).length === 0); await p.team("up");
  assert.equal(await down({ of }), 200); await new Promise((r) => setTimeout(r, 500)); assert.equal(await runs(p.dir), "up");
});
test("an agent cannot start a team again that its person stopped, and hears what to do", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); await p.team("goal", "g"); const own = join(p.dir, "agents/coordinator/team"); await p.until("its command", () => existsSync(own)); await p.team("down");
  await p.until("it has ended", async () => (await p.pids()).length === 0);
  for (const env of [{ CLAUDECODE: "1" }, { TEAM_KEY: "k", TEAM_DIR: p.dir }]) await assert.rejects(p.command(env, "up"), /inside an agent session/);
  const said = await new Promise<string>((ok) => execFile(own, ["tasks"], { cwd: p.repo, env: p.env }, (_e, _o, r) => ok(r))); assert.match(said, /has stopped\. Commit your work and end your turn/); assert.doesNotMatch(said, /team up/);
  assert.deepEqual(await p.pids(), []);
});
test("what an agent was saying when its person stopped the team is written down before the program ends", { timeout: LONG }, async (t) => {
  const p = place(t); writeFileSync(join(p.home, "messages.ts"), `import { existsSync, writeFileSync } from "node:fs"; import { FakeMessages } from ${JSON.stringify(join(import.meta.dirname, "../src/connectors/messages/fake.ts"))};
const made = new FakeMessages(), post = made.post.bind(made); made.post = async (...a) => { if (a[1].includes("which colour")) { writeFileSync(${JSON.stringify(join(p.home, "asking"))}, ""); while (!existsSync(${JSON.stringify(join(p.home, "go"))})) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 300)); } return post(...a); };\nexport default () => made;\n`);
  await p.team("setup"); await p.team("up"); await p.team("goal", "g"); const own = join(p.dir, "agents/coordinator/team"); await p.until("its command", () => existsSync(own));
  const said = new Promise<string>((ok) => execFile(own, ["ask", "which colour?"], { cwd: p.repo, env: p.env }, (_e, o, r) => ok(o + r))); await p.until("it is asking", () => existsSync(join(p.home, "asking"))); await p.team("down"); writeFileSync(join(p.home, "go"), "");
  await p.until("it has ended", async () => (await p.pids()).length === 0); const s = p.kept(); try { assert.ok(s.all("select text from asks").some((a) => a.text === "which colour?"), await said); } finally { s.close(); }
});
test("a start that comes to nothing says why, and leaves nothing running", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); writeFileSync(join(p.home, "messages.ts"), "export default () => ({ setup: async () => { throw new Error('the board is broken'); }, close: async () => {} });\n");
  await assert.rejects(p.team("up"), /did not start:\n[^]*the board is broken/); assert.deepEqual(await p.pids(), []); assert.equal(await runs(p.dir), "stopped");
});
/** How each of these ways to end leaves the team: only its person's own stop counts as one. */
const kills = async (p: ReturnType<typeof place>, signal: NodeJS.Signals) => { for (const pid of await p.pids()) process.kill(Number(pid), signal); await p.until("it has ended", async () => (await p.pids()).length === 0); };
test("a team that the system ends, as when the computer restarts, was not stopped by its person, and goes on where it was", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); await p.team("goal", "g"); await p.until("its coordinator is there", () => { const s = p.kept(); try { return s.agent("coordinator")?.session; } finally { s.close(); } });
  let last = 0; for (const signal of ["SIGTERM", "SIGINT", "SIGHUP", "SIGKILL"] as const) {
    await kills(p, signal); const { run, since } = await stateOf(p.dir); assert.equal(run, "crashed", signal); assert.ok(since! > last, "each end is one of its own"); last = since!;
    await assert.rejects(p.team("status"), /stopped without being told to/, signal);
    assert.match(await p.team("up"), /running/); assert.equal(await runs(p.dir), "up"); const s = p.kept(); try { assert.deepEqual([s.get("goal"), s.agents().filter((a) => a.name === "coordinator" && a.session).length], ["g", 1]); } finally { s.close(); }
  }
  await p.team("down"); await p.until("it has ended", async () => (await p.pids()).length === 0); assert.equal(await runs(p.dir), "stopped"); await assert.rejects(p.team("status"), /not running here/);
});
test("On a Mac: a team that its person stopped stays stopped, also if its program is killed before it is through", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); const slow = join(p.home, "waking"); await p.command({ SLOW: slow }, "up"); await p.team("goal", "g"); await p.until("it is in the middle of something", () => existsSync(slow));
  await p.team("down"); assert.equal(await runs(p.dir), "stopped", "from the moment that it says so"); assert.equal((await p.pids()).length, 1); await kills(p, "SIGKILL"); assert.equal(await runs(p.dir), "stopped");
  // One that is ended without a call, as one that is too old for one, was stopped by its person too.
  await p.team("up"); assert.equal(await end(p.dir), true); assert.equal(await runs(p.dir), "stopped");
});
test("a system that ends a team in the middle of something leaves the next start to wait for it", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); const slow = join(p.home, "waking"); await p.command({ SLOW: slow }, "up"); await p.team("goal", "g"); await p.until("it is in the middle of something", () => existsSync(slow));
  process.kill(Number((await p.pids())[0]), "SIGTERM"); await p.until("it takes no more calls", () => !existsSync(join(p.dir, "port"))); assert.equal(await runs(p.dir), "crashed"); const up = p.team("up"); await p.until("the next one waits", async () => (await p.pids()).length === 2 && (await runs(p.dir)) === "starting");
  writeFileSync(`${slow}-go`, ""); assert.match(await up, /running/); assert.deepEqual([(await p.pids()).length, await runs(p.dir)], [1, "up"]);
});
test("a start that comes to nothing is no end by itself, unless whoever started it is gone too", { timeout: LONG }, async (t) => {
  const p = place(t), board = join(p.home, "messages.ts"), works = readFileSync(board, "utf8"), slow = join(p.home, "asked"); await p.team("setup");
  const hangs = `import { writeFileSync } from "node:fs";\nexport default () => ({ setup: () => { writeFileSync(${JSON.stringify(slow)}, ""); return new Promise((r) => setTimeout(r, 60_000)); }, close: async () => {} });\n`;
  for (const said of ["throw new Error('the board is broken')", "process.exit(3)", "process.kill(process.pid, 'SIGKILL')"]) { writeFileSync(board, `export default () => ({ setup: async () => { ${said}; }, close: async () => {} });\n`); await assert.rejects(p.team("up"), /did not start/); assert.equal(await runs(p.dir), "stopped", said); }
  // The computer shuts down while it starts, so nobody is left who could say that it did not.
  writeFileSync(board, hangs); const up = p.team("up").catch(() => {}); await p.until("it is in the middle of its start", () => existsSync(slow)); assert.equal(await runs(p.dir), "starting");
  const starter = await new Promise<string[]>((ok) => execFile("pgrep", ["-f", `${join(import.meta.dirname, "../src/cli.ts")} up`], (_e, o) => ok(o.trim().split("\n").filter(Boolean)))), daemon = Number((await p.pids())[0]);
  const mine = await new Promise<number>((ok) => execFile("ps", ["-o", "ppid=", "-p", String(daemon)], (_e, o) => ok(Number(o)))); assert.ok(starter.includes(String(mine)), `${mine} of ${starter}`);
  process.kill(mine, "SIGKILL"); process.kill(daemon, "SIGTERM"); await up; await p.until("both are gone, and the system has cleared them away", () => !alive(mine) && !alive(daemon)); assert.equal(await runs(p.dir), "crashed");
  writeFileSync(board, works); assert.match(await p.team("up"), /running/); assert.equal(await runs(p.dir), "up");
});
// ---- a stop that the program itself does not take ----

/** Its program hangs: it takes calls, and nobody answers. */
const hangs = async (p: ReturnType<typeof place>) => { const [pid] = await p.pids(); process.kill(Number(pid), "SIGSTOP"); return { goesOn: () => process.kill(Number(pid), "SIGCONT") }; };
const act = (p: ReturnType<typeof place>, q: object, more: object = {}) => new Promise<any>((ok, bad) => execFile(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/act.ts")], { env: { ...p.env, ...more } }, (e, o, r) => (e ? bad(new Error(r)) : ok(JSON.parse(o)))).stdin!.end(JSON.stringify(q)));
const downs = (p: ReturnType<typeof place>) => { const s = p.kept(); try { return s.all("select 1 from log where actor='you' and kind='down'").length; } finally { s.close(); } };
test("a team that hangs when its person stops it was stopped by them, whether it is killed or goes on", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up");
  for (const stop of [() => p.team("down"), () => act(p, { do: "off", repo: p.repo }).then((r) => JSON.stringify(r))]) {
    await hangs(p); const said = await stop(); assert.match(said, /does not answer\. It counts as stopped|"ok":true/); await kills(p, "SIGKILL"); assert.equal(await runs(p.dir), "stopped", "killed after that"); await p.team("up"); assert.equal(await runs(p.dir), "up");
  }
  const before = downs(p), { goesOn } = await hangs(p); assert.equal((await act(p, { do: "off", repo: p.repo })).ok, true); goesOn();
  await p.until("it ends by itself once it can", async () => (await p.pids()).length === 0); assert.deepEqual([await runs(p.dir), downs(p)], ["stopped", before + 1]);
});
test("a start takes back a stop that a team which hangs has not heard of yet", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); const { goesOn } = await hangs(p); await act(p, { do: "off", repo: p.repo }); assert.match(await p.team("up"), /running/); goesOn();
  await p.until("it answers", async () => (await runs(p.dir)) === "up"); await new Promise((r) => setTimeout(r, 500)); assert.equal(await runs(p.dir), "up"); await kills(p, "SIGKILL"); assert.equal(await runs(p.dir), "crashed");
});
test("On a Mac: one that is ended without a call counts as stopped, also if it is killed on its way out", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); const slow = join(p.home, "waking"); await p.command({ SLOW: slow }, "up"); await p.team("goal", "g"); await p.until("it is in the middle of something", () => existsSync(slow));
  await hangs(p); const ended = end(p.dir); await p.until("it was told", () => !isOn(p.dir)); assert.ok(existsSync(join(p.dir, "port"))); await kills(p, "SIGKILL"); await ended; assert.equal(await runs(p.dir), "stopped");
});
test("a team that ended with the computer can be set to stopped without starting it, by its person only", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); await p.team("goal", "g"); await kills(p, "SIGTERM"); assert.equal(await runs(p.dir), "crashed");
  for (const env of [{ CLAUDECODE: "1" }, { TEAM_KEY: "k", TEAM_DIR: p.dir }]) { await assert.rejects(p.command(env, "down")); assert.equal((await act(p, { do: "off", repo: p.repo }, env)).no, "session"); } assert.equal(await runs(p.dir), "crashed");
  assert.equal((await act(p, { do: "off", repo: p.repo, of: "another" })).no, "over"); assert.equal(await runs(p.dir), "crashed");
  assert.match(await p.team("down"), /stopped/); assert.deepEqual([await runs(p.dir), await p.pids()], ["stopped", []]); await assert.rejects(p.team("down"), /not running here/);
  assert.match(await p.team("up"), /running/); const s = p.kept(); try { assert.equal(s.get("goal"), "g"); } finally { s.close(); }
});
test("agents that were there before call the program that runs the team now, also when the one from before is gone", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); await p.team("goal", "g"); const own = join(p.dir, "agents/coordinator/team"); await p.until("its command", () => existsSync(own));
  const was = readFileSync(own, "utf8"); await p.team("down"); await p.until("it ended", async () => (await runs(p.dir)) === "stopped");
  // As a version in another folder wrote it. That folder can be gone after an update.
  writeFileSync(own, was.replace(/exec '[^']+'/, "exec '/nowhere/agent-team/bin/team'"), { mode: 0o700 }); assert.notEqual(readFileSync(own, "utf8"), was);
  await p.team("up"); assert.equal(readFileSync(own, "utf8"), was, "the same key, and the command of this program"); assert.equal(statSync(own).mode & 0o777, 0o700);
});
test("an agent whose command can't be read gets a new key at the next start, and the team's log says so", { timeout: LONG }, async (t) => {
  const p = place(t); await p.team("setup"); await p.team("up"); await p.team("goal", "g"); const own = join(p.dir, "agents/coordinator/team"); await p.until("its command", () => existsSync(own));
  const keyOf = () => /^TEAM_KEY='(\w+)' /m.exec(readFileSync(own, "utf8"))![1], logged = () => { const s = p.kept(); try { return s.all("select actor, kind, data from log where kind in ('agent.key', 'error') order by id").map((r) => ({ actor: r.actor, kind: r.kind, data: JSON.parse(r.data) })); } finally { s.close(); } };
  const who = (key: string) => call("/rpc", p.dir, { key, cmd: "whoami", args: {} }), again = async () => { await p.team("down"); await p.until("it ended", async () => (await runs(p.dir)) === "stopped"); };
  const first = keyOf(); assert.match(await who(first), /coordinator/); let last = first;
  for (const [break_, why] of [[() => rmSync(own), /can't be read: ENOENT/], [() => writeFileSync(own, "rubbish"), /no key that is its own/], [() => writeFileSync(own, readFileSync(own, "utf8").replace(last, "ab".repeat(24))), /no key that is its own/]] as const) {
    await again(); break_(); await p.team("up"); const key = keyOf(); assert.notEqual(key, last);
    assert.match(await who(key), /coordinator/); await assert.rejects(who(last), /unknown key/); assert.equal(statSync(own).mode & 0o777, 0o700);
    const { actor, kind, data } = logged().at(-1)!; assert.deepEqual([actor, kind, data.name], ["core", "agent.key", "coordinator"]); assert.match(data.why, why); assert.ok(!JSON.stringify(logged()).includes(key)); last = key;
  }
  // Nothing can be written there either, so it can only be said. The team starts all the same.
  await again(); rmSync(own); mkdirSync(own); mkdirSync(join(own, "x")); const n = logged().length; await p.team("up");
  assert.deepEqual(logged().slice(n).filter((l) => l.kind === "error").map((l) => [l.actor, l.data.what]), [["core", "the command of coordinator"]]); assert.equal(await runs(p.dir), "up");
});
});
