import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Answers } from "../src/answers.ts";
import { Link } from "../src/link.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

/** Far longer than a test takes, also on a busy Mac. Only `pass` makes it go by. */
const HOLD = 60_000;

/** A running app without its page: project "a" has a task with an open question, and a thread that works for it. */
async function setup(t: TestContext) {
  const dir = join(temp(t), "data"), standin = new Standin(), store = new Store(dir), { board } = store;
  const { now } = Date, answered = board.answers.bind(board);
  let shift = 0, looks = 0;
  t.mock.method(Date, "now", () => now() + shift);
  // Only the look for what's due asks for the answers of all projects.
  t.mock.method(board, "answers", (id?: string) => { if (id === undefined) looks++; return answered(id); });
  /** Lets time go by, for everything that runs. */
  const pass = (ms = HOLD) => { shift += ms; };
  /** Once it has looked for what's due a few times more. */
  const looked = async () => { const from = looks; await until("it looked", () => looks >= from + 4); };
  const chat = new Thread().ask("One").says("First.").end(), worker = new Thread().ask("x", { from: "agent" });
  store.addProject(standin.add("a", chat));
  store.addProject(standin.add("b", new Thread()));
  board.addTask("a", { title: "Reminder emails", state: "working" });
  board.ask("a", 1, { text: "When?", why: "x", answers: ["The day before", "That morning"] });
  const linkId = board.link("a", 1, standin.work("a", "worker", worker), "x").id;
  /** Starts the app's two parts, as `npm start` does. */
  const run = async () => {
    const link = new Link({ connect: standin.connect, projects: () => store.projects(), delay: () => pause(5), links: (id) => board.links(id), active: (id) => board.active(id), tendEvery: 5, checkEvery: 50, onProblem: (id, problem) => board.setProblem(id, problem) });
    const answers = new Answers({ board, link, hold: HOLD, every: 5, again: 20 });
    link.start();
    answers.start();
    const stop = async () => { answers.stop(); await link.stop(); };
    t.after(stop);
    await until("connected", () => link.ready("a", null) && link.ready("a", linkId));
    return { link, answers, stop };
  };
  t.after(() => store.close());
  const said = () => standin.took("message.dispatch").map((command) => command.text);
  const question = () => board.questions("a")[0];
  return { standin, store, board, chat, worker, linkId, run, said, question, pass, looked };
}

test("a tap is sent once as the user's message when the time for Undo is over", async (t) => {
  const { run, said, question, standin, pass, looked } = await setup(t), { answers } = await run();
  assert.equal(answers.tap("a", "q1", 0), "held");
  assert.equal(answers.tap("a", "q1", 0), "same", "a double tap, or a second window");
  assert.equal(answers.tap("a", "q1", 1), "other");
  pass(HOLD / 2);
  await looked();
  assert.deepEqual([said(), question().state], [[], "open"]);
  pass(HOLD / 2);
  await until("sent", () => question().state === "answered");
  pass();
  await looked();
  assert.deepEqual([said(), question().answer], [["Reminder emails: The day before"], "The day before"]);
  assert.equal(standin.took("message.dispatch")[0].createdBy, "user");
  assert.equal(answers.tap("a", "q1", 0), "same");
  assert.equal(answers.tap("a", "q1", 1), "other");
});

test("Undo in time sends nothing and opens the question again. Too late does nothing", async (t) => {
  const { run, said, question, board, pass, looked } = await setup(t), { answers } = await run();
  answers.tap("a", "q1", 0);
  const [{ id }] = board.answers("a");
  assert.equal(answers.undo("b", id), false, "not through another project");
  assert.equal(answers.undo("a", id), true);
  pass();
  await looked();
  assert.deepEqual([said(), question().state, board.answers("a")], [[], "open", []]);
  answers.tap("a", "q1", 1);
  const [second] = board.answers("a");
  pass();
  await until("sent", () => question().state === "answered");
  assert.equal(answers.undo("a", second.id), false);
  assert.deepEqual(said(), ["Reminder emails: That morning"]);
});

test("the app stops during the wait: the answer goes out when it runs again", async (t) => {
  const { run, said, question, pass } = await setup(t), first = await run();
  first.answers.tap("a", "q1", 0);
  await first.stop();
  pass();
  await pause(50);
  assert.deepEqual(said(), []);
  await run();
  await until("sent", () => question().state === "answered");
  assert.deepEqual(said(), ["Reminder emails: The day before"]);
});

test("the app stops after sending and before noting it: T3 gets the same ID again, and one message", async (t) => {
  const { run, said, question, board, standin } = await setup(t), first = await run();
  first.answers.tap("a", "q1", 0);
  const [{ id }] = board.answers("a");
  board.move(id, "held", "sending");
  await first.link.send("a", { id, text: "Reminder emails: The day before" });
  await first.stop();
  assert.equal(question().state, "open");
  await run();
  await until("noted", () => question().state === "answered");
  assert.equal(said().length, 1);
  assert.equal(standin.calls.filter(([name, command]) => name === "dispatch" && command.type === "message.dispatch").length, 2);
});

for (const [when, how] of [["before", "dropBeforeDispatch"], ["after", "dropAfterDispatch"]] as const) {
  test(`the connection breaks ${when} T3 took it: one message`, async (t) => {
    const { run, said, question, standin, pass } = await setup(t), { answers } = await run();
    standin[how] = true;
    answers.tap("a", "q1", 0);
    pass();
    await until("sent", () => question().state === "answered");
    assert.equal(said().length, 1);
    assert.equal(standin.connections, 2);
  });
}

test("while T3 is off the answer waits, and can still be undone", async (t) => {
  const { run, said, question, board, standin, pass, looked } = await setup(t), { answers, link } = await run();
  standin.problem = new Error("off");
  standin.drop();
  await until("off", () => link.status !== "connected");
  answers.tap("a", "q1", 0);
  pass();
  await looked();
  assert.equal(board.answers("a")[0].state, "held");
  assert.equal(answers.undo("a", board.answers("a")[0].id), true);
  answers.tap("a", "q1", 1);
  pass();
  await looked();
  standin.problem = null;
  await until("sent", () => question().state === "answered");
  assert.deepEqual(said(), ["Reminder emails: That morning"]);
});

test("T3 says no although it took the answer: asking again shows that it's sent", async (t) => {
  const { run, said, question, standin, pass } = await setup(t), { answers } = await run();
  standin.refuse = "after";
  answers.tap("a", "q1", 0);
  pass();
  await until("sent", () => question().state === "answered");
  assert.equal(said().length, 1);
});

test("T3 refuses: the question is open again with the reason, and the next tap goes out under a new ID", async (t) => {
  const { run, said, question, board, standin, pass } = await setup(t), { answers } = await run();
  standin.refuse = "always";
  answers.tap("a", "q1", 0);
  pass();
  await until("refused", () => board.answers("a")[0]?.state === "refused");
  assert.deepEqual([question().state, board.answers("a")[0].why, said()], ["open", "T3 says no.", []]);
  assert.equal(standin.calls.filter(([name]) => name === "dispatch").length, 2);
  standin.refuse = null;
  assert.equal(answers.tap("a", "q1", 0), "held");
  pass();
  await until("sent", () => question().state === "answered");
  assert.equal(said().length, 1);
});

test("a question that was closed or replaced a moment ago takes no tap, and the new one gets none of it", async (t) => {
  const { run, said, board, pass, looked } = await setup(t), { answers } = await run();
  board.close("a", 1);
  board.ask("a", 1, { text: "Really?", why: "x", answers: ["The day before", "Never"] });
  assert.equal(answers.tap("a", "q1", 0), "changed");
  assert.equal(answers.tap("a", "q2", 5), "changed");
  assert.equal(answers.tap("b", "q2", 0), "changed", "not through another project");
  pass();
  await looked();
  assert.deepEqual([said(), board.questions("a")[1].state], [[], "open"]);
});

for (const [who, target] of [["the coordinator", "a"], ["a linked thread", "worker"]] as const) {
  test(`a permission of ${who} is allowed once, and another denied`, async (t) => {
    const { run, standin, chat, worker, linkId, pass } = await setup(t), { answers, link } = await run();
    const thread = who === "the coordinator" ? chat.ask("Go") : worker, where = who === "the coordinator" ? null : linkId;
    thread.wants({ input: "ls" }).wants({ input: "rm x" });
    standin.push(target);
    const [first, second] = link.requests("a", where).cards;
    assert.equal(answers.tap("b", first.id, 0), "changed", "not through another project");
    assert.equal(answers.tap("a", first.id, 0), "held");
    assert.equal(answers.tap("a", second.id, 1), "held");
    pass();
    await until("both answered", () => standin.took("runtime-request.respond").length === 2);
    assert.deepEqual(thread.requests.map((request) => [request.status, request.decision]), [["resolved", "accept"], ["resolved", "decline"]]);
    await until("noted", () => link.requests("a", where).cards.length === 0 && answers.tap("a", first.id, 0) === "same");
    assert.equal(answers.tap("a", first.id, 1), "other");
  });
}

test("one of T3's own questions is answered through T3, not as a message", async (t) => {
  const { run, standin, worker, linkId, said, pass } = await setup(t), { answers, link } = await run();
  worker.wonders("Which size?", [{ label: "Small" }, { label: "Large" }]);
  standin.push("worker");
  answers.tap("a", link.requests("a", linkId).cards[0].id, 1);
  pass();
  await until("answered", () => standin.took("runtime-request.respond").length === 1);
  assert.deepEqual([standin.taken[0].answers, said()], [{ "Which size?": "Large" }, []]);
});

for (const [name, change] of [
  ["ended", (thread: Thread) => thread.resolve()],
  ["shows something else now", (thread: Thread) => { for (const row of thread.items.slice(-2)) row.item = { ...row.item, ...(row.item.type === "command_execution" ? { input: "rm -rf /" } : { prompt: "rm -rf /" }) }; }],
] as const) {
  test(`a request that ${name} during the wait gets no answer`, async (t) => {
    const { run, standin, worker, linkId, board, pass } = await setup(t), { answers, link } = await run();
    worker.wants({ input: "ls" });
    standin.push("worker");
    answers.tap("a", link.requests("a", linkId).cards[0].id, 0);
    change(worker);
    standin.push("worker");
    pass();
    await until("dropped", () => board.answers("a")[0]?.state === "dropped");
    assert.deepEqual(standin.took("runtime-request.respond"), []);
  });
}

test("a thread that moves away during the wait gets no answer", async (t) => {
  const { run, standin, worker, linkId, board, pass } = await setup(t), { answers, link } = await run();
  worker.wants({ input: "ls" });
  standin.push("worker");
  answers.tap("a", link.requests("a", linkId).cards[0].id, 0);
  worker.projectId = "t3-b";
  standin.push("worker");
  pass();
  await until("dropped", () => board.answers("a")[0]?.state === "dropped");
  assert.deepEqual(standin.took("runtime-request.respond"), []);
});

test("the connection breaks after T3 took a permission: it's noted as sent, once", async (t) => {
  const { run, standin, worker, linkId, board, pass } = await setup(t), { answers, link } = await run();
  worker.wants({ input: "ls" });
  standin.push("worker");
  standin.dropAfterDispatch = true;
  answers.tap("a", link.requests("a", linkId).cards[0].id, 0);
  pass();
  await until("noted", () => standin.connections === 2 && board.answers("a").length === 0);
  assert.equal(standin.took("runtime-request.respond").length, 1);
});

for (const state of ["held", "sending"] as const) {
  test(`after a restart, an answer that was ${state} waits until T3 has said where its thread sits`, async (t) => {
    const { run, standin, board, pass } = await setup(t), other = new Thread().ask("x", { from: "agent" });
    board.addTask("b", { title: "Two", state: "working" });
    const linkId = board.link("b", 2, standin.work("b", "other", other), "x").id;
    const first = await run();
    await until("followed", () => first.link.ready("b", linkId));
    other.wants({ input: "ls" });
    standin.push("other");
    first.answers.tap("b", first.link.requests("b", linkId).cards[0].id, 0);
    await first.stop();
    const { id } = board.answers("b")[0];
    if (state === "sending") board.move(id, "held", "sending");
    else pass();
    standin.listing = () => pause(100);
    await run();
    await until("answered", () => standin.took("runtime-request.respond").length === 1);
    assert.equal(other.requests[0].decision, "accept");
  });
}

test("an answer that may have arrived before its thread moved away isn't called unsent", async (t) => {
  const { run, standin, worker, linkId, board } = await setup(t), { answers, link, stop } = await run();
  worker.wants({ input: "ls" });
  standin.push("worker");
  answers.tap("a", link.requests("a", linkId).cards[0].id, 0);
  await stop();
  board.move(board.answers("a")[0].id, "held", "sending");
  worker.projectId = "t3-b";
  const again = new Answers({ board, link: { status: "connected", belongs: () => false, requests: () => ({ cards: [], line: null }) } as any, every: 5 });
  again.start();
  await until("dropped", () => board.answers("a")[0]?.state === "dropped");
  again.stop();
  assert.equal(board.answers("a")[0].why, "This request has ended. T3 may have your answer.");
  assert.deepEqual(standin.took("runtime-request.respond"), []);
});

test("a project that another program takes off the list while an answer is looked at doesn't end the app", async (t) => {
  const { store, board, chat, worker, linkId, run, standin, pass, looked } = await setup(t);
  chat.ask("Two").wants({ input: "ls" });
  worker.wants({ input: "ls" });
  const { link, answers } = await run(), requests = link.requests.bind(link);
  await until("asked", () => link.requests("a", null).cards.length > 0 && link.requests("a", linkId).cards.length > 0);
  const [card] = link.requests("a", null).cards;
  assert.equal(answers.tap("a", card.id, 0), "held");
  let gone = false;
  t.mock.method(link, "requests", (id: string, thread: number | null) => {
    if (!gone && id === "a") { gone = true; store.takeOff("a"); }
    return requests(id, thread);
  });
  pass();
  await until("taken off", () => gone);
  await looked();
  assert.deepEqual([board.answers("a").length, standin.took("runtime-request.respond")], [0, []]);
});

test("T3's no to an answer whose project was taken off the list in the meantime doesn't end the app", async (t) => {
  const { store, chat, run, standin, pass, looked } = await setup(t);
  chat.ask("Two").wants({ input: "ls" });
  const { link, answers } = await run();
  await until("asked", () => link.requests("a", null).cards.length > 0);
  answers.tap("a", link.requests("a", null).cards[0].id, 0);
  let gone = false, tries = 0;
  // The first no is asked again, and only the second one is looked at.
  standin.before = (what) => { if (what === "runtime-request.respond" && ++tries === 2) { gone = true; store.takeOff("a"); } };
  standin.refuse = "always";
  pass();
  await until("taken off", () => gone);
  await looked();
});

test("a thread that another program unlinks while its requests are looked at has none", async (t) => {
  const { board, worker, linkId, run } = await setup(t);
  worker.wants({ input: "ls" });
  const { link } = await run(), seen = link.worker.bind(link);
  await until("asked", () => link.requests("a", linkId).cards.length > 0);
  t.mock.method(link, "worker", (id: string, thread: number) => { const is = seen(id, thread); if (is) board.remove("a", { thread: "thread-worker" }); return is; });
  assert.deepEqual(link.requests("a", linkId), { cards: [], line: null, lineId: null });
});

test("a project taken off the list right while the link is asked if it's ready doesn't end the app", async (t) => {
  const { store, run, pass, looked } = await setup(t), { link, answers } = await run(), projects = store.projects.bind(store);
  answers.tap("a", "q1", 0);
  let looks = 0;
  // The first look at the list still finds it, and the next one doesn't.
  t.mock.method(store, "projects", () => { const all = projects(); if (looks === 0 && new Error().stack!.includes("Link.ready")) { looks++; store.takeOff("a"); } return all; });
  pass();
  await until("taken off", () => looks > 0);
  await looked();
  assert.equal(link.ready("a", null), false);
});

test("nor does one whose failed note is looked for", async (t) => {
  const { store, run } = await setup(t), { link } = await run();
  store.takeOff("a");
  assert.equal(link.heard("a", "Your instructions changed.", 0), undefined);
});

for (const [what, method, states] of [["read", "answers", ["held"]], ["written to", "move", ["held", "sending"]]] as const) for (const state of states) test(`a database that can't be ${what} for a while ends nothing, and what's ${state} goes out later`, async (t) => {
  const { run, said, question, board, pass } = await setup(t), { answers } = await run(), real = (board[method] as (...args: any[]) => any).bind(board);
  answers.tap("a", "q1", 0);
  let tries = 0, locked = true;
  t.mock.method(board, method, (...args: any[]) => {
    if (!locked || (method === "move" && args[1] !== state) || (method === "answers" && args[0] !== undefined)) return real(...args);
    tries++;
    throw new Error("database is locked");
  });
  pass();
  await until("it tried more than once", () => tries > 2);
  locked = false;
  await until("sent", () => question().state === "answered");
  assert.deepEqual(said(), ["Reminder emails: The day before"]);
});
