import { test } from "node:test";
import assert from "node:assert/strict";
import { Link } from "../src/link.ts";
import { SignedOut } from "../src/device.ts";
import { NotPaired, Refused, Unreachable } from "../src/t3.ts";
import type { Linked } from "../src/board.ts";
import { Standin } from "./standin.ts";
import { Thread } from "./threads.ts";

/** A link to the stand-in whose waits are instant and recorded. */
function setup(thread = new Thread().ask("One").says("First.").end()) {
  const standin = new Standin();
  const project = standin.add("mine", thread);
  const waits: number[] = [];
  let hold = false;
  const link = new Link({
    connect: standin.connect,
    projects: () => [project],
    delay: async (ms) => { waits.push(ms); while (hold) await tick(); await tick(); },
  });
  return { standin, thread, link, waits, hold: (on: boolean) => { hold = on; } };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const until = async (what: string, check: () => boolean) => {
  for (let i = 0; i < 2000; i++) { if (check()) return; await tick(); }
  assert.fail(`never happened: ${what}`);
};
const texts = (link: Link) => link.chat("mine").items.map((item) => item.text);

test("it connects, shows the chat and follows changes", async (t) => {
  const { standin, thread, link } = setup();
  t.after(() => link.stop());
  assert.equal(link.status, "connecting");
  assert.equal(link.chat("mine").loaded, false);
  link.start();
  await until("connected", () => link.status === "connected");
  assert.deepEqual(texts(link), ["One", "First."]);
  assert.equal(link.chat("mine").loaded, true);
  let changes = 0;
  link.on("change", () => changes++);
  thread.ask("Two");
  standin.push("mine");
  assert.deepEqual(texts(link), ["One", "First.", "Two"]);
  assert.ok(changes > 0);
});

test("after a drop it goes on from the last position, and the chat stays there meanwhile", async (t) => {
  const { standin, link, hold } = setup();
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  hold(true);
  standin.drop();
  await until("not connected", () => link.status === "connecting");
  assert.deepEqual(texts(link), ["One", "First."]);
  hold(false);
  await until("connected again", () => link.status === "connected");
  assert.deepEqual(standin.calls.filter(([name]) => name === "follow"), [["follow", "thread-mine", undefined], ["follow", "thread-mine", 1]]);
});

test("it waits 1, 2, 4, 8 and then 10 seconds, and starts again at 1 after a connection", async (t) => {
  const { standin, link, waits } = setup();
  t.after(() => link.stop());
  standin.problem = new Unreachable("x");
  link.start();
  await until("six tries", () => waits.length >= 6);
  assert.deepEqual(waits.slice(0, 6), [1000, 2000, 4000, 8000, 10000, 10000]);
  assert.equal(link.status, "offline");
  standin.problem = null;
  await until("connected", () => link.status === "connected");
  waits.length = 0;
  standin.drop();
  await until("a try", () => waits.length > 0);
  assert.equal(waits[0], 1000);
});

for (const [error, status] of [
  [new Unreachable("x"), "offline"], [new SignedOut("x"), "signed-out"], [new Refused("x"), "refused"],
  [new NotPaired("x"), "not-paired"], [new Error("x"), "connecting"],
] as const) {
  test(`${error.constructor.name} gives ${status}, and it recovers by itself`, async (t) => {
    const { standin, link } = setup();
    t.after(() => link.stop());
    standin.problem = error;
    link.start();
    await until(status, () => link.status === status && standin.calls.length > 1);
    standin.problem = null;
    await until("connected", () => link.status === "connected");
  });
}

test("a T3 version that wasn't tested is only noted, and the tested ones aren't", async (t) => {
  const { standin, link } = setup();
  t.after(() => link.stop());
  standin.version = "0.1.17";
  link.start();
  await until("connected", () => link.status === "connected");
  assert.equal(link.versionNote, "0.1.17");
  for (const [i, version] of ["0.1.16", "0.1.18"].entries()) {
    standin.version = version;
    standin.drop();
    await until(`the note goes with ${version}`, () => link.status === "connected" && standin.connections === i * 2 + 2 && link.versionNote === null);
    standin.version = "0.1.19";
    standin.drop();
    await until("the note is back", () => link.versionNote === "0.1.19");
  }
});

test("sending again with the same id after a drop reaches T3 with the same IDs, and shows once", async (t) => {
  const { standin, link } = setup();
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  standin.dropAfterDispatch = true;
  await assert.rejects(() => link.send("mine", { id: "12345678", text: "Two" }));
  await until("connected again", () => link.status === "connected" && standin.connections === 2);
  await link.send("mine", { id: "12345678", text: "Two" });
  const sent = standin.calls.filter(([name]) => name === "dispatch").map(([, command]) => command);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(texts(link), ["One", "First.", "Two"]);
});

test("nothing is sent while there is no connection", async (t) => {
  const { standin, link } = setup();
  t.after(() => link.stop());
  standin.problem = new Unreachable("x");
  link.start();
  await until("offline", () => link.status === "offline");
  await assert.rejects(() => link.send("mine", { id: "12345678", text: "x" }));
  assert.equal(standin.calls.some(([name]) => name === "dispatch"), false);
});

test("older messages load page by page until 20 more show or the history ends", async (t) => {
  const thread = new Thread();
  for (let i = 0; i < 100; i++) thread.ask(`q${i}`).tool().tool().tool().says(`a${i}`).end();
  thread.from = thread.items.length - 10;
  const { standin, link } = setup(thread);
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  assert.equal(link.chat("mine").items.length, 4);
  await Promise.all([link.older("mine"), link.older("mine")]);
  assert.equal(standin.calls.filter(([name]) => name === "history").length, 2);
  assert.equal(link.chat("mine").items.length, 28);
  while (link.chat("mine").hasOlder) await link.older("mine");
  assert.deepEqual(texts(link), Array.from({ length: 100 }, (_, i) => [`q${i}`, `a${i}`]).flat());
  await link.older("mine");
});

test("a thread in another T3 project is never shown, and doesn't stop the others", async (t) => {
  const standin = new Standin();
  const good = standin.add("good", new Thread().ask("Fine").end());
  const bad = { ...standin.add("bad", new Thread().ask("SECRET").end()), threadProjectId: "elsewhere" };
  const link = new Link({ connect: standin.connect, projects: () => [bad, good], delay: tick });
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  assert.equal(link.chat("bad").refused, "moved");
  assert.deepEqual(link.chat("bad").items, []);
  assert.deepEqual(link.chat("good").items.map((item) => item.text), ["Fine"]);
  assert.equal(standin.connections, 1);
});

test("without projects it still connects, and follows one that is added later", async (t) => {
  const standin = new Standin(), projects: ReturnType<Standin["add"]>[] = [];
  const link = new Link({ connect: standin.connect, projects: () => projects });
  t.after(() => link.stop());
  t.mock.timers.enable({ apis: ["setInterval"] });
  link.start();
  await until("connected", () => link.status === "connected");
  projects.push(standin.add("mine", new Thread().ask("One").end()));
  t.mock.timers.tick(1000);
  await until("the new chat", () => link.chat("mine").loaded);
  assert.deepEqual(texts(link), ["One"]);
  assert.equal(standin.connections, 1);
});

test("a thread deleted in T3 is that project's problem alone, at once and after a new connection", async (t) => {
  const standin = new Standin(), projects = ["mine", "other"].map((id) => standin.add(id, new Thread().ask("One").says(`About ${id}.`).end()));
  const link = new Link({ connect: standin.connect, projects: () => projects, delay: tick });
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  standin.remove("other");
  assert.equal(link.chat("other").refused, "gone");
  assert.deepEqual(link.chat("other").items, []);
  assert.equal(link.status, "connected");
  standin.drop();
  await until("connected again", () => standin.connections === 2 && link.status === "connected");
  assert.equal(link.chat("other").refused, "gone");
  assert.deepEqual(texts(link), ["One", "About mine."]);
  for (let i = 0; i < 50; i++) await tick();
  assert.equal(standin.connections, 2, "it doesn't start over because of the deleted thread");
});

test("older messages that were loaded are still there after T3 starts over with only the recent part", async (t) => {
  const thread = new Thread();
  for (let i = 1; i <= 40; i++) thread.ask(`Question ${i}`).says(`Answer ${i}.`).end();
  thread.from = 60;
  const { standin, link } = setup(thread);
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  await link.older("mine");
  const first = texts(link)[0];
  assert.notEqual(first, "Question 31");
  const seen: string[] = [];
  link.on("change", () => seen.push(texts(link)[0]));
  thread.ask("Meanwhile").says("Something new.").end();
  standin.drop();
  standin.push("mine");
  await until("the new reply", () => texts(link).at(-1) === "Something new.");
  assert.deepEqual([...new Set(seen)], [first], "it never showed less than before");
});

test("trouble with one thread leaves the other projects connected, and it's tried again alone", async (t) => {
  const standin = new Standin(), projects = ["mine", "other"].map((id) => standin.add(id, new Thread().ask("One").says(`About ${id}.`).end()));
  standin.broken.add("thread-other");
  let hold = true;
  const link = new Link({ connect: standin.connect, projects: () => projects, delay: async () => { while (hold) await tick(); } });
  t.after(() => { hold = false; return link.stop(); });
  link.start();
  await until("connected", () => link.status === "connected");
  assert.deepEqual(texts(link), ["One", "About mine."]);
  assert.equal(link.chat("other").refused, "trouble");
  standin.broken.clear();
  hold = false;
  await until("the other one", () => link.chat("other").loaded);
  assert.equal(link.chat("other").refused, null);
  assert.equal(standin.connections, 1);
});

test("a thread in trouble is followed once after a new connection, not twice", async (t) => {
  const standin = new Standin(), projects = ["mine", "other"].map((id) => standin.add(id, new Thread().ask("One").end()));
  standin.broken.add("thread-other");
  const waiting: (() => void)[] = [];
  const link = new Link({ connect: standin.connect, projects: () => projects, delay: () => new Promise((resolve) => waiting.push(resolve)) });
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  standin.broken.clear();
  standin.drop();
  await until("the wait for a new connection", () => waiting.length === 2);
  waiting[1]();
  await until("connected again", () => standin.connections === 2 && link.status === "connected");
  waiting[0]();
  for (let i = 0; i < 50; i++) await tick();
  assert.equal(standin.calls.filter(([name, id]) => name === "follow" && id === "thread-other").length, 2);
});

/** Two projects with linked threads. `active` holds the links whose task isn't done. */
function board() {
  const standin = new Standin(), projects = [standin.add("a", new Thread()), standin.add("b", new Thread())];
  const links: Record<string, Linked[]> = { a: [], b: [] }, active = new Set<number>(), problems: any[] = [], folders: any[] = [];
  standin.folders = [{ id: "t3-a", workspaceRoot: "/work/a" }, { id: "home-a", workspaceRoot: "/home/a" }];
  const link = new Link({
    connect: standin.connect, projects: () => projects, delay: async () => { await new Promise((r) => setTimeout(r, 5)); },
    links: (id) => links[id], active: () => [...active], tendEvery: 5, checkEvery: 40,
    onProblem: (id, problem) => { problems.push([id, problem]); for (const list of Object.values(links)) for (const entry of list) if (entry.id === id) entry.problem = problem; },
    onFolders: (id, roots) => folders.push([id, roots]),
  });
  let count = 0;
  const add = (project: string, threadId: string, { done = false } = {}) => { const id = ++count; links[project].push({ id, taskId: id, threadId, asked: "x", problem: null }); if (!done) active.add(id); return id; };
  const settle = (what: string, check: () => boolean) => waitFor(what, check);
  return { standin, link, links, active, problems, folders, add, settle };
}
async function waitFor(what: string, check: () => boolean) {
  for (const end = Date.now() + 3000; Date.now() < end; await new Promise((r) => setTimeout(r, 2))) if (check()) return;
  assert.fail(`never happened: ${what}`);
}
const follows = (standin: Standin, threadId: string) => standin.calls.filter(([name, id]) => name === "follow" && id === threadId).length;

test("a linked thread is followed live, also one that is linked while the app runs", async (t) => {
  const { standin, link, add, settle, folders } = board(), one = new Thread().ask("x", { from: "agent" }).says("Looking."), two = new Thread();
  one.title = "One";
  const first = add("a", standin.work("a", "one", one));
  t.after(() => link.stop());
  link.start();
  await settle("the thread", () => link.worker("a", first)?.says === "Looking.");
  assert.deepEqual(link.worker("a", first), { title: "One", state: "working", steps: null, says: "Looking.", failed: false, loaded: true, t3: "t3code://threads/env-1/thread-one" });
  let changes = 0;
  link.on("change", () => changes++);
  one.says("Done.").end();
  standin.push("one");
  assert.deepEqual([link.worker("a", first)!.state, link.worker("a", first)!.says], ["done", "Done."]);
  assert.ok(changes > 0);
  const second = add("a", standin.work("a", "two", two));
  await settle("the second", () => link.worker("a", second)?.loaded === true);
  assert.deepEqual(folders.find(([id]) => id === "a"), ["a", { folder: "/work/a", home: "/home/a" }]);
});

test("a thread of another project is noted as such and never followed", async (t) => {
  const { standin, link, add, settle, problems } = board();
  const foreign = add("a", standin.work("b", "foreign", new Thread().ask("SECRET"))), gone = add("a", "thread-nowhere");
  t.after(() => link.stop());
  link.start();
  await settle("both verdicts", () => problems.length === 2);
  assert.deepEqual(problems, [[foreign, "elsewhere"], [gone, "gone"]]);
  assert.deepEqual([link.worker("a", foreign), link.worker("a", gone)], [null, null]);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(problems.length, 2, "the same verdict isn't noted again");
  assert.equal(follows(standin, "thread-foreign"), 0);
});

test("a thread that moves away disappears at once, and comes back when it does", async (t) => {
  const { standin, link, add, settle, problems } = board(), thread = new Thread().ask("x").says("Here."), id = add("a", standin.work("a", "one", thread));
  t.after(() => link.stop());
  link.start();
  await settle("the thread", () => link.worker("a", id)?.loaded === true);
  thread.projectId = "t3-b";
  thread.says("SECRET");
  standin.push("one");
  assert.notEqual(link.worker("a", id)?.says, "SECRET");
  await settle("the verdict", () => problems.length === 1);
  assert.deepEqual([problems, link.worker("a", id)], [[[id, "elsewhere"]], null]);
  assert.deepEqual(link.requests("a", id), { cards: [], line: null, lineId: null });
  thread.projectId = "t3-a";
  await settle("the thread again", () => link.worker("a", id)?.says === "SECRET");
  assert.deepEqual(problems.at(-1), [id, null]);
});

test("finished work isn't followed until it's opened or gets busy", async (t) => {
  const { standin, link, add, settle } = board(), quiet = new Thread().ask("x").says("Result.").end();
  const id = add("a", standin.work("a", "quiet", quiet), { done: true }), other = add("a", standin.work("a", "other", new Thread().ask("x").end()), { done: true });
  t.after(() => link.stop());
  link.start();
  await settle("the first look", () => link.worker("a", id) !== null);
  assert.deepEqual([link.worker("a", id)!.state, link.worker("a", id)!.loaded, follows(standin, "thread-quiet")], ["done", false, 0]);
  link.open("a", id);
  await settle("its result", () => link.worker("a", id)?.says === "Result.");
  standin.threads.get("thread-other")!.ask("Again");
  await settle("the other one waking up", () => link.worker("a", other)?.state === "working" && link.worker("a", other)!.loaded);
});

test("trouble with a linked thread leaves the others and the coordinator alone", async (t) => {
  const { standin, link, add, settle } = board(), bad = add("a", standin.work("a", "bad", new Thread())), good = add("a", standin.work("a", "good", new Thread().ask("x").says("Fine.")));
  standin.broken.add("thread-bad");
  t.after(() => link.stop());
  link.start();
  await settle("the good one", () => link.worker("a", good)?.says === "Fine.");
  assert.equal(link.status, "connected");
  assert.equal(standin.connections, 1);
  standin.broken.clear();
  await settle("the bad one", () => link.worker("a", bad)?.loaded === true);
});

test("after a drop, linked threads are checked and followed again, and shown meanwhile", async (t) => {
  const { standin, link, add, settle } = board(), thread = new Thread().ask("x").says("Before."), id = add("a", standin.work("a", "one", thread));
  t.after(() => link.stop());
  link.start();
  await settle("the thread", () => link.worker("a", id)?.loaded === true && link.ready("a", id));
  standin.problem = new Error("cut");
  standin.drop();
  await settle("the drop", () => link.status !== "connected");
  assert.deepEqual([link.worker("a", id)!.says, link.ready("a", id), link.ready("a", null)], ["Before.", false, false]);
  thread.says("After.");
  standin.problem = null;
  await settle("the news", () => link.worker("a", id)!.says === "After.");
  assert.equal(link.ready("a", id), true);
});

test("a removed link is gone, and so is what was known of it", async (t) => {
  const { standin, link, links, add, settle } = board(), id = add("a", standin.work("a", "one", new Thread().ask("x").wants({ input: "ls" })));
  t.after(() => link.stop());
  link.start();
  await settle("its request", () => link.requests("a", id).cards.length === 1);
  links.a = [];
  assert.deepEqual([link.worker("a", id), link.requests("a", id).cards], [null, []]);
});

test("without any project, a dead connection is noticed at the next question and made anew", async (t) => {
  const standin = new Standin(), link = new Link({ connect: standin.connect, projects: () => [], setups: () => [{ id: "new", threadId: "t", homeT3ProjectId: "h" } as any], delay: tick });
  t.after(() => link.stop());
  link.start();
  await until("connected", () => link.status === "connected");
  standin.drop();
  await assert.rejects(() => link.gate.makeThread("new"));
  await until("connected again", () => link.status === "connected" && standin.connections === 2);
  await link.gate.makeThread("new");
  standin.refuse = "always";
  await assert.rejects(() => link.gate.hello("new"));
  await tick();
  assert.equal(standin.connections, 2, "T3's no isn't a lost connection");
});
