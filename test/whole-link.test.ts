// Following all of a linked thread: older parts, breaks, and a thread that leaves the project while they load.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Linked } from "../src/board.ts";
import { NotAllowed } from "../src/gate.ts";
import { Link } from "../src/link.ts";
import { Standin } from "./standin.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

/** Turns with a number each: 5 rows, of which the page shows 4 and folds one more. */
const long = (turns: number, loaded: number) => {
  const thread = new Thread();
  for (let i = 1; i <= turns; i++) thread.ask(`Question ${i}`, { from: "agent", sender: "thread-a" }).says(`Remark ${i}`).tool().tool().says(`Answer ${i}`).end();
  thread.from = (turns - loaded) * 5;
  return Object.assign(thread, { title: "The long one" });
};
async function setup(t: TestContext, thread: Thread, { opened = true } = {}) {
  const standin = new Standin(), projects = [{ ...standin.add("a", new Thread()), name: "Juniper" }, { ...standin.add("b", new Thread()), name: "Postcard" }], problems: any[] = [];
  const row = (id: number, threadId: string): Linked => ({ id, taskId: 1, threadId, asked: "x", problem: null }), links: Record<string, Linked[]> = { a: [row(1, standin.work("a", "long", thread)), row(2, standin.work("a", "old", Object.assign(new Thread(), { title: "Old phones" })))], b: [] };
  const link = new Link({ connect: standin.connect, projects: () => projects, delay: () => pause(5), links: (id) => links[id], active: () => [1, 2], tendEvery: 5, checkEvery: 60_000, onProblem: (_, problem) => { problems.push(problem); } });
  t.after(() => link.stop());
  link.start();
  await until("the thread", () => link.ready("a", 1) && link.ready("a", 2));
  if (opened) link.open("a", 1);
  const items = () => link.whole("a", 1)?.items ?? [], texts = () => items().map(({ text }) => text), asked = () => standin.calls.filter(([what, id]) => what === "history" && id === "thread-long").length;
  return { standin, projects, links, link, items, texts, asked, problems, thread, first: () => texts()[0] };
}
/** Every number once, in order, from one to the last. */
const inOrder = (texts: string[], from: number, to: number) => assert.deepEqual(texts.filter((text) => /^(Question|Answer) /.test(text)), Array.from({ length: to - from + 1 }, (_, i) => [`Question ${from + i}`, `Answer ${from + i}`]).flat());

test("only an opened thread is read, with who wrote what", async (t) => {
  const { link, items, standin, thread } = await setup(t, long(2, 2), { opened: false });
  assert.equal(link.whole("a", 1), null);
  link.open("a", 1);
  assert.deepEqual(items().slice(0, 2).map(({ who, from, project }) => [who, from, project]), [["from", "Juniper", "a"], ["work", undefined, undefined]]);
  for (const [sender, name] of [["thread-b", "Postcard"], ["thread-old", "Old phones"], ["thread-nobody", "another agent"]]) {
    thread.ask("Hi", { from: "agent", sender }).end();
    standin.push("long");
    assert.equal(items().at(-1)!.from, name);
  }
  standin.threads.get("thread-old")!.title = "Older phones";
  standin.push("old");
  assert.equal(items().at(-2)!.from, "Older phones");
  assert.throws(() => link.open("a", 9), NotAllowed);
});

test("older parts load on the way up, to the first message, each once, also if two devices ask together", async (t) => {
  const { link, texts, asked, items } = await setup(t, long(40, 6));
  inOrder(texts(), 35, 40);
  const before = items().filter(({ behind }) => !behind).length;
  await Promise.all([link.older("a", 1), link.older("a", 1)]);
  assert.equal(asked(), 2, "the same two parts for both");
  assert.ok(items().filter(({ behind }) => !behind).length >= before + 20);
  inOrder(texts(), 23, 40);
  for (let i = 0; i < 20 && link.whole("a", 1)!.hasOlder; i++) await link.older("a", 1);
  inOrder(texts(), 1, 40);
  assert.deepEqual([items()[0].brief, new Set(items().map(({ id }) => id)).size === items().length], [true, true]);
  const count = asked();
  await link.older("a", 1);
  assert.equal(asked(), count, "there's nothing more to ask for");
});

test("T3 goes away while an older part loads: what's there stays, and it loads once T3 is back", async (t) => {
  const { link, texts, standin } = await setup(t, long(40, 6));
  standin.beforeHistory = () => { standin.problem = new Error("away"); standin.drop(); };
  await assert.rejects(link.older("a", 1));
  inOrder(texts(), 35, 40);
  standin.beforeHistory = () => {};
  standin.problem = null;
  await until("T3 is back", () => link.ready("a", 1));
  inOrder(texts(), 35, 40);
  await link.older("a", 1);
  inOrder(texts(), 23, 40);
});

test("an answer that comes late, after T3 has sent the thread anew, adds nothing twice", async (t) => {
  const { link, texts, standin, thread } = await setup(t, long(40, 6));
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  standin.beforeHistory = () => held;
  const older = link.older("a", 1);
  thread.ask("Question 41", { from: "agent", sender: "thread-a" }).says("Answer 41").end();
  thread.from += 10; // T3 sends the latest turns only
  standin.push("long");
  standin.beforeHistory = () => {};
  go();
  await older;
  await until("the new one, with what was there before", () => texts().includes("Answer 41") && texts().includes("Question 35"));
  const [first] = texts().filter((text) => text.startsWith("Question"));
  inOrder(texts(), Number(first.split(" ")[1]), 41);
});

test("after a break the parts that were loaded come back, and until then it stays as it was", async (t) => {
  const { link, texts, first, standin, thread } = await setup(t, long(40, 6));
  await link.older("a", 1);
  await link.older("a", 1);
  const was = first(), seen = new Set<string>();
  link.on("change", () => seen.add(first()));
  thread.ask("Meanwhile").says("Something new.").end();
  let lost = 0;
  standin.beforeHistory = () => { if (++lost === 1) standin.drop(); }; // and once more, while they come back
  standin.drop();
  await until("the new reply", () => texts().at(-1) === "Something new.");
  assert.deepEqual([[...seen], first()], [[was], was], "it never showed less than before");
  assert.ok(lost > 1);
});
test("if T3 is there but doesn't give the parts from before, what's new shows all the same", async (t) => {
  const { link, texts, standin, thread } = await setup(t, long(40, 6));
  await link.older("a", 1);
  thread.ask("Meanwhile").says("Something new.").end();
  standin.beforeHistory = () => { throw new Error("no"); };
  standin.drop();
  await until("the new reply", () => texts().at(-1) === "Something new.");
});

test("a thread that leaves the project while an older part loads shows nothing of that part, and then nothing at all", async (t) => {
  const { link, texts, standin, thread, problems } = await setup(t, long(40, 6));
  standin.beforeHistory = () => { thread.projectId = "t3-b"; };
  await assert.rejects(link.older("a", 1), NotAllowed);
  assert.ok(!texts().includes("Question 34"));
  await until("it's noted", () => problems.length === 1);
  assert.deepEqual([problems, link.whole("a", 1)], [["elsewhere"], null]);
  await assert.rejects(link.older("a", 1), NotAllowed, "also once that's known");
  assert.equal(link.whole("a", 1), null);
});
test("while T3 is away nobody is told that the thread isn't theirs, only that it didn't work", async (t) => {
  const { link, texts, standin } = await setup(t, long(40, 6)), had = texts();
  standin.problem = new Error("cut");
  standin.drop();
  await until("it's noticed", () => link.status !== "connected");
  await assert.rejects(link.older("a", 1), (error: Error) => !(error instanceof NotAllowed));
  assert.deepEqual(texts(), had);
  standin.problem = null;
  await until("it's back", () => link.ready("a", 1));
  await link.older("a", 1);
  assert.ok(texts().length > had.length);
});

test("nobody loads parts of a thread that isn't open here, or not linked", async (t) => {
  const { link, asked } = await setup(t, long(40, 6), { opened: false });
  await assert.rejects(async () => link.older("a", 1), (error) => !(error instanceof NotAllowed), "so a page that asks waits before it asks again");
  for (const id of [9, NaN]) await assert.rejects(async () => link.older("a", id), NotAllowed);
  assert.equal(asked(), 0);
});

test("a thread with only its first message, one without any, and one that finished long ago can all be read", async (t) => {
  const { link, texts, items } = await setup(t, new Thread().ask("The whole brief", { from: "agent", sender: "thread-a" }));
  assert.deepEqual([texts(), items()[0].brief, link.whole("a", 1)!.replying], [["The whole brief"], true, true]);
  link.open("a", 2);
  assert.deepEqual([link.whole("a", 2)!.items, link.whole("a", 2)!.loaded], [[], true]);
});
