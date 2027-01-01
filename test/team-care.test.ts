import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Problem } from "../src/board.ts";
import { NotAllowed } from "../src/gate.ts";
import { Store } from "../src/store.ts";
import { TeamCare } from "../src/team-care.ts";
import { Teams } from "../src/teams.ts";
import { GIT, program, SHORT_PATH } from "../team/test/program.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { pause, until } from "./until.ts";

// Starting, stopping, pausing and what the user sets, against made-up teams.
async function setup(t: TestContext, options: Partial<ConstructorParameters<typeof Teams>[0]> = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data"));
  const teams = new Teams({ store, home: stand.home, t3Home: stand.t3Home, act: stand.act, every: 20, ...options }), care = new TeamCare({ teams, home: stand.home });
  const leave = teams.watch();
  t.after(async () => { care.stop(); leave(); await teams.stop(); await stand.close(); store.close(); });
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }] }), id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  await until("it's read", () => teams.of(id).run === "up");
  const did = () => stand.acts.map((what) => what.do), cmds = () => stand.calls.map(({ cmd }) => cmd), still = () => until("it's through", () => care.of(id).doing === null);
  const settings = () => JSON.parse(readFileSync(join(made.repo, ".team/config.json"), "utf8"));
  return { dir, stand, store, teams, care, made, id, self: made.self, did, cmds, still, settings };
}

test("a team is stopped with one tap and started with one, whatever the number of taps", async (t) => {
  const { stand, care, teams, id, cmds, did, still, self } = await setup(t);
  for (let i = 0; i < 3; i++) care.turn(id, "down", self);
  assert.deepEqual(care.of(id), { doing: "stopping", problem: null });
  await still();
  assert.deepEqual([teams.of(id).run, cmds(), care.of(id).problem], ["stopped", ["down"], null]);
  for (let i = 0; i < 3; i++) care.turn(id, "up", self);
  assert.equal(care.of(id).doing, "starting");
  await still();
  assert.deepEqual([teams.of(id).run, did(), care.of(id).problem], ["up", ["start"], null]);
  // Both said which team they were for, so one that's started over in the same folder gets neither.
  assert.deepEqual([stand.calls[0].args.of, stand.acts.map((what) => "of" in what && what.of)], [self, [self]]);
});

test("the last tap counts: Undo right after a stop, and a stop during a slow start", async (t) => {
  const { stand, care, teams, id, still, self } = await setup(t);
  care.turn(id, "down", self);
  care.turn(id, "up", self);
  await still();
  assert.equal(teams.of(id).run, "up");
  care.turn(id, "down", self);
  await still();
  stand.slow.start = 150;
  care.turn(id, "up", self);
  await until("it's starting", () => stand.acts.filter((what) => what.do === "start").length === 2);
  care.turn(id, "down", self);
  assert.equal(care.of(id).doing, "stopping");
  await still();
  assert.equal(teams.of(id).run, "stopped");
});

test("a start that doesn't work says why in plain words, and never in the team's own", async (t) => {
  const { stand, care, made, id, still, self } = await setup(t);
  made.stop();
  for (const [said, words] of [
    [{ no: "session" }, /started by an agent.*npm start/s], [{ no: "missing", what: ["openboard"] }, /Openboard isn’t installed.*install\.sh/s], [{ no: "missing", what: ["git", "t3"] }, /Git isn’t.*T3’s own command/s], [{ no: "no-t3" }, /COORDINATOR_T3_HOME/],
    [{ no: "t3", said: "SECRET" }, /Open T3 Code/], [{ no: "other", said: "SECRET" }, /another copy/], [{ no: "gone" }, /isn’t there any more/], [{ no: "not-set-up" }, /safety rules/], [{ no: "failed", said: "it did not start:\nSECRET" }, /didn’t start\. What it said last is in .*daemon\.log\.$/], [{ no: "lost" }, /didn’t start/],
    [{ no: "unsure", said: "SECRET" }, /^The team doesn’t answer, so it may still be running\. Try again in a moment\.$/],
  ] as const) {
    stand.says.start = said as any;
    care.turn(id, "up", self);
    await still();
    assert.match(care.of(id).problem!, words);
    assert.doesNotMatch(care.of(id).problem!, /SECRET/);
  }
  care.turn(id, "up", self);
  assert.equal(care.of(id).problem, null, "a new try");
  await still();
  assert.equal(care.of(id).problem, null);
});

test("a start that couldn't tell whether the team runs says so until it's seen running", async (t) => {
  const { stand, teams, care, made, id, still, self } = await setup(t), { of } = teams, line = "The team doesn’t answer, so it may still be running. Try again in a moment.";
  made.stop();
  stand.says.start = { no: "unsure" };
  care.turn(id, "up", self);
  await still();
  for (const run of ["crashed", "quiet", null, "crashed"] as const) {
    teams.of = (one) => ({ ...of.call(teams, one), run });
    assert.deepEqual(care.of(id), { doing: null, problem: line, failed: "start" }, String(run));
  }
  teams.of = (one) => ({ ...of.call(teams, one), run: "up" });
  assert.deepEqual(care.of(id), { doing: null, problem: null });
});

test("starting again one with an older program says it too if nobody can tell which program that is, although it runs", async (t) => {
  const { teams, care, id, still, self } = await setup(t), { of } = teams, tried: string[] = [];
  teams.of = (one) => ({ ...of.call(teams, one), old: true });
  teams.act = async (_id, what) => { tried.push(what.do); return { no: "unsure" }; };
  care.turn(id, "up", self);
  await still();
  assert.deepEqual([tried, teams.of(id).run], [["start"], "up"]);
  assert.deepEqual(care.of(id), { doing: null, problem: "The team doesn’t answer, so it may still be running. Try again in a moment.", failed: "start" });
});

test("a team that doesn't answer a stop isn't said to be stopped, and a lost answer is no problem", async (t) => {
  // No answer comes at all, and the time that it has for that passes only when the test says so.
  const { stand, care, teams, id, still, cmds, self } = await setup(t), { now } = Date;
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  stand.cut = Array(1000).fill("before");
  care.turn(id, "down", self);
  await until("it tried more than once", () => stand.cut.length < 999);
  shift = 60_000;
  await still();
  assert.match(care.of(id).problem!, /may still be running/);
  stand.cut = ["after"];
  care.turn(id, "down", self);
  await still();
  assert.deepEqual([care.of(id).problem, teams.of(id).run, cmds()], [null, "stopped", ["down"]]);
});

test("a team that stops after all, once the app gave up on it, has no problem any more", async (t) => {
  // It waits a second for each answer here, and the time that it keeps trying for passes only when the test says so.
  const { stand, care, teams, id, still, self } = await setup(t, { patience: 1_000 }), { now } = Date, tries = t.mock.method(teams, "call");
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  stand.silent = true;
  care.turn(id, "down", self);
  await until("it tried more than once", () => tries.mock.callCount() > 1);
  shift = 60_000;
  await still();
  assert.match(care.of(id).problem!, /may still be running/);
  stand.silent = false;
  await until("it took the stop", async () => ["done", "down"].includes((await teams.call(id, "down", { once: "stop-from-elsewhere", of: self })).is));
  await until("it's seen", () => teams.of(id).run === "stopped");
  assert.deepEqual(care.of(id), { doing: null, problem: null });
});

test("only a team on the list can be started, stopped or changed", async (t) => {
  const { stand, store, care, teams, id, did, self } = await setup(t), other = stand.make("other", {});
  for (const wrong of [other.place, "nothing"]) {
    assert.throws(() => care.turn(wrong, "down", self), NotAllowed);
    await assert.rejects(care.pause(wrong, true, self), NotAllowed);
    await assert.rejects(care.set(wrong, { of: self, prs: true }), NotAllowed);
    await assert.rejects(care.github(wrong), NotAllowed);
  }
  // Two teams whose folders have the same name are two teams.
  const twin = store.addTeam({ name: "Twin", repo: other.repo, place: "trail-00000000" }).id;
  assert.equal((await teams.act(twin, { do: "start" })).no, "gone", "what's in that folder isn't the one on the list");
  store.removeTeam("Trail Map");
  assert.throws(() => care.turn(id, "down", self), NotAllowed);
  assert.deepEqual([did(), stand.calls], [[], []]);
});

test("a pause goes to the team, and a team that's stopped can't take one", async (t) => {
  const { care, teams, made, id, cmds, self } = await setup(t);
  await care.pause(id, true, self);
  assert.equal(teams.of(id).team!.paused, true);
  await care.pause(id, false, self);
  assert.deepEqual([teams.of(id).team!.paused, cmds()], [false, ["pause", "resume"]]);
  made.stop();
  await assert.rejects(care.pause(id, true, self), /isn’t running/);
});

test("a tap that was meant for a team that's started over since then does nothing to the new one", async (t) => {
  const { stand, care, teams, made, id, self, still, did, settings } = await setup(t);
  made.startOver();
  // The app hasn't heard of it yet, so the team itself has to say so.
  const { is } = await teams.call(id, "down", { once: "early", of: self });
  assert.equal(is, "refused");
  care.stop();
  await until("the app knows", () => teams.of(id).team?.self === made.self);
  for (const other of [self, "", undefined, 5]) {
    for (const want of ["up", "down"] as const) assert.throws(() => care.turn(id, want, other), /started over/);
    await assert.rejects(care.pause(id, true, other), /started over/);
    await assert.rejects(care.set(id, { of: other, limit: "max_working", value: 9 }), /started over/);
  }
  assert.equal((await teams.act(id, { do: "limit", name: "max_working", value: 9, of: self })).no, "over");
  await still();
  assert.deepEqual([teams.of(id).run, teams.of(id).team!.paused, settings(), did().filter((what) => what !== "limit"), stand.calls.length], ["up", false, {}, [], 1]);
});

test("a team whose program is from an earlier version is stopped without a call, and started again with one tap", async (t) => {
  const { stand, care, teams, id, self, still, did } = await setup(t);
  stand.old = true;
  await until("the app knows", () => teams.of(id).old);
  await assert.rejects(care.pause(id, true, self), /Start it again first/);
  care.turn(id, "down", self);
  await still();
  assert.deepEqual([care.of(id).problem, teams.of(id).run, did()], [null, "stopped", ["stop"]]);
  assert.deepEqual(stand.acts, [{ do: "stop", repo: stand.all[0].repo, of: self }]);
  care.turn(id, "up", self);
  await still();
  stand.old = true;
  await until("the app knows", () => teams.of(id).old);
  care.turn(id, "up", self);
  assert.equal(care.of(id).doing, "starting");
  await still();
  assert.deepEqual([care.of(id).problem, teams.of(id).run, teams.of(id).old, did(), stand.calls], [null, "up", false, ["stop", "start", "stop", "start"], []], "and nobody got its key");
  stand.old = true;
  stand.says.stop = { no: "failed", said: "SECRET" };
  await until("the app knows", () => teams.of(id).old);
  care.turn(id, "up", self);
  await still();
  assert.match(care.of(id).problem!, /didn’t start.*daemon\.log/);
  assert.equal(did().at(-1), "stop", "a second one isn't started beside it");
});

test("a program that doesn't understand every part of a call gets none", async (t) => {
  const { stand, care, teams, id, self, still, did } = await setup(t);
  for (const word of ["once", "of", "at", "yes", "after", "reads", "down"]) {
    stand.forgets = word;
    await until(`the app knows that it doesn't take "${word}"`, () => teams.of(id).old);
    assert.deepEqual(await teams.call(id, "pause", { once: word, of: self }), { is: "old" });
    stand.forgets = null;
    await until("the app knows that it takes all", () => !teams.of(id).old);
  }
  stand.forgets = "down";
  await until("the app knows", () => teams.of(id).old);
  care.turn(id, "down", self);
  await still();
  assert.deepEqual([stand.calls, did()], [[], ["stop"]], "it's stopped without a call");
});

test("a stop counts as soon as the user gives it, also for a team that hangs and ends later", async (t) => {
  const { stand, care, teams, made, id, self, still, did, cmds } = await setup(t);
  stand.cut = ["before", "before"];
  care.turn(id, "down", self);
  await until("it's written down", () => did().includes("off"));
  assert.deepEqual(stand.acts, [{ do: "off", repo: made.repo, of: self }]);
  made.crash({ off: true });
  await still();
  await until("it's read", () => teams.of(id).run !== "up");
  assert.deepEqual([teams.of(id).run, care.of(id).problem, did(), cmds()], ["stopped", null, ["off"], []]);
});
test("a team that ended by itself just before the user's stop counts as stopped", async (t) => {
  const { care, teams, made, id, self, still, did } = await setup(t);
  care.turn(id, "down", self);
  made.crash();
  await still();
  await until("it's read", () => teams.of(id).run !== "up");
  assert.deepEqual([teams.of(id).run, care.of(id).problem, did()], ["stopped", null, ["off"]]);
});

test("a stop that nobody answered isn't sent again once the computer was asleep", async (t) => {
  const { stand, care, teams, id, self, still, cmds } = await setup(t), { now } = Date, call = teams.call.bind(teams);
  let shift = 0, tried = 0;
  // It falls asleep right after the first try, and the team could take the next one.
  teams.call = async (...what) => { const reply = await call(...what); tried++; shift = 3_600_000; return reply; };
  t.mock.method(Date, "now", () => now() + shift);
  stand.cut = ["before"];
  care.turn(id, "down", self);
  await still();
  assert.deepEqual([care.of(id).problem !== null, tried, cmds()], [true, 1, []]);
});

test("limits, models and pull requests are set one after the other, also while the team is stopped", async (t) => {
  const { care, teams, made, id, settings, self } = await setup(t);
  await Promise.all([care.set(id, { of: self, limit: "max_working", value: 7 }), care.set(id, { of: self, limit: "hours_per_goal", value: 12 }), care.set(id, { of: self, prs: true })]);
  assert.deepEqual([settings().limits, settings().pull_requests], [{ max_working: 7, hours_per_goal: 12 }, true]);
  const set = () => teams.of(id).team!.set!;
  assert.deepEqual([set().limits.max_working, set().limits.hours_per_goal, set().prs], [7, 12, true]);
  made.stop();
  await care.set(id, { of: self, role: "engineer", model: "claude-sonnet-5-6", effort: "low" });
  await care.set(id, { of: self, models: ["claude-opus-5-6"] });
  const role = (name: string) => set().models.roles.find((one) => one.role === name)!;
  assert.deepEqual([role("engineer").by, role("engineer").on, set().models.may], ["you", { model: "claude-sonnet-5-6", effort: "low" }, ["claude-opus-5-6"]]);
  await care.set(id, { of: self, role: "engineer", model: null });
  await care.set(id, { of: self, models: null });
  assert.deepEqual([role("engineer").by, set().models.may], [null, null]);
});

test("nothing else can be set, and a limit has to be a whole number in its range", async (t) => {
  const { care, id, did, self } = await setup(t);
  for (const wrong of [{}, { limit: "memory_notes", value: 5 }, { limit: "toString", value: 5 }, { limit: "max_working", value: 0 }, { limit: "max_working", value: 1.5 }, { limit: "max_working", value: "9" }, { limit: "max_agents", value: 4 }, { limit: "hours_per_goal", value: 1e9 }, { role: "engineer" }, { role: "engineer", model: 5 }, { models: [] }, { models: [5] }, { prs: "yes" }])
    await assert.rejects(care.set(id, { of: self, ...wrong } as any), Problem, JSON.stringify(wrong));
  assert.deepEqual(did(), []);
});

test("settings that someone broke by hand are said to be broken, and don't hide the team", async (t) => {
  const { care, teams, made, id, self } = await setup(t);
  await care.set(id, { of: self, prs: true });
  writeFileSync(join(made.repo, ".team/config.json"), '{ "limits": { "max_working": "many" } }');
  await until("it's seen", () => teams.of(id).team!.set?.problem);
  assert.equal(teams.of(id).run, "up");
  await assert.rejects(care.set(id, { of: self, limit: "hours_per_goal", value: 5 }), Problem);
});

test("teams are connected to T3 once at a time, and the page is told when that ends", async (t) => {
  const { stand, care, teams, did } = await setup(t);
  await until("it's looked at", () => care.t3() !== null);
  assert.equal(care.t3()!.is, "none");
  stand.slow.connect = 60;
  care.connect(true);
  care.connect(true);
  care.connect(false);
  assert.equal(care.t3()!.doing, "connecting");
  await until("it's connected", () => care.t3()!.doing === null);
  assert.deepEqual([care.t3()!.is, care.t3()!.problem, did()], ["on", null, ["connect"]]);
  assert.ok(care.t3()!.until! > Date.now() + 29 * 86_400_000);
  assert.doesNotMatch(JSON.stringify(care.t3()), /KEY/);
  stand.says.disconnect = { no: "t3", said: "SECRET" };
  care.connect(false);
  await until("T3 didn't end it", () => care.t3()!.problem !== null);
  assert.match(care.t3()!.problem!, /didn’t say that it has ended. Your teams may still have it/);
  assert.equal(care.t3()!.is, "on");
  care.connect(false);
  await until("it's gone", () => care.t3()!.is === "none" && care.t3()!.doing === null);
  assert.equal(care.t3()!.problem, null);
  // An early renewal that didn't work changes nothing, and the page doesn't say that it did.
  care.connect(true);
  await until("it's connected", () => care.t3()!.doing === null && care.t3()!.is === "on");
  stand.says.connect = { no: "t3", said: "SECRET" };
  care.connect(true);
  await until("that didn't work", () => care.t3()!.problem !== null);
  assert.deepEqual([care.t3()!.is, care.t3()!.problem], ["on", "T3 didn’t answer as it should, so nothing was renewed. Your teams still have the access from before."]);
  // T3 is at another port, and has something that nobody uses.
  stand.t3(5, "http://127.0.0.1:2");
  stand.says.disconnect = { no: "t3", said: "SECRET" };
  care.connect(false);
  await until("that didn't work either", () => /has ended/.test(care.t3()!.problem ?? ""));
  assert.deepEqual([care.t3()!.is, care.t3()!.half, /may still have it/.test(care.t3()!.problem!)], ["none", true, true]);
  stand.t3(-1);
  await teams.lookAtT3();
  assert.equal(care.t3()!.is, "ended");
});

test("an app that an agent started does nothing to a team", async (t) => {
  const { stand, care, id, still, self } = await setup(t, { session: true });
  stand.says.start = { no: "session" };
  care.turn(id, "down", self);
  await still();
  assert.match(care.of(id).problem!, /started by an agent/);
  await assert.rejects(care.pause(id, true, self), /started by an agent/);
  await pause(20);
  assert.deepEqual(stand.calls, []);
});

test("the real program refuses all of it in an agent's session, and says so in one word", async (t) => {
  const { dir, store, id } = await setup(t), before = process.env.CLAUDECODE;
  process.env.CLAUDECODE = "1";
  t.after(() => { if (before === undefined) delete process.env.CLAUDECODE; else process.env.CLAUDECODE = before; });
  const teams = new Teams({ store, home: join(dir, "teams"), every: 20 });
  t.after(() => teams.stop());
  for (const what of [{ do: "start" }, { do: "prs", on: true }, { do: "limit", name: "max_working", value: 9 }] as const) assert.equal((await teams.act(id, what)).no, "session");
  assert.equal((await teams.connect(true)).no, "session");
  assert.equal((await teams.call(id, "pause", { once: "x" })).is, "refused");
});

test("Ctrl+C on the app doesn't break off what it's doing to a team's folder", async (t) => {
  const home = realpathSync(temp(t)), bin = join(home, "bin"), folder = join(home, "code"), at = (name: string) => join(home, name);
  for (const dir of [bin, folder]) mkdirSync(dir);
  writeFileSync(at(".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  for (const name of ["openboard", "t3"]) program(join(bin, name), "#!/bin/sh\n");
  // Its commit waits until the app is gone.
  program(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = commit ] && { touch "${at("commits")}"; while [ ! -f "${at("go")}" ]; do sleep 0.05; done; }; done\nexec '${GIT}' "$@"\n`);
  const { CLAUDECODE: _, TEAM_KEY: _k, ...env } = process.env, app = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { acts } from ${JSON.stringify(join(import.meta.dirname, "../src/teams.ts"))}; await acts(${JSON.stringify({ do: "setup", folder, repo: folder, branch: null })}, { home: ${JSON.stringify(at("teams"))}, t3Home: ${JSON.stringify(at("t3"))} });`],
    { env: { ...env, HOME: home, PATH: `${bin}:${SHORT_PATH}` }, stdio: "ignore", detached: true });
  t.after(() => writeFileSync(at("go"), ""));
  await until("it's about to commit", () => existsSync(at("commits")));
  const ended = new Promise((resolve) => app.once("exit", resolve));
  process.kill(-app.pid!, "SIGINT"); // as a terminal does it: everything in the app's group gets it
  await ended;
  await pause(300);
  writeFileSync(at("go"), "");
  await until("the commit is there", () => existsSync(join(folder, ".git/refs/heads/main")));
  await until("its place is made ready too", () => existsSync(at("teams/bin/team")));
});

// ---------- archiving ----------
/** What the page's tap on Archive does, and whether the team was put away. */
async function archiving(t: TestContext, options: Parameters<typeof setup>[1] = {}, patience?: number) {
  const app = await setup(t, options), { teams, store, stand, id } = app, care = patience === undefined ? app.care : new TeamCare({ teams, home: stand.home, patience });
  t.after(() => care.stop());
  return { ...app, care, away: () => store.isArchived(id), still: () => until("it's through", () => care.of(id).doing === null), archive: (of = app.self) => care.putAway(id, of, () => store.archive(id)) };
}

/** The team says whether it runs, but that only gets here with `go`, as from one that hangs. */
function held(teams: Teams) {
  const ask = teams.isOff.bind(teams), slow = { asked: 0, go: () => {} }, open = new Promise<void>((done) => { slow.go = done; });
  teams.isOff = async (id) => { const off = await ask(id); slow.asked++; await open; return off; };
  return slow;
}

test("a team that runs is stopped first, and archived only once it is", async (t) => {
  const { care, teams, id, cmds, away, archive, still } = await archiving(t), steps: unknown[] = [];
  // Each step is looked at when it happens. One of the two taps can take so long that the other has done it all by then.
  care.on("change", () => steps.push([care.of(id).doing, away()]));
  await Promise.all([archive(), archive()]);
  await still();
  assert.deepEqual(steps, [["stopping", false], [null, true]]);
  assert.deepEqual([teams.of(id).run, cmds(), away(), care.of(id).problem], ["stopped", ["down"], true, null]);
});

test("a team that's off already is archived at once, without a word to it", async (t) => {
  for (const off of ["stop", "crash"] as const) {
    const { made, teams, id, care, stand, away, archive } = await archiving(t);
    made[off]();
    await teams.refresh(id);
    await archive();
    assert.deepEqual([care.of(id).doing, away(), stand.calls, stand.acts], [null, true, [], []], off);
  }
});

test("one that can't be read is archived if it's off, and one whose folder is gone too", async (t) => {
  const one = await archiving(t), two = await archiving(t);
  one.made.stop();
  one.made.spoil();
  await until("it can't be read", () => one.teams.of(one.id).problem === "unreadable");
  await one.archive(one.teams.of(one.id).team?.self ?? "");
  assert.equal(one.away(), true);
  two.made.close();
  two.made.spoiled = true;
  rmSync(two.made.dir, { recursive: true });
  await until("it's gone", () => two.teams.of(two.id).problem === "gone");
  await two.archive(two.teams.of(two.id).team?.self ?? "");
  assert.equal(two.away(), true);
});

test("a team that doesn't answer isn't archived, the page says so, and another tap can still do it", async (t) => {
  // It waits a second for each answer here, and the time that it keeps trying for passes only when the test says so.
  const { stand, care, teams, id, away, archive, still } = await archiving(t, { patience: 1_000 }), { now } = Date, tries = t.mock.method(teams, "call");
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  stand.silent = true;
  await archive();
  await until("it tried more than once", () => tries.mock.callCount() > 1);
  shift = 60_000;
  await still();
  assert.deepEqual([away(), care.of(id).problem], [false, "The team doesn’t answer, so it may still be running. Try again in a moment. It isn’t archived."]);
  stand.silent = false;
  await archive();
  await still();
  assert.deepEqual([away(), care.of(id).problem], [true, null]);
});

test("when nobody can tell whether a team still runs, it isn't archived, and nothing says that it runs", async (t) => {
  const { stand, care, id, made, away, archive, still } = await archiving(t);
  // It took the stop, and since then something takes calls at its port and doesn't answer.
  stand.onCall = (_team, cmd) => { if (cmd === "down") { made.up(); stand.silent = true; } };
  await archive();
  await still();
  assert.deepEqual([away(), care.of(id).problem], [false, "The team doesn’t answer, so it may still be running. Try again in a moment. It isn’t archived."]);
});

test("a team that says it stops and still runs isn't archived", async (t) => {
  const { stand, care, id, made, away, archive, still } = await archiving(t);
  stand.onCall = (_team, cmd) => { if (cmd === "down") made.up(); };
  await archive();
  await still();
  assert.deepEqual([away(), care.of(id).problem], [false, "The team still runs, so it isn’t archived. Try again in a moment."]);
});

test("the last tap counts: a start during the stop leaves the team on the list, and running", async (t) => {
  const { care, teams, id, self, away, archive, still } = await archiving(t);
  await archive();
  care.turn(id, "up", self);
  await still();
  assert.deepEqual([away(), teams.of(id).run], [false, "up"]);
  care.turn(id, "down", self);
  await still();
  assert.equal(away(), false, "a stop alone archives nothing");
  // And a stop that's under way can still become this.
  care.turn(id, "up", self);
  await still();
  care.turn(id, "down", self);
  await archive();
  await still();
  assert.equal(away(), true);
});

test("the last tap counts, also one that comes while a slow team is still asked whether it runs", async (t) => {
  for (const runs of [true, false]) for (const want of ["up", "down"] as const) await t.test(`${want} while it ${runs ? "runs" : "is off"}`, async (t) => {
    const { care, teams, made, id, self, away, archive, still } = await archiving(t), slow = held(teams);
    if (!runs) made.stop(), await teams.refresh(id);
    const tapped = assert.rejects(archive(), { message: "Another tap came in between, so it isn’t archived." });
    await until("it's asked", () => slow.asked === 1);
    care.turn(id, want, self);
    await still();
    slow.go();
    await tapped;
    await still();
    assert.deepEqual([away(), teams.of(id).run], [false, want === "up" ? "up" : "stopped"]);
  });
});

test("a start that was under way and gets through meanwhile: the team is stopped again before it's archived", async (t) => {
  const { stand, care, teams, made, id, self, away, archive, still } = await archiving(t), slow = held(teams);
  made.stop();
  await teams.refresh(id);
  stand.slow = { start: 200 };
  care.turn(id, "up", self);
  const tapped = archive();
  await until("it's asked", () => slow.asked === 1);
  await until("it runs", () => care.of(id).doing === null && made.runs);
  slow.go();
  await tapped;
  assert.equal(away(), false);
  await still();
  assert.deepEqual([away(), made.runs], [true, false]);
});

test("a second tap on Archive while the first is still asking archives it once, and neither says otherwise", async (t) => {
  const { teams, away, archive, still, cmds } = await archiving(t), slow = held(teams), both = [archive(), archive()];
  await until("it's asked", () => slow.asked === 2);
  slow.go();
  await Promise.all(both);
  await still();
  assert.deepEqual([away(), cmds()], [true, ["down"]]);
});

test("a team that was started over since isn't touched", async (t) => {
  const { made, teams, id, self, away, archive, cmds } = await archiving(t);
  made.startOver();
  await teams.refresh(id);
  await assert.rejects(archive(self), /Another team is in this folder now|another|over/i);
  assert.deepEqual([away(), cmds()], [false, []]);
});

test("it's taken off the list while it stops: nothing is archived, and nothing breaks", async (t) => {
  const { store, id, away, archive, still } = await archiving(t);
  await archive();
  store.removeTeam("Trail Map");
  await still();
  assert.deepEqual([away(), store.teams()], [false, []]);
});
