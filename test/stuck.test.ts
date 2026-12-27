// What a coordinator is told about its threads: that one failed, waits, went silent, or ended without a word.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Link } from "../src/link.ts";
import { Notes } from "../src/notes.ts";
import { Store } from "../src/store.ts";
import { Stuck } from "../src/stuck.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, START = Date.UTC(2026, 11, 24, 10);
const HEAD = "Some of your threads need a look:\n", FOOT = "\n\nLook into it and update the list with `coord`. If nothing needs the user, end this turn with exactly `Nothing for you.`";
const notice = (runId: string) => `message:launch-notice:here:thread-worker:${runId}`;

/** Juniper's coordinator rests, and its one thread is at work. */
async function setup(t: TestContext, prepare: (threads: { chat: Thread; worker: Thread }) => void = () => {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const dir = join(temp(t), "data"), standin = new Standin();
  const chat = new Thread(), worker = Object.assign(new Thread(), { title: "Checkout on phones" });
  chat.now = worker.now = START - 5 * MINUTE;
  chat.ask("Fix the checkout.").says("I’ve started a thread.").end();
  worker.ask("Brief", { from: "agent" });
  prepare({ chat, worker });
  let store = new Store(dir);
  store.addProject({ ...standin.add("one", chat), name: "Juniper" });
  store.board.addTask("one", { title: "Checkout", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", worker), "Fix it.");
  const connected = () => {
    const link = new Link({ connect: standin.connect, projects: () => store.projects(), links: (id) => store.board.links(id), active: (id) => store.board.active(id), tendEvery: 5 });
    link.start();
    t.after(() => link.stop());
    return link;
  };
  let link = connected(), stuck = new Stuck({ store, link });
  const ready = async () => { while (!link.ready("one", null) || !store.board.links("one").every(({ id }) => link.ready("one", id))) await pause(2); };
  await ready();
  const app = {
    standin, chat, worker, dir, ready,
    get store() { return store; }, get link() { return link; }, get stuck() { return stuck; },
    /** As the notes ask it, every second. */
    async pass(ms: number) {
      for (let left = ms; left > 0; left -= SECOND) { t.mock.timers.tick(SECOND); stuck.next("one"); }
      await pause(0);
    },
    now: () => { const note = stuck.next("one"); return note === null || note === "soon" ? note : note.text; },
    /** What the note says, and that it has arrived. */
    hear() {
      const note = stuck.next("one");
      if (note === null || note === "soon") return note;
      stuck.arrived("one", note.about, "m");
      assert.ok(note.text.startsWith(HEAD) && note.text.endsWith(FOOT), note.text);
      return note.text.slice(HEAD.length, -FOOT.length).split("\n");
    },
    /** The thread's turn ends now. */
    end(how: any = "completed", thread = worker) { thread.now = Date.now() - 2 * MINUTE; thread.says("Done.").end(how); thread.runs.at(-1).completedAt = { epochMilliseconds: Date.now() }; standin.push("worker"); },
    /** Something reaches the coordinator now, in a turn that is over right after. */
    tell(text: string, more: object = {}, from: any = "agent") {
      chat.now = Date.now() - MINUTE;
      chat.ask(text, { from });
      Object.assign(chat.items.at(-1).item, more);
      Object.assign(chat.messages.at(-1), more);
      chat.now = Date.now() - MINUTE;
      chat.says("Nothing for you.").end();
      standin.push("one");
    },
    async restart() { await link.stop(); store.close(); store = new Store(dir); link = connected(); stuck = new Stuck({ store, link }); await ready(); },
  };
  stuck.next("one");
  return app;
}

test("a thread that works: nothing", async (t) => {
  const { pass, now } = await setup(t);
  await pass(10 * MINUTE);
  assert.equal(now(), null);
});

test("a thread that failed: after 2 minutes, once, also after a restart", async (t) => {
  const app = await setup(t);
  app.end("failed");
  assert.equal(app.now(), "soon");
  await app.pass(2 * MINUTE - SECOND);
  assert.equal(app.now(), "soon");
  await app.pass(SECOND);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) failed."]);
  assert.equal(app.now(), null);
  await app.restart();
  await app.pass(10 * MINUTE);
  assert.equal(app.now(), null);
});

test("it failed and works again within 2 minutes: nothing", async (t) => {
  const app = await setup(t);
  app.end("failed");
  await app.pass(MINUTE);
  app.worker.now = Date.now();
  app.worker.ask("Go on", { from: "agent" });
  app.standin.push("worker");
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

for (const how of ["failed", "completed"]) test(`T3's own message about the end is enough: ${how}`, async (t) => {
  const app = await setup(t);
  app.end(how);
  await app.pass(MINUTE);
  app.tell("The thread you launched ended.", { messageId: notice(app.worker.runs.at(-1).id), id: notice(app.worker.runs.at(-1).id) }, "t3");
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

/** The user writes to the thread in the app, and its turn for that ends now. */
const byUser = (app: Awaited<ReturnType<typeof setup>>, how = "completed") => {
  const { worker } = app;
  worker.now = Date.now();
  worker.ask("Try again");
  worker.runs.at(-1).userMessageId = worker.messages.at(-1).id = worker.items.at(-1).item.messageId = `coordinator-ui:one:message:h1:try-${worker.runs.length}`;
  app.end(how);
};
test("it failed, and the user got it going again from its page: the coordinator isn't told that it failed, and gets no turn", async (t) => {
  const app = await setup(t);
  app.end("failed");
  await app.pass(MINUTE);
  byUser(app);
  await app.pass(10 * MINUTE);
  assert.equal(app.now(), null);
  await app.restart();
  await app.pass(10 * MINUTE);
  assert.equal(app.now(), null);
  // If it fails for the user too, somebody has to look at it. And the coordinator's own next turn there counts as always.
  byUser(app, "failed");
  assert.equal(app.now(), "soon");
  await app.pass(2 * MINUTE);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) failed."]);
  app.worker.now = Date.now();
  app.worker.ask("Go on", { from: "agent" });
  app.end();
  assert.equal(app.now(), "soon");
  await app.pass(2 * MINUTE);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) finished, and you haven't heard from it."]);
});

test("T3's message about an earlier turn isn't", async (t) => {
  const app = await setup(t), first = app.worker.runs.at(-1).id;
  app.end();
  app.tell("The thread you launched ended.", { messageId: notice(first), id: notice(first) }, "t3");
  await app.pass(MINUTE);
  app.worker.now = Date.now();
  app.worker.ask("One more thing", { from: "agent" });
  app.standin.push("worker");
  await app.pass(MINUTE);
  app.end();
  await app.pass(2 * MINUTE + SECOND);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) finished, and you haven't heard from it."]);
});

test("a thread that wrote to the coordinator in its last turn has said it, also right before the end", async (t) => {
  const app = await setup(t);
  await app.pass(MINUTE);
  app.tell("I'm done: the button is up.", { senderThreadId: "thread-worker" });
  await app.pass(MINUTE);
  app.end();
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

test("a message from another thread, or from before that turn, doesn't count", async (t) => {
  const app = await setup(t);
  app.tell("An old report.", { senderThreadId: "thread-worker", startedAt: { epochMilliseconds: START - HOUR }, createdAt: { epochMilliseconds: START - HOUR } });
  app.tell("Another one.", { senderThreadId: "thread-other" });
  await app.pass(MINUTE);
  app.end();
  await app.pass(2 * MINUTE + SECOND);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) finished, and you haven't heard from it."]);
});

test("a coordinator that looked at the thread after it ended knows", async (t) => {
  const app = await setup(t);
  app.end();
  await app.pass(MINUTE);
  app.chat.now = Date.now() - 2 * MINUTE;
  app.chat.ask("How is it?").tool({ type: "dynamic_tool", toolName: "mcp__t3-code__t3_thread_read", input: { threadId: "thread-worker" } }).says("It’s done.").end();
  app.standin.push("one");
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

test("a delegated task that T3 has reported is known", async (t) => {
  const app = await setup(t);
  app.end();
  app.chat.subagents = [{ id: "s1", childThreadId: "thread-worker", status: "completed", completedAt: { epochMilliseconds: Date.now() }, completionDelivery: { state: "delivered", observedByRunId: null } }];
  app.standin.push("one");
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

test("a thread that waits for work it handed on isn't finished", async (t) => {
  const app = await setup(t);
  app.worker.runs.at(-1).delegatedCompletion = { disposition: "open" };
  app.worker.subagents = [{ id: "s1", childThreadId: "x", status: "running", updatedAt: { epochMilliseconds: START } }];
  app.end();
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
  app.worker.subagents = [{ id: "s1", childThreadId: "x", status: "completed", updatedAt: { epochMilliseconds: START } }];
  app.standin.push("worker");
  await app.pass(2 * MINUTE + SECOND);
  assert.equal(app.hear()!.length, 1);
});

test("it waits for an answer: after 2 minutes, once for each request, and not if it was answered before", async (t) => {
  const app = await setup(t), line = ["- “Checkout on phones” (thread-worker) waits for an answer. The user sees the request too."];
  app.worker.wants({ input: "npm install x" });
  app.standin.push("worker");
  await app.pass(MINUTE);
  app.worker.resolve();
  app.standin.push("worker");
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
  app.worker.wants({ input: "npm install y" });
  app.standin.push("worker");
  await app.pass(2 * MINUTE + SECOND);
  assert.deepEqual(app.hear(), line);
  await app.pass(HOUR);
  assert.equal(app.now(), null, "a thread that waits isn't silent");
  app.worker.resolve();
  app.worker.wants({ input: "npm install z" });
  app.standin.push("worker");
  await app.pass(2 * MINUTE + SECOND);
  assert.deepEqual(app.hear(), line);
});

test("nothing has changed for 30 minutes: once, until something changes and stops again", async (t) => {
  const app = await setup(t), line = ["- “Checkout on phones” (thread-worker) is working, but nothing has changed for 30 minutes."];
  await app.pass(20 * MINUTE);
  app.worker.now = Date.now() - MINUTE;
  app.worker.tool();
  app.standin.push("worker");
  await app.pass(29 * MINUTE);
  assert.equal(app.now(), null);
  await app.pass(2 * MINUTE);
  assert.deepEqual(app.hear(), line);
  await app.pass(2 * HOUR);
  assert.equal(app.now(), null);
  app.worker.now = Date.now() - MINUTE;
  app.worker.tool();
  app.standin.push("worker");
  await app.pass(31 * MINUTE);
  assert.deepEqual(app.hear(), line);
});

test("snoozing it isn't a change", async (t) => {
  const app = await setup(t);
  for (let i = 0; i < 16; i++) { app.worker.snoozed = { until: Date.now() + 5 * MINUTE, at: Date.now() }; app.standin.push("worker"); await app.pass(2 * MINUTE); }
  assert.equal(app.hear()!.length, 1);
});

test("a night asleep, or an hour without T3, doesn't count as silence", async (t) => {
  const app = await setup(t);
  await app.pass(20 * MINUTE);
  t.mock.timers.tick(9 * HOUR);
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
  app.standin.problem = new Error("off");
  app.standin.drop();
  while (app.link.ready("one", 1)) await pause(2);
  await app.pass(HOUR);
  app.standin.problem = null;
  while (!app.link.ready("one", 1)) await pause(2);
  await app.pass(4 * MINUTE);
  assert.equal(app.now(), null);
  await app.pass(2 * MINUTE);
  assert.equal(app.hear()!.length, 1);
});

test("a task that's done isn't watched any more", async (t) => {
  const app = await setup(t);
  app.end("failed");
  app.store.board.changeTask("one", 1, { state: "done" });
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

test("what had ended long before the app looked for the first time stays quiet, and later turns don't", async (t) => {
  const app = await setup(t, ({ worker }) => { worker.says("Done.").end(); worker.runs[0].completedAt = { epochMilliseconds: START - 5 * HOUR }; });
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
  app.worker.now = Date.now();
  app.worker.ask("More", { from: "agent" });
  app.end("failed");
  await app.pass(2 * MINUTE + SECOND);
  assert.equal(app.hear()!.length, 1);
});

test("what ended while the app was off is told", async (t) => {
  const app = await setup(t);
  await app.link.stop();
  t.mock.timers.tick(8 * HOUR);
  app.end();
  t.mock.timers.tick(HOUR);
  await app.restart();
  await app.pass(3 * MINUTE);
  assert.equal(app.hear()!.length, 1);
});

test("a report further back than T3 sends is looked for before it says that there's none", async (t) => {
  const app = await setup(t);
  await app.pass(MINUTE);
  app.tell("I'm done.", { senderThreadId: "thread-worker" });
  app.end();
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(SECOND); app.chat.now = Date.now(); app.chat.says(`${i}`); }
  app.chat.from = app.chat.items.length - 5;
  // An app that has just started knows only what T3 sends it now.
  await app.restart();
  assert.equal(app.link.heardOf("one", 1), null);
  await until("it looks further back", async () => { await app.pass(SECOND); return app.standin.calls.some(([what]) => what === "history"); });
  await until("the report is there", () => app.link.heardOf("one", 1));
  await app.pass(5 * MINUTE);
  assert.equal(app.now(), null);
});

test("three things at once make one note, sent once while the coordinator rests", async (t) => {
  const app = await setup(t), { store, standin } = app;
  const more = ["Reminder emails", "Welcome page"].map((title, i) => { const thread = Object.assign(new Thread(), { title }); thread.now = START; thread.ask("Brief", { from: "agent" }); store.board.link("one", 1, standin.work("one", `w${i}`, thread), "x"); return thread; });
  await app.ready();
  app.stuck.next("one");
  app.end("failed");
  more[0].wants({ input: "x" });
  more[1].now = Date.now() - 2 * MINUTE;
  more[1].says("Done.").end();
  for (const name of ["w0", "w1"]) standin.push(name);
  app.chat.now = Date.now();
  app.chat.ask("Something else");
  standin.push("one");
  await app.pass(2 * MINUTE + SECOND);
  const notes = new Notes({ store, link: app.link, sources: [app.stuck], every: 5 });
  notes.start();
  t.after(() => notes.stop());
  await pause(60);
  assert.equal(standin.notes.length, 0, "it's in a turn");
  app.chat.says("Yes.").end();
  standin.push("one");
  while (standin.notes.length === 0) await pause(2);
  await pause(100);
  assert.deepEqual(standin.notes, [["thread-one", `${HEAD}- “Checkout on phones” (thread-worker) failed.\n- “Reminder emails” (thread-w0) waits for an answer. The user sees the request too.\n- “Welcome page” (thread-w1) finished, and you haven't heard from it.${FOOT}`]]);
  assert.equal(app.now(), null);
});

test("a thread that waits for its own background command hasn't finished, and too long a silence is told as such", async (t) => {
  const app = await setup(t);
  app.worker.background({ taskId: "b1", kind: "command", awaited: true });
  app.end();
  await app.pass(29 * MINUTE);
  assert.equal(app.now(), null);
  // One command ends and another begins, so something has changed.
  app.worker.background({ taskId: "b2", kind: "command", awaited: true });
  app.standin.push("worker");
  await app.pass(29 * MINUTE);
  assert.equal(app.now(), null);
  await app.pass(2 * MINUTE);
  const line = ["- “Checkout on phones” (thread-worker) is working, but nothing has changed for 30 minutes."];
  assert.deepEqual(app.hear(), line);
  await app.pass(HOUR);
  assert.equal(app.now(), null, "once");
  app.worker.background({ taskId: "b3", kind: "command", awaited: true });
  app.standin.push("worker");
  await app.pass(31 * MINUTE);
  assert.deepEqual(app.hear(), line);
});

test("once that command has ended and the thread says nothing more, it has finished", async (t) => {
  const app = await setup(t);
  app.worker.background({ taskId: "b1", kind: "command", awaited: true });
  app.end();
  await app.pass(5 * MINUTE);
  app.worker.background();
  app.standin.push("worker");
  await app.pass(2 * MINUTE + SECOND);
  assert.deepEqual(app.hear(), ["- “Checkout on phones” (thread-worker) finished, and you haven't heard from it."]);
});
