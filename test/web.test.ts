import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { View } from "../src/view.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { LIMIT, until } from "./until.ts";

const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const DAY = 24 * 3600_000;

async function setup(t: TestContext, thread = new Thread().ask("One").says("**First.**").end(), hold = 60) {
  const dir = temp(t);
  const standin = new Standin();
  const project = standin.add("mine", thread);
  standin.add("other", new Thread().ask("SECRET OF ANOTHER PROJECT").end());
  const store = new Store(join(dir, "data"));
  store.addProject(project);
  const time = { shift: 0 }, user = join(dir, "user");
  const app = parts({
    store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(user, "Coordinators"), user, coord: "coord",
    delay: async () => { await new Promise((r) => setTimeout(r, 5)); }, tendEvery: 5, hold, every: 5, noteWait: 3_600_000, now: () => Date.now() + time.shift,
  }), { link, web } = app;
  const base = await web.listen();
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  while (link.status !== "connected") await new Promise((r) => setTimeout(r, 2));

  /** Any request, also ones a browser would never make. */
  const ask = (path: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; headers: Record<string, any>; body: Buffer }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: new URL(base).port, path, method, headers }, async (res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) });
      });
      req.on("error", reject);
      req.end(body);
    });
  const signin = (code: string) => ask("/api/signin", { method: "POST", body: JSON.stringify({ code }) });
  const code = () => new URL(web.signInLink()).hash.slice(1);
  const { token } = JSON.parse((await signin(code())).body.toString());
  const mine = { "x-page-token": token as string };
  const post = (path: string, body: object) => ask(path, { method: "POST", headers: mine, body: JSON.stringify(body) });
  /** Opens the live stream and collects its lines. */
  const live = async () => {
    const stop = new AbortController();
    t.after(() => stop.abort());
    const response = await fetch(`${base}/api/live`, { headers: mine, signal: stop.signal });
    const lines: any[] = [];
    (async () => {
      let rest = "";
      for await (const chunk of response.body!) {
        const parts = (rest + Buffer.from(chunk).toString()).split("\n");
        rest = parts.pop()!;
        lines.push(...parts.filter(Boolean).map((part) => JSON.parse(part)));
      }
    })().catch(() => {});
    const next = async (count: number) => { while (lines.length < count) await new Promise((r) => setTimeout(r, 5)); return lines[count - 1]; };
    return { lines, next };
  };
  return { dir, user, app, standin, thread, store, link, web, base, time, ask, signin, code, token, mine, post, live };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 150));

test("a question asked while the user's message is on its way to T3 stays in the chat, and one from before they pressed Send leaves", async (t) => {
  const { standin, store, post, app, dir } = await setup(t), { board } = store, [project] = store.projects();
  const view = new View({ link: app.link, store, instructions: app.instructions }), inChat = () => view.of(project).cards.filter((card) => !card.away).map(({ id }) => id), ask = (task: number) => board.ask("mine", task, { text: `Question ${task}?`, why: "w", answers: ["Yes", "No"] });
  for (const title of ["Emails", "Logo", "Phones"]) board.addTask("mine", { title, state: "working" });
  ask(1);
  await until("the first one is in the chat", () => inChat().join() === "q1");
  await new Promise((resolve) => setTimeout(resolve, 5));
  standin.onTheWay = async () => { await new Promise((resolve) => setTimeout(resolve, 20)); ask(2); await new Promise((resolve) => setTimeout(resolve, 20)); };
  assert.equal((await post("/api/projects/mine/send", { id: "words-one", text: "And the logo?" })).status, 204);
  await until("the message has arrived", () => app.link.chat("mine").items.some((item: any) => item.text === "And the logo?"));
  await calm();
  assert.deepEqual([inChat(), [...board.away("mine")]], [["q2"], [1]]);

  // The page says how long the user's files took to get here. They pressed Send before that.
  standin.onTheWay = null;
  ask(3);
  assert.equal((await post("/api/projects/mine/send", { id: "words-two", text: "With a picture.", waited: 60_000 })).status, 204);
  await until("that one has arrived", () => app.link.chat("mine").items.some((item: any) => item.text === "With a picture."));
  await calm();
  assert.deepEqual([inChat(), [...board.away("mine")]], [["q3"], [1, 2]]);
  for (const waited of [-1, "5", null, 1.5]) assert.equal((await post("/api/projects/mine/send", { id: "words-three", text: "No.", waited })).status, 400, String(waited));

  // T3 still gives its own time after a restart.
  await app.stop();
  const again = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "user", "Coordinators"), user: join(dir, "user"), coord: "coord", delay: async () => { await new Promise((r) => setTimeout(r, 5)); }, tendEvery: 5, hold: 60, every: 5, noteWait: 3_600_000 });
  again.start();
  t.after(() => again.stop());
  await until("it's back", () => again.link.ready("mine", null));
  await calm();
  assert.deepEqual([...board.away("mine")], [1, 2]);
});

test("what counts is the last news the page had at the tap, by this Mac's own clock, for a message and for an answer. What makes no sense changes nothing", async (t) => {
  const { store, post, app, live } = await setup(t), { board } = store, { next } = await live(), names = ["Emails", "Logo", "Phones", "Prices", "Fonts"], quiet = () => new Promise((resolve) => setTimeout(resolve, 5));
  for (const title of names) board.addTask("mine", { title, state: "working" });
  const ask = (task: number) => board.ask("mine", task, { text: `Question ${task}?`, why: "w", answers: ["Yes", "No"] }), away = () => [...board.away("mine")];
  const send = async (id: string, more: object) => {
    assert.equal((await post("/api/projects/mine/send", { id, text: `Words ${id}`, ...more })).status, 204);
    await until("it has arrived", () => app.link.chat("mine").items.some((item: any) => item.text === `Words ${id}`));
    await calm();
  };
  const before = Date.now(), { at } = await next(1);
  assert.ok(Number.isSafeInteger(at) && at <= Date.now() && at > before - 60_000);
  await quiet();
  ask(1);
  await quiet();
  await send("message-one", { waited: 0, saw: at });
  assert.deepEqual(away(), [], "the page didn't have it yet");
  await send("message-two", { waited: 0, saw: Date.now() });
  await until("it has left the chat", () => away().join() === "1");
  // As before for a page that doesn't say it yet, and for one that says nonsense.
  for (const saw of [undefined, null, "5", -1, 0, 1.5, Date.now() + 3_600_000]) {
    const one = ask(2);
    await quiet();
    await send(`message-${String(saw).replace(/\W/g, "")}`, { waited: 0, saw });
    await until(`it has left the chat, with ${String(saw)}`, () => away().includes(one.id));
    board.close("mine", one.id);
  }
  // The answer to a question under its task, with a newer one that the page doesn't show yet.
  board.close("mine", 1);
  const old = ask(3);
  await quiet();
  const saw = Date.now();
  await quiet();
  const newer = ask(4);
  assert.equal((await post("/api/projects/mine/answer", { card: `q${old.id}`, pick: 0, saw })).status, 204);
  assert.deepEqual(away(), []);
});

test("a question that came while a message was on its way stays when the next one goes out before the page has it, or never gets to T3", async (t) => {
  const { store, post, app, standin } = await setup(t), { board } = store, away = () => [...board.away("mine")], wait = () => new Promise((resolve) => setTimeout(resolve, 5)), saw = Date.now();
  board.addTask("mine", { title: "Emails", state: "working" });
  const send = (id: string, saw: number) => post("/api/projects/mine/send", { id, text: `Words ${id}`, waited: 0, saw }), arrived = (id: string) => until("it has arrived", () => app.link.chat("mine").items.some((item: any) => item.text === `Words ${id}`));
  standin.onTheWay = async () => { await wait(); board.ask("mine", 1, { text: "Which?", why: "w", answers: ["Yes", "No"] }); await wait(); };
  assert.equal((await send("message-one", saw)).status, 204);
  await arrived("message-one");
  standin.onTheWay = null;
  await calm();
  assert.deepEqual(away(), []);
  // Its feed hangs, or it's another phone that has just woken up.
  assert.equal((await send("message-two", saw)).status, 204);
  await arrived("message-two");
  await calm();
  assert.deepEqual(away(), []);
  // The user has seen it now, but T3 says no, so they haven't written anything.
  standin.refuse = "always";
  assert.equal((await send("message-three", Date.now())).status, 502);
  standin.refuse = null;
  standin.push("mine");
  await calm();
  assert.deepEqual(away(), []);
  assert.equal((await send("message-four", Date.now())).status, 204);
  await arrived("message-four");
  await until("it has left", () => away().join() === "1");
});

test("without a sign-in, nothing under /api answers", async (t) => {
  const { ask } = await setup(t);
  for (const [method, path] of [["GET", "/api/live"], ["GET", "/api/projects/mine/picture?path=/a.png"], ["GET", "/api/projects/mine/sent?message=x&n=0"], ["GET", "/api/nothing"],
    ...["send", "stop", "resume", "older", "seen", "answer", "undo", "task", "start", "open", "upload", "drop"].map((name) => ["POST", `/api/projects/mine/${name}`])]) {
    for (const headers of [{}, { "x-page-token": "wrong" }, { cookie: "x-page-token=wrong" }]) assert.equal((await ask(path, { method, headers: headers as any })).status, 401, path);
  }
});

test("the sign-in link has its code after the #, and nothing in the path or query", async (t) => {
  const { web, base } = await setup(t);
  const link = new URL(web.signInLink());
  assert.equal(link.origin, base);
  assert.equal(link.pathname + link.search, "/");
  assert.ok(link.hash.length > 40);
});

test("a sign-in code works once, and not after 10 minutes", async (t) => {
  const { signin, code, time } = await setup(t);
  const once = code();
  assert.equal((await signin(once)).status, 200);
  assert.equal((await signin(once)).status, 401);
  const late = code();
  time.shift = 10 * 60_000;
  assert.equal((await signin(late)).status, 401);
  assert.equal((await signin("")).status, 401);
});

test("a browser stays signed in for 30 days after its last use, and the server keeps only a hash", async (t) => {
  const { ask, mine, token, time, dir } = await setup(t);
  const status = async () => (await ask("/api/projects/mine/picture?path=/a.png", { headers: mine })).status;
  time.shift = 30 * DAY - 60_000;
  assert.equal(await status(), 404);
  time.shift = 60 * DAY;
  assert.equal(await status(), 401);
  const { readFileSync, readdirSync } = await import("node:fs");
  for (const file of readdirSync(join(dir, "data"))) assert.equal(readFileSync(join(dir, "data", file)).includes(token), false, file);
});

test("another name for this address, or another site, is refused everywhere", async (t) => {
  const { ask, mine, base } = await setup(t);
  const port = new URL(base).port;
  for (const path of ["/", "/api/live", "/api/signin"]) {
    for (const host of [`localhost:${port}`, `evil.test:${port}`, `127.0.0.1.evil.test:${port}`, "127.0.0.1", `[::1]:${port}`]) assert.equal((await ask(path, { headers: { ...mine, host } })).status, 403, `${path} ${host}`);
    for (const origin of ["https://evil.test", "null", `http://localhost:${port}`, "http://127.0.0.1:1"]) assert.equal((await ask(path, { headers: { ...mine, origin } })).status, 403, `${path} ${origin}`);
  }
  assert.equal((await ask("/api/projects/mine/older", { method: "POST", headers: { ...mine, origin: base }, body: "{}" })).status, 204);
});

test("another project's thread is refused by the server and T3 is never asked", async (t) => {
  const { ask, mine, standin, link } = await setup(t);
  await until("T3 has nothing more to give", () => link.ready("mine", null));
  await calm();
  standin.calls.length = 0;
  for (const id of ["other", "thread-other", "t3-other", "home-other", "thread-mine", "home-mine", "__proto__", "..%2Fmine", "mine%00"]) {
    for (const [method, name, body] of [
      ["POST", "send", { id: "12345678", text: "x" }], ["POST", "stop", { runId: "r" }], ["POST", "resume", {}], ["POST", "older", {}],
      ["POST", "seen", { at: "2026-12-01T09:00:00.000Z" }], ["GET", "picture?path=/a.png", undefined],
      ["POST", "answer", { card: "q1", pick: 0 }], ["POST", "undo", { id: "x" }], ["POST", "task", { key: "12345678", title: "x" }], ["POST", "start", { task: "t1", revision: 1 }], ["POST", "open", { thread: "h1" }],
    ] as const) {
      const answer = await ask(`/api/projects/${id}/${name}`, { method, headers: mine, body: body && JSON.stringify(body) });
      assert.equal(answer.status, 404, `${id} ${name}`);
      assert.equal(answer.body.includes("SECRET"), false);
    }
  }
  assert.deepEqual(standin.calls, []);
  assert.throws(() => link.chat("other"));
});

test("every answer carries the strict policy", async (t) => {
  const { ask, mine } = await setup(t);
  for (const path of ["/", "/nothing", "/api/nothing"]) {
    const { headers } = await ask(path, { headers: mine });
    assert.equal(headers["content-security-policy"], POLICY);
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["access-control-allow-origin"], undefined);
  }
});

test("only the page's own files are served", async (t) => {
  const { ask } = await setup(t);
  for (const path of ["/../package.json", "/..%2fpackage.json", "/fonts/../../src/web.ts", "/src/web.ts", "/fonts/", "//etc/passwd", "/app.js/", "/.git/config"]) assert.equal((await ask(path)).status, 404, path);
  assert.equal((await ask("/", { method: "POST" })).status, 404);
});

test("wrong or huge input is refused before T3 sees it", async (t) => {
  const { ask, mine, post, standin, link } = await setup(t);
  await until("T3 has nothing more to give", () => link.ready("mine", null));
  await calm();
  standin.calls.length = 0;
  for (const body of ["", "nonsense", "[]", "null", '{"id":"short","text":"x"}', '{"id":"12345678","text":"  "}', '{"id":"12345678","text":5}', '{"id":["12345678"],"text":"x"}']) {
    assert.equal((await ask("/api/projects/mine/send", { method: "POST", headers: mine, body })).status, 400, body);
  }
  assert.equal((await post("/api/projects/mine/seen", { at: "yesterday" })).status, 400);
  assert.equal((await post("/api/projects/mine/send", { id: "12345678", text: "x".repeat(1024 * 1024) })).status, 413);
  assert.deepEqual(standin.calls, []);
});

test("the live stream gives everything first, then only what changed", async (t) => {
  const { live, standin, thread } = await setup(t, new Thread().ask("One").says("**First.**").end().ask("Two"));
  const { next, lines } = await live();
  const first = await next(1);
  assert.equal(first.status, "connected");
  const [project] = first.projects;
  assert.equal(project.id, "mine");
  assert.equal(project.mood, "working");
  assert.equal(project.t3, "t3code://threads/env-1/thread-mine");
  assert.deepEqual(project.items.map((item: any) => [item.who, item.text ?? item.html.trim()]), [["me", "One"], ["them", "<p><strong>First.</strong></p>"], ["me", "Two"]]);
  assert.deepEqual(project.order, project.items.map((item: any) => item.id));
  thread.says("A.\n\nB.");
  standin.push("mine");
  const second = await next(2);
  assert.deepEqual(second.projects[0].items.map((item: any) => item.html.trim()), ["<p>A.</p>\n<p>B.</p>"]);
  assert.equal(second.projects[0].order.length, 4);
  thread.end();
  standin.push("mine");
  const third = await next(3);
  assert.deepEqual([third.projects[0].mood, third.projects[0].items.length, third.projects[0].order], ["resting", 1, undefined]);
  standin.push("mine");
  await calm();
  assert.equal(lines.length, 3);
});

test("the stream never holds the page's token, a hidden message or another project", async (t) => {
  const thread = new Thread().ask("One").says("Hello").end().ask("SECRET", { from: "agent" }).tool().says("Nothing for you.").end();
  const { live, token } = await setup(t, thread);
  const { next } = await live();
  const text = JSON.stringify(await next(1));
  assert.doesNotMatch(text, /SECRET/);
  assert.equal(text.includes(token), false);
  assert.equal(text.replaceAll("t3code://threads/env-1/thread-mine", "").includes("thread-mine"), false);
});

test("the stream says when the connection is lost and is back", async (t) => {
  const { live, standin } = await setup(t);
  const { next, lines } = await live();
  await next(1);
  standin.problem = new Error("x");
  standin.drop();
  assert.equal((await next(2)).status, "connecting");
  standin.problem = null;
  while (lines.at(-1).status !== "connected") await calm();
});

test("sending, stopping, going on and marking as seen reach T3", async (t) => {
  const { post, standin, link } = await setup(t);
  assert.equal((await post("/api/projects/mine/send", { id: "12345678", text: "Two" })).status, 204);
  const { runId } = link.chat("mine");
  assert.equal((await post("/api/projects/mine/stop", { runId: "an older turn" })).status, 204);
  assert.equal((await post("/api/projects/mine/stop", { runId })).status, 204);
  assert.equal((await post("/api/projects/mine/resume", {})).status, 204);
  assert.equal((await post("/api/projects/mine/seen", { at: "2026-12-01T09:00:00.000Z" })).status, 204);
  assert.deepEqual(standin.calls.filter(([name]) => name === "dispatch").map(([, { type }]) => type), ["message.dispatch", "run.interrupt", "queue.resume", "thread.visit"]);
});

test("a send that fails says so, without details", async (t) => {
  const { post, standin } = await setup(t);
  standin.problem = new Error("SECRET DETAIL");
  const answer = await post("/api/projects/mine/send", { id: "12345678", text: "Two" });
  assert.equal(answer.status, 502);
  assert.equal(answer.body.includes("SECRET"), false);
});

test("a picture opens only if a message on the page shows it and it's in the project", async (t) => {
  const folder = temp(t), png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  mkdirSync(join(folder, "mine")); mkdirSync(join(folder, "tree")); mkdirSync(join(folder, "other"));
  const paths = ["mine/shown one.png", "mine/hidden.png", "tree/a.png", "other/a.png"].map((name) => join(folder, name));
  for (const path of paths) writeFileSync(path, png);
  const thread = new Thread().ask("x").says([paths[0], paths[2], paths[3]].map((path) => `![x](<${path}>)`).join("\n")).end();
  const { ask, mine, standin } = await setup(t, thread);
  standin.folders = [{ id: "t3-mine", workspaceRoot: join(folder, "mine") }, { id: "t3-other", workspaceRoot: join(folder, "other") }];
  standin.worktrees = [{ id: "w-1", projectId: "t3-mine", worktreePath: join(folder, "tree") }, { id: "w-2", projectId: "t3-other", worktreePath: join(folder, "other") }];
  const get = (path: string) => ask(`/api/projects/mine/picture?path=${encodeURIComponent(path)}`, { headers: mine });
  const answers = await Promise.all(paths.map(get));
  assert.deepEqual(answers.map((answer) => answer.status), [200, 404, 200, 404]);
  assert.equal(answers[0].headers["content-type"], "image/png");
  assert.deepEqual(answers[0].body, png);
});

/** A task with an open question, another to do, and a linked thread. */
async function withBoard(t: TestContext, hold?: number) {
  const all = await setup(t, undefined, hold), { board } = all.store;
  board.addTask("mine", { title: "Emails", state: "working" });
  board.addTask("mine", { title: "Welcome page" });
  board.ask("mine", 1, { text: "When?", why: "x", answers: ["Now", "Later"] });
  const said = () => all.standin.took("message.dispatch").map((command) => command.text);
  return { ...all, board, said };
}

test("a tap from the page is answered once, and can be undone", async (t) => {
  // Far longer than the test takes, also on a busy Mac.
  const hold = 60_000, { post, board, said } = await withBoard(t, hold), now = Date.now, answer = (card: string, pick: unknown) => post("/api/projects/mine/answer", { card, pick });
  assert.equal((await answer("q1", 0)).status, 204);
  assert.equal((await answer("q1", 0)).status, 204);
  assert.equal((await answer("q1", 1)).status, 409);
  const [{ id }] = board.answers("mine");
  assert.equal((await post("/api/projects/mine/undo", { id })).status, 204);
  assert.equal((await post("/api/projects/mine/undo", { id })).status, 410, "nothing left to undo");
  assert.equal((await answer("q1", 1)).status, 204);
  assert.deepEqual(said(), []);
  t.mock.method(Date, "now", () => now() + hold);
  await until("the message", () => said().length === 1);
  assert.deepEqual(said(), ["Emails: Later"]);
  assert.equal((await answer("q7", 0)).status, 410);
  for (const pick of [-1, 1.5, "0", null, 9]) assert.ok([400, 410].includes((await answer("q1", pick)).status), String(pick));
  assert.equal((await answer(["q1"] as any, 0)).status, 400);
});

test("a task added on the page works while T3 is off, once per key", async (t) => {
  const { post, board, standin } = await withBoard(t);
  standin.problem = new Error("off");
  standin.drop();
  for (let i = 0; i < 2; i++) assert.equal((await post("/api/projects/mine/task", { key: "12345678", title: " Gift cards " })).status, 204);
  assert.deepEqual(board.tasks("mine").slice(2).map((task) => [task.title, task.state, task.byUser]), [["Gift cards", "todo", true]]);
  for (const body of [{ key: "12345678" }, { title: "x" }, { key: "12345679", title: "" }, { key: "12345679", title: "x".repeat(121) }]) assert.equal((await post("/api/projects/mine/task", body)).status, 400);
});

test("Start sends one message and moves the task, also when it's tapped twice or the answer got lost", async (t) => {
  const { post, board, said, standin, link } = await withBoard(t), start = (revision = 1) => post("/api/projects/mine/start", { task: "t2", revision });
  standin.dropAfterDispatch = true;
  assert.equal((await start()).status, 502);
  assert.equal(board.tasks("mine")[1].state, "todo");
  await until("the connection", () => link.status === "connected");
  assert.deepEqual((await Promise.all([start(), start()])).map((answer) => answer.status), [204, 204]);
  assert.deepEqual([said(), board.tasks("mine")[1].state], [["Start “Welcome page”."], "working"]);
  assert.equal((await start(2)).status, 410, "it isn't to do any more");
  assert.equal((await start(9)).status, 410);
});

test("after T3 refused Start, the next tap is a new try", async (t) => {
  const { post, board, said, standin } = await withBoard(t);
  standin.refuse = "always";
  assert.equal((await post("/api/projects/mine/start", { task: "t2", revision: 1 })).status, 502);
  standin.refuse = null;
  const { revision } = board.tasks("mine")[1];
  assert.equal((await post("/api/projects/mine/start", { task: "t2", revision })).status, 204);
  assert.equal(said().length, 1);
});

test("a message about a task says so, and only about this project's things", async (t) => {
  const { post, said } = await withBoard(t), send = (id: string, about: unknown) => post("/api/projects/mine/send", { id, text: "Ready?", about });
  assert.equal((await send("12345678", "t1")).status, 204);
  assert.equal((await send("12345679", "t9")).status, 410);
  assert.equal((await send("12345680", 5)).status, 400);
  assert.deepEqual(said(), ["About Emails: Ready?"]);
});

test("a change on the board reaches the page, and only the parts that changed are sent", async (t) => {
  const { live, board } = await withBoard(t), { next } = await live(), first = await next(1);
  assert.deepEqual([first.projects[0].tasks.length, first.projects[0].cards.length, first.projects[0].mood], [2, 1, "needs"]);
  board.changeTask("mine", 2, { now: "Soon." });
  const [project] = (await next(2)).projects;
  assert.deepEqual(Object.keys(project).sort(), ["id", "items", "tasks"]);
  assert.equal(project.tasks[1].now, "Soon.");
});

test("a finished thread is read when it's opened, and a picture on a card follows the same rules as others", async (t) => {
  const { post, board, standin, link, ask, mine } = await withBoard(t), folder = temp(t);
  const thread = new Thread().ask("x").says("Result.").end();
  board.addTask("mine", { title: "Old", state: "done" });
  board.link("mine", 3, standin.work("mine", "old", thread), "x");
  await until("the first look", () => link.worker("mine", 1));
  assert.equal(link.worker("mine", 1)!.loaded, false);
  assert.equal((await post("/api/projects/mine/open", { thread: "h1" })).status, 204);
  await until("its result", () => link.worker("mine", 1)!.loaded);
  assert.equal((await post("/api/projects/mine/open", { thread: "h9" })).status, 404);
  board.close("mine", 1);
  for (const name of ["in.png", "other.png"]) writeFileSync(join(folder, name), Buffer.from("89504e470d0a1a0a", "hex"));
  board.ask("mine", 1, { text: "Good?", why: "x", answers: ["Yes", "No"], picture: join(folder, "in.png") });
  const get = async (name: string) => (await ask(`/api/projects/mine/picture?path=${encodeURIComponent(join(folder, name))}`, { headers: mine })).status;
  assert.equal(await get("in.png"), 404, "outside the project's folders");
  standin.folders = [{ id: "t3-mine", workspaceRoot: folder }];
  assert.deepEqual([await get("in.png"), await get("other.png")], [200, 404]);
});

test("a project that another program takes off the list while the page is being told doesn't end the app, and comes back whole", { timeout: 2 * LIMIT }, async (t) => {
  const { live, link, store, standin } = await setup(t), { lines, next } = await live();
  await next(1);
  store.addProject(standin.add("second", new Thread().ask("Still here").end()));
  link.emit("change");
  while (!lines.at(-1).list.includes("second")) await calm();
  // Another program can write at any moment, here between the look at the list and the look at the project.
  const chat = link.chat.bind(link), project = store.projects()[0];
  t.mock.method(link, "chat", (id: string) => {
    if (id === "mine" && new Error().stack!.includes("web.ts")) store.takeOff(id);
    return chat(id);
  });
  link.emit("change");
  while (lines.at(-1).list.includes("mine")) await calm();
  assert.deepEqual(lines.at(-1).list, ["second"]);
  const gone = lines.length;
  t.mock.restoreAll();
  store.addProject(project);
  link.emit("change");
  const again = () => lines.slice(gone).flatMap((line) => line.projects).filter((one: any) => one.id === "mine"), items = () => again().flatMap((one: any) => one.items); // all that came of it since. It can be there before T3 has given its chat
  await until("it's back", () => items().length >= 2);
  assert.deepEqual([again()[0].name, items().length, again().findLast((one: any) => one.order).order.length], ["mine", 2, 2]);
});

test("a project whose own data makes no sense costs only that one, and is back once it does", async (t) => {
  const { live, link, store, standin, dir } = await setup(t), { lines, next } = await live(), db = new DatabaseSync(join(dir, "data", "coordinator.db")), last = (id: string) => lines.flatMap((line) => line.projects).findLast((one: any) => one.id === id);
  t.after(() => db.close());
  await next(1);
  store.addProject(standin.add("second", new Thread().ask("Still here").end()));
  const task = store.board.addTask("mine", { title: "Emails" }), steps = (text: string) => { db.prepare("UPDATE tasks SET steps = ? WHERE id = ?").run(text, task.id); store.board.emit("change"); };
  await until("both are there", () => lines.flatMap((line) => line.projects).some((one: any) => one.id === "second" && one.items.length === 1) && lines.at(-1).list.includes("mine"));
  steps("{rubbish");
  await until("it says so", () => last("mine").refused === "unread");
  const fresh = await live();
  await until("a new page has both", () => fresh.lines[0]?.projects.length === 2);
  assert.deepEqual(fresh.lines[0].projects.map((one: any) => [one.name, one.mood, one.refused, one.items.length]), [["mine", "unsure", "unread", 0], ["second", "resting", null, 1]]);
  standin.threads.get("thread-second")!.ask("Two").says("Goes on.").end();
  standin.push("second");
  await until("the other one goes on", () => JSON.stringify(last("second")).includes("Goes on."));
  steps("[]");
  await until("it's back", () => last("mine").refused === null && last("mine").items?.length === 2);
  assert.equal(link.status, "connected");
});

test("data that can't be read for a while ends neither the app nor an open page's news", async (t) => {
  const { live, store } = await setup(t), { lines, next } = await live(), locked = () => { throw new Error("database is locked"); };
  await next(1);
  const mocks = [t.mock.method(store, "projects", locked), t.mock.method(store, "teams", locked), t.mock.method(store.pages, "all", locked), t.mock.method(store.pages, "homes", locked), t.mock.method(store, "teamTaps", locked), t.mock.method(store.board, "answers", locked)];
  store.board.emit("change");
  await new Promise((r) => setTimeout(r, 2_500));
  for (const mock of mocks) mock.mock.restore();
  assert.equal(lines.length, 1);
  const again = await live();
  await until("a page has everything", () => again.lines[0]?.list.includes("mine"));
});
