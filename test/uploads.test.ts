// Files on their way from the page to T3, and back into the chat. The server is real, T3 is the stand-in.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { readFileSync } from "node:fs";
import { Agent, request, type ServerResponse } from "node:http";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until } from "./until.ts";

const PNG = readFileSync(new URL("./picture.png", import.meta.url)), MB = 1024 * 1024;
const id = (n: number) => `file-${String(n).padStart(8, "0")}`;
type Sent = { status: number; type: string; body: Buffer };

async function setup(t: TestContext, thread = new Thread().ask("One").says("First.").end()) {
  const standin = new Standin(), dir = temp(t), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", thread));
  standin.add("other", new Thread().ask("SECRET", { attachments: [{ type: "image", mimeType: "image/png", name: "SECRET.png", id: "thread-secret" }] }).end());
  standin.files.set("thread-secret", PNG);
  const time = { shift: 0 }, open = async () => {
    const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: join(dir, "user"), coord: "coord", delay: () => new Promise((r) => setTimeout(r, 5)), tendEvery: 5, every: 5, noteWait: 3_600_000, now: () => Date.now() + time.shift });
    const base = await app.web.listen();
    app.start();
    while (app.link.status !== "connected") await new Promise((r) => setTimeout(r, 2));
    const { token } = await (await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) })).json() as { token: string };
    return { app, base, token };
  };
  let now = await open();
  t.after(async () => { await now.app.stop(); store.close(); });
  /** Sends exactly these bytes, whatever the headers say. */
  const raw = (path: string, body: Buffer | null, { method = "POST", headers = {}, project = "mine" }: { method?: string; headers?: Record<string, string | number>; project?: string } = {}) => new Promise<Sent>((resolve, reject) => {
    const agent = new Agent({ keepAlive: true }), req = request({ agent, host: "127.0.0.1", port: new URL(now.base).port, path: `/api/projects/${project}/${path}`, method, headers: { "x-page-token": now.token, ...(body ? { "content-length": body.length } : {}), ...headers } }, async (res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of res) chunks.push(chunk);
      agent.destroy();
      resolve({ status: res.statusCode!, type: String(res.headers["content-type"]), body: Buffer.concat(chunks) });
    });
    req.on("error", reject);
    req.end(body ?? undefined);
  });
  const add = (file: number, body: Buffer, { name = "a.png", type = "image/png", picture = true, project = "mine" } = {}) => raw(`upload?${new URLSearchParams({ id: id(file), name, type, picture: picture ? "1" : "" })}`, body, { project });
  const post = (action: string, body: object, project = "mine") => raw(action, Buffer.from(JSON.stringify(body)), { project });
  const send = (message: string, files: number[], text = "Look") => post("send", { id: message, text, files: files.map(id) });
  const sent = () => standin.took("message.dispatch");
  return { standin, thread, store, time, raw, add, post, send, sent, now: () => now, restart: async () => { await now.app.stop(); now = await open(); } };
}

test("a picture and a file go to T3, and the message takes them along", async (t) => {
  const { add, send, sent, standin } = await setup(t);
  assert.equal((await add(1, PNG, { name: "the page.png" })).status, 204);
  assert.equal((await add(2, Buffer.from("a,b"), { name: "list.csv", type: "text/csv", picture: false })).status, 204);
  assert.equal((await send("message-1", [1, 2])).status, 204);
  assert.deepEqual(sent()[0].attachments.map(({ id: _, ...one }: any) => one), [
    { type: "image", name: "the page.png", mimeType: "image/png", sizeBytes: PNG.length }, { type: "file", name: "list.csv", mimeType: "text/csv", sizeBytes: 3 },
  ]);
  await until("T3 keeps no second copy", () => ![...standin.files.keys()].some((key) => key.startsWith("pending")));
});

test("a message can be only files, also about a task", async (t) => {
  const { add, post, sent, store } = await setup(t);
  store.board.addTask("mine", { title: "Logo" });
  await add(1, PNG);
  assert.equal((await post("send", { id: "message-1", text: "", files: [id(1)] })).status, 204);
  assert.match(sent()[0].text, /^\[User attached one or more files without additional text/); // as T3's own window sends it
  await add(2, PNG);
  assert.equal((await post("send", { id: "message-2", text: " ", files: [id(2)], about: "t1" })).status, 204);
  assert.equal(sent()[1].text, "About Logo:");
  assert.equal((await post("send", { id: "message-3", text: " ", files: [] })).status, 400);
});

test("what the bytes say counts, not the name or the type", async (t) => {
  const { add, standin } = await setup(t), webp = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), Buffer.alloc(20)]);
  await add(1, webp, { name: "a.png", type: "image/png" });
  assert.deepEqual(standin.uploads.at(-1), { picture: true, name: "a.png", type: "image/webp", size: webp.length });
  assert.equal((await add(2, Buffer.from("<script>alert(1)</script>"), { name: "a.png", type: "image/png" })).status, 415);
  // Something the page couldn't open goes along as a file, and never says that it's a picture.
  await add(3, Buffer.from("not a picture"), { name: "a.png", type: "image/png", picture: false });
  assert.deepEqual(standin.uploads.at(-1), { picture: false, name: "a.png", type: "application/octet-stream", size: 13 });
  await add(4, Buffer.from("x"), { name: "a.svg", type: "image/svg+xml; charset=\"\r\nx", picture: false });
  assert.equal(standin.uploads.at(-1)!.type, "application/octet-stream");
});

test("a strange name reaches T3 as one line without folders, and keeps its ending", async (t) => {
  const { add, standin } = await setup(t), named = async (name: string) => { await add(standin.uploads.length + 1, Buffer.from("x"), { name, type: "text/plain", picture: false }); return standin.uploads.at(-1)!.name; };
  assert.equal(await named("../../etc/pass\nwd\u0000.txt"), ".._.._etc_pass wd .txt");
  assert.equal(await named("a\u202Etxt.exe"), "a txt.exe");
  assert.equal(await named("  "), "file");
  assert.equal(await named("Ünïcode 📎 <b>\"x\"</b>.txt"), "Ünïcode 📎 <b>\"x\"<_b>.txt");
  const long = await named(`${"📎".repeat(300)}.pdf`);
  assert.ok(long.length <= 200 && long.endsWith("📎.pdf"), long);
});

test("too large, empty or without a size is refused before T3 hears of it", async (t) => {
  const { add, raw, standin } = await setup(t), query = (picture = "") => `upload?${new URLSearchParams({ id: id(1), name: "a", type: "text/plain", picture })}`;
  assert.equal((await add(1, Buffer.alloc(0), { picture: false })).status, 400);
  assert.equal((await raw(query(), Buffer.from("x"), { headers: { "content-length": 50 * MB + 1, expect: "100-continue" } }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await raw(query(), null, { headers: { "transfer-encoding": "chunked" } })).status, 400);
  assert.equal((await add(1, Buffer.concat([PNG, Buffer.alloc(10 * MB)]))).status, 413);
  assert.deepEqual(standin.calls.filter(([what]) => what === "upload"), []);
  assert.equal((await add(1, Buffer.concat([PNG.subarray(0, 100), Buffer.alloc(9 * MB)]))).status, 204);
});

test("a large file goes through in parts, and never sits in memory whole", async (t) => {
  const { add, standin } = await setup(t), parts: number[] = [];
  standin.taking = (_name, bytes) => { parts.push(bytes); };
  assert.equal((await add(1, Buffer.alloc(8 * MB), { picture: false })).status, 204);
  const largest = Math.max(...parts.map((bytes, i) => bytes - (parts[i - 1] ?? 0)));
  assert.ok(parts.length > 50 && largest <= MB / 4, `${parts.length} parts, the largest of ${largest}`);
});

test("more than 100 files, or 80 MB of pictures, aren't sent", async (t) => {
  const { add, send, sent } = await setup(t);
  for (let i = 0; i < 9; i++) assert.equal((await add(i, Buffer.concat([PNG.subarray(0, 100), Buffer.alloc(9 * MB)]))).status, 204);
  assert.equal((await send("message-1", [0, 1, 2, 3, 4, 5, 6, 7, 8])).status, 413);
  assert.equal((await send("message-2", Array.from({ length: 101 }, (_, i) => i))).status, 413);
  assert.equal((await send("message-3", [0, 0])).status, 400);
  assert.equal(sent().length, 0);
});

test("files that T3 has no more are asked for again, and the message still arrives once", async (t) => {
  const { add, send, sent, standin, restart, time } = await setup(t);
  assert.equal((await send("message-1", [1])).status, 409, "never added");
  await add(1, PNG);
  await restart();
  assert.equal((await send("message-1", [1])).status, 409, "the app was started again");
  await add(1, PNG);
  standin.files.clear();
  assert.equal((await send("message-1", [1])).status, 409, "T3 has cleared them away");
  await add(1, PNG);
  time.shift = 23.5 * 3600_000;
  assert.equal((await send("message-1", [1])).status, 409, "T3 clears them away after a day");
  await add(1, PNG);
  assert.equal((await send("message-1", [1])).status, 204);
  assert.equal(sent().length, 1);
});

test("a message whose answer got lost is there once, whatever happens to its files", async (t) => {
  const { add, send, sent, standin, restart } = await setup(t);
  await add(1, PNG);
  standin.dropAfterDispatch = true;
  assert.equal((await send("message-1", [1])).status, 502);
  while ((await send("message-1", [1])).status === 502) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await send("message-1", [1])).status, 204);
  await restart();
  assert.equal((await send("message-1", [1])).status, 409);
  await add(1, PNG);
  assert.equal((await send("message-1", [1])).status, 204);
  assert.equal(sent().length, 1);
});

test("T3 going away in the middle of a file is said, and the next try works", async (t) => {
  const { add, send, sent, standin, now } = await setup(t);
  standin.taking = (_name, bytes) => { if (bytes > MB) standin.drop(); };
  assert.equal((await add(1, Buffer.alloc(4 * MB), { picture: false })).status, 502);
  standin.taking = () => {};
  while (now().app.link.status !== "connected") await new Promise((r) => setTimeout(r, 2));
  assert.equal((await add(1, Buffer.alloc(4 * MB), { picture: false })).status, 204);
  assert.equal((await send("message-1", [1])).status, 204);
  assert.equal(sent()[0].attachments.length, 1);
});

test("a page that goes away in the middle leaves nothing", async (t) => {
  const { send, standin, now } = await setup(t), { base, token } = now();
  const req = request(`${base}/api/projects/mine/upload?${new URLSearchParams({ id: id(1), name: "a", type: "text/plain" })}`, { method: "POST", headers: { "x-page-token": token, "content-length": 2 * MB } });
  req.on("error", () => {});
  let bytes = 0;
  standin.taking = (_name, now) => { bytes = now; };
  req.write(Buffer.alloc(MB));
  await until("the first half", () => bytes >= MB);
  assert.equal(standin.uploading, 1);
  req.destroy();
  await until("T3 has nothing more to wait for", () => standin.uploading === 0);
  assert.equal(standin.files.size, 1, "only what was there before");
  assert.equal((await send("message-1", [1])).status, 409);
});

test("a file that T3 has just taken is given back if the page has left by then", async (t) => {
  const { standin, now } = await setup(t), { base, token } = now();
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  // T3 has all of it, and its answer isn't there yet.
  standin.allThere = () => held;
  // Node tells of each request, so the test can see when the app has noticed that the page is gone.
  let answer: ServerResponse | undefined;
  const asked = (about: any) => { if (about.request.url.includes("/upload?")) answer = about.response; };
  subscribe("http.server.request.start", asked);
  t.after(() => unsubscribe("http.server.request.start", asked));
  const req = request(`${base}/api/projects/mine/upload?${new URLSearchParams({ id: id(1), name: "a", type: "text/plain" })}`, { method: "POST", headers: { "x-page-token": token, "content-length": 1 } });
  req.on("error", () => {});
  req.end("x");
  await until("T3 has it", () => standin.files.size === 2);
  req.destroy();
  await until("the app knows that the page has left", () => answer!.destroyed);
  assert.equal(standin.files.size, 2);
  go();
  await until("it's given back", () => standin.files.size === 1);
  assert.ok(standin.files.has("thread-secret"), "only what was there before");
});

test("a file that's taken off while T3 still takes it doesn't stay there", async (t) => {
  const { add, post, standin } = await setup(t);
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  standin.taking = () => held;
  const adding = add(1, PNG);
  await until("T3 takes it", () => standin.uploading === 1);
  assert.equal((await post("drop", { file: id(1) })).status, 204);
  go();
  await adding;
  assert.equal(standin.files.size, 1, "only what was there before");
});

test("one that's taken off again is taken back from T3, and only the user's own", async (t) => {
  const { add, post, send, standin } = await setup(t);
  await add(1, PNG);
  await add(2, PNG);
  assert.equal((await post("drop", { file: id(1) })).status, 204);
  assert.equal([...standin.files.keys()].filter((key) => key.startsWith("pending")).length, 1);
  assert.equal((await send("message-1", [1, 2])).status, 409);
  assert.equal((await post("drop", { file: "thread-secret" })).status, 204);
  assert.equal(standin.files.has("thread-secret"), true);
});

test("a project that isn't on the list gets and gives nothing, and a file goes only to the project it was added to", async (t) => {
  const { add, send, raw, standin, store } = await setup(t);
  assert.equal((await add(1, PNG, { project: "other" })).status, 404);
  assert.equal((await raw("sent?message=x&n=0", null, { method: "GET", project: "other" })).status, 404);
  store.addProject(standin.add("second", new Thread().ask("Two").end()));
  while ((await add(1, PNG, { project: "second" })).status !== 204) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await send("message-1", [1])).status, 409);
  assert.deepEqual(standin.calls.filter(([what]) => what === "file"), []);
});

test("pictures of messages on the page can be read, whoever sent them, and nothing else", async (t) => {
  const thread = new Thread().ask("From T3", { attachments: [{ type: "image", mimeType: "image/png", name: "old.png", id: "thread-old" }, { type: "file", mimeType: "text/html", name: "page.html", id: "thread-html" }, { type: "image", mimeType: "image/png", name: "lie.png", id: "thread-lie" }] }).says("Seen.").end();
  thread.ask("A worker's", { from: "agent", attachments: [{ type: "image", mimeType: "image/png", name: "SECRET", id: "thread-hidden" }] }).says("Nothing for you.").end();
  const { raw, standin } = await setup(t, thread), [mine, , hidden] = thread.messages.map((message) => message.id).concat("x");
  for (const [key, body] of [["thread-old", PNG], ["thread-html", Buffer.from("<script>")], ["thread-lie", Buffer.from("<svg onload=alert(1)>")], ["thread-hidden", PNG]] as const) standin.files.set(key, body);
  const get = (message: string, n: string | number) => raw(`sent?${new URLSearchParams({ message, n: String(n) })}`, null, { method: "GET" });
  const picture = await get(mine, 0);
  assert.deepEqual([picture.status, picture.type, picture.body.equals(PNG)], [200, "image/png", true]);
  standin.calls.length = 0;
  for (const n of [1, 3, -1, "x", "", "__proto__"]) assert.equal((await get(mine, n)).status, 404, `${n}`);
  for (const message of [thread.messages[1].id, hidden, "thread-secret", ""]) assert.equal((await get(message, 0)).status, 404);
  assert.deepEqual(standin.calls.filter(([what]) => what === "file"), [], "T3 isn't even asked");
  assert.equal((await get(mine, 2)).status, 404, "it says it's a picture and isn't one");
});

test("the page gets names, and none of T3's IDs for files", async (t) => {
  const { add, send, now, thread } = await setup(t);
  await add(1, PNG, { name: "the page.png" });
  await send("message-1", [1]);
  const stop = new AbortController(), response = await fetch(`${now().base}/api/live`, { headers: { "x-page-token": now().token }, signal: stop.signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes("\n")) text += (await reader.read()).value;
  stop.abort();
  assert.deepEqual(JSON.parse(text.split("\n")[0]).projects[0].items.at(-1).files, [{ name: "the page.png", picture: true }]);
  assert.equal(/pending-|thread-\d/.test(text), false);
  assert.ok(thread);
});
