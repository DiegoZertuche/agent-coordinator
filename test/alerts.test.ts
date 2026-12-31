// What's worth an alert, to whom, and when. Pushes go to a stand-in.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Alerts } from "../src/alerts.ts";
import { HOLD } from "../src/answers.ts";
import { Instructions } from "../src/instructions.ts";
import { Link } from "../src/link.ts";
import { Push } from "../src/push.ts";
import { Store } from "../src/store.ts";
import { suggest } from "../src/suggest.ts";
import { View } from "../src/view.ts";
import { Standin } from "./standin.ts";
import { standPush } from "./stand-push.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 11, 24, 10), WAIT = 5 * SECOND;
const PHONE = "https://my-mac.example.ts.net:8444";

/** Juniper with a task and one linked thread, Postcard, and a phone that has just turned alerts on. */
async function setup(t: TestContext, { on = ["phone"], look = true } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const dir = join(temp(t), "data"), standin = new Standin(), service = standPush();
  const chat = new Thread().ask("Old").says("Old answer.").end(), worker = new Thread();
  chat.now = worker.now = START - 10 * MINUTE;
  let store = new Store(dir);
  const { board } = store;
  store.addProject({ ...standin.add("one", chat), name: "Juniper" });
  store.addProject({ ...standin.add("two", new Thread()), name: "Postcard" });
  board.addTask("one", { title: "Reminder emails", state: "working" });
  board.link("one", 1, standin.work("one", "worker", worker.ask("Brief", { from: "agent" })), "Write a reminder.");
  const link = new Link({ connect: standin.connect, projects: () => store.projects(), links: (id) => store.board.links(id), active: (id) => store.board.active(id), tendEvery: 5 });
  link.start();
  while (!link.ready("one", 1) || !link.ready("two", null)) await pause(2);
  const devices: Record<string, string> = {};
  const make = () => {
    const push = new Push({ store, post: service.post }), view = new View({ link, store, instructions: new Instructions({ store }) });
    return { push, alerts: new Alerts({ store, link, view, push }) };
  };
  let now = make();
  const app = {
    standin, service, chat, worker, link, devices, dir,
    get store() { return store; }, get alerts() { return now.alerts; }, get push() { return now.push; },
    turnOn(name: string) {
      const phone = name.startsWith("phone");
      devices[name] ??= store.devices.add(`hash ${name}`, phone ? "phone" : "mac", phone ? "iPhone" : "Macintosh Chrome/1", Date.now()).id;
      assert.equal(now.push.subscribe(devices[name], service.add(name), phone ? PHONE : "http://127.0.0.1:4747"), true);
    },
    /** Lets time go by, with a look at the end. */
    async pass(ms = 0) { t.mock.timers.tick(ms); await now.alerts.look(); },
    /** A turn of a coordinator that ends now, after `minutes`. */
    async turn(what: (thread: Thread) => unknown, { from = "me" as any, thread = chat, id = "one", end = "completed" as any, minutes = 1 } = {}) {
      t.mock.timers.tick(SECOND);
      thread.now = Date.now() - minutes * MINUTE;
      thread.ask("Something", { from });
      what(thread);
      thread.items.at(-1).item.completedAt = { epochMilliseconds: Date.now() };
      thread.end(end);
      standin.push(id);
      await now.alerts.look();
    },
    ask: (text = "When should reminders go out?") => store.board.ask("one", 1, { text, why: "Because.", answers: ["The day before", "That morning"] }),
    texts: () => service.shown.map(({ to, title, body }) => [to, title, body]),
    state: (key: string) => (store.pages.get("SELECT state FROM alerts WHERE key = ?", key) as any)?.state,
    /** As after a crash: everything that was only in memory is gone. */
    restart() { store = new Store(dir); now = make(); },
  };
  t.after(async () => { await link.stop(); });
  for (const name of on) app.turnOn(name);
  if (look) await app.pass();
  return app;
}

// ---------- what goes out ----------
test("a question from coord: once, after 5 seconds, with the project's name, and it leads there", async (t) => {
  const { ask, pass, service, texts } = await setup(t);
  ask();
  await pass();
  await pass(WAIT - 1);
  assert.deepEqual(texts(), []);
  await pass(1);
  assert.deepEqual(texts(), [["phone", "Juniper", "When should reminders go out?"]]);
  assert.equal(service.shown[0].navigate, `${PHONE}/#open=one.q1`);
  for (let i = 0; i < 3; i++) await pass(HOUR);
  assert.equal(service.shown.length, 1);
});

test("a suggested change to the instructions, once, also when its page changes meanwhile", async (t) => {
  const { store, pass, texts, service } = await setup(t), { pages } = store, old = pages.current("ways")!.body.split("\n").find((line) => line.startsWith("- "))!.slice(2);
  pages.setHome({ projectId: "one", folder: "/one-home", folderId: "1:1", kept: null });
  suggest(store, "one", "ways", { question: "Shall I always write short?", why: "Because.", old, new: "Something else." });
  await pass();
  await pass(WAIT);
  pages.addVersion({ page: "ways", projectId: null, name: null, body: `${pages.current("ways")!.body}\n- More\n`, by: "user", suggestedBy: null, label: "Changed it" });
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Juniper", "Shall I always write short?"]]);
  assert.match(service.shown[0].navigate, /#open=one\.s1-v\d+$/);
});

test("a file that was changed outside the app", async (t) => {
  const { store, pass, texts, service } = await setup(t);
  store.pages.run("INSERT INTO outside (projectId, page, name, body, seenAt, state) VALUES ('one', 'checklists', NULL, 'x', ?, 'open')", Date.now());
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", "Checklists was changed outside the app."]]);
  assert.equal(service.shown[0].navigate, `${PHONE}/#open=one.o1`);
});

test("a permission request of the coordinator or a linked thread, and the command of it is in no push", async (t) => {
  const { chat, worker, standin, pass, texts } = await setup(t);
  chat.ask("Do it").wants({ input: "rm -rf SECRET" }, { reason: "SECRET reason" });
  worker.wants({ input: "curl SECRET" });
  for (const id of ["one", "worker"]) standin.push(id);
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", "Allow this command?"], ["phone", "Juniper", "Allow this command?"]]);
  assert.doesNotMatch(JSON.stringify(texts()), /SECRET/);
});

test("a question asked through T3, once, also when it could only be answered there at first", async (t) => {
  const { worker, standin, pass, texts } = await setup(t);
  worker.wonders("Which color?", [{ label: "Red" }, { label: "Blue" }]);
  const { options } = worker.items.at(-1).item.questions[0];
  worker.items.at(-1).item.questions[0].options = [];
  standin.push("worker");
  await pass();
  worker.items.at(-1).item.questions[0].options = options;
  worker.items = worker.items.map((row) => ({ ...row, item: { ...row.item } }));
  standin.push("worker");
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Juniper", "Which color?"]]);
});

test("the coordinator's own turn failed", async (t) => {
  const { turn, pass, texts } = await setup(t);
  await turn((thread) => thread.says("Half of it."), { end: "failed" });
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", "This turn ended with an error."]]);
});

test("a text for the user, whoever started the turn, as the first 120 characters without marks", async (t) => {
  const { turn, pass, texts } = await setup(t);
  await turn((thread) => thread.says("## Done\n\n- The **checkout** is on [the site](https://example.com), and `coord` knows.\n\n\n" + "And more of it. ".repeat(20)));
  await pass(WAIT);
  await turn((thread) => thread.says("The issue goes out on Friday."), { from: "agent" });
  await pass(WAIT);
  const [[, , first], [, , second]] = texts();
  assert.match(first, /^Done The checkout is on the site, and coord knows\. And more/);
  assert.ok([...first].length <= 120 && first.endsWith("…"), first);
  assert.equal(second, "The issue goes out on Friday.");
});

// T3 0.1.18 tells a coordinator about the end of a thread in the turn that's already running.
/** What the coordinator says now, in a turn that goes on. */
async function goOn({ chat, standin, pass }: Awaited<ReturnType<typeof setup>>, what: (thread: Thread) => unknown) {
  chat.now = Date.now() - MINUTE;
  what(chat);
  standin.push("one");
  await pass();
}
test("an answer in a turn that goes on: one alert, 5 seconds after it, and none for the end of the turn", async (t) => {
  const app = await setup(t), { chat, pass, texts } = app;
  await pass(MINUTE);
  chat.now = Date.now() - 2 * MINUTE;
  chat.ask("Report", { from: "agent" });
  await goOn(app, (thread) => thread.answers("It's done."));
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", "It's done."]]);
  await pass(20 * MINUTE);
  await goOn(app, (thread) => thread.notice());
  await goOn(app, (thread) => thread.says("Nothing for you.").end());
  await pass(MINUTE);
  assert.equal(texts().length, 1);
});
test("an answer that was read while its turn went on gives none when the turn ends", async (t) => {
  const app = await setup(t), { alerts, devices, chat, pass, texts } = app;
  await pass(MINUTE);
  chat.now = Date.now() - 2 * MINUTE;
  chat.ask("Go");
  alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: true });
  await goOn(app, (thread) => thread.answers("It's done."));
  await pass(30 * SECOND);
  alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: false });
  await pass(5 * MINUTE);
  await goOn(app, (thread) => thread.says("Nothing for you.").end());
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
});
test("an answer whose turn was stopped after it, as by a restart of T3", async (t) => {
  const { turn, pass, texts } = await setup(t);
  await pass(10 * MINUTE);
  await turn((thread) => thread.answers("It's done.").notice().says("Half"), { from: "agent", end: "interrupted", minutes: 5 });
  await pass(WAIT);
  await turn((thread) => thread.says("Nothing for you."), { from: "agent" });
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Juniper", "It's done."]]);
});
test("two answers in one turn give two alerts, and a question only stands for the answer it came with", async (t) => {
  const app = await setup(t), { chat, ask, pass, texts } = app;
  chat.now = Date.now() - 2 * MINUTE;
  chat.ask("Report", { from: "agent" });
  ask();
  await pass(SECOND);
  await goOn(app, (thread) => thread.answers("One thing is open."));
  await pass(5 * MINUTE);
  await goOn(app, (thread) => thread.notice().answers("The other thread broke the build."));
  await pass(WAIT);
  await pass(5 * MINUTE);
  await goOn(app, (thread) => thread.says("And the third is done.").end());
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?", "The other thread broke the build.", "And the third is done."]);
});
test("a question doesn't stand for an answer that came after a Nothing for you. in the same turn", async (t) => {
  const app = await setup(t), { chat, ask, pass, texts } = app;
  chat.now = Date.now() - 2 * MINUTE;
  chat.ask("Report", { from: "agent" });
  ask();
  await pass(SECOND);
  await goOn(app, (thread) => thread.answers("Nothing for you."));
  await pass(5 * MINUTE);
  await goOn(app, (thread) => thread.says("The other thread broke the build.").end());
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?", "The other thread broke the build."]);
});

test("a message from another coordinator gives none, and what this one writes at the end of that turn gives one", async (t) => {
  const { chat, standin, pass, texts } = await setup(t);
  chat.now = Date.now();
  chat.ask("Message from Postcard's coordinator, not from the user: hi", { from: "note" });
  standin.push("one");
  await pass();
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  chat.says("Postcard says the issue goes out on Friday.").end();
  standin.push("one");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", "Postcard says the issue goes out on Friday."]]);
});

// ---------- what doesn't ----------
test("a thread that finished, a note, and a turn that ended with Nothing for you., also with a text before it", async (t) => {
  const { worker, standin, turn, pass, texts } = await setup(t);
  worker.says("Finished, here is my report.").end();
  standin.push("worker");
  await turn((thread) => thread.says("Nothing for you."), { from: "note" });
  await turn((thread) => thread.says("The worker is done.\n\nI checked it.").tool().says("Nothing for you."), { from: "agent" });
  await turn((thread) => thread.says("Nothing for you."), { from: "me" });
  await turn((thread) => thread.tool(), { from: "agent" });
  await turn((thread) => thread.says("Half"), { end: "interrupted" });
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
});

test("a question and a text in one turn give one alert, for the question", async (t) => {
  const { turn, ask, pass, texts } = await setup(t);
  await turn((thread) => { ask(); thread.says("I'm done with the first part, and one thing is open."); });
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Juniper", "When should reminders go out?"]]);
});

test("a question answered during the turn doesn't hide what the turn ends with, and one from before doesn't either", async (t) => {
  const { store, turn, ask, pass, texts } = await setup(t);
  ask("From before?");
  await pass(WAIT);
  await pass(HOUR);
  store.board.addTask("one", { title: "Checkout", state: "working" });
  await turn((thread) => { store.board.close("one", store.board.ask("one", 2, { text: "Now?", why: "Because.", answers: ["Yes", "No"] }).id, "Yes"); thread.says("Then it's done."); });
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["From before?", "Then it's done."]);
});

test("a reply that is only the line of an open question isn't on the page, so it gives none", async (t) => {
  const { turn, ask, pass, texts } = await setup(t);
  ask();
  await pass();
  await pass(WAIT);
  await pass(HOUR);
  await turn((thread) => thread.says("When should reminders go out? (The day before / That morning)"), { from: "agent" });
  await pass(WAIT);
  assert.equal(texts().length, 1);
});

test("answered or taken back within the 5 seconds", async (t) => {
  const { store, ask, pass, texts, state } = await setup(t);
  ask();
  await pass(WAIT - 1);
  store.board.close("one", 1, "The day before");
  await pass(1);
  await pass(MINUTE);
  assert.deepEqual([texts(), state("q1")], [[], "over"]);
});

test("someone is looking at it: none, for no device", async (t) => {
  const { alerts, devices, ask, turn, pass, texts, state } = await setup(t, { on: ["phone", "mac"] });
  // The Mac always shows the list of projects, and with it every card.
  alerts.here(devices.mac, { page: "a", view: "rules", project: "two", active: true });
  ask();
  await pass();
  await pass(WAIT);
  assert.deepEqual([texts(), state("q1")], [[], "seen"]);
  await pass(2 * MINUTE);
  alerts.here(devices.mac, { page: "a", view: "rules", project: "two", active: true });
  await turn((thread) => thread.says("Not on that screen."));
  await pass(WAIT);
  assert.equal(texts().length, 2, "a reply only shows in its chat");
  alerts.here(devices.phone, { page: "b", view: "chat", project: "one", active: true });
  await turn((thread) => thread.says("Seen on the phone."));
  await pass(WAIT);
  assert.equal(texts().length, 2);
});

test("a phone shows a card with its project or in the list, and nowhere else", async (t) => {
  const { alerts, store, devices, pass, state } = await setup(t);
  for (const [i, [view, project, sees]] of ([["home", null, true], ["chat", "one", true], ["list", "one", true], ["chat", "two", false], ["devices", null, false], ["rules", "one", false]] as const).entries()) {
    store.board.addTask("one", { title: `Task ${i}`, state: "working" });
    const { id } = store.board.ask("one", i + 2, { text: `Question ${i}?`, why: "Because.", answers: ["Yes", "No"] });
    alerts.here(devices.phone, { page: "a", view, project, active: true });
    await pass();
    await pass(WAIT);
    assert.equal(state(`q${id}`), sees ? "seen" : "sent", `${view} ${project}`);
  }
});

test("a page that's hidden, or stops reporting for 45 seconds, doesn't count, and each page counts for itself", async (t) => {
  const { alerts, devices, turn, pass, texts } = await setup(t), here = (page: string, active: boolean) => alerts.here(devices.phone, { page, view: "chat", project: "one", active });
  here("a", true);
  await pass(46 * SECOND);
  await turn((thread) => thread.says("One."));
  await pass(WAIT);
  assert.equal(texts().length, 1);
  here("a", true);
  here("a", false);
  await turn((thread) => thread.says("Two."));
  await pass(WAIT);
  assert.equal(texts().length, 2);
  here("a", true);
  here("b", false);
  await turn((thread) => thread.says("Three."));
  await pass(WAIT);
  assert.equal(texts().length, 2, "another window is hidden, this one isn't");
});

test("once a device has no page open any more, nobody looks there, and other devices go on", async (t) => {
  const { alerts, devices, turn, pass, texts, turnOn } = await setup(t), here = (name: string) => alerts.here(devices[name], { page: name, view: "chat", project: "one", active: true });
  turnOn("mac");
  await pass();
  here("phone");
  here("mac");
  alerts.gone(devices.phone);
  await turn((thread) => thread.says("One."));
  await pass(WAIT);
  assert.equal(texts().length, 0, "someone still looks on the Mac");
  alerts.gone(devices.mac);
  await turn((thread) => thread.says("Two."));
  await pass(WAIT);
  assert.deepEqual(texts().map(([to, , body]) => [to, body]).sort(), [["mac", "Two."], ["phone", "Two."]]);
});

test("opened in T3 after it appeared: none. That this app's own page was open there says nothing", async (t) => {
  const { alerts, chat, standin, turn, pass, texts } = await setup(t);
  await turn((thread) => thread.says("Read in T3."));
  chat.seen = Date.now();
  standin.push("one");
  await pass(WAIT);
  assert.deepEqual(texts(), []);
  await turn((thread) => thread.says("On a page that nobody looks at."));
  chat.seen = Date.now() + 1;
  alerts.visited("one", new Date(chat.seen).toISOString());
  standin.push("one");
  await pass(WAIT);
  assert.equal(texts().length, 1);
});

test("this app's own visits say nothing, also those T3 hasn't answered yet, those out of order, and after a restart", async (t) => {
  const { alerts, chat, standin, ask, pass, texts, restart } = await setup(t), visit = (at: number, over = alerts) => over.visited("one", new Date(at).toISOString());
  const first = Date.now() + 1, second = first + 1000, third = first + 2000;
  // T3 knows of the question's first visit, while the page has sent two more.
  t.mock.timers.tick(SECOND);
  ask();
  for (const at of [third, first, second].map((at) => at + SECOND)) visit(at);
  for (const at of [first, third, second]) {
    chat.seen = at + SECOND;
    standin.push("one");
    await pass();
  }
  restart();
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?"]);
});

test("off for 9 hours: an open question alerts, last night's reply doesn't", async (t) => {
  const { turn, ask, pass, texts, standin, chat, restart } = await setup(t);
  ask();
  chat.now = Date.now();
  chat.ask("Go on").says("Done, last night.").end();
  t.mock.timers.tick(9 * HOUR);
  standin.push("one");
  restart();
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?"]);
  await turn((thread) => thread.says("Good morning."));
  await pass(WAIT);
  assert.equal(texts().length, 2);
});

test("what was there when alerts were turned on for the first time stays quiet, and so does a project that's new here", async (t) => {
  const app = await setup(t, { on: [], look: false }), { ask, turn, pass, texts, turnOn, store, standin } = app;
  ask();
  await turn((thread) => thread.says("Before."));
  await pass(MINUTE);
  turnOn("phone");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), []);
  const other = new Thread();
  other.now = Date.now() - 2 * MINUTE;
  store.addProject({ ...standin.add("three", other.ask("Hi").says("Said before it was here.").end()), name: "Lantern" });
  while (!app.link.ready("three", null)) await pause(10);
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), []);
  await turn((thread) => thread.says("Now."), { thread: other, id: "three" });
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Lantern", "Now."]]);
});

test("a question that comes before the first look at its chat, but after alerts are on, is news", async (t) => {
  const { store, standin, link, alerts, pass, texts } = await setup(t), slow = t.mock.method(link, "ready", (id: string) => id !== "three");
  store.addProject({ ...standin.add("three", new Thread().ask("Hi").says("Hello.").end()), name: "Lantern" });
  for (const title of ["Light it", "Put it out"]) store.board.addTask("three", { title, state: "working" });
  const ask = (task: number, text: string) => store.board.ask("three", task, { text, why: "Because.", answers: ["Yes", "No"] });
  ask(2, "An old one?");
  t.mock.timers.tick(SECOND);
  await alerts.look();
  t.mock.timers.tick(SECOND);
  ask(3, "A new one?");
  slow.mock.restore();
  while (!link.ready("three", null)) await pause(10);
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Lantern", "A new one?"]]);
});

test("turned off and on again: what came in between stays quiet", async (t) => {
  const { store, devices, ask, pass, texts, turnOn } = await setup(t);
  store.devices.unsubscribe(devices.phone);
  await pass();
  ask();
  await pass(HOUR);
  turnOn("phone");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), []);
});

// ---------- to whom, and once ----------
test("every device with alerts on gets it once, and one without gets none", async (t) => {
  const { store, ask, pass, texts, service } = await setup(t, { on: ["phone", "mac"] });
  store.devices.add("no alerts", "phone", "iPad", Date.now());
  ask();
  await pass();
  await pass(WAIT);
  await pass(HOUR);
  assert.deepEqual(texts().map(([to]) => to).sort(), ["mac", "phone"]);
  assert.equal(service.shown.find(({ to }) => to === "mac")!.navigate, "http://127.0.0.1:4747/#open=one.q1");
  assert.equal(new Set(service.shown.map(({ topic }) => topic)).size, 1);
});

test("without an answer a reply is tried again after 5 seconds, 30 seconds and 2 minutes, as the same alert, and then no more", async (t) => {
  const { service, turn, pass } = await setup(t);
  service.answer = () => null;
  await turn((thread) => thread.says("Done."));
  await pass(WAIT);
  for (const [wait, tries] of [[4 * SECOND, 1], [SECOND, 2], [29 * SECOND, 2], [SECOND, 3], [2 * MINUTE - SECOND, 3], [SECOND, 4], [11 * MINUTE, 4]]) {
    await pass(wait);
    assert.equal(service.tried.length, tries);
  }
  assert.equal(new Set(service.tried.map(({ topic }) => topic)).size, 1);
});

test("a question that's still open is tried every 10 minutes after that, for 12 hours, so a Mac without network loses none", async (t) => {
  const { store, service, ask, pass, texts, push, devices } = await setup(t);
  service.answer = () => null;
  ask();
  await pass();
  await pass(WAIT);
  for (const wait of [5 * SECOND, 30 * SECOND, 2 * MINUTE, 9 * MINUTE]) await pass(wait);
  assert.equal(service.tried.length, 4);
  await pass(MINUTE);
  assert.equal(service.tried.length, 5);
  service.answer = () => 201;
  await pass(10 * MINUTE);
  await pass(HOUR);
  assert.deepEqual([texts().length, push.reaches(devices.phone)], [1, true]);
  service.answer = () => null;
  store.board.close("one", 1, "Yes");
  ask("Blue or green?");
  await pass();
  for (let i = 0; i < 13 * 6; i++) await pass(10 * MINUTE);
  const tried = service.tried.length;
  await pass(DAY);
  assert.equal(service.tried.length, tried);
});

test("a database that is locked for a moment doesn't end the app, and the alert goes out after", async (t) => {
  const { store, ask, pass, texts, alerts } = await setup(t), { write } = store.pages;
  ask();
  store.pages.write = () => { throw new Error("database is locked"); };
  await pass();
  alerts.start();
  await pause(150);
  store.pages.write = write;
  await pass();
  await pass(WAIT);
  assert.equal(texts().length, 1);
  await alerts.stop();
});

test("an answer that T3 refused leaves its question open, so that's news again, once", async (t) => {
  const { ask, pass, texts, store } = await setup(t), question = ask(), { board } = store;
  await pass();
  await pass(WAIT);
  assert.equal(texts().length, 1);
  const tap = (id: string, how: "refused" | "undone") => {
    board.hold({ id, projectId: "one", target: `q${question.id}`, what: { text: "x" }, label: "The day before", due: Date.now() });
    return async () => { await pass(SECOND); if (how === "refused") board.move(id, "held", "sending"); board.move(id, how === "refused" ? "sending" : "held", how, "no"); await pass(); await pass(WAIT); await pass(5 * MINUTE); };
  };
  await tap("one", "refused")();
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?", "When should reminders go out?"]);
  await tap("two", "undone")();
  assert.equal(texts().length, 2, "the user took that one back");
});

test("a project whose data can't be made sense of costs only its own alerts", async (t) => {
  const { alerts, link, pass, turn, texts, ask } = await setup(t), requests = link.requests.bind(link);
  t.mock.method(link, "requests", (id: string, thread: number | null) => { if (id === "two") throw new TypeError("no such thing"); return requests(id, thread); });
  ask();
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, title]) => title), ["Juniper"]);
  assert.ok(alerts);
});

test("not tried again once it's answered", async (t) => {
  const { store, service, ask, pass } = await setup(t);
  service.answer = () => 503;
  ask();
  await pass();
  await pass(WAIT);
  store.board.close("one", 1, "Yes");
  service.answer = () => 201;
  await pass(MINUTE);
  assert.equal(service.shown.length, 0);
});

test("one device that doesn't answer doesn't keep the other one waiting", async (t) => {
  const { service, ask, alerts, pass, texts } = await setup(t, { on: ["mac", "phone"] }), waiting: (() => void)[] = [];
  service.answer = (to) => (to === "mac" ? new Promise((resolve) => waiting.push(() => resolve(201))) : 201);
  ask();
  await pass();
  t.mock.timers.tick(WAIT);
  const all = alerts.look();
  await until("the phone has it, and the Mac's is on its way", () => texts().length === 1 && waiting.length === 1);
  assert.deepEqual(texts().map(([to]) => to), ["phone"]);
  void alerts.look();
  await pause(20);
  assert.equal(waiting.length, 1, "it isn't sent a second time meanwhile");
  waiting[0]();
  await all;
  assert.deepEqual(texts().map(([to]) => to), ["phone", "mac"]);
});

test("killed after each write and each push, a restart sends it to each device, and a repeat is the same alert", async (t) => {
  for (const kill of ["stored", "due", "pushed"]) {
    await t.test(kill, async (t) => {
      const { service, ask, pass, restart } = await setup(t, { on: ["phone", "mac"] });
      ask();
      await pass();
      if (kill === "stored") restart();
      if (kill !== "stored") {
        // It dies in the middle of the push: "due" before the service has it, "pushed" after.
        service.answer = () => { if (kill === "pushed") service.shown.push({ to: "x", topic: "", title: "", body: "", navigate: "" }); return null; };
        await pass(WAIT);
        service.answer = () => 201;
        restart();
      }
      await pass(10 * SECOND);
      await pass(HOUR);
      const real = service.shown.filter(({ to }) => to !== "x");
      assert.deepEqual(real.map(({ to }) => to).sort(), ["mac", "phone"]);
      assert.equal(new Set(service.tried.map(({ topic }) => topic)).size, 1);
    });
  }
});

test("while T3 is away nothing is taken for answered, and it goes on once it's back", async (t) => {
  const { worker, standin, link, pass, texts } = await setup(t);
  worker.wants({ input: "ls" });
  standin.push("worker");
  await pass();
  standin.problem = new Error("away");
  standin.drop();
  while (link.status === "connected") await pause(2);
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  standin.problem = null;
  while (!link.ready("one", 1)) await pause(5);
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Juniper", "Allow this command?"]]);
});

test("the page can ask which of its alerts are still open", async (t) => {
  const { alerts, store, devices, ask, turn, pass, service, turnOn } = await setup(t);
  ask();
  await turn((thread) => thread.says("And a text."), { minutes: 0 });
  await pass(WAIT);
  await turn((thread) => thread.says("Later."));
  await pass(WAIT);
  turnOn("mac");
  const topics = service.shown.map(({ topic }) => topic);
  assert.deepEqual(alerts.open(devices.phone), topics);
  assert.deepEqual(alerts.open(devices.mac), [], "it never got them");
  store.board.close("one", 1, "Yes");
  await pass(SECOND);
  assert.deepEqual(alerts.open(devices.phone), topics.slice(1));
  alerts.here(devices.mac, { page: "a", view: "chat", project: "one", active: true });
  await pass(SECOND);
  assert.deepEqual(alerts.open(devices.phone), [], "read on another device");
});

test("one that the service hasn't confirmed yet is open too, because the browser may show it already", async (t) => {
  const { alerts, devices, ask, pass, service } = await setup(t);
  let confirm!: (status: number) => void;
  service.answer = () => new Promise<number>((resolve) => { confirm = resolve; });
  ask();
  await pass();
  const sending = pass(WAIT);
  while (service.tried.length === 0) await pause(2);
  assert.equal(alerts.open(devices.phone).length, 1);
  confirm(201);
  await sending;
});

test("a reply is dealt with once the user writes again", async (t) => {
  const { alerts, chat, devices, turn, pass, standin } = await setup(t);
  await turn((thread) => thread.says("Shall I?"));
  await pass(WAIT);
  assert.equal(alerts.open(devices.phone).length, 1);
  chat.now = Date.now();
  chat.ask("Yes");
  standin.push("one");
  await pass(SECOND);
  assert.deepEqual(alerts.open(devices.phone), []);
});

for (const [where, says] of [["the chat", "The emails are ready."], ["a thread", "A thread: The emails are ready."]] as const) test(`a reply in ${where} that came while the user's next message there was on its way still alerts`, async (t) => {
  const { chat, worker, turn, pass, texts, standin, link, store: { board } } = await setup(t), inChat = where === "the chat", thread = inChat ? chat : worker, id = inChat ? "one" : "worker", from = `coordinator-ui:one:message:${inChat ? "" : "h1:"}`;
  /** The latest message is one that the user wrote in the app. */
  const by = (name: string) => { const id = `${from}${name}`; thread.messages.at(-1)!.id = thread.runs.at(-1)!.userMessageId = thread.items.at(-1)!.item.messageId = id; };
  await turn((thread) => { by("first"); thread.says("The emails are ready."); }, { thread, id, minutes: 2 });
  board.sending(inChat ? "one" : "one:h1", "late", Date.now() - 2 * MINUTE);
  await pass(2 * SECOND);
  thread.now = Date.now();
  thread.ask("Go on");
  by("late");
  standin.push(id);
  await until("the app has the message", () => (inChat ? link.chat("one").items.some(({ text }) => text === "Go on") : link.has("one", 1, `${from}late`)));
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Juniper", says]]);
});

test("a reply that came while the user's answer to a question waited for Undo still alerts, and one from before their tap doesn't", async (t) => {
  for (const [when, given] of [["before it", []], ["after the tap", ["The emails are ready."]], ["while the tap was on its way", ["The emails are ready."]]] as const) await t.test(when, async (t) => {
    const late = when === "after the tap", saw = when === "before it" ? undefined : START;
    const { chat, ask, turn, pass, texts, standin, link, store: { board } } = await setup(t), question = ask();
    await pass();
    await pass(WAIT);
    const reply = () => turn((thread) => { thread.says("The emails are ready."); thread.now = Date.now(); }), tap = () => board.hold({ id: "tapped", projectId: "one", target: `q${question.id}`, what: { text: "x" }, label: "The day before", due: Date.now() + HOLD }, saw);
    if (late) tap();
    await reply();
    await pass(SECOND);
    if (!late) tap();
    await pass(2 * SECOND);
    board.move("tapped", "held", "sending");
    board.move("tapped", "sending", "sent");
    chat.now = Date.now();
    chat.ask("Reminder emails: The day before");
    chat.messages.at(-1)!.id = chat.runs.at(-1)!.userMessageId = chat.items.at(-1)!.item.messageId = "coordinator-ui:one:message:tapped";
    standin.push("one");
    await until("the app has the message", () => link.chat("one").items.some(({ text }) => text === "Reminder emails: The day before"));
    await pass(WAIT);
    assert.deepEqual(texts().slice(1).map(([, , body]) => body), given);
  });
});

test("old ones are deleted after 30 days, but one that's still open stays, so it doesn't come again", async (t) => {
  const { store, ask, turn, pass, texts, state } = await setup(t);
  ask();
  await pass();
  await pass(WAIT);
  await pass(2 * MINUTE);
  await turn((thread) => thread.says("Text."));
  await pass(WAIT);
  const count = () => store.pages.get("SELECT count(*) AS n FROM alerts WHERE kind = 'reply' AND key <> 'start'").n;
  assert.equal(count(), 1);
  for (let i = 0; i < 31; i++) { t.mock.timers.tick(24 * HOUR); store.devices.use("hash phone", "phone", "", Date.now()); }
  await pass();
  assert.deepEqual([count(), state("q1")], [0, "sent"]);
  assert.equal(texts().length, 2);
});

// ---------- a question that steps aside while the user's message is handled ----------
/** The user writes to Juniper's coordinator now, and its turn goes on. */
const write = (app: Awaited<ReturnType<typeof setup>>, how: "ask" | "steer" = "ask") => { app.chat.now = Date.now(); app.chat[how]("Neither, ask me tomorrow."); app.standin.push("one"); };
const answer = (app: Awaited<ReturnType<typeof setup>>, text: string) => { app.chat.now = Date.now() - 1; app.chat.says(text); app.chat.items.at(-1).item.completedAt = { epochMilliseconds: Date.now() }; app.chat.end(); app.standin.push("one"); };

test("a question that alerted is closed on the phone while the coordinator handles what the user wrote, and doesn't alert again", async (t) => {
  const app = await setup(t), { ask, pass, texts, alerts, devices, service } = app;
  ask();
  await pass();
  await pass(WAIT);
  assert.equal(alerts.open(devices.phone).length, 1);
  await pass(MINUTE);
  write(app);
  await pass();
  assert.deepEqual(alerts.open(devices.phone), []);
  await pass(MINUTE);
  answer(app, "Fine, tomorrow.");
  await pass();
  for (let i = 0; i < 3; i++) await pass(HOUR / 4);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?", "Fine, tomorrow."]);
  assert.equal(service.shown.length, 2);
});

test("one that the user wrote past before it could alert does it once it's back", async (t) => {
  const app = await setup(t), { ask, pass, texts } = app;
  ask();
  await pass();
  await pass(SECOND);
  write(app);
  await pass();
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  answer(app, "Nothing for you.");
  await pass();
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?"]);
  await pass(HOUR);
  assert.equal(texts().length, 1);
});

test("a reply to what the user wrote after the question alerts, although the question is from the same turn", async (t) => {
  const app = await setup(t), { ask, pass, texts, chat, standin } = app;
  await pass(MINUTE);
  chat.now = Date.now();
  chat.ask("Something", { from: "note" });
  standin.push("one");
  await pass(MINUTE);
  ask();
  await pass();
  await pass(WAIT);
  write(app, "steer");
  await pass(MINUTE);
  answer(app, "Fine, tomorrow.");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["When should reminders go out?", "Fine, tomorrow."]);
});

test("a question whose alert hasn't got through yet still alerts once it's back", async (t) => {
  const app = await setup(t), { ask, pass, texts, service } = app;
  service.answer = () => null;
  ask();
  await pass();
  await pass(WAIT);
  assert.equal(service.tried.length, 1);
  write(app);
  await pass(MINUTE);
  await pass(MINUTE);
  const tried = service.tried.length;
  answer(app, "Nothing for you.");
  await pass();
  service.answer = () => 201;
  await pass(HOUR / 4);
  assert.deepEqual([texts().map(([, , body]) => body), service.tried.length > tried], [["When should reminders go out?"], true]);
  await pass(HOUR);
  assert.equal(texts().length, 1);
});

/** The coordinator asks in a turn that a note started, and something comes in before that turn ends. */
async function during(t: TestContext, what: (app: Awaited<ReturnType<typeof setup>>) => void) {
  const app = await setup(t), { ask, pass, texts, chat, standin } = app;
  await pass(MINUTE);
  chat.now = Date.now();
  chat.ask("Something", { from: "note" });
  standin.push("one");
  await pass(MINUTE);
  ask();
  await pass();
  await pass(WAIT);
  chat.now = Date.now();
  what(app);
  standin.push("one");
  await pass(MINUTE);
  answer(app, "I asked you about it.");
  await pass();
  await pass(WAIT);
  return texts().map(([, , body]) => body);
}
const queued = ({ chat }: Awaited<ReturnType<typeof setup>>) => { chat.queue("Ask me tomorrow."); chat.runs.unshift(chat.runs.pop()); };
test("what a turn says beside its question gives no alert of its own if the user's message still waits for its turn", async (t) => assert.deepEqual(await during(t, queued), ["When should reminders go out?"]));
test("nor if the coordinator hasn't read the message yet", async (t) => assert.deepEqual(await during(t, ({ chat }) => chat.unread("Ask me tomorrow.")), ["When should reminders go out?"]));
test("nor if it was the user's tap on another question", async (t) => assert.deepEqual(await during(t, ({ chat, store }) => {
  store.board.addTask("one", { title: "Logo", state: "working" });
  store.board.ask("one", 2, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
  assert.equal(store.board.hold({ id: "tapped-1", projectId: "one", target: "q2", what: { text: "x" }, label: "Yes", due: 0 }), "held");
  store.board.move("tapped-1", "held", "sending");
  store.board.move("tapped-1", "sending", "sent");
  chat.steer("Logo: Yes");
  chat.items.at(-1).item.messageId = chat.messages.at(-1).id = "coordinator-ui:one:message:tapped-1";
}), ["When should reminders go out?"]));
for (const [what, id] of [["Start", "coordinator-ui:one:message:start-3-0"], ["T3's own question", "async-answer:request-1"], ["T3's own permission request", "approval-feedback:request-1"]]) test(`nor if it was the user's tap on ${what}`, async (t) => assert.deepEqual(await during(t, ({ chat }) => {
  chat.steer("Something");
  chat.items.at(-1).item.messageId = chat.messages.at(-1).id = id;
}), ["When should reminders go out?"]));

test("the question's alert still gets to a device that couldn't be reached before, and the one that has it closes it meanwhile", async (t) => {
  const app = await setup(t, { on: ["phone", "phone 2"] }), { ask, pass, texts, alerts, devices, service } = app;
  service.answer = (to) => (to === "phone" ? 201 : null);
  ask();
  await pass();
  await pass(WAIT);
  assert.deepEqual(alerts.open(devices.phone).length, 1);
  write(app);
  await pass();
  assert.deepEqual(alerts.open(devices.phone), []);
  await pass(2 * MINUTE);
  answer(app, "Nothing for you.");
  service.answer = () => 201;
  await pass(HOUR / 4);
  await pass(HOUR);
  assert.deepEqual(texts().map(([to, , body]) => [to, body]), [["phone", "When should reminders go out?"], ["phone 2", "When should reminders go out?"]]);
});

/** A second question, for a task of its own. */
const another = ({ store }: Awaited<ReturnType<typeof setup>>) => { store.board.addTask("one", { title: "Logo", state: "working" }); store.board.ask("one", 2, { text: "Blue?", why: "x", answers: ["Yes", "No"] }); };
const said = ({ texts }: Awaited<ReturnType<typeof setup>>) => texts().map(([, , body]) => body), WHEN = "When should reminders go out?";

test("a question that leaves the chat for a newer one keeps its alert. Brought back it gives one more, and none while it's there", async (t) => {
  const app = await setup(t), { ask, pass, alerts, devices, store } = app;
  ask();
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  another(app);
  await pass();
  await pass(WAIT);
  assert.deepEqual(said(app), [WHEN, "Blue?"]);
  assert.equal(alerts.open(devices.phone).length, 2, "it still needs the user");
  await pass(MINUTE);
  store.board.bringBack("one", 1);
  await pass();
  await pass(WAIT);
  assert.deepEqual(said(app), [WHEN, "Blue?", WHEN]);
  await pass(MINUTE);
  store.board.bringBack("one", 1);
  await pass();
  await pass(MINUTE);
  store.board.close("one", 1);
  for (let i = 0; i < 3; i++) await pass(HOUR / 4);
  assert.deepEqual(said(app), [WHEN, "Blue?", WHEN]);
});

for (const [name, text, looks] of [["only its line", "", false], ["other words too", "The build is through.\n\n", false], ["its line, while the user looks at the chat", "", true]] as const) test(`brought back in a turn that the user didn't start, with ${name}: ${looks ? "no alert" : "one alert, for the question"}`, async (t) => {
  const app = await setup(t), { ask, pass, alerts, devices, store, chat, standin } = app;
  ask();
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  write(app);
  store.board.wrote("one", Date.now());
  await pass(MINUTE);
  answer(app, "Fine, tomorrow.");
  await pass();
  await pass(WAIT);
  const before = said(app);
  await pass(HOUR);
  chat.now = Date.now();
  chat.ask("The build is done.", { from: "note" });
  standin.push("one");
  if (looks) alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: true });
  await pass(SECOND);
  store.board.bringBack("one", 1);
  await pass(SECOND);
  answer(app, `${text}${WHEN} (The day before / That morning)`);
  await pass();
  await pass(WAIT);
  for (let i = 0; i < 4; i++) await pass(HOUR / 2);
  assert.deepEqual(said(app), looks ? before : [...before, WHEN]);
});

for (const [name, wait] of [["at once", 0], ["after two seconds on the screen", 2 * SECOND]] as const) test(`with the chat on the phone, a question that a newer one replaced ${name} still alerts, and the newer one doesn't`, async (t) => {
  const app = await setup(t), { ask, pass, alerts, devices } = app;
  alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: true });
  ask();
  if (wait) await pass(), await pass(wait);
  another(app);
  await pass();
  await pass(WAIT);
  await pass(20 * SECOND);
  assert.deepEqual(said(app), [WHEN]);
  await pass(HOUR);
  assert.equal(said(app).length, 1);
});

test("one that stood on the screen for a while before a newer one came was seen", async (t) => {
  const app = await setup(t), { ask, pass, alerts, devices } = app;
  alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: true });
  ask();
  await pass();
  await pass(20 * SECOND);
  another(app);
  for (let i = 0; i < 4; i++) await pass(WAIT);
  assert.deepEqual(said(app), []);
});

for (const wait of [2, 4]) test(`with the chat on the phone, a question alerts whose place an older one took again ${wait} seconds later, and the older one doesn't`, async (t) => {
  const app = await setup(t), { ask, pass, alerts, devices, store } = app;
  alerts.here(devices.phone, { page: "a", view: "chat", project: "one", active: true });
  ask();
  await pass();
  await pass(20 * SECOND);
  another(app);
  await pass();
  await pass(wait * SECOND);
  store.board.bringBack("one", 1);
  await pass();
  await pass(WAIT);
  await pass(20 * SECOND);
  assert.deepEqual(said(app), ["Blue?"]);
  await pass(HOUR);
  assert.equal(said(app).length, 1);
});

test("two that were asked one right after the other and alerted before an update don't alert again after it", async (t) => {
  const app = await setup(t), { ask, pass } = app, { askedAt } = ask();
  await pass();
  await pass(3 * SECOND);
  another(app);
  await pass();
  await pass(WAIT);
  await pass(WAIT);
  assert.deepEqual(said(app).sort(), ["Blue?", WHEN]);
  // The version before left the time of the first alert as it was.
  const db = new DatabaseSync(join(app.dir, readdirSync(app.dir).find((name) => name.endsWith(".db"))!));
  assert.equal(db.prepare("UPDATE alerts SET at = ? WHERE key = 'q1'").run(askedAt).changes, 1);
  db.close();
  app.restart();
  await app.pass();
  for (let i = 0; i < 3; i++) await app.pass(WAIT);
  assert.equal(said(app).length, 2);
});

for (const device of ["phone", "mac"]) test(`a question that isn't in the chat counts as seen only where a page shows it: ${device}`, async (t) => {
  const app = await setup(t, { on: [device] }), { ask, pass, alerts, devices } = app, here = (view: string, project: string | null, asks?: string[]) => alerts.here(devices[device], { page: "a", view, project, active: true, asks });
  here("list", "one", ["one q2", "two q1"]);
  ask();
  another(app);
  await pass();
  here("list", "one", ["one q1"]);
  await pass(WAIT);
  assert.deepEqual([said(app), app.state("q1")], [[], "seen"]);
  app.store.board.addTask("one", { title: "Phones", state: "working" });
  app.store.board.ask("one", 3, { text: "Old ones?", why: "x", answers: ["Yes", "No"] });
  app.store.board.bringBack("one", 1);
  here("task", "one", []);
  await pass();
  await pass(WAIT);
  assert.deepEqual(said(app), ["Old ones?"]);
});

// ---------- archived ----------
/** Each question has a task of its own, because one can't have two. */
const asksAnew = (store: Store, text: string) => store.board.ask("one", store.board.addTask("one", { title: text, state: "working" }).id, { text, why: "Because.", answers: ["Yes", "No"] });
test("an archived project sends no alert, and what was sent about it is taken away", async (t) => {
  const { store, alerts, devices, turn, ask, pass, texts } = await setup(t);
  ask();
  await pass();
  await pass(WAIT);
  assert.deepEqual([texts().length, alerts.open(devices.phone).length], [1, 1]);
  store.archive("one");
  await pass();
  assert.deepEqual(alerts.open(devices.phone), []);
  asksAnew(store, "And how early?");
  await turn((thread) => thread.says("Something new."));
  await pass(WAIT);
  await turn((thread) => thread.tool(), { end: "failed" });
  await pass(HOUR);
  assert.equal(texts().length, 1);
});

test("brought back, what came up meanwhile is on the page and gives no alert, and what comes after that does", async (t) => {
  const { store, turn, ask, pass, texts } = await setup(t);
  ask("From before?");
  await pass();
  await pass(WAIT);
  store.archive("one");
  await pass();
  asksAnew(store, "Meanwhile?");
  await turn((thread) => thread.says("Something new."));
  await pass(10 * MINUTE);
  store.bringBack("one");
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual(texts().map(([, , body]) => body), ["From before?"]);
  asksAnew(store, "Now?");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["From before?", "Now?"]);
});

test("archived by a slip and undone: a question and a reply that were waiting still alert, once, and so does what came up meanwhile", async (t) => {
  const { store, alerts, devices, turn, ask, pass, texts } = await setup(t);
  ask("Sent before?");
  await pass();
  await pass(WAIT);
  asksAnew(store, "Waiting?");
  await turn((thread) => thread.says("The build is through."));
  store.archive("one");
  await pass();
  asksAnew(store, "Meanwhile?");
  await pass(8 * SECOND);
  assert.deepEqual([texts().length, alerts.open(devices.phone)], [1, []], "nothing goes out while it's archived");
  store.bringBack("one", { undone: true });
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual(texts().map(([, , body]) => body).sort(), ["Meanwhile?", "Sent before?", "The build is through.", "Waiting?"]);
  assert.equal(alerts.open(devices.phone).length, 4);
});

test("undone, an alert that a phone couldn't get yet is still tried again, also after a restart, and after bringing it back it isn't", async (t) => {
  for (const undone of [true, false]) await t.test(undone ? "undone" : "brought back", async (t) => {
    const app = await setup(t), { service, ask, pass, texts } = app;
    service.answer = () => 503;
    ask();
    await pass();
    await pass(WAIT);
    app.store.archive("one");
    await pass(SECOND);
    app.restart();
    service.answer = () => 201;
    await pass(SECOND);
    app.store.bringBack("one", { undone });
    await pass(HOUR);
    assert.equal(texts().length, undone ? 1 : 0);
  });
});

test("nothing was known about it when it was archived: what came up meanwhile is no news either", async (t) => {
  const { store, link, pass, texts } = await setup(t, { look: false }), { ready } = link;
  link.ready = (id: string, linkId: number | null) => id !== "one" && ready.call(link, id, linkId);
  await pass();
  store.archive("one");
  await pass(MINUTE);
  asksAnew(store, "Meanwhile?");
  await pass(MINUTE);
  link.ready = ready;
  store.bringBack("one");
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
});

/** A question that alerted, and then a newer one that did too and took its place in the chat. */
async function leftTheChat(t: TestContext, options = {}) {
  const app = await setup(t, options), { ask, pass, store } = app;
  ask();
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  another(app);
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  assert.deepEqual([said(app), [...store.board.away("one")]], [[WHEN, "Blue?"], [1]]);
  return app;
}
for (const undone of [true, false]) test(`archived and ${undone ? "undone" : "brought back"}, a question that had left the chat is where it was and doesn't alert again, and once it's asked again it does`, async (t) => {
  const app = await leftTheChat(t), { store, pass, alerts, devices } = app, { board } = store;
  store.archive("one");
  await pass(undone ? 3 * SECOND : DAY);
  assert.deepEqual(alerts.open(devices.phone), []);
  store.bringBack("one", { undone });
  await pass();
  await pass(WAIT);
  await pass(HOUR);
  assert.deepEqual([said(app), [...board.away("one")]], [[WHEN, "Blue?"], [1]]);
  assert.equal(alerts.open(devices.phone).length, undone ? 2 : 0);
  board.bringBack("one", 1);
  await pass();
  await pass(WAIT);
  await pass(HOUR);
  assert.deepEqual([said(app), [...board.away("one")]], [[WHEN, "Blue?", WHEN], [2]]);
});

for (const undone of [true, false]) test(`asked again with coord ask while it's archived: ${undone ? "undone, it alerts once" : "brought back, it's in the chat and gives no alert, as with anything that came up meanwhile"}`, async (t) => {
  const app = await leftTheChat(t), { store, pass } = app, { board } = store;
  store.archive("one");
  await pass(2 * SECOND);
  board.bringBack("one", 1);
  await pass(undone ? 3 * SECOND : HOUR);
  store.bringBack("one", { undone });
  await pass();
  await pass(WAIT);
  for (let i = 0; i < 3; i++) await pass(HOUR);
  assert.deepEqual([said(app), [...board.away("one")]], [[WHEN, "Blue?", ...(undone ? [WHEN] : [])], [2]]);
  // From here on it's as with any other.
  board.bringBack("one", 2);
  await pass();
  await pass(WAIT);
  await pass(HOUR);
  assert.equal(said(app).at(-1), "Blue?");
  assert.equal(said(app).length, undone ? 4 : 3);
});

test("an answer that T3 refused while its project was archived is no news once it's back", async (t) => {
  const app = await setup(t), { store, ask, pass } = app, { board } = store;
  ask();
  await pass();
  await pass(WAIT);
  board.hold({ id: "tap", projectId: "one", target: "q1", what: { text: "x" }, label: "That morning", due: Date.now() });
  store.archive("one");
  await pass(SECOND);
  board.move("tap", "held", "sending"), board.move("tap", "sending", "refused", "no");
  await pass(HOUR);
  store.bringBack("one");
  await pass();
  for (let i = 0; i < 3; i++) await pass(HOUR);
  assert.deepEqual(said(app), [WHEN]);
});

test("two that came right after each other while it was archived: brought back neither alerts, undone both do, once", async (t) => {
  for (const undone of [true, false]) await t.test(undone ? "undone" : "brought back", async (t) => {
    const app = await setup(t), { store, ask, pass } = app;
    store.archive("one");
    await pass(SECOND);
    ask();
    await pass(SECOND);
    another(app);
    await pass(SECOND);
    store.bringBack("one", { undone });
    await pass();
    await pass(WAIT);
    for (let i = 0; i < 3; i++) await pass(HOUR);
    assert.deepEqual(said(app).sort(), undone ? ["Blue?", WHEN] : []);
  });
});
