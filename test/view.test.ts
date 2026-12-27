import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Instructions } from "../src/instructions.ts";
import { Left } from "../src/left.ts";
import { Link } from "../src/link.ts";
import { Store } from "../src/store.ts";
import { suggest } from "../src/suggest.ts";
import { View } from "../src/view.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const LINE = "When should reminders go out? (The day before / That morning)";

/** Project "a" with a task and two threads, one of them for that task. */
async function setup(t: TestContext, chat = new Thread().ask("One").says("First.").end()) {
  const standin = new Standin(), dir = join(temp(t), "data"), store = new Store(dir), { board } = store;
  store.addProject(standin.add("a", chat));
  store.addProject(standin.add("b", new Thread()));
  board.addTask("a", { title: "Reminder emails", now: "Written.", steps: ["Write", "Try"], stepsDone: 1, state: "working" });
  board.addTask("a", { title: "Checkout", state: "working" });
  const worker = new Thread().ask("SECRET BRIEF", { from: "agent" }).says("**Half** done."), other = new Thread();
  worker.title = "Write the email";
  other.title = "Fit checkout";
  board.link("a", 1, standin.work("a", "worker", worker), "Write a short reminder.");
  board.link("a", 2, standin.work("a", "other", other), "Fit it.");
  const link = new Link({ connect: standin.connect, projects: () => store.projects(), links: (id) => board.links(id), active: (id) => board.active(id), tendEvery: 5, onProblem: (id, problem) => board.setProblem(id, problem) });
  t.after(async () => { await link.stop(); store.close(); });
  link.start();
  while (!link.ready("a", 1) || !link.ready("a", 2)) await pause(2);
  const views = new View({ link, store, instructions: new Instructions({ store }) }), view = () => views.of(store.projects()[0]);
  const ask = (more = {}) => board.ask("a", 1, { text: "When should reminders go out?", why: "I'd take the day before.", answers: ["The day before", "That morning"], ...more });
  const texts = () => view().items.map(({ json }) => JSON.parse(json)).map((item) => item.text ?? item.html.replace(/<\/?p>/g, "").trim());
  return { standin, dir, store, board, chat, worker, other, link, views, view, ask, texts };
}

test("tasks and threads come with their states, under IDs of the app's own", async (t) => {
  const { view, board } = await setup(t);
  board.addTask("a", { title: "Gift cards" });
  board.addTask("a", { title: "Old", state: "done" });
  const { tasks, threads, cards, mood } = view();
  assert.deepEqual(tasks.map((task) => [task.id, task.title, task.state]), [["t1", "Reminder emails", "working"], ["t2", "Checkout", "working"], ["t3", "Gift cards", "todo"], ["t4", "Old", "done"]]);
  assert.deepEqual([tasks[0].now, tasks[0].steps, tasks[0].stepsDone, tasks[0].revision], ["Written.", ["Write", "Try"], 1, 1]);
  assert.deepEqual(threads, [
    { id: "h1", task: "t1", title: "Write the email", asked: "Write a short reminder.", state: "working", steps: null, says: "<p><strong>Half</strong> done.</p>\n", ending: null, loaded: true, t3: "t3code://threads/env-1/thread-worker" },
    { id: "h2", task: "t2", title: "Fit checkout", asked: "Fit it.", state: "done", steps: null, says: null, ending: null, loaded: true, t3: "t3code://threads/env-1/thread-other" },
  ]);
  assert.deepEqual([cards, mood], [[], "working"]);
  const all = JSON.stringify(view());
  assert.doesNotMatch(all, /SECRET/);
  assert.doesNotMatch(all.replaceAll(/t3code:\/\/[^"]*/g, ""), /thread-|t3-a|home-a/);
});

test("an open question makes the card, the task and its thread need the user, whatever T3 says", async (t) => {
  const { view, ask, worker, standin } = await setup(t);
  ask({ link: "https://example.com/a" });
  worker.end();
  standin.push("worker");
  const { cards, tasks, threads, mood } = view();
  assert.deepEqual(cards, [{
    id: "q1", kind: "ask", task: "t1", thread: null, question: "When should reminders go out?", why: "I'd take the day before.", detail: null, notes: [],
    picks: ["The day before", "That morning"], link: "https://example.com/a", picture: null, t3: null, refused: false, change: null, away: false,
  }]);
  assert.deepEqual([mood, tasks[0].state, threads[0].state, threads[1].state], ["needs", "needs", "needs", "done"]);
});

test("the line of an open question is hidden at the end of a reply, and comes back once it's answered", async (t) => {
  const { chat, standin, ask, texts, board, view } = await setup(t);
  chat.ask("Next?").says(`The email is written.\n\n${LINE}`).end();
  standin.push("a");
  assert.equal(texts().at(-1), `The email is written.\n${LINE}`, "without a question it's only text");
  ask();
  assert.equal(texts().at(-1), "The email is written.");
  assert.equal(view().cards.length, 1);
  board.close("a", 1, "The day before");
  assert.equal(texts().at(-1), `The email is written.\n${LINE}`);
  assert.equal(view().cards.length, 0);
});

test("bold, a quote or spaces around the line don't matter, other words do", async (t) => {
  const { chat, standin, ask, texts } = await setup(t);
  ask({ text: "Use *this* colour?", answers: ["Yes", "No"] });
  const last = (text: string) => { chat.ask("x").says(`Done.\n\n${text}`).end(); standin.push("a"); return texts().at(-1)!; };
  for (const same of ["Use *this* colour? (Yes / No)", "**Use *this* colour? (Yes / No)**", "> Use *this* colour? (Yes / No)", "  Use *this*  colour? (Yes / No)  \n\n", "> **Use *this* colour? (Yes / No)**", "“Use *this* colour? (Yes / No)”"]) assert.equal(last(same), "Done.", same);
  for (const other of ["Use this colour? (Yes / No)", "Use *this* colour? (Yes / No / Later)", "Use *that* colour? (Yes / No)", "Or: Use *this* colour? (Yes / No)", "Use *this* colour? (Yes / No)\n\nTell me."]) assert.notEqual(last(other), "Done.", other);
});

test("of two questions at the end only the line of the one with the card is hidden, and a reply that is only that line isn't shown empty", async (t) => {
  const { chat, standin, ask, texts, board, view } = await setup(t);
  ask();
  board.ask("a", 2, { text: "Keep it?", why: "x", answers: ["Yes", "No"] });
  chat.ask("x").says(`Two things.\n\nKeep it? (Yes / No)\n${LINE}`).end().ask("y").says("Keep it? (Yes / No)").end();
  standin.push("a");
  assert.deepEqual(texts().slice(-3), ["x", `Two things.\n${LINE}`, "y"]);
  assert.deepEqual(view().cards.map((card) => card.id), ["q1", "q2"]);
});

test("text that looks like a question makes no card, also with another project's question", async (t) => {
  const { chat, standin, board, view, texts } = await setup(t);
  board.addTask("b", { title: "Other" });
  board.ask("b", 3, { text: "Delete it?", why: "x", answers: ["Yes", "No"] });
  chat.ask("x").says("Delete it? (Yes / No)").end();
  standin.push("a");
  assert.deepEqual([view().cards, texts().at(-1)], [[], "Delete it? (Yes / No)"]);
});

test("a permission request of a thread is a card that says whose it is, and what can't be shown is a line", async (t) => {
  const { chat, worker, standin, view } = await setup(t);
  worker.wants({ input: "npm test" }, { reason: "Why" }).wants({ type: "file_change", fileName: "/a" });
  chat.ask("x").wants({ input: "ls" });
  standin.push("worker");
  standin.push("a");
  const { cards, threads, tasks, mood } = view();
  assert.deepEqual(cards.map((card) => [card.kind, card.thread, card.task, card.question, card.detail, card.why, card.picks, card.t3]), [
    ["allow", null, null, "Allow this command?", [{ text: "ls" }], null, ["Allow once", "Deny"], null],
    ["allow", "h1", "t1", "Allow this command?", [{ text: "npm test" }], "Why", ["Allow once", "Deny"], null],
    ["line", "h1", "t1", "It's asking for permission.", null, null, [], "t3code://threads/env-1/thread-worker"],
  ]);
  assert.deepEqual([threads[0].state, tasks[0].state, mood], ["needs", "working", "needs"]);
  assert.doesNotMatch(JSON.stringify(cards).replaceAll(/t3code:\/\/[^"]*/g, ""), /accept|request-|thread-/, "the answers T3 gets stay in the server");
});

test("while an answer waits, its card gives way to the answer with Undo", async (t) => {
  const { view, ask, board } = await setup(t);
  ask();
  const hold = (id: string) => board.hold({ id, projectId: "a", target: "q1", what: { text: "x" }, label: "The day before", due: 1 });
  hold("answer-1");
  assert.deepEqual([view().cards, view().settled], [[], [{ id: "answer-1", card: "q1", text: "The day before", task: "t1", thread: null, undo: true }]]);
  assert.deepEqual([view().tasks[0].state, view().threads[0].state, view().mood], ["working", "working", "working"]);
  board.move("answer-1", "held", "sending");
  assert.equal(view().settled[0].undo, false);
  board.move("answer-1", "sending", "refused", "x");
  assert.deepEqual([view().cards.map((card) => [card.id, card.refused]), view().settled], [[["q1", true]], []]);
});

test("an answered request of T3 stays away until T3 has taken it off, and one that had ended says so", async (t) => {
  const { view, board, worker, standin } = await setup(t);
  worker.wants({ input: "ls" });
  standin.push("worker");
  const [{ id }] = view().cards;
  board.hold({ id: "answer-1", projectId: "a", target: id, what: { link: 1 }, label: "Allow once", due: 1 });
  assert.deepEqual(view().settled.map((entry) => [entry.text, entry.thread]), [["Allow once", "h1"]]);
  board.move("answer-1", "held", "sending");
  board.move("answer-1", "sending", "sent");
  assert.deepEqual([view().cards, view().settled], [[], []]);
  board.hold({ id: "answer-2", projectId: "a", target: "rgone", what: { link: 1 }, label: "Deny", due: 1 });
  board.move("answer-2", "held", "dropped", "Not sent. This request had already ended.");
  assert.deepEqual(view().settled, [{ id: "answer-2", card: "rgone", text: "Not sent. This request had already ended.", task: null, thread: "h1", undo: null }]);
});

test("a message about a task or thread carries what it's about", async (t) => {
  const { chat, standin, view, board } = await setup(t);
  board.addTask("a", { title: "Checkout: phones" });
  chat.ask("About Checkout: Is it: ready?").says("Yes.").end().ask("About Write the email: Thanks").says("Ok.").end().ask("About Checkout: phones: Hm").end().ask("About Nothing: x").end();
  standin.push("a");
  const mine = view().items.map(({ json }) => JSON.parse(json)).filter((item) => item.who === "me").slice(1);
  assert.deepEqual(mine.map((item) => [item.about, item.text]), [["t2", "Is it: ready?"], ["h1", "Thanks"], ["t3", "Hm"], [undefined, "About Nothing: x"]]);
});

test("a thread that isn't the project's own isn't on the page", async (t) => {
  const { board, view, standin, link } = await setup(t), foreign = new Thread().ask("x").wants({ input: "SECRET" });
  foreign.title = "SECRET TITLE";
  board.link("a", 1, standin.work("b", "foreign", foreign), "x");
  while (board.links("a")[2].problem === null) await pause(2);
  assert.equal(link.worker("a", 3), null);
  assert.deepEqual(view().threads.map((thread) => thread.id), ["h1", "h2"]);
  assert.doesNotMatch(JSON.stringify(view()), /SECRET/);
});

/** Two questions are open, on both tasks. `now` lets the coordinator's chat go on from this moment. */
async function asked(t: TestContext) {
  const app = await setup(t), { board, chat, standin, view } = app;
  app.ask();
  board.ask("a", 2, { text: "Which phone first?", why: "x", answers: ["Old", "New"] });
  const now = (what: (chat: Thread) => unknown) => { chat.now = Math.max(chat.now, Date.now() + 1000); what(chat); standin.push("a"); };
  return { ...app, now, cards: () => view().cards.map((card) => card.id), chat: () => inChat(view()), thread: chat };
}
/** What stands at the end of the chat. The others are only under their tasks and in the list. */
const inChat = ({ cards }: { cards: { id: string; away: boolean }[] }) => cards.filter((card) => !card.away).map((card) => card.id);
const BOTH = ["q1", "q2"];

test("the questions step aside while the coordinator handles what the user wrote, with their marks, and come back if they're still open", async (t) => {
  const { now, cards, view, board, texts } = await asked(t);
  assert.deepEqual([cards(), view().mood], [BOTH, "needs"]);
  now((chat) => chat.ask("Neither. Ask me tomorrow."));
  const { mood, tasks, threads } = view();
  assert.deepEqual([cards(), mood, tasks.map((task) => task.state), threads.map((thread) => thread.state)], [[], "working", ["working", "working"], ["working", "done"]]);
  assert.deepEqual(board.questions("a").map((question) => question.state), ["open", "open"], "for the coordinator nothing has changed");
  now((chat) => chat.says("Fine, and the build is green."));
  assert.deepEqual(cards(), []);
  now((chat) => chat.end());
  assert.deepEqual([cards(), view().mood, view().tasks.map((task) => task.state), texts().at(-1)], [BOTH, "needs", ["needs", "needs"], "Fine, and the build is green."]);
  assert.deepEqual(inChat(view()), [], "under their tasks, not in the chat");
});

test("one that the coordinator closes stays away, and one it asks meanwhile shows at once", async (t) => {
  const { now, cards, board, ask } = await asked(t);
  now((chat) => chat.ask("The day before."));
  board.close("a", 1);
  // The coordinator's clock is the same one.
  t.mock.method(Date, "now", () => Date.parse("2100-01-01"));
  ask({ text: "At what time?" });
  assert.deepEqual(cards(), ["q3"]);
  now((chat) => chat.says("Good.").end());
  assert.deepEqual(cards(), ["q2", "q3"]);
});

for (const [how, end] of Object.entries({ failed: "failed", stopped: "interrupted", cancelled: "cancelled" } as const)) test(`they come back when that turn is ${how}`, async (t) => {
  const { now, cards } = await asked(t);
  now((chat) => chat.ask("What about Friday?"));
  assert.deepEqual(cards(), []);
  now((chat) => chat.says("Let me").end(end));
  assert.deepEqual(cards(), BOTH);
});

test("a message that joins a running turn counts until that turn ends, and one that waits for the next until that one does", async (t) => {
  const { now, cards, thread: chat } = await asked(t);
  now((chat) => chat.ask("x", { from: "note" }).says("Looking."));
  assert.deepEqual(cards(), BOTH, "the coordinator is busy with something else");
  now((chat) => chat.steer("Friday"));
  assert.deepEqual(cards(), []);
  now((chat) => chat.queue("And Saturday"));
  now((chat) => chat.end());
  assert.deepEqual(cards(), [], "the one that waits hasn't had its turn");
  now(() => { const run = chat.runs.at(-1); run.status = "running"; });
  assert.deepEqual(cards(), []);
  now(() => { const run = chat.runs.at(-1); run.status = "completed"; });
  assert.deepEqual(cards(), BOTH);
});

test("one that T3 holds back until the user says so doesn't count", async (t) => {
  const { now, cards } = await asked(t);
  now((chat) => chat.queue("Friday", { held: true }));
  assert.deepEqual(cards(), BOTH);
});

test("an answer that T3 marks in a turn that goes on ends it, if the coordinator had read the message by then", async (t) => {
  const { now, cards } = await asked(t);
  now((chat) => chat.ask("How is it going?").answers("All green."));
  assert.deepEqual(cards(), BOTH);
  now((chat) => chat.notice().tool().unread("And the phone?"));
  assert.deepEqual(cards(), []);
  now((chat) => chat.answers("The thread is done."));
  assert.deepEqual(cards(), [], "that was about the thread");
  now((chat) => chat.read());
  assert.deepEqual(cards(), []);
  now((chat) => chat.answers("Works too."));
  assert.deepEqual(cards(), BOTH);
});

for (const [why, field] of Object.entries({ "a restart": "restartContinuationOfRunId", "a usage limit": "usageLimitContinuationOfRunId", "the user's Continue there": "manualContinuationOfRunId" })) test(`a turn that T3 goes on with after ${why} still handles it`, async (t) => {
  const { now, cards, thread: chat } = await asked(t);
  now((chat) => chat.ask("Friday"));
  const first = chat.runs.at(-1).id;
  now((chat) => { chat.end("interrupted").ask("Go on.", { from: "t3" }); chat.runs.at(-1)[field] = first; });
  assert.deepEqual(cards(), []);
  now((chat) => chat.says("Done.").end());
  assert.deepEqual(cards(), BOTH);
});

test("what isn't from the user hides nothing: a note, another agent, a schedule, a guest, T3 itself", async (t) => {
  const { now, cards } = await asked(t);
  for (const from of ["note", "agent", "schedule", "guest", "t3"] as const) {
    now((chat) => chat.ask("Something", { from }).steer("More", { from }));
    assert.deepEqual(cards(), BOTH, from);
    now((chat) => chat.end());
  }
});

test("a tap isn't a message: an answer to one question, Start, or what the user told T3's own card", async (t) => {
  const { now, cards, board, thread: chat } = await asked(t);
  const as = (id: string) => { chat.items.at(-1).item.messageId = chat.messages.at(-1).id = chat.runs.at(-1).userMessageId = id; };
  board.hold({ id: "tapped-1", projectId: "a", target: "q1", what: { text: "x" }, label: "The day before", due: 0 });
  now((chat) => { chat.ask("Reminder emails: The day before"); as("coordinator-ui:a:message:tapped-1"); });
  assert.deepEqual(cards(), ["q2"], "on its way");
  board.move("tapped-1", "held", "sending");
  board.move("tapped-1", "sending", "sent");
  assert.deepEqual(cards(), ["q2"]);
  for (const id of ["coordinator-ui:a:hello", "coordinator-ui:a:message:start-3-0", "async-answer:request-1", "approval-feedback:request-1"]) {
    now((chat) => { chat.end().ask("Something"); as(id); });
    assert.deepEqual(cards(), ["q2"], id);
  }
  now((chat) => { chat.end().ask("Something"); as("coordinator-ui:a:message:00000000-0000-4000-8000-000000000001"); });
  assert.deepEqual(cards(), []);
});

test("a question whose answer the user takes back shows, also if they wrote before that", async (t) => {
  const { now, cards, board } = await asked(t);
  board.hold({ id: "tapped-1", projectId: "a", target: "q1", what: { text: "x" }, label: "The day before", due: 0 });
  now((chat) => chat.ask("Wait"));
  assert.deepEqual(cards(), []);
  t.mock.method(Date, "now", () => Date.parse("2100-01-01"));
  board.move("tapped-1", "held", "undone");
  assert.deepEqual(cards(), ["q1"]);
});

test("permission requests, T3's own questions and suggestions need a tap, so they stay", async (t) => {
  const { now, view, store, worker, standin } = await asked(t), old = store.pages.current("ways")!.body.split("\n").find((line) => line.startsWith("- "))!.slice(2);
  store.pages.setHome({ projectId: "a", folder: "/a-home", folderId: "1:1", kept: null });
  suggest(store, "a", "ways", { question: "Shall I always write short?", why: "x", old, new: "Something else." });
  worker.wants({ input: "ls" });
  standin.push("worker");
  now((chat) => chat.ask("Friday").wonders("Which day?", [{ label: "Friday" }, { label: "Sunday" }]));
  assert.deepEqual([view().cards.map((card) => card.kind).sort(), view().mood], [["allow", "change", "choose"], "needs"]);
});

test("it holds without T3 and over a new connection, and a message that T3 never got hides nothing", async (t) => {
  const { now, cards, standin, link } = await asked(t);
  standin.dropBeforeDispatch = true;
  await assert.rejects(link.send("a", { id: "00000000-0000-4000-8000-000000000001", text: "Friday" }));
  while (standin.connections < 2 || !link.ready("a", null)) await pause(2);
  assert.deepEqual(cards(), BOTH);
  now((chat) => chat.ask("Friday"));
  standin.problem = new Error("off");
  standin.drop();
  while (link.status === "connected") await pause(2);
  assert.deepEqual(cards(), []);
  standin.problem = null;
  while (!link.ready("a", null)) await pause(2);
  assert.deepEqual(cards(), []);
  now((chat) => chat.end());
  assert.deepEqual(cards(), BOTH);
});

test("the message of a long turn is known although T3 doesn't send its item any more", async (t) => {
  const { now, cards, thread: chat } = await asked(t);
  now((chat) => { chat.ask("Friday"); for (let i = 0; i < 5; i++) chat.tool(); });
  const state = chat.state.bind(chat);
  chat.state = () => { const is = state(); is.projection.visibleTurnItems = is.projection.visibleTurnItems.slice(-3); is.historyCursor = "1"; return is; };
  now(() => {});
  assert.deepEqual(cards(), []);
});

// ---------- the one question in the chat ----------
/** The coordinator's thread takes a message under an ID that the app gave it. */
const under = (chat: Thread, id: string) => { chat.items.at(-1).item.messageId = chat.messages.at(-1).id = chat.runs.at(-1).userMessageId = `coordinator-ui:a:message:${id}`; };
const tapped = (id: string, target: string, label: string) => ({ id, projectId: "a", target, what: { text: "x" }, label, due: 0 });

test("the chat shows only the newest question, and the older one stays under its task", async (t) => {
  const { chat, cards, view, ask, board } = await asked(t);
  assert.deepEqual([chat(), cards(), view().tasks.map((task) => task.state)], [["q2"], BOTH, ["needs", "needs"]]);
  board.close("a", 2);
  assert.deepEqual([chat(), cards()], [[], ["q1"]], "closing the newer one doesn't bring it back");
  board.close("a", 1);
  ask({ text: "At what time?" });
  assert.deepEqual(chat(), ["q3"]);
  board.addTask("a", { title: "Logo" });
  board.ask("a", 3, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
  board.remove("a", { question: 4 });
  assert.deepEqual(chat(), [], "nor does taking it out");
});

test("written past, a question doesn't come back into the chat: not after the reply, nor once T3 no longer sends what the user wrote", async (t) => {
  const { chat, now, cards, standin, link, thread, store, dir } = await asked(t), watch = new Left({ store, link });
  watch.start();
  t.after(() => watch.stop());
  now((chat) => chat.ask("How is the build?"));
  assert.deepEqual([chat(), cards()], [[], []]);
  now((chat) => chat.says("Green.").end());
  assert.deepEqual([chat(), cards()], [[], BOTH]);
  while (store.board.away("a").size < 2) await pause(2);
  now((chat) => { for (let i = 0; i < 12; i++) chat.ask("Something", { from: "note" }).says("Nothing for you.").end(); });
  thread.from = thread.items.length - 4;
  standin.push("a");
  assert.deepEqual([chat(), cards()], [[], BOTH]);
  watch.stop();
  const other = new Store(dir);
  assert.deepEqual([...other.board.away("a")], [1, 2], "another program knows it too");
  other.close();
});

test("what the user wrote in T3 while the project was archived counts too, and otherwise its questions are where they were", async (t) => {
  const { chat, cards, now, store, link } = await asked(t), watch = new Left({ store, link });
  watch.start();
  t.after(() => watch.stop());
  store.archive("a");
  store.bringBack("a");
  assert.deepEqual([chat(), cards()], [["q2"], BOTH]);
  store.archive("a");
  now((chat) => chat.ask("How is the build?").says("Green.").end());
  while (store.board.away("a").size < 2) await pause(2);
  store.bringBack("a");
  assert.deepEqual([chat(), cards()], [[], BOTH]);
});

test("what the user wrote in T3 while the app was off counts, also if it's further back than T3 sends", async (t) => {
  const { chat, now, thread, standin, link, store } = await asked(t);
  standin.problem = new Error("off");
  standin.drop();
  while (link.status === "connected") await pause(2);
  chat();
  now((chat) => { chat.ask("How is the build?").says("Green.").end(); const from = chat.items.length; for (let i = 0; i < 20; i++) chat.ask("Something", { from: "note" }).says("Nothing for you.").end(); chat.from = from; });
  assert.deepEqual(chat(), ["q2"]);
  // As after a start: nothing of the chat is known yet.
  const again = new Link({ connect: standin.connect, projects: () => store.projects(), links: () => [], active: () => [] }), watch = new Left({ store, link: again });
  t.after(async () => { watch.stop(); await again.stop(); });
  watch.start();
  standin.problem = null;
  again.start();
  while (store.board.away("a").size < 2) await pause(2);
  assert.ok(thread.from > 0);
});

test("a question asked while the user's message waited for its turn stays, also once T3 has that message only in the timeline", async (t) => {
  const { chat, now, board, standin, thread, store, dir } = await asked(t);
  now((chat) => { chat.ask("Something", { from: "note" }); chat.queue("How is the build?"); });
  t.mock.method(Date, "now", () => thread.now + 1000);
  board.addTask("a", { title: "Logo" });
  board.ask("a", 3, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
  now((chat) => { chat.tool().says("Asked.").end().next(); });
  assert.deepEqual(chat(), ["q3"]);
  now((chat) => { chat.says("Green.").end(); const from = chat.items.length; for (let i = 0; i < 20; i++) chat.ask("Something", { from: "note" }).says("Nothing for you.").end(); chat.from = from; });
  const again = new Link({ connect: standin.connect, projects: () => store.projects(), links: () => [], active: () => [] }), watch = new Left({ store, link: again });
  t.after(async () => { watch.stop(); await again.stop(); });
  watch.start();
  again.start();
  while (!again.ready("a", null) || !again.reaches("a", board.questions("a").at(-1)!.askedAt)) await pause(2);
  await pause(120);
  assert.deepEqual([...board.away("a")], [1, 2]);
  const other = new Store(dir);
  assert.deepEqual([...other.board.away("a")], [1, 2]);
  other.close();
});

test("an answer to another question moves on from the one in the chat, and Undo brings that one back", async (t) => {
  const { chat, board, cards } = await asked(t);
  board.hold(tapped("tap-1", "q1", "The day before"));
  assert.deepEqual([chat(), cards()], [[], ["q2"]]);
  board.move("tap-1", "held", "undone");
  assert.deepEqual([chat(), cards()], [["q2"], BOTH]);
  board.hold(tapped("tap-2", "q1", "The day before"));
  board.move("tap-2", "held", "sending");
  board.move("tap-2", "sending", "refused", "x");
  assert.deepEqual(chat(), ["q2"], "nor does one that T3 refused count");
  board.hold(tapped("tap-3", "q1", "The day before"));
  board.move("tap-3", "held", "sending");
  board.move("tap-3", "sending", "sent");
  assert.deepEqual([chat(), cards()], [[], ["q2"]]);
});

test("Undo on the newer answer brings the newer one back and not the older, also if the user wrote in between", async (t) => {
  const { chat, board, now, store, link } = await asked(t), watch = new Left({ store, link });
  watch.start();
  t.after(() => watch.stop());
  board.hold(tapped("tap-1", "q2", "New"));
  assert.deepEqual(chat(), []);
  board.move("tap-1", "held", "undone");
  assert.deepEqual(chat(), ["q2"]);
  board.hold(tapped("tap-2", "q2", "New"));
  now((chat) => chat.ask("One more thing"));
  await pause(120);
  t.mock.method(Date, "now", () => Date.parse("2100-01-01"));
  board.move("tap-2", "held", "undone");
  assert.deepEqual(chat(), ["q2"]);
});

test("while the coordinator works on the answer to the newer one, the older one isn't in the chat", async (t) => {
  const { chat, board, now, cards, view } = await asked(t);
  board.hold(tapped("tap-1", "q2", "New"));
  board.move("tap-1", "held", "sending");
  now((chat) => { chat.ask("Checkout: New"); under(chat, "tap-1"); });
  board.move("tap-1", "sending", "sent");
  assert.deepEqual([chat(), cards(), view().replying], [[], ["q1"], true]);
  now((chat) => chat.says("Good.").end());
  assert.deepEqual([chat(), cards()], [[], ["q1"]]);
});

test("the coordinator brings one back on purpose, and the one that stands there leaves", async (t) => {
  const { chat, board, now, cards, texts } = await asked(t);
  now((chat) => chat.ask("What does it cost, the day before?"));
  assert.deepEqual(chat(), []);
  t.mock.method(Date, "now", () => Date.parse("2100-01-01"));
  board.bringBack("a", 1);
  assert.deepEqual([chat(), cards()], [["q1"], ["q1"]], "at once, in the turn that it answers in");
  now((chat) => chat.says(`Nothing.\n\n${LINE}`).end());
  assert.deepEqual([chat(), cards(), texts().at(-1)], [["q1"], BOTH, "Nothing."]);
  board.bringBack("a", 2);
  assert.deepEqual(chat(), ["q2"]);
  assert.equal(board.questions("a").length, 2, "it's still the same question");
  now((chat) => { chat.now = Date.parse("2100-01-02"); chat.ask("Later."); });
  assert.deepEqual(chat(), []);
});

test("neither a tap on one of T3's cards nor Start moves on from a question, nor what T3 holds back", async (t) => {
  const { chat, board, now, thread } = await asked(t);
  board.hold(tapped("tap-1", "rsomething", "Allow once"));
  assert.deepEqual(chat(), ["q2"]);
  board.move("tap-1", "held", "sending");
  board.move("tap-1", "sending", "sent");
  now((chat) => { chat.ask("Something"); under(thread, "start-3-0"); chat.end(); });
  assert.deepEqual(chat(), ["q2"]);
  now((chat) => { chat.queue("Friday", { held: true }); });
  assert.deepEqual(chat(), ["q2"], "T3 holds it back");
});

test("the line of a question that left the chat is plain text again, because its card doesn't stand there", async (t) => {
  const { chat, standin, ask, texts, board } = await setup(t);
  chat.ask("Next?").says(`The email is written.\n\n${LINE}`).end();
  standin.push("a");
  ask();
  assert.equal(texts().at(-1), "The email is written.");
  board.ask("a", 2, { text: "Which phone first?", why: "x", answers: ["Old", "New"] });
  assert.equal(texts().at(-1), `The email is written.\n${LINE}`);
});
