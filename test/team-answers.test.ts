import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { NOT_NEEDED, PUT_AWAY, TeamAnswers } from "../src/team-answers.ts";
import { TeamView } from "../src/team-view.ts";
import { Teams } from "../src/teams.ts";
import { Stays } from "../team/src/core/team.ts";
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
    const teams = new Teams({ store, session: false, home: stand.home, every: 20 }), answers = new TeamAnswers({ store, teams, hold: HOLD, every: 5, again: 20 });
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
  await until("the team has it, and the app doesn't know", () => stand.calls.length > 0);
  await second.stop();
  const third = await run();
  await until("it's through", () => waits(third.answers).length === 0);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
});

test("an answer on its way waits while the team is stopped, and arrives once after that", async (t) => {
  const { made, id, run, pass, calls, briefs, waits } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  first.answers.tap(id, made.card(ask), 0);
  made.stop();
  pass();
  await until("it waits for the team, also if it was on its way just then", () => first.teams.of(id).run === "stopped" && waits(first.answers)[0]?.[1] === "held");
  await pause(60);
  assert.deepEqual([waits(first.answers).map(([, state]) => state), calls(), briefs()], [["held"], [], 0]);
  assert.equal(first.answers.tap(id, made.card(ask), 0), "same", "it's still the answer");
  // The app ends and starts again while the team is stopped.
  await first.stop();
  const { answers, teams } = await run();
  await pause(60);
  await until("it waits here too, also if it was on its way before the team was read", () => waits(answers)[0]?.[1] === "held");
  made.up();
  await until("it runs again", () => teams.of(id).run === "up");
  await until("Undo has its time again", () => answers.of(id)[0]!.due > Date.now() + HOLD / 2);
  assert.deepEqual([calls(), briefs()], [[], 0], "nothing went out before that");
  pass();
  await until("the plan is approved", () => briefs() === PLAN.briefs.length && waits(answers).length === 0);
  assert.equal(calls().length, 1);
});

test("an answer that waits for a stopped team can be taken back, and another one given", async (t) => {
  const { made, id, run, pass, calls, briefs, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees, teams } = await run();
  await sees(ask);
  answers.tap(id, made.card(ask), 0);
  made.stop();
  pass();
  await until("it waits for the team, also if it was on its way just then", () => teams.of(id).run === "stopped" && waits(answers)[0]?.[1] === "held");
  assert.equal(answers.undo(id, answers.of(id)[0].id), true);
  assert.equal(answers.tap(id, made.card(ask), 0), "down", "a new one needs a team that runs");
  made.up();
  await until("it runs again", () => teams.of(id).run === "up");
  pass();
  await pause(60);
  assert.deepEqual([calls(), briefs()], [[], 0]);
});

/** A tap that waits because its team was stopped before it went out. */
async function waiting(t: TestContext) {
  const x = await setup(t), ask = x.made.plan(PLAN), app = await x.run();
  await app.sees(ask);
  app.answers.tap(x.id, x.made.card(ask), 0);
  x.made.stop();
  await until("the page knows that it's stopped", () => app.teams.of(x.id).run === "stopped");
  x.pass();
  await pause(60);
  assert.deepEqual([x.waits(app.answers).map(([, state]) => state), x.calls()], [["held"], []]);
  const state = () => x.waits(app.answers)[0]?.[1];
  return { ...x, ...app, ask, state };
}

test("an answer that waits for a stopped team goes out however long that takes, while the app is there", async (t) => {
  const { made, pass, state, briefs, teams, answers, id } = await waiting(t);
  for (let n = 0; n < 6; n++) { pass(30_000); await pause(60); }
  assert.equal(state(), "held");
  made.up();
  await until("it runs again", () => teams.of(id).run === "up");
  await until("Undo has its time again", () => answers.of(id)[0]!.due > Date.now() + HOLD / 2);
  pass();
  await until("approved", () => briefs() === PLAN.briefs.length);
});

test("an answer that waits for a stopped team isn't sent after the Mac slept, and its card comes back", async (t) => {
  const x = await waiting(t), { made, id, pass, state, calls, briefs, teams, answers, ask } = x;
  pass(DAYS);
  await until("it's dropped", () => state() === "dropped");
  assert.match(shown(x, id, teams).asks[0].note, /waited too long, so nothing was sent/);
  made.up();
  await until("it runs again", () => teams.of(id).run === "up");
  pass(HOLD / 2);
  await pause(60);
  assert.deepEqual([calls(), briefs()], [[], 0]);
  assert.equal(answers.tap(id, made.card(ask), 0), "held");
});

test("an answer that waits for a stopped team isn't sent if its question was dealt with meanwhile", async (t) => {
  const { made, id, pass, state, calls, briefs, teams, answers } = await waiting(t);
  made.keeps.run("update asks set answer='no'");
  made.up();
  await until("it's dropped, without waiting for Undo", () => teams.of(id).run === "up" && state() === "dropped");
  assert.match(answers.of(id)[0].why!, /dealt with elsewhere, so nothing was sent/);
  pass(HOLD / 2);
  await pause(60);
  assert.deepEqual([calls(), briefs()], [[], 0]);
});

test("an answer that waits for a stopped team isn't sent to one that was started over", async (t) => {
  const { made, id, pass, state, calls, briefs, answers, ask } = await waiting(t), [{ at }] = made.keeps.all("select at from asks");
  made.startOver();
  assert.equal(made.plan({ briefs: [{ ...PLAN.briefs[0], title: "Never seen" }] }), ask);
  made.keeps.run("update asks set at=?", at); // the very same card, of another team
  made.up();
  await until("it's dropped", () => state() === "dropped");
  assert.match(answers.of(id)[0].why!, /started over/);
  pass(HOLD / 2);
  await pause(60);
  assert.deepEqual([calls(), briefs()], [[], 0]);
});

test("a tap that a stopped team has already doesn't wait to go out again, also if it leaves no words behind", async (t) => {
  const { stand, store, made, id, run, pass } = await setup(t), ask = made.ask("Enough for now.", "limit", "runner"), { answers, sees, teams } = await run();
  await sees(ask);
  const looks = t.mock.method(teams, "has", async () => null); // nobody can say yet
  stand.cut = ["after"];
  stand.onCall = () => made.stop();
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("it looked more than once", () => looks.mock.callCount() > 1);
  assert.equal(store.teamTaps(id)[0].state, "sending", "it isn't sent, and doesn't wait either");
  looks.mock.restore();
  await until("it's through", () => store.teamTaps(id)[0].state === "sent");
  assert.equal(stand.calls.length, 1);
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
  assert.match(page.line, /earlier version[\s\S]*Start it again/);
  assert.doesNotMatch(page.line, /team-next/, "the page can do that now");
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
  pass(app.answers.of(id).find(({ state }) => state === "held")!.due + 50_000 - Date.now());
  app = await run();
  await until("approved", () => briefs() === 3);
});

test("a tap that was on its way when the app ended goes again within a minute", async (t) => {
  const { stand, made, id, run, pass, waits, briefs } = await setup(t), ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  stand.cut = ["after"];
  first.answers.tap(id, made.card(ask), 0);
  pass();
  await until("the team has it", () => stand.calls.length > 0);
  await first.stop();
  pass(first.answers.of(id)[0].due + 50_000 - Date.now());
  const { answers } = await run();
  await until("it's through", () => waits(answers).length === 0);
  assert.equal(stand.calls[0].args.once, stand.calls[1].args.once);
  assert.equal(made.keeps.all("select 1 from log where kind='plan.approved'").length, 1);
  assert.equal(briefs(), 3);
});

const DAYS = 3 * 24 * 3_600_000;
for (const [what, kind, run_] of [["a plan", "plan", "up"], ["one that leaves no words behind", "limit", "up"], ["a team that's stopped by now", "plan", "stopped"]] as const) test(`a tap from days ago that the team has is through, without being sent again: ${what}`, async (t) => {
  const { stand, store, made, id, run, pass } = await setup(t), ask = kind === "plan" ? made.plan(PLAN) : made.ask("Enough for now.", kind, "runner"), first = await run();
  await first.sees(ask);
  stand.cut = ["after"];
  stand.onCall = () => first.answers.stop(); // before it tries again
  first.answers.tap(id, made.card(ask), 0);
  pass();
  await until("the team has it", () => stand.calls.length === 1);
  await first.stop();
  if (run_ === "stopped") made.stop();
  pass(DAYS);
  await run();
  await until("it's through", () => store.teamTaps(id)[0].state === "sent");
  assert.equal(stand.calls.length, 1);
});

test("a tap from days ago that never got there isn't sent any more, and its card comes back", async (t) => {
  const x = await setup(t), { stand, made, id, run, pass, briefs, waits, calls } = x, ask = made.plan(PLAN), first = await run();
  await first.sees(ask);
  stand.cut = Array(1000).fill("before");
  first.answers.tap(id, made.card(ask), 0);
  pass();
  await until("it's on its way", () => stand.cut.length < 1000);
  await first.stop();
  stand.cut = [];
  pass(DAYS);
  // Nobody knows whether a team has it that takes calls and says nothing. So it waits, and sends nothing meanwhile.
  stand.silent = true;
  const { answers, teams } = await run(), asked = t.mock.method(teams, "has");
  await until("it has looked more than once", () => asked.mock.callCount() > 2);
  assert.equal(waits(answers)[0][1], "sending");
  stand.silent = false;
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.deepEqual([calls(), briefs()], [[], 0]);
  assert.match(shown(x, id, teams).asks[0].note, /waited too long, so nothing was sent/);
  assert.equal(answers.tap(id, made.card(ask), 0), "held");
  pass();
  await until("approved", () => briefs() === 3);
});

test("a tap that the app keeps trying isn't sent after the Mac slept for days", async (t) => {
  const { stand, made, id, run, pass, briefs, waits, calls } = await setup(t), ask = made.plan(PLAN), { answers, sees, teams } = await run(), call = t.mock.method(teams, "call");
  await sees(ask);
  stand.cut = Array(1000).fill("before");
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("it's tried", () => call.mock.callCount() > 1);
  for (let n = 0; n < 4; n++) { // the team is away for a while, and the app is there all the time
    const tries = call.mock.callCount();
    pass(30_000);
    await until("it's tried again", () => call.mock.callCount() > tries + 1);
  }
  const tries = call.mock.callCount();
  pass(DAYS);
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.equal(call.mock.callCount(), tries, "it only looked");
  assert.deepEqual([calls(), briefs()], [[], 0]);
});

test("what a team has done although it failed is never called nothing", async (t) => {
  const { made, id, run, pass, waits } = await setup(t), ask = made.plan(PLAN), { answers, sees } = await run();
  await sees(ask);
  made.team.approve = async () => { throw new Stays("the work is in `team/result` already"); };
  t.mock.method(console, "error", () => {});
  answers.tap(id, made.card(ask), 0);
  pass();
  await until("it's dropped", () => waits(answers)[0]?.[1] === "dropped");
  assert.equal(answers.of(id)[0].why, "The team couldn’t finish it. It said: the work is in `team/result` already");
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

test("a plan that can't be shown isn't approved by a tap, and the user can still ask for changes", async (t) => {
  const { made, id, run, calls } = await setup(t);
  made.keeps.set("plan", JSON.stringify({ briefs: [{ ...PLAN.briefs[0], body: ["First this", "then that"] }] }));
  const ask = made.ask("here is the plan.", "plan"), { answers, teams, sees } = await run();
  await sees(ask);
  assert.equal(answers.tap(id, made.card(ask), 0), "changed");
  assert.deepEqual([answers.of(id), calls()], [[], []]);
  const { at } = teams.of(id).team!.asks[0];
  assert.equal((await teams.call(id, "answer", { id: ask, at, text: "Write it again", yes: false, once: "words", of: made.self })).is, "done");
  await until("it's dealt with", () => teams.of(id).team!.asks.length === 0);
});
test("one tap that can't be looked at holds no other up", async (t) => {
  const { stand, store, made, id, run, pass, calls } = await setup(t), other = stand.make("other", { goal: "Another.", agents: [{ name: "coordinator" }] }), second = store.addTeam({ name: "Other", repo: other.repo, place: other.place }).id;
  const asks = [made.ask("Which?", "question", "coordinator", ["Both"]), other.ask("What?", "question", "coordinator", ["All"])], { answers, teams, sees } = await run();
  await sees(asks[0]);
  await until("the other one too", () => teams.of(second).team?.asks.length === 1);
  answers.tap(id, made.card(asks[0]), 0);
  answers.tap(second, other.card(asks[1]), 0);
  const move = store.moveTeamTap.bind(store), [{ id: odd }] = store.teamTaps(id);
  t.mock.method(store, "moveTeamTap", (...what: Parameters<typeof move>) => { if (what[0] === odd) throw new TypeError("odd"); return move(...what); });
  pass();
  await until("the other team has its answer", () => calls().some(([, args]) => (args as { text?: string }).text === "All"));
});

/** A question with answers, and the user has written something else since. */
async function old(t: TestContext) {
  const app = await setup(t), { made, id, run, pass } = app, ask = made.ask("Which size? I’d take small.", "question", "coordinator", ["Small", "Large"]), now = await run();
  await now.sees(ask);
  const moveOn = async () => {
    pass(1000);
    await made.team.tell({ name: "you", role: "person" }, "coordinator", "How far are we?", true);
    made.hears("coordinator");
    await until("the app has read that", () => now.teams.of(id).team!.said.length > 0);
  };
  return { ...app, ...now, ask, card: made.card(ask), moveOn, answer: () => made.keeps.one("select answer from asks where id=?", ask)!.answer };
}

test("an old question is put away with one tap, and its agent hears that nothing was decided", async (t) => {
  const { made, id, pass, calls, answers, ask, card, moveOn, answer } = await old(t);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "changed", "not while it stands in the chat");
  await moveOn();
  assert.equal(answers.tap(id, card, NOT_NEEDED), "held");
  assert.deepEqual([answers.tap(id, card, NOT_NEEDED), answers.tap(id, card, 0)], ["same", "other"], "two taps at once, or another window");
  const [held] = answers.of(id);
  assert.equal(held.label, "You put this question away");
  assert.equal(answers.undo(id, held.id), true);
  pass();
  await pause(60);
  assert.deepEqual([calls(), answer()], [[], null]);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "held", "after Undo it can be tapped again");
  pass();
  await until("the team has it", () => answer() === PUT_AWAY);
  assert.deepEqual(calls(), [["answer", { id: ask, text: PUT_AWAY, yes: false, reads: true }]]);
  const heard = made.hears("coordinator").join("\n");
  for (const words of [/answering "Which size\? I’d take small\."/, /put this question away/, /Nothing was decided and nothing was approved/, /not a yes/, /ask me again in a new question/]) assert.match(heard, words);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "same", "a late second tap");
});

test("only an old question can be put away: nothing that approves, spends or still stands in the chat", async (t) => {
  const { made, id, answers, sees, moveOn, pass, calls } = await old(t), all: number[] = [];
  for (const kind of ["plan", "review:1", "session:engineer-1", "agent:engineer-1", "hours", "loop:t1", "limit", "quiet"]) all.push(kind === "plan" ? made.plan(PLAN) : made.ask(`About ${kind}?`, kind, "runner"));
  await sees(all.at(-1)!);
  await moveOn();
  for (const one of all) assert.equal(answers.tap(id, made.card(one), NOT_NEEDED), "changed");
  for (const pick of [-2, 2, 99]) assert.equal(answers.tap(id, made.card(1), pick), "changed", String(pick));
  pass(1000);
  const fresh = made.ask("And which colour?");
  await sees(fresh);
  assert.equal(answers.tap(id, made.card(fresh), NOT_NEEDED), "changed");
  pass();
  await pause(60);
  assert.deepEqual(calls(), []);
});

test("putting one away that was settled meanwhile, or whose team is off or from before, does what other answers do", async (t) => {
  const { stand, made, id, pass, answers, ask, card, moveOn, teams, waits } = await old(t);
  await moveOn();
  assert.equal(answers.tap(id, card, NOT_NEEDED), "held");
  made.answered(ask); // withdrawn, or answered on the board's own page
  pass();
  await until("it says so", () => waits(answers)[0]?.[1] === "dropped");
  assert.equal(answers.of(id)[0].why, "This was dealt with elsewhere, so nothing was sent.");
  await until("the app has read that", () => teams.of(id).team!.asks.length === 0);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "changed");
  const next = made.ask("Which colour?");
  pass(1000);
  await made.team.tell({ name: "you", role: "person" }, "coordinator", "And now?", true);
  await until("that's old too", () => teams.of(id).team!.said.length > 1 && teams.of(id).team!.asks.length === 1);
  made.stop();
  await until("it's off", () => teams.of(id).run === "stopped");
  assert.equal(answers.tap(id, made.card(next), NOT_NEEDED), "down");
  stand.old = true;
  made.up();
  await until("it's from before", () => teams.of(id).old);
  assert.equal(answers.tap(id, made.card(next), NOT_NEEDED), "old");
});

for (const word of [["told", "shares"], ["board", "writes"], ["goal", "brings"]] as const) test(`a team from before it took "${word[0]}" lets a question be put away too`, async (t) => {
  const { stand, id, pass, answers, card, moveOn, answer, teams } = await old(t);
  stand.forgets = word[0];
  await until("the app knows", () => teams.of(id)[word[1]] === false);
  await moveOn();
  assert.equal(teams.of(id).old, false);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "held");
  pass();
  await until("the team has it", () => answer() === PUT_AWAY);
});
