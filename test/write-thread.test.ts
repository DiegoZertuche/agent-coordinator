// The user writes to a linked thread from the app: what the page shows of it, what its coordinator gets to know, and what's worth an alert.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { answeredOf, exchangeOf } from "../src/chat.ts";
import { run } from "../src/coord.ts";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { latestOf } from "../src/worker.ts";
import { Standin } from "./standin.ts";
import { standPush } from "./stand-push.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const HERE = "coordinator-ui:mine:message:h1:";
/** The last message is one that the user wrote in the app. */
const fromApp = (thread: Thread, id = "first-one") => {
  const row = thread.items.findLast(({ item }) => item.type === "user_message").item, message = thread.messages.find((one) => one.id === row.messageId), run = thread.runs.find((one) => one.userMessageId === row.messageId);
  row.messageId = message.id = HERE + id;
  if (run) run.userMessageId = message.id;
  return thread;
};
const texts = (thread: Thread) => exchangeOf(thread.state()).items.map(({ who, text }) => `${who}: ${text}`);

// ---------- what's shown ----------
test("a thread's page shows what the user wrote and the answers to it, and nothing of the turns before", () => {
  const thread = new Thread().ask("The whole brief", { from: "agent" }).says("I’ve started.").end();
  assert.deepEqual(texts(thread), []);
  thread.ask("Can it be smaller?").tool().says("Yes. It is now.").end();
  thread.ask("Go on with the next part.", { from: "agent" }).says("Done with that.").end();
  assert.deepEqual(texts(thread), ["me: Can it be smaller?", "them: Yes. It is now."]);
});

test("what the user writes while it works shows from there on, and says when it's being answered", () => {
  const thread = new Thread().ask("The whole brief", { from: "agent" }).says("Looking at the page first.\n\nThis takes a while.").tool();
  assert.equal(exchangeOf(thread.state()).replying, false, "at work, but not for the user");
  thread.steer("Skip the footer.");
  assert.deepEqual(texts(thread), ["me: Skip the footer."]);
  assert.equal(exchangeOf(thread.state()).replying, true);
  thread.says("I’ve left it out.").tool().says("All done.").end();
  assert.deepEqual(texts(thread), ["me: Skip the footer.", "them: I’ve left it out.", "them: All done."]);
  assert.equal(exchangeOf(thread.state()).replying, false);
});

test("one that waits for its turn shows as waiting, and a turn that failed says so", () => {
  const thread = new Thread().ask("Brief", { from: "agent" }).queue("And the header?");
  assert.deepEqual(exchangeOf(thread.state()).items.map(({ text, waiting }) => [text, waiting]), [["And the header?", "queued"]]);
  thread.end();
  assert.deepEqual(texts(new Thread().ask("Try it.").tool().end("failed")), ["me: Try it.", "note: This turn ended with an error."]);
});

// ---------- what counts as an answer ----------
test("each message from the app is answered once, however much is said after it, and one from T3 isn't the app's to tell about", () => {
  const thread = new Thread().ask("Brief", { from: "agent" }).says("Ready.").end().ask("In T3").says("Answered there.").end();
  const answered = () => answeredOf(thread.state()).map(({ key, reply }) => (reply ? thread.items.find(({ item }) => item.id === reply).item.text : key.split(":")[0]));
  assert.deepEqual(answered(), []);
  fromApp(thread.ask("Smaller?"));
  assert.deepEqual(answered(), []);
  thread.answers("Yes.").notice().answers("And that other thread is done.").end();
  assert.deepEqual(answered(), ["Yes."]);
  fromApp(thread.ask("Try it."), "second-one").end("failed");
  assert.deepEqual(answered(), ["Yes.", "failed"]);
});

test("a turn the user started from the app isn't what a coordinator has to hear about: the one before still is", () => {
  const thread = new Thread().ask("Brief", { from: "agent" }).says("Ready.").end(), before = latestOf(thread.state())!;
  fromApp(thread.ask("Smaller?"));
  assert.equal(latestOf(thread.state())!.state, "working");
  thread.says("Yes.").end();
  assert.deepEqual([latestOf(thread.state())!.runId, latestOf(thread.state())!.state], [before.runId, "ended"]);
  fromApp(thread.ask("Again?"), "second-one").end("failed");
  assert.equal(latestOf(thread.state())!.state, "failed", "that one may leave its work undone");
  assert.equal(latestOf(fromApp(new Thread().ask("Only me")).says("Hi.").end().state()), null);
});

// ---------- the whole app ----------
async function setup(t: TestContext, { alerts = false } = {}) {
  const dir = temp(t), standin = new Standin(), service = standPush(), store = new Store(join(dir, "data")), { board } = store;
  store.addProject({ ...standin.add("mine", new Thread().ask("One").says("First.").end()), name: "Juniper" });
  store.addProject(standin.add("other", new Thread().ask("Two").says("Second.").end()));
  board.addTask("mine", { title: "Checkout", state: "working" });
  const worker = Object.assign(new Thread().ask("Brief", { from: "agent" }).says("Ready.").end(), { title: "Layout" });
  board.link("mine", 1, standin.work("mine", "worker", worker), "Make it fit.");
  const make = () => parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", delay: () => pause(5), tendEvery: 5, every: 5, noteEvery: 10, noteWait: 3_600_000, alertWait: 0, post: service.post });
  let app = make(), base = "", headers: Record<string, string> = {};
  const start = async () => {
    base = await app.web.listen();
    app.start();
    const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
    headers = { "x-page-token": (await signin.json() as { token: string }).token };
    await until("the thread", () => app.link.belongs("mine", 1) && app.link.ready("mine", 1));
  };
  await start();
  t.after(async () => { await app.stop(); store.close(); });
  if (alerts) {
    const id = store.devices.add("hash phone", "phone", "iPhone", Date.now()).id;
    app.push.subscribe(id, service.add("phone"), "https://my-mac.example.ts.net:8444");
    await app.alerts.look();
  }
  const post = async (action: string, body: object, project = "mine", how = headers) => { const response = await fetch(`${base}/api/projects/${project}/${action}`, { method: "POST", headers: how, body: JSON.stringify(body) }); return [response.status, response.status === 204 ? "" : (await response.json() as { error: string }).error]; };
  const command = async (args: string[], thread = "thread-mine") => { const out: string[] = []; await run([...args, "--project=Juniper"], { cwd: dir, dir: join(dir, "data"), thread, name: "coord", stdin: async () => "", print: (text) => out.push(text), fail: (text) => out.push(text) }); return out.join("\n"); };
  return { dir, standin, service, store, board, worker, post, command, get app() { return app; }, get headers() { return headers; }, get base() { return base; },
    async restart() { await app.stop(); app = make(); await start(); } };
}
const write = (text: string, more: object = {}) => ({ id: "a-message-of-mine", thread: "h1", text, ...more });

test("the user's words go to the thread, once, however often they're sent, and the coordinator gets no turn", async (t) => {
  const { post, standin, worker } = await setup(t);
  for (let i = 0; i < 3; i++) assert.deepEqual(await post("write", write("Can it be smaller?")), [204, ""]);
  assert.deepEqual(standin.took("message.dispatch").map(({ threadId, text, createdBy }) => [threadId, text, createdBy]), [["thread-worker", "Can it be smaller?", "user"]]);
  assert.equal(worker.messages.filter(({ text }) => text === "Can it be smaller?").length, 1);
  assert.deepEqual(standin.notes, []);
});

test("nobody else gets in: no sign-in, no other site, no link of another project, no thread by its T3 ID", async (t) => {
  const { post, standin, headers } = await setup(t);
  assert.equal((await post("write", write("x"), "mine", {}))[0], 401);
  assert.equal((await post("write", write("x"), "mine", { ...headers, origin: "https://elsewhere.example" }))[0], 403);
  assert.equal((await post("write", write("x"), "other"))[0], 404);
  for (const thread of ["h2", "thread-worker", "t1", "", null, 1, "h1x", "__proto__"]) assert.equal((await post("write", write("x", { thread })))[0], 404, String(thread));
  for (const bad of [{ id: "short" }, { text: "" }, { text: "  \n" }, { text: 5 }, { id: undefined }]) assert.equal((await post("write", write("x", bad)))[0], 400, JSON.stringify(bad));
  assert.equal((await post("write", write("x".repeat(120_001))))[0], 413);
  assert.deepEqual(standin.took("message.dispatch"), []);
});

test("a thread that asks, is archived or has moved gets nothing, and the page hears why", async (t) => {
  const { post, standin, worker } = await setup(t);
  worker.ask("Go", { from: "agent" }).wants({ input: "npm install" });
  assert.deepEqual(await post("write", write("Yes, do it")), [409, "asks"]);
  worker.resolve().end();
  worker.listed = { archivedAt: "2026-12-01T09:00:00.000Z" };
  assert.deepEqual(await post("write", write("x")), [409, "archived"]);
  worker.listed = {};
  worker.projectId = "t3-other";
  assert.equal((await post("write", write("x")))[0], 404);
  assert.deepEqual(standin.took("message.dispatch"), []);
});

test("a lost answer, T3 away and a restart: the same message again is one message, and one that never arrived arrives then", async (t) => {
  const all = await setup(t), { standin, worker, store } = all, there = () => worker.messages.filter(({ createdBy }) => createdBy === "user").map(({ text }) => text);
  standin.dropAfterDispatch = true;
  assert.equal((await all.post("write", write("First")))[0], 502);
  await until("T3 is back", () => all.app.link.status === "connected" && all.app.link.ready("mine", 1));
  await until("it's known to have arrived", () => store.written.of("mine").length === 1);
  worker.says("Yes?").wants({ input: "ls" });
  standin.push("thread-worker");
  await until("the request", () => all.app.link.requests("mine", 1).cards.length === 1);
  assert.deepEqual(await all.post("write", write("First")), [204, ""], "it's there already, so what the thread asks now is no reason to say no");
  worker.resolve().end();
  await all.restart();
  assert.deepEqual(await all.post("write", write("First")), [204, ""]);
  standin.problem = new Error("away");
  standin.drop();
  assert.equal((await all.post("write", write("Second", { id: "another-of-mine" })))[0], 502);
  assert.equal(store.written.of("mine").length, 1, "nobody is told of what isn't there");
  standin.problem = null;
  await until("T3 is back", () => all.app.link.status === "connected" && all.app.link.ready("mine", 1));
  assert.deepEqual(await all.post("write", write("Second", { id: "another-of-mine" })), [204, ""]);
  assert.deepEqual([there(), store.written.of("mine").map(({ text }) => text)], [["First", "Second"], ["First", "Second"]]);
});

test("the open thread's conversation is in the live feed, with safe HTML and without T3's IDs", async (t) => {
  const { post, worker, standin, base, headers } = await setup(t), stop = new AbortController();
  t.after(() => stop.abort());
  const talks: any[] = [], live = await fetch(`${base}/api/live`, { headers, signal: stop.signal });
  let all = "";
  (async () => { for await (const chunk of live.body!) all += Buffer.from(chunk).toString(); })().catch(() => {});
  const news = () => all.split("\n").filter((line) => line.startsWith("{")).flatMap((line) => JSON.parse(line).talks);
  await until("the first line", () => all.includes("\n"));
  assert.deepEqual(news(), [], "nobody has opened it");
  await post("open", { thread: "h1" });
  await post("write", write("<b>Smaller?</b>"));
  worker.says("**Yes.** <img src=x onerror=alert(1)>").end();
  standin.push("thread-worker");
  await until("the answer", () => JSON.stringify(news()).includes("<strong>Yes.</strong>"));
  talks.push(...news());
  assert.deepEqual([talks[0].id, talks[0].project, talks[0].thread], ["mine:h1", "mine", "h1"]);
  assert.doesNotMatch(JSON.stringify(talks), /<img|SECRET|Brief/);
  assert.equal(talks.flatMap(({ items }) => items).find(({ who }: any) => who === "me").text, "<b>Smaller?</b>");
});

// ---------- the coordinator ----------
test("the coordinator hears of it with whatever command it runs next, once, and can always look it up", async (t) => {
  const { post, command, standin } = await setup(t);
  assert.match(await command(["change", "t1", "--now", "Going."]), /^Changed t1: now\.$/);
  await post("write", write("Can it be smaller?\nThe total has to stay."));
  assert.doesNotMatch(await command(["change", "t1", "--now", "Still going."], "thread-worker"), /wrote|no project/, "the thread itself runs it, which tells the coordinator nothing");
  const next = await command(["change", "t1", "--now", "Going on."]);
  assert.match(next, /^Changed t1[^]*The user wrote to your thread thread-worker on [^]*Can it be smaller\?\n\s+The total has to stay\./);
  assert.doesNotMatch(await command(["change", "t1", "--now", "And on."]), /wrote/);
  assert.match(await command([]), /THE USER WROTE TO YOUR THREADS\nthread-worker, .*: Can it be smaller\?/);
  assert.deepEqual(standin.notes, [], "no turn of its own");
});

test("status.md has it too, for after a compaction, and a link that's gone takes it along", async (t) => {
  const { store, board } = await setup(t), { written } = store;
  const { statusText } = await import("../src/render.ts"), facts = { name: "Juniper", purpose: "", folder: "", home: "", threadId: "t", t3ProjectId: "p", coord: "coord" };
  const status = () => statusText(facts, { tasks: board.tasks("mine"), links: board.links("mine"), questions: [], suggestions: [], kept: [], written: written.of("mine") });
  assert.doesNotMatch(status(), /wrote/);
  written.begin({ id: "one", projectId: "mine", linkId: 1, text: "Smaller,\nplease." });
  assert.doesNotMatch(status(), /wrote/, "nobody knows yet if it arrived");
  written.arrived("one");
  assert.match(status(), /## What the user wrote to your threads\n- `thread-worker`, \d{4}-\d\d-\d\d: Smaller, please\./);
  board.remove("mine", { thread: "thread-worker" } as any);
  assert.deepEqual(written.of("mine"), []);
});

// ---------- alerts ----------
test("an answer to what the user wrote there gives one alert, which names the thread and leads to it", async (t) => {
  const { post, worker, standin, service, app } = await setup(t, { alerts: true });
  worker.ask("More", { from: "agent" }).says("Done with more.").end();
  standin.push("thread-worker");
  await app.alerts.look();
  await post("write", write("Can it be smaller?"));
  await app.alerts.look();
  assert.deepEqual(service.shown.length, 0);
  worker.says("**Yes**, it is now.").end();
  worker.ask("And then?", { from: "agent" }).says("Something else.").end();
  standin.push("thread-worker");
  await until("the alert", async () => { await app.alerts.look(); return service.shown.length > 0; });
  for (let i = 0; i < 3; i++) await app.alerts.look();
  assert.deepEqual(service.shown.map(({ title, body, navigate }: any) => [title, body, navigate.split("#")[1]]), [["Juniper", "Layout: Yes, it is now.", "open=mine.h1"]]);
});

test("no alert while that thread is on a screen, and one while only the coordinator's chat is", async (t) => {
  const { post, worker, standin, service, app, store } = await setup(t, { alerts: true }), [{ id: device }] = store.devices.list(Date.now()).filter(({ door }) => door === "phone");
  const at = (view: string, open: string | null) => app.alerts.here(device, { page: "a-page", view, project: "mine", active: true, open });
  const answer = async (id: string, text: string) => { await post("write", write("?", { id })); worker.says(text).end(); standin.push("thread-worker"); await pause(50); for (let i = 0; i < 4; i++) await app.alerts.look(); };
  at("thread", "h1");
  await answer("one-of-mine", "Seen.");
  assert.equal(service.shown.length, 0);
  at("thread", "h2");
  await answer("two-of-mine", "Another thread is open.");
  at("chat", null);
  await answer("three-of-mine", "The chat is open.");
  assert.deepEqual(service.shown.map(({ body }: any) => body), ["Layout: Another thread is open.", "Layout: The chat is open."]);
});

// ---------- the data ----------
test("an app from before finds its data as it was, and what it did is still there afterwards", async (t) => {
  const dir = join(temp(t), "data"), store = new Store(dir);
  store.addProject({ id: "mine", name: "Juniper", t3ProjectId: "p", threadId: "t", threadProjectId: "h" });
  store.board.addTask("mine", { title: "One" });
  store.board.link("mine", 1, "worker", "x");
  store.written.begin({ id: "m", projectId: "mine", linkId: 1, text: "Hello" });
  store.written.arrived("m");
  assert.equal(store.pages.get("PRAGMA user_version").user_version, 2);
  store.close();
  const again = new Store(dir);
  assert.deepEqual(again.written.of("mine").map(({ text, threadId }) => [text, threadId]), [["Hello", "worker"]]);
  again.close();
});
