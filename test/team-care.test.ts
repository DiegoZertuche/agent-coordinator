import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Problem } from "../src/board.ts";
import { NotAllowed } from "../src/gate.ts";
import { Store } from "../src/store.ts";
import { TeamCare } from "../src/team-care.ts";
import { Teams } from "../src/teams.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { pause, until } from "./until.ts";

// Starting, stopping, pausing and what the user sets, against made-up teams.
async function setup(t: TestContext, options: Partial<ConstructorParameters<typeof Teams>[0]> = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data"));
  const teams = new Teams({ store, home: stand.home, t3Home: stand.t3Home, act: stand.act, every: 20, patience: 1500, ...options }), care = new TeamCare({ teams, home: stand.home, patience: 300 });
  const leave = teams.watch();
  t.after(async () => { care.stop(); leave(); await teams.stop(); await stand.close(); store.close(); });
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }] }), id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  await until("it's read", () => teams.of(id).run === "up");
  const did = () => stand.acts.map((what) => what.do), cmds = () => stand.calls.map(({ cmd }) => cmd), still = () => until("it's through", () => care.of(id).doing === null);
  const settings = () => JSON.parse(readFileSync(join(made.repo, ".team/config.json"), "utf8"));
  return { dir, stand, store, teams, care, made, id, did, cmds, still, settings };
}

test("a team is stopped with one tap and started with one, whatever the number of taps", async (t) => {
  const { care, teams, id, cmds, did, still } = await setup(t);
  for (let i = 0; i < 3; i++) care.turn(id, "down");
  assert.deepEqual(care.of(id), { doing: "stopping", problem: null });
  await still();
  assert.deepEqual([teams.of(id).run, cmds(), care.of(id).problem], ["stopped", ["down"], null]);
  for (let i = 0; i < 3; i++) care.turn(id, "up");
  assert.equal(care.of(id).doing, "starting");
  await still();
  assert.deepEqual([teams.of(id).run, did(), care.of(id).problem], ["up", ["start"], null]);
});

test("the last tap counts: Undo right after a stop, and a stop during a slow start", async (t) => {
  const { stand, care, teams, id, still } = await setup(t);
  care.turn(id, "down");
  care.turn(id, "up");
  await still();
  assert.equal(teams.of(id).run, "up");
  care.turn(id, "down");
  await still();
  stand.slow.start = 150;
  care.turn(id, "up");
  await until("it's starting", () => stand.acts.filter((what) => what.do === "start").length === 2);
  care.turn(id, "down");
  assert.equal(care.of(id).doing, "stopping");
  await still();
  assert.equal(teams.of(id).run, "stopped");
});

test("a start that doesn't work says why in plain words, and never in the team's own", async (t) => {
  const { stand, care, made, id, still } = await setup(t);
  made.stop();
  for (const [said, words] of [
    [{ no: "session" }, /started by an agent.*npm start/s], [{ no: "missing", what: ["openboard"] }, /Openboard isn’t installed.*install\.sh/s], [{ no: "missing", what: ["git", "t3"] }, /Git isn’t.*T3’s own command/s], [{ no: "no-t3" }, /COORDINATOR_T3_HOME/],
    [{ no: "t3", said: "SECRET" }, /Open T3 Code/], [{ no: "other", said: "SECRET" }, /another copy/], [{ no: "gone" }, /isn’t there any more/], [{ no: "not-set-up" }, /safety rules/], [{ no: "failed", said: "it did not start:\nSECRET" }, /didn’t start\. What it said last is in .*daemon\.log\.$/], [{ no: "lost" }, /didn’t start/],
  ] as const) {
    stand.says.start = said as any;
    care.turn(id, "up");
    await still();
    assert.match(care.of(id).problem!, words);
    assert.doesNotMatch(care.of(id).problem!, /SECRET/);
  }
  care.turn(id, "up");
  assert.equal(care.of(id).problem, null, "a new try");
  await still();
  assert.equal(care.of(id).problem, null);
});

test("a team that doesn't answer a stop isn't said to be stopped, and a lost answer is no problem", async (t) => {
  const { stand, care, teams, id, still, cmds } = await setup(t, { patience: 200 });
  stand.silent = true;
  care.turn(id, "down");
  await still();
  assert.match(care.of(id).problem!, /may still be running/);
  stand.silent = false;
  stand.cut = ["after"];
  care.turn(id, "down");
  await still();
  assert.deepEqual([care.of(id).problem, teams.of(id).run, cmds()], [null, "stopped", ["down"]]);
});

test("only a team on the list can be started, stopped or changed", async (t) => {
  const { stand, store, care, teams, id, did } = await setup(t), other = stand.make("other", {});
  for (const wrong of [other.place, "nothing"]) {
    assert.throws(() => care.turn(wrong, "down"), NotAllowed);
    await assert.rejects(care.pause(wrong, true), NotAllowed);
    await assert.rejects(care.set(wrong, { prs: true }), NotAllowed);
    await assert.rejects(care.github(wrong), NotAllowed);
  }
  // Two teams whose folders have the same name are two teams.
  const twin = store.addTeam({ name: "Twin", repo: other.repo, place: "trail-00000000" }).id;
  assert.equal((await teams.act(twin, { do: "start" })).no, "gone", "what's in that folder isn't the one on the list");
  store.removeTeam("Trail Map");
  assert.throws(() => care.turn(id, "down"), NotAllowed);
  assert.deepEqual([did(), stand.calls], [[], []]);
});

test("a pause goes to the team, and a team that's stopped can't take one", async (t) => {
  const { care, teams, made, id, cmds } = await setup(t);
  await care.pause(id, true);
  assert.equal(teams.of(id).team!.paused, true);
  await care.pause(id, false);
  assert.deepEqual([teams.of(id).team!.paused, cmds()], [false, ["pause", "resume"]]);
  made.stop();
  await assert.rejects(care.pause(id, true), /isn’t running/);
});

test("limits, models and pull requests are set one after the other, also while the team is stopped", async (t) => {
  const { care, teams, made, id, settings } = await setup(t);
  await Promise.all([care.set(id, { limit: "max_working", value: 7 }), care.set(id, { limit: "hours_per_goal", value: 12 }), care.set(id, { prs: true })]);
  assert.deepEqual([settings().limits, settings().pull_requests], [{ max_working: 7, hours_per_goal: 12 }, true]);
  const set = () => teams.of(id).team!.set!;
  assert.deepEqual([set().limits.max_working, set().limits.hours_per_goal, set().prs], [7, 12, true]);
  made.stop();
  await care.set(id, { role: "engineer", model: "claude-sonnet-5-6", effort: "low" });
  await care.set(id, { models: ["claude-opus-5-6"] });
  const role = (name: string) => set().models.roles.find((one) => one.role === name)!;
  assert.deepEqual([role("engineer").by, role("engineer").on, set().models.may], ["you", { model: "claude-sonnet-5-6", effort: "low" }, ["claude-opus-5-6"]]);
  await care.set(id, { role: "engineer", model: null });
  await care.set(id, { models: null });
  assert.deepEqual([role("engineer").by, set().models.may], [null, null]);
});

test("nothing else can be set, and a limit has to be a whole number in its range", async (t) => {
  const { care, id, did } = await setup(t);
  for (const wrong of [{}, { limit: "memory_notes", value: 5 }, { limit: "toString", value: 5 }, { limit: "max_working", value: 0 }, { limit: "max_working", value: 1.5 }, { limit: "max_working", value: "9" }, { limit: "max_agents", value: 4 }, { limit: "hours_per_goal", value: 1e9 }, { role: "engineer" }, { role: "engineer", model: 5 }, { models: [] }, { models: [5] }, { prs: "yes" }])
    await assert.rejects(care.set(id, wrong as any), Problem, JSON.stringify(wrong));
  assert.deepEqual(did(), []);
});

test("settings that someone broke by hand are said to be broken, and don't hide the team", async (t) => {
  const { care, teams, made, id } = await setup(t);
  await care.set(id, { prs: true });
  writeFileSync(join(made.repo, ".team/config.json"), '{ "limits": { "max_working": "many" } }');
  await until("it's seen", () => teams.of(id).team!.set?.problem);
  assert.equal(teams.of(id).run, "up");
  await assert.rejects(care.set(id, { limit: "hours_per_goal", value: 5 }), Problem);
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
  stand.t3(-1);
  await teams.lookAtT3();
  assert.equal(care.t3()!.is, "ended");
});

test("an app that an agent started does nothing to a team", async (t) => {
  const { stand, care, id, still } = await setup(t, { session: true });
  stand.says.start = { no: "session" };
  care.turn(id, "down");
  await still();
  assert.match(care.of(id).problem!, /started by an agent/);
  await assert.rejects(care.pause(id, true), /started by an agent/);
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
