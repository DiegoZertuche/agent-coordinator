import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { TeamAnswers } from "../src/team-answers.ts";
import { TeamView } from "../src/team-view.ts";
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
  /** What came in, without what says exactly which question of which team it's for. */
  const calls = () => stand.calls.map(({ cmd, args: { once: _, of: _of, at: _at, ...args } }) => [cmd, args]);
  const briefs = () => made.keeps.all("select title from tasks").length;
  const waits = (answers: TeamAnswers) => answers.of(id).map(({ target, state }) => [target, state]);
  return { stand, store, made, id, run, pass, calls, briefs, waits };
}

test("a tap on a plan approves it once, when the time for Undo is over", async (t) => {
  const { made, id, run, pass, calls, briefs, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  assert.equal(answers.tap(id, made.card(ask), 0), "held");
  assert.equal(answers.tap(id, made.card(ask), 0), "same", "a double tap, or a second window");
  pass(HOLD / 2);
  await pause(60);
  assert.deepEqual([calls(), briefs(), waits(answers)], [[], 0, [[made.card(ask), "held"]]]);
  pass(HOLD / 2);
  await until("approved", () => briefs() === 3);
  await until("it's through", () => waits(answers).length === 0);
  pass();
  await pause(60);
  assert.deepEqual(calls(), [["answer", { id: ask, yes: true }]]);
  assert.equal(answers.tap(id, made.card(ask), 0), "same", "a late second tap changes nothing");
});

test("Undo takes it back, and then the same card can be tapped again", async (t) => {
  const { made, id, run, pass, calls } = await setup(t), ask = made.ask("Which size?"), { answers, sees } = await run();
  made.keeps.run("update asks set answers=? where id=?", JSON.stringify(["Small", "Large"]), ask);
  await sees(ask);
  await until("its answers", () => answers.tap(id, made.card(ask), 1) === "held");
  assert.equal(answers.tap(id, made.card(ask), 0), "other");
  const [{ id: held, label }] = answers.of(id);
  assert.equal(label, "Large");
  assert.equal(answers.undo(id, held), true);
  assert.equal(answers.undo(id, held), false);
  pass();
  await pause(60);
  assert.deepEqual(calls(), []);
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("sent", () => calls().length === 1);
  assert.deepEqual(calls(), [["answer", { id: ask, text: "Small", yes: false }]]);
});

test("a plan that changed while the tap was held is not approved, and the page says so", async (t) => {
  const { made, id, run, pass, briefs, waits, answers: _ } = { ...(await setup(t)), answers: null }, ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  const next = made.plan({ briefs: [{ ...PLAN.briefs[0], title: "Something else" }] });
  await sees(next);
  assert.equal(answers.tap(id, made.card(ask), 0), "same");
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.match(answers.of(id)[0].why!, /elsewhere/);
  assert.equal(briefs(), 0);
  assert.equal(answers.tap(id, made.card(ask), 0), "changed");
  assert.equal(answers.tap(id, made.card(next), 0), "held", "the new one can still be approved");
});

test("only what a card offers can be tapped", async (t) => {
  const { made, id, run } = await setup(t), ask = made.ask("Which size?"), { answers, sees } = await run();
  await sees(ask);
  for (const [card, pick] of [[made.card(ask), 0], ["a99", 0], ["q1", 0], ["", 0], ["r-engineer-1", 0], ["r-nobody", 0]] as const) assert.equal(answers.tap(id, card, pick), "changed", card);
  assert.throws(() => answers.tap("nothing", made.card(ask), 0), /on the list/);
});

test("a lost answer is asked for again and counts once", async (t) => {
  const { stand, made, id, run, pass, calls, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  stand.cut = ["before", "after", "after"];
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("it's through", () => waits(answers).length === 0);
  assert.equal(calls().length, 3);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
});

test("the app can end in the middle, and the tap still counts once", async (t) => {
  const { stand, made, id, run, pass, waits } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  first.answers.tap(id, made.card(ask), 0);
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
  answers.tap(id, made.card(ask), 0);
  made.stop();
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.match(answers.of(id)[0].why!, /wasn’t running/);
  assert.equal(answers.tap(id, made.card(ask), 0), "down");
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
  answers.tap(id, made.card(ask), 0);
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
  answers.tap(id, made.card(ask), 0);
  made.answered(ask);
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  pass(61_000);
  assert.deepEqual(waits(answers), []);
  const next = made.plan(PLAN);
  await sees(next);
  answers.tap(id, made.card(next), 0);
  store.removeTeam("Trail Map");
  assert.deepEqual(store.teamTaps(), []);
  const again = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  pass();
  await pause(60);
  assert.deepEqual([calls().length, answers.of(again)], [1, []]);
});

test("a tap says exactly which question of which team it's for", async (t) => {
  const { stand, made, id, run, pass } = await setup(t), ask = made.plan(PLAN), { answers, sees, teams } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("sent", () => stand.calls.length === 1);
  const { once, ...args } = stand.calls[0].args;
  assert.ok(once);
  assert.deepEqual(args, { id: ask, at: teams.of(id).team!.asks[0]?.at ?? made.keeps.one("select at from asks where id=?", ask)!.at, yes: true, of: made.self });
});

/** What the page shows of the team. */
const shown = ({ store }: Awaited<ReturnType<typeof setup>>, id: string, teams: Teams) => new TeamView(() => "env").of(store.teams()[0], teams.of(id), store.teamTaps(id));

test("a team that's started over in the same folder asks anew, although its numbers begin again", async (t) => {
  const x = await setup(t), { made, id, run, pass, waits, briefs } = x, first = made.plan(PLAN), { answers, sees, teams } = await run(), old = made.card(first);
  await sees(first);
  answers.tap(id, old, 0);
  pass();
  await until("it's through", () => waits(answers).length === 0 && briefs() === 3);
  made.startOver();
  const second = made.plan({ briefs: [{ ...PLAN.briefs[0], title: "Something new" }] });
  assert.equal(second, first);
  await until("the new plan is read", () => teams.of(id).team!.asks[0]?.text.includes("Something new"));
  assert.deepEqual(shown(x, id, teams).asks.map((ask) => ask.id), [made.card(second)]);
  assert.equal(answers.tap(id, old, 0), "same", "a late tap on the old one");
  assert.equal(briefs(), 0);
  assert.equal(answers.tap(id, made.card(second), 0), "held");
});

test("a tap that was held for a team that's started over meanwhile approves nothing", async (t) => {
  const { made, id, run, pass, briefs, waits } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  first.answers.tap(id, made.card(ask), 0);
  await first.stop();
  made.startOver();
  made.keeps.run("update asks set at=0"); // even at the same moment, it's another team
  const next = made.plan({ briefs: [{ ...PLAN.briefs[0], title: "Never seen" }] });
  const { answers } = await run();
  pass();
  await until("it's dropped", () => waits(answers).some(([, state]) => state === "dropped"));
  assert.equal(briefs(), 0);
  assert.equal(answers.tap(id, made.card(next), 0), "held");
});

test("a team whose program is from an earlier version gets nothing, and the page says what to do", async (t) => {
  const x = await setup(t), { stand, made, id, run, pass, calls, waits } = x, ask = made.plan(PLAN), { answers, sees, teams } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  stand.old = true;
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.match(answers.of(id)[0].why!, /started again/);
  await until("the page knows", () => teams.of(id).old);
  assert.equal(answers.tap(id, made.card(ask), 0), "old");
  const page = shown(x, id, teams);
  assert.equal(page.old, true);
  assert.match(page.line, /earlier version[\s\S]*team-next down[\s\S]*team-next up/);
  assert.deepEqual(calls(), []);
  stand.old = false;
  await until("it was started again", () => !teams.of(id).old);
  assert.equal(answers.tap(id, made.card(ask), 0), "held");
});

test("a tap that the team can't do isn't tried forever, and its card comes back and says why", async (t) => {
  const x = await setup(t), { made, id, run, pass, calls, briefs, waits } = x, ask = made.plan(PLAN), { answers, sees, teams } = await run(), { tx } = made.keeps;
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  made.keeps.tx = () => { throw new Error("the disk is full\nand more"); };
  t.mock.method(console, "error", () => {});
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.equal(calls().length, 3);
  assert.match(answers.of(id)[0].why!, /couldn’t do it, so nothing changed\. It said: the disk is full$/);
  made.keeps.tx = tx;
  pass(3_600_000);
  const [card] = shown(x, id, teams).asks;
  assert.deepEqual([card.id, /the disk is full/.test(card.note)], [made.card(ask), true], "as long as it waits");
  assert.equal(answers.tap(id, card.id, 0), "held");
  pass();
  await until("approved", () => briefs() === 3);
});

test("a tap on its way says so, and after some tries what's wrong", async (t) => {
  const x = await setup(t), { stand, made, id, run, pass, briefs, waits } = x, ask = made.plan(PLAN), { answers, sees, teams } = await run(), says = () => shown(x, id, teams).settled.map(({ text, undo }) => [text, undo]);
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  assert.deepEqual(says(), [["You approved the plan", true]]);
  let answer = () => {};
  const real = teams.call.bind(teams), calls: string[] = [];
  teams.call = async (...args) => { calls.push(args[2].once); await new Promise<void>((resolve) => { answer = resolve; }); return { is: "unknown" }; };
  pass();
  await until("the first try", () => calls.length === 1);
  assert.deepEqual(says(), [["Your answer is on its way to the team.", null]]);
  for (let n = 2; n <= 4; n++) { answer(); await until("the next try", () => calls.length === n); }
  assert.match(String(says()[0][0]), /doesn’t answer.*keeps trying/);
  assert.equal(waits(answers)[0][1], "sending");
  assert.equal(new Set(calls).size, 1);
  teams.call = real;
  answer();
  await until("approved", () => briefs() === 3 && waits(answers).length === 0);
  assert.equal(stand.calls.length, 1);
});

test("a tap that waited while the app was away goes out within a minute, and later not at all", async (t) => {
  const x = await setup(t), { made, id, run, pass, calls, briefs, waits } = x, ask = made.plan(PLAN);
  let app = await run();
  await app.sees(ask);
  app.answers.tap(id, made.card(ask), 0);
  await app.stop();
  pass(HOLD + 61_000);
  app = await run();
  await until("it's dropped", () => waits(app.answers)[0]?.[1] === "dropped");
  pass(3_600_000);
  assert.match(shown(x, id, app.teams).asks[0].note, /nothing was sent/);
  assert.deepEqual([calls(), briefs()], [[], 0]);
  assert.equal(app.answers.tap(id, made.card(ask), 0), "held");
  await app.stop();
  pass(HOLD + 50_000);
  app = await run();
  await until("approved", () => briefs() === 3);
});

test("a tap on its way goes again however long the app was away", async (t) => {
  const { stand, made, id, run, pass, waits } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  stand.cut = ["after"];
  first.answers.tap(id, made.card(ask), 0);
  pass();
  await until("the team has it", () => stand.calls.length === 1);
  await first.stop();
  pass(24 * 3_600_000);
  const { answers } = await run();
  await until("it's through", () => waits(answers).length === 0);
  assert.equal(stand.calls[0].args.once, stand.calls[1].args.once);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
});

test("a clock that's set back holds a tap no longer than the time for Undo", async (t) => {
  const { made, id, run, pass, briefs, store } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  pass(-3_600_000);
  await until("its time is right again", () => store.teamTaps(id)[0].due <= Date.now() + HOLD);
  assert.equal(briefs(), 0);
  pass();
  await until("approved", () => briefs() === 3);
});

test("a tap that Undo took back at the last moment isn't sent", async (t) => {
  const { store, made, id, run, pass, calls } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  const before = store.teamTaps();
  answers.undo(id, before[0].id);
  let looks = 0;
  t.mock.method(store, "teamTaps", () => { looks++; return before; });
  pass();
  await until("it looked twice", () => looks > 2);
  assert.deepEqual(calls(), []);
});

for (const [what, method] of [["read", "teamTaps"], ["written to", "moveTeamTap"]] as const) test(`a database that can't be ${what} for a while ends nothing, and the tap goes out later`, async (t) => {
  const { store, made, id, run, pass, briefs, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  let tries = 0;
  const locked = t.mock.method(store, method, () => { tries++; throw new Error("database is locked"); });
  pass();
  await until("it tried more than once", () => tries > 2);
  locked.mock.restore();
  await until("approved", () => briefs() === 3 && waits(answers).length === 0);
});
