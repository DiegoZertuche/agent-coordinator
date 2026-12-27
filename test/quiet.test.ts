// When the app keeps T3 quiet by snoozing a thread, and when it leaves T3 its voice.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Link } from "../src/link.ts";
import { parts } from "../src/parts.ts";
import { Push } from "../src/push.ts";
import { Quiet } from "../src/quiet.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { standPush } from "./stand-push.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE, START = Date.UTC(2026, 11, 24, 10);

/** Juniper at work, with one linked thread at work, one that isn't linked, and a phone that gets alerts. */
async function setup(t: TestContext, { on = ["phone"] } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const store = new Store(join(temp(t), "data")), standin = new Standin(), service = standPush();
  const chat = new Thread().ask("Go"), worker = new Thread().ask("Brief", { from: "agent" }), other = new Thread().ask("Something else");
  store.addProject({ ...standin.add("one", chat), name: "Juniper" });
  store.board.addTask("one", { title: "Reminder emails", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", worker), "Write a reminder.");
  standin.work("one", "other", other);
  const link = new Link({ connect: standin.connect, projects: () => store.projects(), links: (id) => store.board.links(id), active: (id) => store.board.active(id), tendEvery: 5 });
  link.start();
  t.after(() => link.stop());
  const ready = async () => { while (!link.ready("one", null) || !link.ready("one", 1)) await pause(2); };
  await ready();
  const push = new Push({ store, post: service.post }), quiet = new Quiet({ store, link, push });
  const devices: Record<string, string> = {};
  const say = (name: string) => push.send(devices[name], { topic: "x", title: "T", body: "B", open: "" });
  const turnOn = async (name: string) => {
    devices[name] ??= store.devices.add(`hash ${name}`, name === "mac" ? "mac" : "phone", name === "mac" ? "Macintosh Chrome/1" : "iPhone", Date.now()).id;
    assert.equal(push.subscribe(devices[name], service.add(name), "https://my-mac.example.ts.net:8444"), true);
    await say(name);
  };
  for (const name of on) await turnOn(name);
  return {
    store, standin, service, chat, worker, other, link, push, quiet, devices, say, turnOn, ready,
    /** Lets time go by, with a look every 10 seconds as in the running app. */
    async pass(ms = 0) {
      for (let left = ms; left > 0; left -= 10 * SECOND) { t.mock.timers.tick(Math.min(left, 10 * SECOND)); await quiet.look(); }
      if (ms === 0) await quiet.look();
    },
    snoozes: () => standin.calls.filter((call) => call[0] === "dispatch" && call[1].type === "thread.snooze").map(([, { threadId, snoozedUntil }]) => [threadId, (Date.parse(snoozedUntil) - START) / MINUTE]),
    push_: (id: string) => standin.push(id),
  };
}

test("while they work, the coordinator and its linked thread are snoozed for 5 minutes, and nothing else is", async (t) => {
  const { pass, snoozes, standin } = await setup(t);
  await pass();
  assert.deepEqual(snoozes(), [["thread-one", 5], ["thread-worker", 5]]);
  assert.deepEqual(new Set(standin.taken.map(({ type }) => type)), new Set(["thread.snooze"]));
});

test("it's renewed when less than 2.5 minutes are left, never to an earlier time, and never ended", async (t) => {
  const { pass, snoozes, standin } = await setup(t);
  await pass();
  await pass(2.5 * MINUTE);
  assert.equal(snoozes().length, 2);
  await pass(10 * SECOND);
  assert.equal(snoozes().length, 4);
  await pass(20 * MINUTE);
  const times = snoozes().filter(([id]) => id === "thread-one").map(([, until]) => until as number);
  assert.deepEqual(times, times.toSorted((a, b) => a - b));
  assert.equal(standin.taken.some(({ type }) => type === "thread.unsnooze"), false);
});

test("the turn ended: nothing more, and T3 finds the thread snoozed at that moment", async (t) => {
  const { pass, snoozes, chat, worker, push_ } = await setup(t);
  await pass();
  await pass(8 * MINUTE);
  const before = snoozes().length;
  assert.ok(chat.snoozed!.until > Date.now() && chat.snoozed!.at <= Date.now());
  chat.says("Done.").end();
  worker.says("Done.").end();
  push_("one");
  push_("worker");
  await pass(10 * MINUTE);
  assert.equal(snoozes().length, before);
});

test("a message from the user ends the snooze, and a new one is set once that turn runs", async (t) => {
  const { pass, snoozes, chat, link, push_ } = await setup(t);
  await pass();
  chat.says("Done.").end();
  push_("one");
  await link.send("one", { id: "a", text: "More" });
  assert.equal(chat.snoozed, null);
  const before = snoozes().length;
  await pass(10 * SECOND);
  assert.deepEqual(snoozes().slice(before).map(([id]) => id), ["thread-one"]);
});

test("a permission request or a message that waits: not snoozed, and snoozed again after", async (t) => {
  const { pass, snoozes, chat, worker, push_ } = await setup(t);
  worker.wants({ input: "rm x" });
  chat.queue("And this");
  push_("one");
  push_("worker");
  await pass(MINUTE);
  assert.deepEqual(snoozes(), []);
  worker.resolve();
  chat.runs.pop();
  push_("one");
  push_("worker");
  await pass(10 * SECOND);
  assert.equal(snoozes().length, 2);
});

test("the user snoozed it for longer: it stays as they wanted", async (t) => {
  const { pass, snoozes, chat, worker, push_ } = await setup(t);
  for (const thread of [chat, worker]) thread.snoozed = { until: Date.now() + 60 * MINUTE, at: Date.now() };
  push_("one");
  push_("worker");
  await pass(30 * MINUTE);
  assert.deepEqual(snoozes(), []);
});

test("without a phone that gets alerts there's no snooze, also with alerts on the Mac", async (t) => {
  const { pass, snoozes, turnOn } = await setup(t, { on: [] });
  await pass(MINUTE);
  await turnOn("mac");
  await pass(MINUTE);
  assert.deepEqual(snoozes(), []);
  await turnOn("phone");
  await pass();
  assert.equal(snoozes().length, 2);
});

test("a phone whose first alert didn't get through yet doesn't count", async (t) => {
  const { pass, snoozes, service, turnOn, say } = await setup(t, { on: [] });
  service.answer = () => null;
  await turnOn("phone");
  await pass();
  assert.deepEqual(snoozes(), []);
  service.answer = () => 201;
  await say("phone");
  await pass();
  assert.equal(snoozes().length, 2);
});

/** The last snooze has run out, and no new one was set. */
const hasVoice = async ({ pass, snoozes, chat, worker }: Awaited<ReturnType<typeof setup>>) => {
  const before = snoozes().length;
  await pass(5 * MINUTE);
  assert.equal(snoozes().length, before);
  for (const thread of [chat, worker]) assert.ok(thread.snoozed!.until <= Date.now());
};
for (const [why, end] of Object.entries({
  "three tries in a row that failed": async ({ service, say }) => { service.answer = () => 503; for (let i = 0; i < 3; i++) await say("phone"); },
  "a push service that refuses outright": async ({ service, say }) => { service.answer = () => 403; await say("phone"); },
  "a browser that takes none any more": async ({ service, say }) => { service.answer = () => 410; await say("phone"); },
  "alerts turned off": async ({ store, devices }) => { store.devices.unsubscribe(devices.phone); },
  "the phone signed out": async ({ store, devices }) => { store.devices.out(devices.phone); },
} as Record<string, (app: Awaited<ReturnType<typeof setup>>) => Promise<void>>)) test(`T3 has its voice back within 5 minutes after ${why}`, async (t) => {
  const app = await setup(t);
  await app.pass(3 * MINUTE);
  await end(app);
  await hasVoice(app);
});

test("two failed tries aren't enough for that, and one that works brings the quiet back", async (t) => {
  const { service, say, pass, snoozes } = await setup(t);
  service.answer = () => 503;
  await say("phone");
  await say("phone");
  await pass();
  assert.equal(snoozes().length, 2);
  await say("phone");
  await pass(10 * MINUTE);
  assert.equal(snoozes().length, 2);
  service.answer = () => 201;
  await say("phone");
  await pass();
  assert.equal(snoozes().length, 4);
});

test("a phone that wasn't used for 14 days doesn't count", async (t) => {
  const { pass, snoozes } = await setup(t);
  t.mock.timers.tick(14 * DAY);
  await pass();
  assert.deepEqual(snoozes(), []);
});

test("one phone that works is enough", async (t) => {
  const { service, say, pass, snoozes } = await setup(t, { on: ["phone", "phone-2"] });
  service.answer = (to) => (to === "phone" ? 403 : 201);
  await say("phone");
  await pass();
  assert.equal(snoozes().length, 2);
});

test("the Mac slept: set again at the first look", async (t) => {
  const { pass, snoozes } = await setup(t);
  await pass();
  t.mock.timers.tick(9 * 60 * MINUTE);
  await pass();
  assert.equal(snoozes().length, 4);
});

test("a thread that was moved, or isn't linked any more, is left alone", async (t) => {
  const { pass, snoozes, store, worker, push_, link } = await setup(t);
  worker.projectId = "p-somewhere-else";
  push_("worker");
  while (link.ready("one", 1)) await pause(2);
  store.removeProject("Juniper");
  await pass(MINUTE);
  assert.deepEqual(snoozes(), []);
});

test("T3's no, or no T3, changes nothing for the others", async (t) => {
  const { pass, snoozes, standin, worker, ready } = await setup(t);
  // The app doesn't know yet what T3 knows.
  worker.requests.push({ id: "r", kind: "command", status: "pending" });
  worker.listed = { pendingRuntimeRequest: null };
  await pass();
  assert.equal(worker.snoozed, null);
  assert.deepEqual(snoozes().map(([id]) => id), ["thread-one", "thread-worker"]);
  worker.requests.pop();
  standin.problem = new Error("off");
  standin.drop();
  await pass(MINUTE);
  standin.problem = null;
  await ready();
  await pass();
  assert.ok(worker.snoozed !== null);
});

test("a turn is snoozed within a second of its start, so a short one ends silent too", async (t) => {
  const { store, standin, service, link, push, devices, chat } = await setup(t), quiet = new Quiet({ store, link, push, every: 60_000 });
  assert.ok(service && devices.phone);
  chat.end();
  standin.push("one");
  await pause(20);
  quiet.start();
  t.after(() => quiet.stop());
  const count = () => standin.taken.filter(({ type, threadId }) => type === "thread.snooze" && threadId === "thread-one").length, before = count();
  // Timers go off in their order however slow this computer is, so one of a second that begins with the turn tells if the snooze came in time.
  let late = false, inTime: boolean | null = null;
  const { onCommand } = standin;
  standin.onCommand = (command) => { if (command.type === "thread.snooze") inTime ??= !late; onCommand(command); };
  chat.ask("A note", { from: "agent" });
  setTimeout(() => { late = true; }, 1000).unref();
  standin.push("one");
  await until("the snooze", () => count() > before);
  assert.equal(inTime, true, "within a second");
  assert.equal(count(), before + 1);
  for (let i = 0; i < 20; i++) { chat.says("More."); standin.push("one"); await pause(20); }
  assert.equal(count(), before + 1, "much text doesn't snooze it more often");
});

test("the running app does both: it keeps T3 quiet, and tells a coordinator about a thread that failed", async (t) => {
  const dir = temp(t), store = new Store(join(dir, "data")), standin = new Standin(), service = standPush(), time = { shift: 0 };
  const chat = new Thread().ask("Go").says("I’ve started a thread.").end(), worker = Object.assign(new Thread().ask("Brief", { from: "agent" }), { title: "Checkout on phones" });
  store.addProject({ ...standin.add("one", chat), name: "Juniper" });
  store.board.addTask("one", { title: "Checkout", state: "working" });
  store.board.link("one", 1, standin.work("one", "worker", worker), "Fix it.");
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", tendEvery: 5, noteEvery: 5, noteWait: 1, quietEvery: 5, now: () => Date.now() + time.shift, post: service.post });
  t.after(async () => { await app.stop(); store.close(); });
  app.start();
  await until("the note about the update", () => standin.notes.length === 1);
  chat.says("Nothing for you.").end();
  standin.push("one");
  const { id } = store.devices.add("hash phone", "phone", "iPhone", Date.now());
  app.push.subscribe(id, service.add("phone"), "https://my-mac.example.ts.net:8444");
  await app.push.send(id, { topic: "x", title: "T", body: "B", open: "" });
  await until("the snooze", () => standin.taken.some(({ type, threadId }) => type === "thread.snooze" && threadId === "thread-worker"));
  worker.end("failed");
  standin.push("worker");
  await pause(50);
  assert.equal(standin.notes.length, 1);
  time.shift = 3 * MINUTE;
  await until("the note about the thread", () => standin.notes.length === 2);
  assert.match(standin.notes[1][1], /“Checkout on phones” \(thread-worker\) failed\./);
  const snoozes = standin.taken.length;
  await app.stop();
  await pause(30);
  assert.equal(standin.taken.length, snoozes);
});

test("an archived project's threads go on being snoozed while they work, so T3 doesn't say that each turn ended", async (t) => {
  const { store, pass, snoozes, standin } = await setup(t);
  store.archive("one");
  await pass();
  await pass(3 * MINUTE);
  assert.deepEqual([snoozes().length, new Set(standin.taken.map(({ type }) => type))], [4, new Set(["thread.snooze"])]);
});
