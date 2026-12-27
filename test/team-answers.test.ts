import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { TeamAnswers } from "../src/team-answers.ts";
import { Teams } from "../src/teams.ts";
import { PLAN } from "./made-teams.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { pause, until } from "./until.ts";

/** Far longer than a test takes. Only `pass` makes it go by. */
const HOLD = 60_000;

async function setup(t: TestContext) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data")), { now } = Date;
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  const pass = (ms = HOLD) => { shift += ms; };
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }] });
  const id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  /** Starts the app's part, as `npm start` does. */
  const run = async () => {
    const teams = new Teams({ store, home: stand.home, every: 20, patience: 1500 }), answers = new TeamAnswers({ store, teams, hold: HOLD, every: 5, again: 20 });
    const leave = teams.watch();
    answers.start();
    const stop = async () => { answers.stop(); leave(); await teams.stop(); };
    t.after(stop);
    await until("it's read", () => teams.of(id).team !== null);
    const sees = (ask: number) => until("the page has it", () => teams.of(id).team!.asks.some((one) => one.id === ask));
    return { teams, answers, stop, sees };
  };
  t.after(async () => { await stand.close(); store.close(); });
  const calls = () => stand.calls.map(({ cmd, args: { once: _, ...args } }) => [cmd, args]);
  const briefs = () => made.keeps.all("select title from tasks").length;
  const waits = (answers: TeamAnswers) => answers.of(id).map(({ target, state }) => [target, state]);
  return { stand, store, made, id, run, pass, calls, briefs, waits };
}

test("a tap on a plan approves it once, when the time for Undo is over", async (t) => {
  const { made, id, run, pass, calls, briefs, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  assert.equal(answers.tap(id, `a${ask}`, 0), "held");
  assert.equal(answers.tap(id, `a${ask}`, 0), "same", "a double tap, or a second window");
  pass(HOLD / 2);
  await pause(60);
  assert.deepEqual([calls(), briefs(), waits(answers)], [[], 0, [[`a${ask}`, "held"]]]);
  pass(HOLD / 2);
  await until("approved", () => briefs() === 3);
  await until("it's through", () => waits(answers).length === 0);
  pass();
  await pause(60);
  assert.deepEqual(calls(), [["answer", { id: ask, yes: true }]]);
  assert.equal(answers.tap(id, `a${ask}`, 0), "same", "a late second tap changes nothing");
});

test("Undo takes it back, and then the same card can be tapped again", async (t) => {
  const { made, id, run, pass, calls } = await setup(t), ask = made.ask("Which size?"), { answers, sees } = await run();
  made.keeps.run("update asks set answers=? where id=?", JSON.stringify(["Small", "Large"]), ask);
  await sees(ask);
  await until("its answers", () => answers.tap(id, `a${ask}`, 1) === "held");
  assert.equal(answers.tap(id, `a${ask}`, 0), "other");
  const [{ id: held, label }] = answers.of(id);
  assert.equal(label, "Large");
  assert.equal(answers.undo(id, held), true);
  assert.equal(answers.undo(id, held), false);
  pass();
  await pause(60);
  assert.deepEqual(calls(), []);
  answers.tap(id, `a${ask}`, 0);
  pass();
  await until("sent", () => calls().length === 1);
  assert.deepEqual(calls(), [["answer", { id: ask, text: "Small", yes: false }]]);
});

test("a plan that changed while the tap was held is not approved, and the page says so", async (t) => {
  const { made, id, run, pass, briefs, waits, answers: _ } = { ...(await setup(t)), answers: null }, ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, `a${ask}`, 0);
  const next = made.plan({ briefs: [{ ...PLAN.briefs[0], title: "Something else" }] });
  await sees(next);
  assert.equal(answers.tap(id, `a${ask}`, 0), "same");
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.match(answers.of(id)[0].why!, /elsewhere/);
  assert.equal(briefs(), 0);
  assert.equal(answers.tap(id, `a${ask}`, 0), "changed");
  assert.equal(answers.tap(id, `a${next}`, 0), "held", "the new one can still be approved");
});

test("only what a card offers can be tapped", async (t) => {
  const { made, id, run } = await setup(t), ask = made.ask("Which size?"), { answers, sees } = await run();
  await sees(ask);
  for (const [card, pick] of [[`a${ask}`, 0], ["a99", 0], ["q1", 0], ["", 0], ["r-engineer-1", 0], ["r-nobody", 0]] as const) assert.equal(answers.tap(id, card, pick), "changed", card);
  assert.throws(() => answers.tap("nothing", `a${ask}`, 0), /on the list/);
});

test("a lost answer is asked for again and counts once", async (t) => {
  const { stand, made, id, run, pass, calls, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  stand.cut = ["before", "after", "after"];
  answers.tap(id, `a${ask}`, 0);
  pass();
  await until("it's through", () => waits(answers).length === 0);
  assert.equal(calls().length, 3);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
});

test("the app can end in the middle, and the tap still counts once", async (t) => {
  const { stand, made, id, run, pass, waits } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  first.answers.tap(id, `a${ask}`, 0);
  await first.stop();
  stand.cut = ["after"];
  const second = await run();
  pass();
  await until("the team has it, and the app doesn't know", () => stand.calls.length === 1);
  await second.stop();
  const third = await run();
  await until("it's through", () => waits(third.answers).length === 0);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
});

test("a team that was stopped meanwhile gets nothing, now or later", async (t) => {
  const { made, id, run, pass, calls, briefs, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees, teams } = await run();
  await sees(ask);
  answers.tap(id, `a${ask}`, 0);
  made.stop();
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.match(answers.of(id)[0].why!, /isn’t running/);
  assert.equal(answers.tap(id, `a${ask}`, 0), "down");
  made.up();
  await until("it runs again", () => teams.of(id).run === "up");
  await pause(60);
  assert.deepEqual([calls(), briefs()], [[], 0]);
});

test("a team that ended after it had the tap is asked what it kept", async (t) => {
  const { stand, made, id, run, pass, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  stand.cut = ["after"];
  stand.onCall = () => made.stop();
  answers.tap(id, `a${ask}`, 0);
  pass();
  await until("it's through", () => stand.calls.length === 1 && waits(answers).length === 0);
});

test("an agent that can't go on is started again, more than once if need be", async (t) => {
  const { made, id, run, pass, calls, waits } = await setup(t), { answers, teams } = await run(), fails = async () => {
    made.agent({ name: "engineer-1", state: "failed" });
    await until("the page has it", () => teams.of(id).team!.agents.some(({ name, doing }) => name === "engineer-1" && doing === "stuck"));
  };
  for (const n of [1, 2]) {
    await fails();
    assert.equal(answers.tap(id, "r-engineer-1", 0), "held");
    pass();
    await until("it's through", () => calls().length === n && waits(answers).length === 0);
    assert.equal(made.keeps.agent("engineer-1")!.state, "new");
  }
});

test("a note that something wasn't sent goes after a minute, and a team off the list takes its taps along", async (t) => {
  const { store, made, id, run, pass, waits, calls } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, `a${ask}`, 0);
  made.answered(ask);
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  pass(61_000);
  assert.deepEqual(waits(answers), []);
  const next = made.plan(PLAN);
  await sees(next);
  answers.tap(id, `a${next}`, 0);
  store.removeTeam("Trail Map");
  const again = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  pass();
  await pause(60);
  assert.deepEqual([calls().length, answers.of(again)], [1, []]);
});
