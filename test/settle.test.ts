// When the app settles the threads of done tasks and checked ones in T3, and when it leaves them where they are.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Link } from "../src/link.ts";
import { parts } from "../src/parts.ts";
import { Settle } from "../src/settle.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread, type Notification } from "./threads.ts";
import { pause, until } from "./until.ts";

const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE, START = Date.UTC(2026, 11, 26, 10);

/** Juniper with one task at work. Its thread has ended its turn, and so has one that isn't linked. No phone. */
async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const store = new Store(join(temp(t), "data")), standin = new Standin();
  const chat = new Thread().ask("Go").says("Started.").end(), worker = new Thread().ask("Brief", { from: "agent" }).says("Done.").end(), other = new Thread().ask("Something else").end();
  store.addProject({ ...standin.add("one", chat), name: "Juniper" });
  store.board.addTask("one", { title: "Reminder emails", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", worker), "Write a reminder.");
  standin.work("one", "other", other);
  /** The app, as it starts. */
  const open = async () => {
    const link = new Link({ connect: standin.connect, projects: () => store.projects(), links: (id) => store.board.links(id), active: (id) => store.board.active(id), due: (threadId) => store.board.due(threadId)[0], delay: () => pause(2), tendEvery: 5 });
    link.start();
    t.after(() => link.stop());
    while (link.status !== "connected") await pause(2);
    return { link, settle: new Settle({ store, link }) };
  };
  let app = await open();
  const own = {
    store, standin, chat, worker, other,
    link: () => app.link,
    /** The app is off, and then it's there again. */
    async restart(meanwhile = () => {}) { await app.link.stop(); meanwhile(); app = await open(); },
    /** Lets time go by, with a look every 10 seconds as in the running app. */
    async pass(ms = 0) {
      for (let left = ms; left > 0; left -= 10 * SECOND) { t.mock.timers.tick(Math.min(left, 10 * SECOND)); await app.settle.look(); }
      if (ms === 0) await app.settle.look();
    },
    /** The coordinator says that a thread's work is checked. */
    checked: (name = "worker", project = "one") => { t.mock.timers.tick(1); store.board.check(project, `thread-${name}`); t.mock.timers.tick(1); },
    /** Another agent, such as the coordinator, gives a thread more work, and its turn for that ends. */
    more: (thread: Thread) => { t.mock.timers.tick(1); thread.now = Date.now(); thread.ask("One more thing", { from: "agent" }); thread.settled = { ...thread.settled, override: null }; thread.now = Date.now(); thread.end(); t.mock.timers.tick(1); },
    set: (state: "working" | "done", task = 1, project = "one") => { t.mock.timers.tick(1); store.board.changeTask(project, task, { state }); t.mock.timers.tick(1); },
    sent: () => standin.calls.filter((call) => call[0] === "dispatch").map(([, command]) => command),
    settled: () => standin.took("thread.settle").map(({ threadId }) => threadId),
    async connected() { while (app.link.status !== "connected") await pause(2); },
  };
  return own;
}

test("a turn that ended isn't enough: only once its task is done, the thread is settled, and nothing else is sent", async (t) => {
  const { pass, set, settled, sent, worker } = await setup(t);
  await pass(10 * MINUTE);
  assert.deepEqual(sent(), []);
  set("done");
  await pass();
  assert.deepEqual(sent().map(({ commandId, ...command }) => command), [{ type: "thread.settle", threadId: "thread-worker", expectedLatestRunId: worker.runs[0].id }]);
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a task added as done counts too, and one that's removed doesn't", async (t) => {
  const { pass, store, standin, settled, set } = await setup(t);
  store.board.addTask("one", { title: "Was quick", state: "done" });
  store.board.link("one", 2, standin.work("one", "quick", new Thread().ask("x").end()), "Do it.");
  set("done");
  store.board.remove("one", { task: 1 });
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-quick"]);
});

test("what was done before the app could settle stays as it is, until it's opened and done again", async (t) => {
  const { pass, set, store, settled } = await setup(t);
  set("done");
  store.pages.run("DELETE FROM finished"); // as data of an earlier version has it
  store.board.changeTask("one", 1, { now: "All sent." });
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), []);
  set("working");
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a thread with several tasks waits for all of them, also in another project", async (t) => {
  const { pass, set, store, standin, settled } = await setup(t);
  store.addProject({ ...standin.add("two", new Thread().ask("Go").end()), name: "Cedar", t3ProjectId: "t3-one" });
  const task = store.board.addTask("two", { title: "The same mails", state: "working" }).id;
  store.board.link("two", task, "thread-worker", "Write a reminder.");
  set("done");
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), []);
  set("done", task, "two");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"], "once, not once for each project");
});

test("a task of a project that's off the list doesn't hold a thread back, and settles none", async (t) => {
  const { pass, set, store, standin, settled } = await setup(t);
  store.addProject({ ...standin.add("two", new Thread().ask("Go").end()), name: "Cedar", t3ProjectId: "t3-one" });
  store.board.link("two", store.board.addTask("two", { title: "Old", state: "working" }).id, "thread-worker", "x");
  store.board.link("two", store.board.addTask("two", { title: "Done", state: "done" }).id, "thread-other", "x");
  store.removeProject("Cedar");
  set("done");
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a coordinator's thread is never settled, its own or another one's that a project linked", async (t) => {
  const { pass, store, standin, sent } = await setup(t);
  store.board.link("one", store.board.addTask("one", { title: "Ask Cedar", state: "done" }).id, standin.work("one", "two", new Thread().ask("Go").end()), "x");
  store.addProject({ id: "two", name: "Cedar", t3ProjectId: "t3-two", threadId: "thread-two", threadProjectId: "t3-one" });
  await pass(MINUTE);
  store.removeProject("Cedar");
  await pass(MINUTE);
  assert.deepEqual(sent(), []);
});

test("a coordinator with a file on its way is never settled, also if a done task links its thread, and gets the message", async (t) => {
  const { pass, set, store, link, standin, settled } = await setup(t), all = Buffer.from("three apples");
  // Linked before it became a coordinator. Its own project can't link it.
  store.board.link("one", 1, standin.work("one", "two", new Thread().ask("Go").end()), "x");
  store.addProject({ id: "two", name: "Cedar", t3ProjectId: "t3-two", threadId: "thread-two", threadProjectId: "t3-one" });
  while (!link().chat("two").loaded) await pause(2);
  let go = () => {};
  const gone = new Promise<void>((resolve) => { go = resolve; }), { gate } = link();
  standin.taking = () => gone;
  const upload = gate.upload("two", "file-1", { picture: false, name: "list.txt", type: "text/plain", size: all.length }, (async function* () { yield all; })());
  set("done");
  await pass(2 * MINUTE);
  go();
  await upload;
  await pass(2 * MINUTE);
  await gate.send("two", { id: "message-1", text: "About it", files: ["file-1"] });
  await pass(2 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  assert.deepEqual(standin.took("message.dispatch").map(({ threadId, attachments }) => [threadId, attachments.map((one: any) => one.name)]), [["thread-two", ["list.txt"]]]);
});

test("a thread that T3 has in another project, or no longer has, is left alone", async (t) => {
  const { pass, set, store, standin, worker, sent } = await setup(t);
  worker.projectId = "p-somewhere-else";
  store.board.link("one", 1, "thread-that-is-gone", "x");
  set("done");
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  assert.ok(standin.threads.has("thread-worker"));
});

const queued = (thread: Thread) => { thread.queue("And this", { from: "agent", held: true }); return () => { thread.runs.pop(); }; };
/** Stopped at a usage limit so many minutes after the start of the test. */
const limited = (minutes: number) => ({ status: "failed", lastErrorClass: "usage_limit", latestRunCompletedAt: new Date(START + minutes * MINUTE).toISOString(), usageLimitResetAt: new Date(START + DAY).toISOString() });
/** What T3 may show as open, and how it ends. */
const OPEN: Record<string, (thread: Thread) => () => void> = {
  "works": (thread) => { thread.ask("More", { from: "agent" }); return () => { thread.end(); }; },
  "has an agent's message waiting": queued,
  "has a message waiting that T3's list says nothing about": (thread) => { const over = queued(thread); thread.listed = { handoffBlocked: undefined, status: "interrupted" }; return () => { over(); thread.listed = {}; }; },
  "works on without a turn": (thread) => { thread.listed = { activityRunStatus: "running" }; return () => { thread.listed = {}; }; },
  "asks for a permission": (thread) => { thread.wants({ input: "rm x" }); return () => { thread.resolve(); }; },
  "asks a question": (thread) => { thread.wonders("Which?", [{ label: "A" }]); return () => { thread.resolve(); }; },
  "has a dev server running that nobody waits for": (thread) => { thread.background({ taskId: "b1", kind: "command" }); return () => { thread.background(); }; },
  "waits for a command": (thread) => { thread.background({ taskId: "b1", kind: "command", awaited: true }); return () => { thread.background(); }; },
  "watches a pull request": (thread) => { thread.background({ taskId: "pull-request-watch:1", kind: "monitor" }); return () => { thread.background(); }; },
  "has a kind of work this app doesn't know": (thread) => { thread.background({ taskId: "b1", kind: "something new" }); return () => { thread.background(); }; },
  "has work T3 counts without naming it": (thread) => { thread.listed = { runningSubagentCount: 1 }; return () => { thread.listed = {}; }; },
  "has a guest's message": (thread) => { thread.listed = { pendingGuestMessageCount: 1 }; return () => { thread.listed = {}; }; },
  "goes on after a usage limit": (thread) => { thread.listed = { ...limited(-10), limitRecovery: { runId: thread.runs[0].id, autoResume: true } }; return () => { thread.listed = limited(-10); }; },
  "has just stopped at a usage limit, so T3 may still decide to go on": (thread) => { thread.listed = limited(0); return () => { assert.deepEqual(thread.listed, limited(0), "nothing but time went by"); }; },
  "went on after a usage limit and has just stopped at it again": (thread) => { thread.listed = { ...limited(0), usageLimitResetAt: null, limitRecovery: { runId: "the run before", autoResume: true } }; return () => {}; },
  "is pinned": (thread) => { thread.listed = { pinnedAt: new Date(START).toISOString() }; return () => { thread.listed = {}; }; },
  "isn't to be settled by itself": (thread) => { thread.listed = { autoSettleDisabledAt: new Date(START).toISOString() }; return () => { thread.listed = {}; }; },
  "is archived": (thread) => { thread.listed = { archivedAt: { epochMilliseconds: START } }; return () => { thread.listed = {}; }; },
  "never had a turn": (thread) => { const runs = thread.runs.splice(0); return () => { thread.runs.push(...runs); }; },
  "is still in the app's own snooze": (thread) => { thread.snoozed = { until: Date.now() + 5 * MINUTE, at: Date.now() + 40 }; return () => { assert.ok(thread.snoozed!.until <= Date.now(), "it only ran out"); }; },
};
for (const [why, begin] of Object.entries(OPEN)) test(`a thread that ${why} is left alone, and settled once that's over`, async (t) => {
  const { pass, set, sent, settled, worker } = await setup(t), over = begin(worker);
  set("done");
  await pass(4 * MINUTE);
  assert.deepEqual(sent(), []);
  await pass(MINUTE);
  over();
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("T3 won't go on after a usage limit: a restart that was meant for an earlier turn holds nothing back", async (t) => {
  const { pass, set, settled, worker } = await setup(t);
  worker.listed = { ...limited(-10), limitRecovery: { runId: "the run before", autoResume: true } };
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a task that's open again by then settles nothing", async (t) => {
  const { pass, set, sent, worker } = await setup(t), over = OPEN["has a dev server running that nobody waits for"](worker);
  set("done");
  await pass(MINUTE);
  set("working");
  over();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
});

test("a task that's opened while T3 is being asked settles nothing", async (t) => {
  const { pass, set, sent, standin } = await setup(t);
  set("done");
  // The first list says it's free, and the task is opened during the second.
  let lists = 0;
  standin.listing = (fresh) => { if (fresh && ++lists === 2) set("working"); };
  await pass();
  assert.deepEqual([lists, sent()], [2, []]);
});

test("a long snooze, by hand or by T3, doesn't hold it back: done threads leave Snoozed", async (t) => {
  const { pass, set, settled, worker } = await setup(t);
  worker.snoozed = { until: Date.now() + 30 * DAY, at: Date.now() };
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
  assert.equal(worker.snoozed, null);
});

for (const [what, leave] of Object.entries({
  "the user took it out": ({ standin }) => standin.unsettle("thread-worker"),
  "it got a new message, whose turn is over": ({ standin, worker, link }) => { worker.now = Date.now(); void link; standin.onCommand({ type: "message.dispatch", threadId: "thread-worker", messageId: "m", text: "One more thing" }); worker.end(); },
} as Record<string, (app: Awaited<ReturnType<typeof setup>>) => void>)) test(`settled once for each time the task gets done: ${what}, and it stays out`, async (t) => {
  const app = await setup(t), { pass, set, settled, restart } = app;
  set("done");
  await pass();
  leave(app);
  await pass(30 * MINUTE);
  await restart();
  await pass(30 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("opened, worked on and done again: settled again, also if T3 has it as taken out from before", async (t) => {
  const { pass, set, settled, standin, worker } = await setup(t);
  set("done");
  await pass();
  set("working");
  await pass(MINUTE);
  worker.now = Date.now();
  standin.onCommand({ type: "message.dispatch", threadId: "thread-worker", messageId: "m", text: "Not yet" });
  worker.end();
  await pass(MINUTE);
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker", "thread-worker"]);
});

test("one the user took out of settled before the task was done is theirs", async (t) => {
  const { pass, set, sent, standin } = await setup(t);
  standin.unsettle("thread-worker");
  set("done");
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
});

test("one that was settled already, by the user or by T3, isn't settled again after it comes out", async (t) => {
  const { pass, set, sent, standin, worker } = await setup(t);
  worker.settled = { override: "settled", left: null };
  set("done");
  await pass(MINUTE);
  standin.unsettle("thread-worker");
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
});

test("the user wrote there after the task was done: they're still talking, so it stays. An agent's message only delays it", async (t) => {
  const { pass, set, settled, standin, store, worker } = await setup(t);
  const second = new Thread().ask("Brief", { from: "agent" }).end();
  store.board.link("one", 1, standin.work("one", "second", second), "x");
  for (const thread of [worker, second]) thread.background({ taskId: "b1", kind: "command" });
  set("done");
  await pass(MINUTE);
  worker.now = second.now = Date.now();
  worker.ask("How does it look?").says("Good.").end().background();
  second.ask("Clean up", { from: "agent" }).end().background();
  await pass(5 * MINUTE);
  assert.deepEqual(settled(), ["thread-second"]);
});

test("a message that arrives between the look and the command isn't lost, and the thread is settled after it", async (t) => {
  const { pass, set, sent, settled, standin, worker } = await setup(t);
  set("done");
  standin.before = (what) => {
    if (what !== "thread.settle") return;
    standin.before = () => {};
    worker.now = Date.now();
    worker.queue("From an agent", { from: "agent", held: true });
  };
  await pass(5 * MINUTE);
  assert.equal(sent().length, 1, "T3 said no, and from then on the list shows it");
  assert.deepEqual([settled(), worker.runs.at(-1).status, worker.settled.override], [[], "queued", null]);
  worker.runs.at(-1).status = "completed";
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a waiting message that was taken back or joined the turn: T3 compares with that one, and its list doesn't name it", async (t) => {
  const { pass, set, sent, settled, worker } = await setup(t);
  worker.queue("Never mind");
  worker.runs.at(-1).status = "cancelled";
  set("done");
  await pass();
  assert.deepEqual([settled(), sent()[0].expectedLatestRunId], [["thread-worker"], worker.runs.at(-1).id]);
});

test("a turn that came and went before the app read the thread counts with what it left running", async (t) => {
  const { pass, set, sent, standin, worker } = await setup(t);
  // The thread is free in T3's list. Then a turn starts a dev server and ends, and it's the newest one the app reads.
  let turns = 0;
  standin.beforeRuns = () => { if (++turns === 1) worker.ask("Show it", { from: "agent" }).end().background({ taskId: "b1", kind: "command" }); };
  set("done");
  await pass(5 * MINUTE);
  assert.deepEqual([turns, sent()], [1, []]);
});

test("with a T3 this app wasn't tested with, nothing is settled: it may end something the app doesn't know of", async (t) => {
  const { pass, set, sent, standin, restart, settled } = await setup(t);
  set("done");
  await restart(() => { standin.version = "0.1.99"; });
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  await restart(() => { standin.version = "0.1.18"; });
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

for (const [what, happens] of Object.entries({
  "the answer is lost": (standin) => { standin.dropAfterDispatch = true; },
  "T3 says no although it did it": (standin) => { standin.refuse = "after"; },
} as Record<string, (standin: Standin) => void>)) for (const how of ["runs on", "is started again", "is off while T3 is away"]) for (const then of ["takes it out", "takes it out and writes", "takes it out, and an agent writes"]) test(`${what}, the app ${how}, and the user ${then}: not settled a second time`, async (t) => {
  const { pass, set, settled, standin, worker, restart, connected } = await setup(t);
  set("done");
  happens(standin);
  await pass();
  assert.equal(worker.settled.override, "settled");
  t.mock.timers.tick(SECOND);
  const user = () => {
    standin.unsettle("thread-worker");
    if (then === "takes it out") return;
    worker.now = Date.now();
    if (then === "takes it out and writes") standin.onCommand({ type: "message.dispatch", threadId: "thread-worker", messageId: "m", text: "Wait" });
    else { worker.ask("Wait", { from: "agent" }); worker.settled = { ...worker.settled, override: null }; }
    worker.end();
  };
  if (how === "runs on") user();
  else if (how === "is started again") await restart(user);
  else await restart(() => { t.mock.timers.tick(3 * DAY); user(); });
  await connected();
  await pass(30 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("the command never got there, or T3 says no for a while: settled later, once", async (t) => {
  const { pass, set, settled, standin, connected } = await setup(t);
  set("done");
  standin.dropBeforeDispatch = true;
  await pass();
  await connected();
  standin.refuse = "always";
  await pass(3 * MINUTE);
  assert.deepEqual(settled(), []);
  standin.refuse = null;
  await pass(2 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("done with the app off, or while T3 is away: settled once both are there", async (t) => {
  const { pass, set, settled, standin, restart, connected, store } = await setup(t);
  store.board.addTask("one", { title: "More", state: "working" });
  store.board.link("one", 2, standin.work("one", "more", new Thread().ask("x").end()), "x");
  await restart(() => set("done"));
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
  standin.problem = new Error("off");
  standin.drop();
  set("done", 2);
  await pass(20 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  standin.problem = null;
  await connected();
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker", "thread-more"]);
});

test("one that gets done while another waits is settled at the next look", async (t) => {
  const { pass, set, settled, store, standin, worker } = await setup(t);
  worker.background({ taskId: "b1", kind: "command" });
  store.board.addTask("one", { title: "More", state: "working" });
  store.board.link("one", 2, standin.work("one", "more", new Thread().ask("x").end()), "x");
  set("done");
  await pass(10 * SECOND);
  set("done", 2);
  await pass(10 * SECOND);
  assert.deepEqual(settled(), ["thread-more"]);
});

test("T3's list is asked at most once a minute for threads that wait, and not at all without any", async (t) => {
  const { pass, set, standin, store, worker, link } = await setup(t);
  let lists = 0;
  const { gate } = link(), standing = gate.standing.bind(gate);
  gate.standing = (id) => { lists++; return standing(id); };
  await pass(10 * MINUTE);
  assert.equal(lists, 0);
  worker.background({ taskId: "b1", kind: "command" });
  store.board.link("one", 1, standin.work("one", "second", Object.assign(new Thread().ask("x").end(), { listed: { pinnedAt: "2026-12-01T00:00:00.000Z" } })), "x");
  set("done");
  await pass(10 * MINUTE);
  assert.ok(lists >= 10 && lists <= 11, String(lists));
});

// A thread whose work is checked, while its task waits for the user.

test("the coordinator says that a thread's work is checked: it's settled, and its task stays open", async (t) => {
  const { pass, checked, settled, sent, store, worker } = await setup(t);
  await pass(10 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(sent().map(({ commandId, ...command }) => command), [{ type: "thread.settle", threadId: "thread-worker", expectedLatestRunId: worker.runs[0].id }]);
  await pass(10 * MINUTE);
  assert.deepEqual([settled(), store.board.tasks("one")[0].state], [["thread-worker"], "working"]);
});

test("it's about one thread: a reviewer that still works on the same task stays", async (t) => {
  const { pass, checked, settled, store, standin, set } = await setup(t), reviewer = new Thread().ask("Review it", { from: "agent" });
  store.board.link("one", 1, standin.work("one", "reviewer", reviewer), "Review it.");
  checked();
  await pass(5 * MINUTE);
  reviewer.end();
  await pass(5 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"], "nor does it follow once its turn ended");
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker", "thread-reviewer"], "the task that's done takes the rest, and the first one isn't settled again");
});

for (const [why, begin] of Object.entries(OPEN)) test(`a checked thread that ${why} is left alone, and settled once that's over`, async (t) => {
  const { pass, checked, sent, settled, worker } = await setup(t);
  // What's there when it's checked. A message waits from before that.
  const over = begin(worker);
  checked();
  await pass(4 * MINUTE);
  assert.deepEqual(sent(), []);
  await pass(MINUTE);
  over();
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

/** The thread's program ends after it was checked, or something else does, and T3 wakes the thread for it. */
const woken = async (t: TestContext, from: "itself" | "t3", notification?: Notification) => {
  const own = await setup(t), { pass, checked, sent, standin, worker } = own;
  worker.background({ taskId: "b1", kind: "command", awaited: true });
  checked();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  worker.now = Date.now();
  worker.background().ask("Something has ended", { from, notification });
  standin.push("worker");
  await pass(MINUTE);
  assert.deepEqual(sent(), []);
  return own;
};
const command = (outcome: string, kind = "background_command"): Notification => ({ source: { kind }, outcome });

// T3's list and its stream each have their own word for a command.
for (const kind of ["background_command", "command"]) for (const from of ["itself", "t3"] as const) test(`checked while a program still runs: once that has ended well, T3 wakes the thread (${from}, ${kind}), which is no new work, and it's settled after that`, async (t) => {
  const { pass, settled, store, worker } = await woken(t, from, command("completed", kind));
  worker.says("It passed.").end();
  await pass(MINUTE);
  assert.deepEqual([settled(), store.board.checks("one").size], [["thread-worker"], 1]);
});

for (const [what, from, notification] of [
  ["its tests failed", "itself", command("failed")],
  ["its program was stopped", "itself", command("cancelled")],
  ["its program has news", "itself", command("updated", "command")],
  ["T3 can't say how its program ended", "itself", command("unknown")],
  ["something in the background ended that T3 doesn't name", "itself", { source: { kind: "background_task" }, outcome: "completed" }],
  ["an agent it had started is done", "itself", { source: { kind: "subagent" }, outcome: "completed" }],
  ["a task it had handed on came back", "t3", { source: { kind: "delegated_task", taskIds: ["t"] }, outcome: "completed" }],
  ["a pull request it watches has news", "t3", { source: { kind: "monitor" }, outcome: "completed" }],
  ["T3 went on with a turn that was cut off", "t3", { source: { kind: "system" }, outcome: "updated" }],
  ["there's a kind of end this app doesn't know", "itself", { source: { kind: "something new" }, outcome: "completed" }],
  ["T3 says nothing about why", "t3", undefined],
] as [string, "itself" | "t3", Notification | undefined][]) test(`checked, then ${what}: the thread went on working, so it's settled only after a new check`, async (t) => {
  const { pass, checked, settled, store, worker, restart } = await woken(t, from, notification), noted = store.board.checks("one").size;
  worker.says("Fixed.").end();
  await pass(5 * MINUTE);
  await restart();
  await pass(5 * MINUTE);
  assert.deepEqual({ settled: settled(), noted }, { settled: [], noted: 0 }, "and nobody is told meanwhile that it's checked");
  checked();
  await pass();
  assert.deepEqual([settled(), store.board.checks("one").size], [["thread-worker"], 1]);
});

test("checked and settled while a thread it launched still runs: once that ends, it's back in the list and no longer counts as checked", async (t) => {
  const { pass, checked, settled, standin, store, worker } = await setup(t);
  checked();
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  worker.now = Date.now();
  worker.ask("The thread you launched ended: completed.", { from: "t3", notification: { source: { kind: "system", launchedThreadId: "t" }, outcome: "completed" } }).says("Good.").end();
  worker.settled = { override: null, left: Date.now() };
  standin.push("worker");
  await pass(30 * MINUTE);
  assert.deepEqual([settled(), store.board.checks("one").size], [["thread-worker"], 0]);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker", "thread-worker"]);
});

/** The turn for a program that ended well after the check breaks off. */
const failed = async (t: TestContext) => {
  const own = await woken(t, "itself", command("completed"));
  own.worker.now = Date.now();
  own.worker.end("failed");
  own.worker.listed = { status: "failed" };
  own.standin.push("worker");
  await own.pass(5 * MINUTE);
  assert.deepEqual([own.sent(), own.store.board.checks("one").size], [[], 0]);
  return own;
};
test("a turn that failed after the check keeps the thread in T3's list, also after one that went well, until it's checked again", async (t) => {
  const { pass, checked, sent, settled, worker } = await failed(t);
  worker.now = Date.now();
  worker.ask("Another program has ended", { from: "itself", notification: command("completed") }).end();
  worker.listed = {};
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});
test("a turn that failed after the check, and then its task is done: settled", async (t) => {
  const { pass, set, settled } = await failed(t);
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});
test("a thread that had failed before its coordinator checked it is settled", async (t) => {
  const { pass, checked, more, settled, worker } = await setup(t);
  more(worker);
  worker.runs.at(-1).status = "failed";
  worker.listed = { status: "failed" };
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("more work takes back only the checks before it, also with the app off or a second project", async (t) => {
  const { pass, checked, more, restart, sent, standin, store, worker } = await setup(t), checks = () => ["one", "two"].map((id) => store.board.checks(id).size);
  store.addProject({ ...standin.add("two", new Thread().ask("Go").end()), name: "Cedar", t3ProjectId: "t3-one" });
  store.board.link("two", store.board.addTask("two", { title: "The same mails", state: "working" }).id, "thread-worker", "Write a reminder.");
  worker.background({ taskId: "b1", kind: "command" });
  checked();
  checked("worker", "two");
  await pass(MINUTE);
  assert.deepEqual(checks(), [1, 1]);
  await restart(() => { more(worker); checked("worker", "two"); });
  await pass(MINUTE);
  assert.deepEqual(checks(), [0, 1]);
  checked();
  await pass(MINUTE);
  assert.deepEqual([checks(), sent()], [[1, 1], []]);
});

test("checked and settled, then more work, then checked again: settled only after each check", async (t) => {
  const { pass, checked, more, settled, worker } = await setup(t);
  checked();
  await pass();
  more(worker);
  await pass(30 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker", "thread-worker"]);
  await pass(10 * MINUTE);
  assert.equal(settled().length, 2);
});

test("more work before the app could settle it: the old check settles nothing, also after a restart, and the next one does", async (t) => {
  const { pass, checked, more, sent, settled, worker, restart } = await setup(t);
  worker.background({ taskId: "b1", kind: "command" });
  checked();
  await pass(2 * MINUTE);
  more(worker);
  worker.background();
  await pass(5 * MINUTE);
  await restart();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("more work that joined the turn that was still ending when it was checked counts as well", async (t) => {
  const { pass, checked, sent, settled, worker } = await setup(t);
  worker.now = Date.now();
  worker.ask("And the footer", { from: "agent" });
  checked();
  worker.now = Date.now() + 1;
  worker.steer("The header too", { from: "agent" }).says("Both done.").end();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("work given while the app was off counts as well", async (t) => {
  const { checked, more, pass, restart, sent, worker } = await setup(t);
  await restart(() => { checked(); more(worker); });
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
});

test("checked again while the new work's old check is being looked at: the new one counts", async (t) => {
  const { pass, checked, more, settled, standin, worker } = await setup(t);
  checked();
  more(worker);
  let reads = 0;
  standin.beforeRuns = () => { if (++reads === 1) checked(); };
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("its task done after more work that nobody checked: that settles it, as it always did", async (t) => {
  const { pass, checked, more, set, settled, worker } = await setup(t);
  checked();
  await pass();
  more(worker);
  await pass(5 * MINUTE);
  set("done");
  await pass();
  assert.deepEqual(settled(), ["thread-worker", "thread-worker"]);
});

test("more work after its task was done, and checked: settled again without opening the task", async (t) => {
  const { pass, checked, more, set, settled, worker } = await setup(t);
  set("done");
  await pass();
  more(worker);
  await pass(5 * MINUTE);
  assert.equal(settled().length, 1);
  checked();
  await pass();
  assert.equal(settled().length, 2);
});

test("a done task that's opened again starts over: what was checked before settles nothing", async (t) => {
  const { pass, checked, set, sent, settled, worker } = await setup(t), over = OPEN["has a dev server running that nobody waits for"](worker);
  checked();
  set("done");
  set("working");
  over();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a thread that moves to another task has to be checked for that one, and other words for the same task change nothing", async (t) => {
  const { pass, checked, sent, settled, store, worker } = await setup(t), { board } = store, over = OPEN["has a dev server running that nobody waits for"](worker);
  board.addTask("one", { title: "The footer", state: "working" });
  checked();
  board.link("one", 2, "thread-worker", "Write the footer.");
  over();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  board.link("one", 2, "thread-worker", "Write a footer.");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a thread with a task in each of two projects waits until each of them has it checked or done", async (t) => {
  const { pass, checked, set, settled, store, standin } = await setup(t);
  store.addProject({ ...standin.add("two", new Thread().ask("Go").end()), name: "Cedar", t3ProjectId: "t3-one" });
  const task = store.board.addTask("two", { title: "The same mails", state: "working" }).id;
  for (const name of ["worker", "other"]) store.board.link("two", task, `thread-${name}`, "Write a reminder.");
  store.board.link("one", 1, "thread-other", "x");
  checked();
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), []);
  checked("worker", "two");
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
  // The other way: one of them is done, the other one checked.
  set("done");
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  checked("other", "two");
  await pass(10 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker", "thread-other"]);
});

test("with two projects, more work after the first check has to be checked by both, because nobody can tell whose it was", async (t) => {
  const { pass, checked, more, sent, settled, store, standin, worker } = await setup(t);
  store.addProject({ ...standin.add("two", new Thread().ask("Go").end()), name: "Cedar", t3ProjectId: "t3-one" });
  store.board.link("two", store.board.addTask("two", { title: "The same mails", state: "working" }).id, "thread-worker", "Write a reminder.");
  checked();
  more(worker);
  checked("worker", "two");
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

for (const [what, leave] of Object.entries({
  "the user took it out": ({ standin }) => standin.unsettle("thread-worker"),
  "the user wrote there": ({ standin, worker }) => { worker.now = Date.now(); standin.onCommand({ type: "message.dispatch", threadId: "thread-worker", messageId: "m", text: "One more thing" }); worker.end(); },
} as Record<string, (app: Awaited<ReturnType<typeof setup>>) => void>)) test(`a checked thread: ${what} after it was settled, and it stays out, also after a restart`, async (t) => {
  const app = await setup(t), { pass, checked, settled, restart } = app;
  checked();
  await pass();
  t.mock.timers.tick(SECOND);
  leave(app);
  await pass(30 * MINUTE);
  await restart();
  await pass(30 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("one the user took out of settled is theirs: another check or a task that's done doesn't settle it", async (t) => {
  const { pass, checked, set, settled, standin } = await setup(t);
  checked();
  await pass();
  t.mock.timers.tick(SECOND);
  standin.unsettle("thread-worker");
  checked();
  await pass(5 * MINUTE);
  set("done");
  await pass(5 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("the user wrote there after it was checked and before it could be settled: it stays", async (t) => {
  const { pass, checked, sent, worker } = await setup(t);
  worker.background({ taskId: "b1", kind: "command" });
  checked();
  await pass(MINUTE);
  worker.now = Date.now();
  worker.ask("How does it look?").says("Good.").end().background();
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
});

test("checked with the app off, or while T3 is away: settled once both are there", async (t) => {
  const { pass, checked, settled, standin, restart, connected, store } = await setup(t);
  store.board.link("one", 1, standin.work("one", "more", new Thread().ask("x").end()), "x");
  await restart(() => checked());
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
  standin.problem = new Error("off");
  standin.drop();
  checked("more");
  await pass(20 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
  standin.problem = null;
  await connected();
  await pass(MINUTE);
  assert.deepEqual(settled(), ["thread-worker", "thread-more"]);
});

test("checked, and the answer is lost: a thread the user took out meanwhile isn't settled a second time", async (t) => {
  const { pass, checked, settled, standin, worker, restart, connected } = await setup(t);
  checked();
  standin.dropAfterDispatch = true;
  await pass();
  assert.equal(worker.settled.override, "settled");
  t.mock.timers.tick(SECOND);
  await restart(() => standin.unsettle("thread-worker"));
  await connected();
  await pass(30 * MINUTE);
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("checked, and an agent's message arrives between the look and the command: T3 refuses, and it needs a new check", async (t) => {
  const { pass, checked, sent, settled, standin, worker } = await setup(t);
  checked();
  standin.before = (what) => {
    if (what !== "thread.settle") return;
    standin.before = () => {};
    worker.now = Date.now();
    worker.ask("From the coordinator", { from: "agent" }).end();
  };
  await pass(5 * MINUTE);
  assert.deepEqual([sent().length, settled()], [1, []]);
  checked();
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a checked thread in another T3 project, a coordinator's own, or with a T3 this app wasn't tested with is left alone", async (t) => {
  const { pass, checked, sent, settled, store, standin, worker, restart } = await setup(t);
  store.board.link("one", 1, standin.work("one", "two", new Thread().ask("Go").end()), "x");
  store.addProject({ id: "two", name: "Cedar", t3ProjectId: "t3-two", threadId: "thread-two", threadProjectId: "t3-one" });
  worker.projectId = "p-somewhere-else";
  for (const name of ["worker", "two"]) checked(name);
  await pass(5 * MINUTE);
  worker.projectId = "t3-one";
  await restart(() => { standin.version = "0.1.99"; });
  await pass(5 * MINUTE);
  assert.deepEqual(sent(), []);
  await restart(() => { standin.version = "0.1.18"; });
  await pass();
  assert.deepEqual(settled(), ["thread-worker"]);
});

test("a check goes with its link: a thread that's linked again has to be checked again", async (t) => {
  const { pass, checked, sent, store, worker } = await setup(t), over = OPEN["has a dev server running that nobody waits for"](worker);
  checked();
  store.board.remove("one", { thread: "thread-worker" });
  assert.throws(() => store.board.check("one", "thread-worker"), /no linked thread thread-worker/);
  store.board.link("one", 1, "thread-worker", "Write a reminder.");
  over();
  await pass(5 * MINUTE);
  assert.deepEqual([sent(), [...store.board.checks("one")]], [[], []]);
});

test("a checked thread of an archived project is settled too, and one that got more work while it was archived counts as unchecked once it's back", async (t) => {
  const { pass, checked, settled, store, worker, more, standin } = await setup(t);
  store.board.link("one", 1, standin.work("one", "reviewer", new Thread().ask("Look").says("Fine.").end()), "Look at it.");
  checked("reviewer");
  store.archive("one");
  checked();
  await pass();
  assert.deepEqual(settled().sort(), ["thread-reviewer", "thread-worker"]);
  more(worker);
  standin.push("worker");
  await until("the check is taken back", async () => { await pass(); return store.board.checks("one").size === 1; });
  store.bringBack("one");
  await pass(10 * MINUTE);
  const [link, reviewer] = store.board.links("one");
  assert.deepEqual([[...store.board.checks("one").keys()], link.threadId, settled().length], [[reviewer.id], "thread-worker", 2], "the other check is as good as before");
  checked();
  await pass(MINUTE);
  assert.deepEqual(settled().filter((id) => id === "thread-worker").length, 2);
});

test("checked before it was archived, and then more work before the app could settle it: that check settles nothing, archived or back", async (t) => {
  const { pass, checked, settled, store, worker, more, restart } = await setup(t);
  checked();
  await restart(() => { store.archive("one"); more(worker); });
  await pass(10 * MINUTE);
  store.bringBack("one");
  await pass(10 * MINUTE);
  assert.deepEqual([settled(), store.board.checks("one").size], [[], 0]);
});

test("the running app settles a thread without a phone, after coord changed the task from outside", async (t) => {
  const dir = temp(t), store = new Store(join(dir, "data")), standin = new Standin();
  store.addProject({ ...standin.add("one", new Thread().ask("Go").says("Nothing for you.").end()), name: "Juniper" });
  store.board.addTask("one", { title: "Checkout", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", new Thread().ask("Brief", { from: "agent" }).end()), "Fix it.");
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", tendEvery: 5, settleEvery: 5, noteWait: 3_600_000 });
  t.after(async () => { await app.stop(); store.close(); });
  app.start();
  await pause(50);
  assert.deepEqual(standin.took("thread.settle"), []);
  const outside = new Store(join(dir, "data"));
  outside.board.changeTask("one", 1, { state: "done" });
  outside.close();
  await until("it's settled", () => standin.took("thread.settle").length > 0);
  assert.deepEqual(standin.took("thread.settle").map(({ threadId }) => threadId), ["thread-worker"]);
});

test("the running app takes a check back within a second or so once the thread gets more work", async (t) => {
  const dir = temp(t), store = new Store(join(dir, "data")), standin = new Standin(), worker = new Thread().ask("Brief", { from: "agent" }).end();
  store.addProject({ ...standin.add("one", new Thread().ask("Go").says("Nothing for you.").end()), name: "Juniper" });
  store.board.addTask("one", { title: "Checkout", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", worker), "Fix it.");
  // Settling itself is only looked at much later.
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", tendEvery: 5, settleEvery: 3_600_000, noteWait: 3_600_000 });
  t.after(async () => { await app.stop(); store.close(); });
  app.start();
  await until("it's followed", () => app.link.latest("one", 1) !== null);
  store.board.check("one", "thread-worker");
  await pause(20);
  worker.now = Date.now();
  worker.ask("The footer too", { from: "agent" });
  standin.push("worker");
  await until("the check is gone", () => store.board.checks("one").size === 0);
});
