import { spawn } from "node:child_process";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { lineOf, Problem } from "../src/board.ts";
import { Store } from "../src/store.ts";
import { heard } from "../team/test/heard.ts";
import { temp } from "./temp.ts";
import { pause } from "./until.ts";

const project = (id: string) => ({ id, name: id, t3ProjectId: `t3-${id}`, threadId: `thread-${id}`, threadProjectId: `home-${id}` });
function setup(t: TestContext) {
  const dir = join(temp(t), "data"), store = new Store(dir);
  t.after(() => store.close());
  for (const id of ["a", "b"]) store.addProject(project(id));
  return { dir, store, board: store.board };
}
/** Runs a few lines in another process, with `board` ready. */
function elsewhere(dir: string, code: string, stdio: "ignore" | "pipe" = "ignore") {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e",
    `import { Store } from ${JSON.stringify(new URL("../src/store.ts", import.meta.url).href)};
     const store = new Store(${JSON.stringify(dir)}, { patience: 30_000 }), board = store.board; ${code}; store.close();`], { stdio: [stdio, stdio === "pipe" ? "pipe" : "inherit", "inherit"] });
  const ended = once(child, "exit").then((how) => { assert.deepEqual(how, [0, null]); });
  return Object.assign(ended, { child });
}
const ask = { text: "Which colour?", why: "Both fit. I'd take blue.", answers: ["Blue", "Green"] };
const tap = (questionId: number, more: object = {}) => ({ id: `answer-${questionId}-${Math.random()}`, projectId: "a", target: `q${questionId}`, what: { question: questionId, pick: 0 }, label: "Blue", due: 5000, ...more });

test("a task keeps what it was given, and a change leaves the rest alone", (t) => {
  const { board } = setup(t);
  const task = board.addTask("a", { title: "Reminders", now: "Writing.", steps: ["Write", "Try"], stepsDone: 1, state: "working" });
  assert.deepEqual({ ...task, changedAt: 0 }, { id: 1, title: "Reminders", now: "Writing.", steps: ["Write", "Try"], stepsDone: 1, state: "working", byUser: false, startedAt: null, revision: 1, changedAt: 0 });
  const after = board.changeTask("a", 1, { stepsDone: 2 });
  assert.deepEqual([after.title, after.now, after.steps, after.stepsDone, after.state, after.revision], ["Reminders", "Writing.", ["Write", "Try"], 2, "working", 2]);
  assert.deepEqual(board.tasks("a").map((entry) => entry.title), ["Reminders"]);
  assert.deepEqual(board.tasks("b"), []);
});

test("the same key adds a task once", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One", byUser: true }, "key-1");
  assert.equal(board.addTask("a", { title: "One", byUser: true }, "key-1").id, 1);
  assert.equal(board.tasks("a").length, 1);
});

test("text and numbers that don't fit are refused with a sentence, never cut", (t) => {
  const { board } = setup(t);
  const { id } = board.addTask("a", { title: "One", steps: ["x"] });
  const refused = (act: () => unknown, says: RegExp) => assert.throws(act, (error) => error instanceof Problem && says.test(error.message));
  refused(() => board.addTask("a", { title: "x".repeat(121) }), /120 characters/);
  refused(() => board.addTask("a", { title: "  " }), /title/);
  refused(() => board.addTask("a", { title: "two\nlines" }), /one line/);
  refused(() => board.changeTask("a", id, { stepsDone: 2 }), /1 step/);
  refused(() => board.changeTask("a", id, { now: "x".repeat(601) }), /600 characters/);
  for (const answers of [["One"], ["1", "2", "3", "4", "5"]]) refused(() => board.ask("a", id, { ...ask, answers }), /two to four/);
  refused(() => board.ask("a", id, { ...ask, answers: ["Yes", "Yes"] }), /different/);
  refused(() => board.ask("a", id, { ...ask, answers: ["Yes", "x".repeat(61)] }), /60 characters/);
  refused(() => board.ask("a", id, { ...ask, text: "x".repeat(301) }), /300 characters/);
  refused(() => board.ask("a", id, { ...ask, link: "javascript:alert(1)" }), /https/);
  refused(() => board.ask("a", id, { ...ask, picture: "drawing.png" }), /full path/);
  assert.equal(board.questions("a").length, 0);
  assert.equal(board.tasks("a")[0].revision, 1);
});

test("quotes, emoji and other scripts stay as written", (t) => {
  const { board } = setup(t);
  const title = `"It's" -- a 👩‍👩‍👧 \\ $HOME; DROP TABLE tasks`;
  assert.equal(board.addTask("a", { title }).title, title);
  const question = board.ask("a", 1, { ...ask, text: "¿Qué *color*?", answers: ["Azul / verde", "-n"] });
  assert.equal(lineOf(question), "¿Qué *color*? (Azul / verde / -n)");
});

test("another project's things aren't there", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  const question = board.ask("a", 1, ask);
  for (const act of [() => board.changeTask("b", 1, { now: "x" }), () => board.ask("b", 1, ask), () => board.close("b", question.id), () => board.link("b", 1, "t-1", "x"), () => board.remove("b", { task: 1 })]) assert.throws(act, /There's no/);
});

test("a task has one open question, and closing it makes room for the next, under a new number", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  assert.equal(board.ask("a", 1, ask).id, 1);
  assert.throws(() => board.ask("a", 1, ask), /t1 already has an open question, q1\. To bring it back into the chat: coord ask q1\. To ask something else, close it first: coord close q1$/);
  assert.equal(board.close("a", 1, "Green, but dark").answer, "Green, but dark");
  assert.deepEqual([board.questions("a")[0].state], ["answered"]);
  assert.throws(() => board.close("a", 1), /q1 is already closed/);
  assert.equal(board.ask("a", 1, ask).id, 2);
  assert.equal(board.close("a", 2).state, "closed");
});

/** Two tasks of project "a" with an open question each. */
function two(t: TestContext) {
  const app = setup(t);
  for (const title of ["One", "Two"]) app.board.addTask("a", { title });
  app.board.ask("a", 1, ask);
  app.board.ask("a", 2, ask);
  return app;
}
test("asking takes the ones before out of the chat for good, and bringing one back takes out the newer one", (t) => {
  const { board } = two(t), away = () => [...board.away("a")];
  assert.deepEqual(away(), [1]);
  board.bringBack("a", 1);
  assert.deepEqual(away(), [2]);
  board.bringBack("a", 1);
  assert.deepEqual(away(), [2], "again changes nothing");
  board.addTask("b", { title: "Other" });
  board.ask("b", 3, ask);
  assert.deepEqual([away(), [...board.away("b")]], [[2], []], "each project for itself");
  board.close("a", 1);
  assert.deepEqual(away(), [2]);
  board.remove("a", { question: 2 });
  assert.deepEqual(away(), []);
});

test("only an open question comes back, and not while its answer is on its way", (t) => {
  const { board } = two(t), answer = tap(1);
  board.hold(answer);
  assert.throws(() => board.bringBack("a", 1), /The user has just answered q1 with "Blue"/);
  board.move(answer.id, "held", "undone");
  board.close("a", 1);
  assert.throws(() => board.bringBack("a", 1), /q1 is already closed/);
  assert.throws(() => board.bringBack("b", 2), /There's no question q2 in this project/);
});

test("what the user wrote takes out what was asked before it, but not one they're answering", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { board } = two(t), away = () => [...board.away("a")];
  board.wrote("a", 900);
  assert.deepEqual(away(), [1]);
  const answer = tap(2);
  board.hold(answer);
  board.wrote("a", 1500);
  t.mock.timers.tick(1000);
  board.move(answer.id, "held", "undone");
  board.wrote("a", 1500);
  assert.deepEqual(away(), [1], "it waits again from then on");
  board.wrote("a", 2500);
  assert.deepEqual(away(), [1, 2]);
});

test("an answer takes out only what the user had on their screen", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { board } = two(t), away = () => [...board.away("a")];
  board.addTask("a", { title: "Three" });
  t.mock.timers.tick(1000);
  board.ask("a", 3, ask);
  board.hold(tap(1), 1500);
  assert.deepEqual(away(), [2], "that one left for the third");
  board.hold(tap(2));
  assert.deepEqual(away(), [3], "a page that doesn't say it has seen all of them");
});

test("when the user sent something is kept for each of the last 50 messages to each, also from before", (t) => {
  const dir = join(temp(t), "data"), at = (board: Store["board"], to: string, id: string) => board.sentWhen(to, { id: `coordinator-ui:${to}:message:${id}`, at: 9999 }), first = new Store(dir);
  first.close();
  const db = new DatabaseSync(join(dir, "coordinator.db"));
  db.exec("DROP TABLE sendings; INSERT INTO lastSent VALUES ('a', 'old', 5)");
  db.close();
  const { board, close } = (() => { const store = new Store(dir); return { board: store.board, close: () => store.close() }; })();
  t.after(close);
  const still = new DatabaseSync(join(dir, "coordinator.db"), { readOnly: true });
  assert.equal(still.prepare("SELECT at FROM lastSent").get()!.at, 5, "an app from before that still runs needs it");
  still.close();
  assert.deepEqual([at(board, "a", "old"), at(board, "b", "old")], [5, 9999]);
  for (let n = 1; n <= 50; n++) board.sending("a", `m${n}`, n);
  board.sending("b", "m1", 77);
  assert.deepEqual([at(board, "a", "old"), at(board, "a", "m1"), at(board, "a", "m50"), at(board, "b", "m1")], [9999, 1, 50, 77]);
  board.sending("a", "m1", 60);
  board.sending("a", "m51", 51);
  assert.deepEqual([at(board, "a", "m1"), at(board, "a", "m2")], [60, 9999], "sent again, it's a new one");
});

test("with the clock set back, a new question and one that's brought back still stand in the chat", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const { board } = two(t), away = () => [...board.away("a")];
  board.wrote("a", 20_000);
  assert.deepEqual(away(), [1, 2]);
  board.bringBack("a", 1);
  board.wrote("a", 20_000);
  assert.deepEqual(away(), [2]);
  board.addTask("a", { title: "Three" });
  board.ask("a", 3, ask);
  board.wrote("a", 20_000);
  assert.deepEqual(away(), [1, 2]);
  board.wrote("a", 30_000);
  assert.deepEqual(away(), [1, 2, 3]);
});

test("when a question was last brought back: only from outside the chat, also if nobody had noted yet that it left", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { board } = two(t), back = () => [1, 2].map((id) => board.backAt(id));
  assert.deepEqual(back(), [null, null]);
  t.mock.timers.tick(1000);
  board.bringBack("a", 1);
  assert.deepEqual(back(), [2000, null]);
  t.mock.timers.tick(1000);
  board.bringBack("a", 1);
  board.wrote("a", 1500);
  assert.deepEqual(back(), [2000, null], "it was there");
  t.mock.timers.tick(1000);
  board.bringBack("a", 1);
  board.wrote("a", 3500);
  assert.deepEqual(back(), [4000, null], "the user wrote before that, while the app was off");
  board.wrote("a", 5000);
  board.wrote("a", 5000);
  assert.deepEqual([back(), [...board.away("a")]], [[4000, null], [1, 2]]);
});

test("a question asked by an earlier version after one was brought back takes its place at the next start", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { dir, store, board } = two(t);
  t.mock.timers.tick(1000);
  board.bringBack("a", 1);
  t.mock.timers.tick(1000);
  board.addTask("a", { title: "Three" });
  store.pages.run("INSERT INTO questions (projectId, taskId, text, why, answers, state, askedAt) VALUES ('a', 3, 'x', 'x', '[]', 'open', ?)", Date.now());
  for (let i = 0; i < 2; i++) {
    const later = new Store(dir);
    assert.deepEqual([...later.board.away("a")], [1, 2]);
    later.close();
  }
});

test("questions from before the app knew this: only the newest is in the chat, and it stays so", (t) => {
  const { dir, store, board } = two(t);
  store.pages.run("DROP TABLE passed");
  const later = new Store(dir);
  assert.deepEqual([...later.board.away("a")], [1]);
  later.board.close("a", 2);
  assert.deepEqual([...later.board.away("a")], [1]);
  later.board.bringBack("a", 1);
  later.close();
  const again = new Store(dir);
  assert.deepEqual([...again.board.away("a")], []);
  again.close();
});

test("a task can't be done while its question is open", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  assert.throws(() => board.changeTask("a", 1, { state: "done" }), /t1 can't be done while q1 is open/);
  board.close("a", 1);
  assert.equal(board.changeTask("a", 1, { state: "done" }).state, "done");
  assert.throws(() => board.ask("a", 1, ask), /t1 is done/);
});

test("a thread is linked once: again moves it, and the coordinator's own thread is refused", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.addTask("a", { title: "Two" });
  const link = board.link("a", 1, "t-1", "Do one.");
  board.setProblem(link.id, "elsewhere");
  assert.equal(board.links("a")[0].problem, "elsewhere");
  assert.deepEqual(board.link("a", 2, "t-1", "Do two."), { id: link.id, taskId: 2, threadId: "t-1", asked: "Do two.", problem: null });
  assert.equal(board.links("a").length, 1);
  assert.throws(() => board.link("a", 1, "thread-a", "x"), /coordinator's own thread/);
  assert.throws(() => board.link("a", 1, "t-2", ""), /asked/);
});

test("removing takes out one thing, or a task with what belongs to it, and numbers don't come back", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.link("a", 1, "t-1", "x");
  board.ask("a", 1, ask);
  board.decide("a", "We use blue.", 1000);
  assert.deepEqual(board.remove("a", { decision: 1 }), { name: "We use blue.", threads: 0, questions: 0 });
  assert.deepEqual(board.remove("a", { task: 1 }), { name: "One", threads: 1, questions: 1 });
  assert.deepEqual([board.tasks("a"), board.links("a"), board.questions("a"), board.decisions("a")], [[], [], [], []]);
  assert.equal(board.addTask("a", { title: "Next" }).id, 2);
  board.link("a", 2, "t-1", "x");
  assert.equal(board.remove("a", { thread: "t-1" }).name, "t-1");
  assert.throws(() => board.remove("a", { thread: "t-1" }), /There's no/);
});

test("the first tap holds an answer. The same again is the same, another one is refused", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  const first = tap(1);
  assert.equal(board.hold(first), "held");
  assert.equal(board.hold(tap(1)), "same");
  assert.equal(board.hold(tap(1, { label: "Green", what: { question: 1, pick: 1 } })), "other");
  assert.deepEqual(board.answers("a").map(({ id, state }) => [id, state]), [[first.id, "held"]]);
});

test("each step of an answer is taken once, and sending it answers the question", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  const { id } = tap(1), answer = { ...tap(1), id };
  board.hold(answer);
  assert.equal(board.move(id, "held", "sending"), true);
  assert.equal(board.move(id, "held", "sending"), false);
  assert.equal(board.move(id, "held", "undone"), false);
  assert.equal(board.questions("a")[0].state, "open");
  assert.equal(board.move(id, "sending", "sent"), true);
  assert.deepEqual([board.questions("a")[0].state, board.questions("a")[0].answer], ["answered", "Blue"]);
  assert.deepEqual(board.answers("a"), []);
  assert.equal(board.hold(tap(1)), "other", "an answered question takes no more");
});

test("after an undo or a refusal the question is open and takes a new answer", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  const one = tap(1), two = tap(1);
  board.hold(one);
  assert.equal(board.move(one.id, "held", "undone"), true);
  assert.equal(board.hold(two), "held");
  board.move(two.id, "held", "sending");
  board.move(two.id, "sending", "refused", "T3 said no.");
  assert.deepEqual(board.answers("a").map(({ state, why }) => [state, why]), [["refused", "T3 said no."]]);
  assert.equal(board.questions("a")[0].state, "open");
  assert.equal(board.hold(tap(1)), "held");
  assert.deepEqual(board.answers("a").map(({ state }) => state), ["held"], "a new tap replaces the note about the old one");
});

test("closing or removing a question fails while its answer is on its way, and says the answer", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  const answer = tap(1);
  board.hold(answer);
  const busy = /The user has just answered q1 with "Blue"/;
  assert.throws(() => board.close("a", 1, "x"), busy);
  assert.throws(() => board.remove("a", { question: 1 }), busy);
  assert.throws(() => board.remove("a", { task: 1 }), busy);
  board.move(answer.id, "held", "undone");
  assert.equal(board.close("a", 1).state, "closed");
});

test("starting works from To do, at the revision that was on the screen", (t) => {
  const { board } = setup(t);
  board.addTask("a", { title: "One" });
  assert.equal(board.startTask("a", 1, 7, 1000), false);
  assert.equal(board.startTask("a", 1, 1, 1000), true);
  assert.equal(board.startTask("a", 1, 1, 1000), false);
  assert.deepEqual([board.tasks("a")[0].state, board.tasks("a")[0].startedAt], ["working", 1000]);
  assert.equal(board.changeTask("a", 1, { now: "On it." }).startedAt, null, "the coordinator has picked it up");
});

test("a project taken off the list keeps its tasks for later, but drops an answer that wasn't sent", (t) => {
  const { store, board } = setup(t);
  board.addTask("a", { title: "One" });
  board.ask("a", 1, ask);
  board.hold(tap(1));
  store.setFolders("a", { folder: "/work/a", home: "/home/a" });
  store.removeProject("a");
  assert.deepEqual(board.answers(), []);
  assert.equal(store.idFor("thread-a"), "a");
  store.addProject(project("a"));
  assert.deepEqual([board.tasks("a").length, board.questions("a")[0].state], [1, "open"]);
  assert.deepEqual(store.folders("a"), { folder: "/work/a", home: "/home/a" });
});

test("a folder T3 doesn't list yet, or any more, doesn't make the app forget where it is", (t) => {
  const { store } = setup(t);
  store.setFolders("a", { folder: "/work/a", home: "/home/a" });
  store.setFolders("a", { folder: "/work/moved", home: null });
  assert.deepEqual(store.folders("a"), { folder: "/work/moved", home: "/home/a" });
});

test("two writers at once lose nothing", async (t) => {
  const { dir, board } = setup(t);
  board.addTask("a", { title: "Shared" });
  await Promise.all([
    elsewhere(dir, `for (let i = 0; i < 60; i++) { board.addTask("a", { title: "x" + i }); board.changeTask("a", 1, { now: "n" + i }); }`),
    elsewhere(dir, `for (let i = 0; i < 60; i++) { board.addTask("a", { title: "y" + i }); board.changeTask("a", 1, { state: i % 2 ? "working" : "todo" }); }`),
  ]);
  const [shared, ...rest] = board.tasks("a");
  assert.equal(new Set(rest.map((task) => task.title)).size, 120);
  assert.deepEqual([shared.now, shared.state, shared.revision], ["n59", "working", 121]);
});

test("a change by another program is noticed within a second", async (t) => {
  const { dir, board } = setup(t);
  t.after(board.watch());
  let changes = 0;
  board.on("change", () => changes++);
  // Opening the data writes too, and that can be noticed by itself. So it's open first, and counts only from then on.
  const outside = elsewhere(dir, `console.log("open"); await new Promise((resolve) => process.stdin.once("data", resolve)); process.stdin.destroy(); board.addTask("a", { title: "From outside" })`, "pipe");
  await heard(outside.child).says("open");
  // Two waits in one program end in their order, however slow it is: this one, and the one between two looks.
  await pause(600);
  changes = 0;
  outside.child.stdin!.write("go\n");
  await outside;
  await pause(900);
  assert.equal(changes, 1);
  assert.equal(board.tasks("a").length, 1);
});

test("a link added or removed by another program counts at once", async (t) => {
  const { dir, board } = setup(t);
  board.addTask("a", { title: "One" });
  assert.deepEqual(board.links("a"), []);
  await elsewhere(dir, `board.link("a", 1, "t-1", "x")`);
  assert.equal(board.links("a").length, 1);
  await elsewhere(dir, `board.remove("a", { thread: "t-1" })`);
  assert.deepEqual(board.links("a"), []);
});
