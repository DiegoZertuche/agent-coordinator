// The user writes to a linked thread from the app: what the page shows of it, what its coordinator gets to know, and what's worth an alert.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { answeredOf, exchangeOf } from "../src/chat.ts";
import { run } from "../src/coord.ts";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { View } from "../src/view.ts";
import { latestOf } from "../src/worker.ts";
import { Standin } from "./standin.ts";
import { StandTeams } from "./stand-teams.ts";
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
async function setup(t: TestContext, { alerts = false, team = false } = {}) {
  const dir = temp(t), stand = team ? await new StandTeams(dir).listen() : null, standin = new Standin(), service = standPush(), store = new Store(join(dir, "data")), { board } = store;
  store.addProject({ ...standin.add("mine", new Thread().ask("One").says("First.").end()), name: "Juniper" });
  store.addProject(standin.add("other", new Thread().ask("Two").says("Second.").end()));
  board.addTask("mine", { title: "Checkout", state: "working" });
  const worker = Object.assign(new Thread().ask("Brief", { from: "agent" }).says("Ready.").end(), { title: "Layout" });
  board.link("mine", 1, standin.work("mine", "worker", worker), "Make it fit.");
  const make = () => parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", delay: () => pause(5), tendEvery: 5, every: 5, noteEvery: 10, noteWait: 3_600_000, alertWait: 0, settleEvery: 20, teamEvery: 20, teamHome: stand?.home ?? join(dir, "teams"), act: stand?.act ?? (async () => ({ ok: true as const })), post: service.post });
  let app = make(), base = "", headers: Record<string, string> = {};
  const start = async () => {
    base = await app.web.listen();
    app.start();
    const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
    headers = { "x-page-token": (await signin.json() as { token: string }).token };
    await until("the thread", () => app.link.belongs("mine", 1) && app.link.ready("mine", 1));
  };
  await start();
  t.after(async () => { await app.stop(); await stand?.close(); store.close(); });
  if (alerts) {
    const id = store.devices.add("hash phone", "phone", "iPhone", Date.now()).id;
    app.push.subscribe(id, service.add("phone"), "https://my-mac.example.ts.net:8444");
    await app.alerts.look();
  }
  const post = async (action: string, body: object, project = "mine", how = headers) => { const response = await fetch(`${base}/api/projects/${project}/${action}`, { method: "POST", headers: how, body: JSON.stringify(body) }); return [response.status, response.status === 204 ? "" : (await response.json() as { error: string }).error]; };
  const command = async (args: string[], thread = "thread-mine") => { const out: string[] = []; await run(args[0] === "checked" ? args : [...args, "--project=Juniper"], { cwd: dir, dir: join(dir, "data"), thread, name: "coord", stdin: async () => "", print: (text) => out.push(text), fail: (text) => out.push(text) }); return out.join("\n"); };
  return { dir, stand, standin, service, store, board, worker, post, command, get app() { return app; }, get headers() { return headers; }, get base() { return base; },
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
  const status = () => statusText(facts, { tasks: board.tasks("mine"), links: board.links("mine"), checks: new Map(), questions: [], suggestions: [], kept: [], written: written.of("mine") });
  assert.doesNotMatch(status(), /wrote/);
  written.begin({ id: "one", projectId: "mine", linkId: 1, text: "Smaller,\nplease." });
  assert.doesNotMatch(status(), /wrote/, "nobody knows yet if it arrived");
  written.arrived("one");
  assert.match(status(), /## What the user wrote to your threads\n- `thread-worker`, \d{4}-\d\d-\d\d: Smaller, please\./);
  board.remove("mine", { thread: "thread-worker" } as any);
  assert.deepEqual(written.of("mine"), []);
});

test("it hears of it also when its next command takes the thread or its task off the list", async (t) => {
  for (const [what, name] of [["thread-worker", "the thread"], ["t1", "its task"]]) {
    const { post, command, store } = await setup(t), end = "but never touch the prices.", long = `${"Make it smaller, ".repeat(80)}${end}`;
    await post("write", write("Can it be smaller?"));
    await post("write", write(long, { id: "a-long-one-of-mine" }));
    assert.match(await command(["remove", "t9"]), /^There's no task t9/);
    const said = await command(["remove", what]);
    assert.match(said, /^Removed [^]*The user wrote to your thread thread-worker on [^]*: Can it be smaller\?\n/, name);
    assert.ok(!said.includes(end) && said.includes("… All of it is in that thread in T3."), "coord --all doesn't have it any more");
    assert.doesNotMatch(await command(["add", "Another"]), /wrote/, "once");
    assert.deepEqual(store.written.of("mine"), []);
  }
});

test("a long message comes in the same length with coord alone, and whatever is cut says where the rest is", async (t) => {
  const { post, command, store, board } = await setup(t), { statusText } = await import("../src/render.ts"), facts = { name: "Juniper", purpose: "", folder: "", home: "", threadId: "t", t3ProjectId: "p", coord: "coord" };
  const middle = `${"Make it smaller, ".repeat(24)}but NEVER touch the prices.`, long = `${"Make it wider, ".repeat(100)}and the end.`, REST = "… All of it: coord --all";
  await post("write", write(middle));
  const first = await command([]);
  assert.ok(first.includes(`THE USER WROTE TO YOUR THREADS\nthread-worker, `) && first.includes(middle), first);
  assert.equal(first.split("Make it smaller, Make").length, first.split(middle).length + 11, "it's there once");
  await post("write", write(long, { id: "a-long-one-of-mine" }));
  const both = await command([]), lines = both.split("\n").filter((line) => line.startsWith("thread-worker, "));
  assert.deepEqual(lines.map((line) => line.endsWith(REST)), [true, true]);
  assert.ok(lines[0].length < 300 && lines[1].length > 1000 && lines[1].length < 1100, "the one it has read is short now");
  assert.ok((await command([])).split("\n").filter((line) => line.startsWith("thread-worker, ")).every((line) => line.length < 300 && line.endsWith(REST)));
  const all = await command(["--all"]);
  assert.ok(all.includes(middle) && all.includes(long) && !all.includes(REST));
  const status = statusText(facts, { tasks: board.tasks("mine"), links: board.links("mine"), checks: new Map(), questions: [], suggestions: [], kept: [], written: store.written.of("mine") });
  assert.equal(status.split("… All of it: `coord --all`").length, 3);
});

// ---------- together with checks, questions and archiving ----------
test("what the user writes takes the thread's check back, and coord, status.md and the reminder go by that. After a new check it's settled", async (t) => {
  const { post, command, worker, standin, board, store } = await setup(t), settled = () => standin.took("thread.settle").length, checked = () => board.checks("mine").size;
  assert.match(await command(["checked", "thread-worker"]), /^Noted/);
  await until("it's settled", () => settled() === 1);
  await pause(5);
  await post("write", write("Can it be smaller?"));
  await until("the check is gone", () => checked() === 0);
  assert.equal(worker.settled.override, null, "it's back in T3's list");
  const said = await command(["ask", "t1", "Ready to try?", "--why", "x", "--answer", "Yes", "--answer", "No"]);
  assert.match(said, /T3 stops listing it: coord checked thread-worker\n\nThe user wrote to your thread thread-worker on [^]*Can it be smaller\?\nThe thread answers them itself\. This is only so that you know\. If you had checked its work before that, check it again\.$/);
  assert.doesNotMatch(await command([]), /Checked /);
  worker.says("It is.").end();
  standin.push("thread-worker");
  await pause(80);
  assert.equal(settled(), 1, "not without a new check");
  await command(["checked", "thread-worker"]);
  await until("it's settled again", () => settled() === 2);
  await pause(5);
  // Checked by someone who hadn't read it yet: they read it now, and the check they've just made stands.
  await post("write", write("And the header?", { id: "another-of-mine" }));
  worker.says("Too.").end();
  standin.push("thread-worker");
  await until("the check is gone", () => checked() === 0);
  await pause(5);
  const again = await command(["checked", "thread-worker"]);
  assert.match(again, /And the header\?\nThe thread answers them itself\. This is only so that you know\.$/);
  assert.equal(store.written.of("mine").length, 2);
});

test("a done task's thread that the user wrote to stays in T3's list until its task is done again or it's checked", async (t) => {
  const { post, command, worker, standin, board } = await setup(t), settled = () => standin.took("thread.settle").length;
  board.changeTask("mine", 1, { state: "done" });
  await until("it's settled", () => settled() === 1);
  await pause(5);
  await post("write", write("One more thing"));
  worker.says("Done.").end();
  standin.push("thread-worker");
  await pause(100);
  assert.deepEqual([settled(), worker.settled.override], [1, null]);
  await command(["checked", "thread-worker"]);
  await until("it's settled again", () => settled() === 2);
});

test("a question in the chat stays there when the user writes to a thread, and leaves it when they write to the coordinator", async (t) => {
  const { post, board, app, store } = await setup(t), shows = () => { const { cards } = new View({ link: app.link, store, instructions: app.instructions }).of(store.projects()[0]); return cards.map(({ id, away }: any) => [id, away]); };
  board.ask("mine", 1, { text: "Which phone first?", why: "w", answers: ["New", "Old"] });
  await pause(5);
  await post("write", write("Try the old one."));
  await pause(120);
  assert.deepEqual([shows(), [...board.away("mine")]], [[["q1", false]], []]);
  await post("send", { id: "to-the-coordinator", text: "How is it going?", about: "h1" });
  await until("it has left the chat", () => board.away("mine").has(1));
});

test("everything at once: what to do now comes first, and what the user wrote to a thread last, once", async (t) => {
  const { post, command, board, store, dir } = await setup(t), send = (id: string, text: string) => post("send", { id, text });
  board.ask("mine", 1, { text: "Which phone first?", why: "w", answers: ["New", "Old"] });
  await pause(5);
  await send("to-the-coordinator", "How is it going?");
  await until("that one has left the chat", () => board.away("mine").has(1));
  await post("write", write("Can it be smaller?"));
  board.addTask("mine", { title: "Logo", state: "working" });
  const wrongs = await command(["ask", "t1", "Something else?", "--why", "x", "--answer", "Yes", "--answer", "No"]);
  assert.match(wrongs, /^t1 already has an open question/);
  assert.doesNotMatch(wrongs, /wrote/, "a command that fails tells nothing, so it's still to come");
  board.link("mine", 2, "thread-logo", "Draw it.");
  store.setFolders("mine", { folder: join(dir, "work"), home: null });
  copyFileSync(new URL("./picture.png", import.meta.url), join(dir, "logo.png"));
  const said = await command(["ask", "t2", "Is the logo fine?", "--why", "x", "--answer", "Yes", "--answer", "No", "--picture", join(dir, "logo.png")]);
  const order = ["Asked as q2.", "End your reply with exactly this line", "The page can only show pictures inside", "q1", "If you've checked the work of its thread", "The user wrote to your thread thread-worker", "The thread answers them itself."], places = order.map((part) => said.indexOf(part));
  assert.ok(places.every((at, i) => at > (places[i - 1] ?? -1)), `${places}\n${said}`);
  assert.equal(said.split("Can it be smaller?").length, 2);
  assert.doesNotMatch(await command(["add", "Another"]), /wrote/);
});

test("nothing can be written in an archived project, and what was typed can go once it's back", async (t) => {
  const { post, standin, store, command } = await setup(t), sent = () => standin.took("message.dispatch").map(({ text }) => text);
  store.archive("mine");
  assert.deepEqual(await post("write", write("Hello?")), [410, "archived"]);
  assert.deepEqual([sent(), store.written.of("mine")], [[], []]);
  assert.doesNotMatch(await command(["add", "Another"]), /wrote/);
  store.bringBack("mine");
  assert.deepEqual(await post("write", write("Hello?")), [204, ""]);
  assert.deepEqual(sent(), ["Hello?"]);
});

test("an answer that comes while the project is archived alerts once after Undo and never after Bring back, and later ones do as always", async (t) => {
  for (const undone of [true, false]) {
    const { post, worker, standin, service, app, store } = await setup(t, { alerts: true }), looks = async () => { for (let i = 0; i < 4; i++) { await pause(15); await app.alerts.look(); } };
    const bodies = () => service.shown.map(({ body }: any) => body), answers = async (text: string) => {
      const now = { epochMilliseconds: Date.now() - 5 }; // the stand-in's items run ahead of the clock
      Object.assign(worker.items.at(-1).item, { startedAt: now, completedAt: now, updatedAt: now });
      worker.now = Date.now() - 60_000;
      worker.says(text).end(); standin.push("thread-worker");
      await looks();
    };
    await post("write", write("Can it be smaller?"));
    await looks();
    store.archive("mine");
    await answers("Yes, it is now.");
    assert.deepEqual(bodies(), [], "nothing goes out while it's archived");
    await pause(5);
    store.bringBack("mine", { undone });
    await looks();
    assert.deepEqual(bodies(), undone ? ["Layout: Yes, it is now."] : []);
    await pause(5);
    await post("write", write("And the header?", { id: "another-of-mine" }));
    await answers("That too.");
    assert.deepEqual(bodies().slice(undone ? 1 : 0), ["Layout: That too."]);
  }
});

// ---------- a team's agents ----------
test("an agent of a team that a coordinator linked gets nothing from here, and is neither shown, snoozed nor settled", async (t) => {
  const { post, stand, standin, store, app, command, board } = await setup(t, { team: true }), made = stand!.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }] });
  const agent = Object.assign(new Thread().ask("[team runner]", { from: "note" }).says("Handed in.").end(), { title: "engineer-1", projectId: "t3-mine" });
  standin.threads.set("session-engineer-1", agent);
  board.link("mine", 1, "session-engineer-1", "Help out.");
  const linkId = board.links("mine").at(-1)!.id;
  await until("it's shown, as nobody knows better yet", () => app.link.ready("mine", linkId));
  store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place });
  // Nobody has a page open and there are no alerts, so nobody has read the team until now.
  assert.deepEqual(await post("write", write("Hello", { thread: `h${linkId}` })), [409, "team"]);
  assert.deepEqual(standin.took("message.dispatch"), []);
  await until("the coordinator can see why", () => board.links("mine").at(-1)!.problem === "team");
  assert.equal(app.link.worker("mine", linkId), null);
  assert.match(await command([]), /Thread session-engineer-1: Help out\.\n      Not on the page: this is an agent of a team\. Only the team gives it work\. Take it off: coord remove session-engineer-1/);
  await command(["checked", "session-engineer-1"]);
  board.changeTask("mine", 1, { state: "done" });
  await until("its own thread is settled", () => standin.took("thread.settle").length > 0);
  await pause(100);
  assert.deepEqual(standin.took("thread.settle").map(({ threadId }) => threadId), ["thread-worker"]);
  await assert.rejects(app.link.gate.snooze("mine", linkId, Date.now() + 60_000));
});

test("a team that nobody has read yet is read before a thread is settled", async (t) => {
  const { stand, standin, store, board } = await setup(t, { team: true }), made = stand!.make("trail", { goal: "x", agents: [{ name: "coordinator" }, { name: "engineer-1" }] });
  standin.threads.set("session-engineer-1", Object.assign(new Thread().ask("[team runner]", { from: "note" }).end(), { projectId: "t3-mine" }));
  store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place });
  board.link("mine", 1, "session-engineer-1", "Help out.");
  board.changeTask("mine", 1, { state: "done" });
  await until("the other one is settled", () => standin.took("thread.settle").length > 0);
  await pause(150);
  assert.deepEqual(standin.took("thread.settle").map(({ threadId }) => threadId), ["thread-worker"]);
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
