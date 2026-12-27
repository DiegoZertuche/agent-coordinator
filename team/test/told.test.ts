import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { command, TAKES } from "../src/core/commands.ts";
import { Refused } from "../src/core/team.ts";
import { e1, lead, running, you } from "./helpers.ts";

const MINUTE = 60_000, as = (x: any, a: any, args = {}) => command(x.t, a, "told", args), noo = (f: () => Promise<unknown>, r: RegExp) => assert.rejects(f, (e: Error) => e instanceof Refused && r.test(e.message));
/** A team whose notifications are kept here, with a clock that only moves when it is told to. */
async function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 27, 9) }); const x = await running(), heard: string[] = []; x.t.alert = (s) => heard.push(s); x.t.speak();
  /** Time goes by as it does for a program that runs: it looks every few seconds. */
  const pass = (ms: number) => { for (let left = ms; left > 0; left -= 5000) { t.mock.timers.tick(Math.min(left, 5000)); x.t.speak(); } };
  const rows = () => x.store.all("select id, about, told, by from alerts order by id").map((r) => [r.id, r.about, r.told !== null, r.by]);
  return { ...x, heard, pass, rows, sleep: (ms: number) => t.mock.timers.tick(ms) };
}

test("without anyone else who tells the person, a notification comes at once, and once", async (t) => {
  const x = await world(t); await x.t.ask(lead, "tabs or spaces?"); assert.deepEqual(x.heard, ["coordinator needs you: tabs or spaces?"]); x.pass(10 * MINUTE); assert.equal(x.heard.length, 1); assert.deepEqual(x.rows(), [[1, "ask:1", true, "here"]]);
});
test("while another program tells the person, this one is quiet about what that one has told, and only about that", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await x.t.ask(lead, "tabs or spaces?"); await x.t.ask(lead, "which licence?"); assert.deepEqual(x.heard, []);
  await as(x, you, { for: 180, ids: [1] }); x.pass(10 * MINUTE); assert.deepEqual(x.heard, ["coordinator needs you: which licence?"]); assert.deepEqual(x.rows(), [[1, "ask:1", true, "there"], [2, "ask:2", true, "here"]]);
});
test("it speaks up by itself for what nobody has told in time, although the other program goes on saying that it is there", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await x.t.ask(lead, "tabs or spaces?"); for (let i = 0; i < 5; i++) { x.pass(30_000); await as(x, you, { for: 180 }); } assert.deepEqual(x.heard, []); x.pass(30_000); assert.equal(x.heard.length, 1);
});
test("when the other program is gone, everything is told here again, at once from then on", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); x.pass(2 * MINUTE); await x.t.ask(lead, "one?"); assert.equal(x.heard.length, 0); x.pass(MINUTE); assert.equal(x.heard.length, 1, "within the time it had said"); await x.t.ask(lead, "two?"); assert.equal(x.heard.length, 2);
});
test("when it says that it stops, what it had not told comes at once", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await x.t.ask(lead, "one?"); await as(x, you, { for: 0 }); assert.equal(x.heard.length, 1); await x.t.ask(lead, "two?"); assert.equal(x.heard.length, 2);
});
test("what is dealt with meanwhile is not told any more", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await x.t.ask(lead, "one?"); await x.t.answer(you, 1, "yes"); x.pass(10 * MINUTE); assert.deepEqual(x.heard, []); assert.deepEqual(x.rows(), [[1, "ask:1", true, "over"]]);
  await as(x, you, { for: 180 }); await x.t.report(lead, "It works."); x.t.setGoal(you, "next"); x.pass(10 * MINUTE); assert.deepEqual(x.heard, []);
});
test("the time that the computer slept or the team was off counts for nobody", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await x.t.ask(lead, "one?"); x.sleep(3 * 3600_000); x.t.speak(); assert.deepEqual(x.heard, [], "the other program may be about to tell it"); await as(x, you, { for: 180, ids: [1] }); x.pass(10 * MINUTE); assert.deepEqual(x.heard, []);
  await as(x, you, { for: 180 }); await x.t.ask(lead, "two?"); x.t.breathe(); x.sleep(8 * 3600_000); (x.t as any).looked = 0; /* a program that starts has not looked yet */ x.t.goesOn(); x.t.speak(); assert.deepEqual(x.heard, []); x.pass(3 * MINUTE + 5000); assert.deepEqual(x.heard, ["coordinator needs you: two?"], "and then it is told all the same");
});
test("a clock that is set back keeps nobody quiet for longer than another program may ask for", async (t) => {
  const x = await world(t), back = (ms: number) => t.mock.timers.setTime(Date.now() - ms); await as(x, you, { for: 180 }); await x.t.ask(lead, "one?"); back(2 * 3600_000); x.t.speak(); assert.deepEqual(x.heard, [], "the other program is about to tell it"); x.pass(3 * MINUTE + 5000); assert.deepEqual(x.heard, ["coordinator needs you: one?"]);
  await x.t.ask(lead, "two?"); assert.equal(x.heard.length, 2); assert.equal(x.t.rings("coordinator"), true, "it is gone");
  await as(x, you, { for: 180 }); await x.t.ask(lead, "three?"); assert.equal(x.heard.length, 2, "it is there again"); x.pass(3 * MINUTE + 5000); assert.equal(x.heard.length, 3);
  // Set back while the program was off, so it knows nothing of it.
  await as(x, you, { for: 180, phone: true }); await x.t.ask(lead, "four?"); x.store.set("alive", null); back(2 * 3600_000); (x.t as any).looked = 0; x.t.goesOn(); assert.equal(x.t.rings("coordinator"), true); await x.t.ask(lead, "five?"); assert.deepEqual(x.heard.slice(3).sort(), ["coordinator needs you: five?", "coordinator needs you: four?"]);
});
test("a question that is the very first thing after a long sleep waits no longer than any other", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); x.sleep(8 * 3600_000); await x.t.ask(lead, "one?"); assert.deepEqual(x.heard, [], "the other program woke up just now too"); x.pass(3 * MINUTE + 5000); assert.deepEqual(x.heard, ["coordinator needs you: one?"]);
  x.sleep(8 * 3600_000); await as(x, you, { for: 180 }); await x.t.ask(lead, "two?"); assert.equal(x.heard.length, 1, "it has just said that it is there"); x.pass(3 * MINUTE + 5000); assert.equal(x.heard.length, 2);
  const y = await running(); y.t.alert = (s) => x.heard.push(s); y.t.speak(); x.sleep(8 * 3600_000); await y.t.ask(lead, "alone?"); assert.equal(x.heard.length, 3, "at once, if there is no other");
});
test("only the person's own programs can say that, for a few minutes at most", async (t) => {
  const x = await world(t); for (const who of [lead, e1]) await noo(() => as(x, who, { for: 180, ids: [1] }), /only your person/);
  for (const n of [-1, 301, 1e9, 1.5, "180", undefined, null]) await noo(() => as(x, you, { for: n }), /seconds/); for (const ids of ["1", [1.5], [null], ["1"], {}]) await noo(() => as(x, you, { for: 180, ids }), /which/);
  await noo(() => as(x, you, { for: 180, of: "0123456789abcdef" }), /not here any more/); await x.t.ask(lead, "one?"); assert.equal(x.heard.length, 1); assert.ok(TAKES.includes("told"));
});
test("a team without notifications of its own notes that nobody told, and never brings it up later", async (t) => {
  const x = await world(t); x.t.alert = undefined; await x.t.ask(lead, "one?"); assert.deepEqual(x.rows(), [[1, "ask:1", true, "off"]]); x.t.alert = (s) => x.heard.push(s); x.pass(MINUTE); assert.deepEqual(x.heard, []);
});
test("a question that did not go through is not told, and one that did is there even if the program ends right then", async (t) => {
  const x = await world(t); await as(x, you, { for: 180 }); await assert.rejects(x.t.askPerson("coordinator", "one?", "question", undefined, [], () => { throw new Error("full"); })); assert.deepEqual(x.rows(), []);
  await x.t.ask(lead, "two?"); assert.deepEqual(x.rows(), [[1, `ask:${x.t.openAsks()[0].id}`, false, ""]]);
});

/** A turn of this agent ends. Says whether the engine kept the person's phone quiet about it. */
const quiet = async (x: any, a: string) => { const n = x.engine.hushed.length; await x.runner.hook({ event: "Stop", cwd: `/w/${a}` }); return x.engine.hushed.length > n; };
test("the engine does not ring the phone as well for what another program tells there", async (t) => {
  const x = await world(t); await as(x, you, { for: 180, phone: true }); await x.t.ask(lead, "one?"); assert.equal(await quiet(x, "coordinator"), true); await x.t.report(lead, "It works."); assert.equal(await quiet(x, "coordinator"), true);
  await as(x, you, { for: 180 }); assert.equal(await quiet(x, "coordinator"), false, "it tells the person on this computer only"); await as(x, you, { for: 180, phone: true }); x.pass(4 * MINUTE); assert.equal(await quiet(x, "coordinator"), false, "it is gone");
});
test("the phone still rings for an answer to the person, which nobody else tells", async (t) => {
  const x = await world(t); await as(x, you, { for: 180, phone: true }); await x.runner.hook({ event: "UserPromptSubmit", cwd: "/w/engineer-1", prompt: "how is it going?" }); assert.equal(await quiet(x, "engineer-1"), false);
  await x.t.ask(lead, "one?"); await x.runner.hook({ event: "UserPromptSubmit", cwd: "/w/coordinator", prompt: "what do you mean?" }); assert.equal(await quiet(x, "coordinator"), false);
});
test("what the team's program needs is passed on by the coordinator without ringing twice", async (t) => {
  const x = await world(t); await as(x, you, { for: 180, phone: true }); x.store.set("started", String(Date.now() - 25 * 3600_000)); for (let i = 0; i < 3; i++) await x.runner.tick(); assert.equal(x.t.openAsks()[0].kind, "hours"); assert.equal(await quiet(x, "coordinator"), true);
});
