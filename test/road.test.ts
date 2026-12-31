// The second road to the app, for a phone whose connection died: it carries the page's own requests, and none gets past a check that the others go through.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { request, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { gunzipSync, constants } from "node:zlib";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import type { Address } from "../src/web.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { timers, until } from "./until.ts";

type Answer = { n: number; status: number; type: string; packs: boolean; body: Buffer; end: boolean; broken: boolean };

/** The app gives a sign-in 5 seconds. Here it's far longer than a test takes on the slowest computer. */
async function setup(t: TestContext, patience = 3_600_000) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", new Thread().ask("Ready?").says("Yes.").end()));
  let address: Address | null = null;
  const app = parts({
    store, connect: standin.connect, port: 0, phone: { port: 0, address: () => address }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", patience,
    delay: () => new Promise((resolve) => setTimeout(resolve, 5)), tendEvery: 5, every: 5, noteWait: 3_600_000, beat: 3_600_000,
  }), { web, link } = app, mac = new URL(await web.listen());
  assert.equal(await web.openPhone(), true);
  const port = web.phonePort!, host = `127.0.0.1:${port}`, origin = `http://${host}`;
  address = { host, origin };
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  await until("connected", () => link.status === "connected");
  const signedIn = async () => (await (await fetch(`${origin}/api/signin`, { method: "POST", body: JSON.stringify({ digits: web.phoneCode()!.digits }) })).json()).token as string;
  /** Opens the road as a page does, and keeps what comes back. */
  const road = async (sender = "100.64.0.2") => {
    const socket = new (WebSocket as any)(`ws://${host}/api/road`, { headers: { origin, "x-forwarded-for": sender } }) as WebSocket, answers = new Map<number, Answer>(), is = { open: false, closed: false, code: 0 }, heard = { count: 0 };
    socket.binaryType = "arraybuffer";
    socket.onopen = () => { is.open = true; };
    socket.onclose = ({ code }) => { is.closed = true; is.code = code; };
    socket.onerror = () => {};
    socket.onmessage = ({ data }) => {
      heard.count++;
      if (typeof data !== "string") { const part = Buffer.from(data as ArrayBuffer), one = answers.get(part.readUInt32BE(0))!; one.body = Buffer.concat([one.body, part.subarray(4)]); return; }
      const said = JSON.parse(data);
      answers.set(said.n, { body: Buffer.alloc(0), end: false, broken: false, ...answers.get(said.n), ...said });
    };
    t.after(() => socket.close());
    await until("it's open", () => is.open);
    return { socket, answers, is, heard, enter: (token: string) => socket.send(JSON.stringify({ token, page: "page-one-1" })), ask: (n: number, path: string, more: object = {}) => socket.send(JSON.stringify({ n, path, ...more })) };
  };
  /** Asks to change over to the road, with headers of its own. The status is what came instead. */
  const upgrade = (headers: object, to = port, path = "/api/road") => new Promise<number>((resolve, reject) => {
    const all = Object.entries({ host, origin, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...headers }).filter(([, value]) => value !== undefined);
    const req = request({ host: "127.0.0.1", port: to, path, headers: Object.fromEntries(all) as Record<string, string> });
    req.on("response", (answer: IncomingMessage) => { answer.resume(); resolve(answer.statusCode!); }).on("upgrade", (answer, socket) => { socket.destroy(); resolve(answer.statusCode!); }).on("error", reject).end();
  });
  /** Opens the road without a browser's manners. */
  const raw = async (allowHalfOpen = false) => {
    const socket = connect({ port, host: "127.0.0.1", allowHalfOpen }), is = { got: "", ended: false, closed: false };
    socket.on("data", (part) => { is.got += part.toString("latin1"); }).on("end", () => { is.ended = true; }).on("close", () => { is.closed = true; }).on("error", () => {});
    socket.write(`GET /api/road HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    t.after(() => socket.destroy());
    await until("it's open", () => is.got.includes("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=") || is.closed); // with little patience it can be over before that got here
    return { socket, is };
  };
  return { raw, store, standin, web, port, host, origin, mac, signedIn, road, upgrade };
}

const TEXT = 1, CLOSE = 8;
/** What a browser sends, written by hand. A short one says its length in one byte. */
const masked = (kind: number, body: Buffer | string, more = false) => {
  const all = Buffer.from(body), { length } = all;
  return Buffer.concat([Buffer.from([(more ? 0 : 0x80) | kind, ...(kind >= CLOSE && length < 126 ? [0x80 | length] : [0x80 | 126, length >> 8, length & 255]), 0, 0, 0, 0]), all]);
};

describe("the second road", { concurrency: 4 }, () => {
  test("brings the live data, each line at once, and takes an answer beside it", async (t) => {
    const { store, signedIn, road } = await setup(t), { answers, enter, ask } = await road(), task = store.board.addTask("mine", { title: "Paint" }).id, { id } = store.board.ask("mine", task, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
    enter(await signedIn());
    ask(1, "/api/live");
    const lines = () => (answers.get(1)?.body.toString() ?? "").split("\n").slice(0, -1);
    await until("the first line is there", () => lines().length > 0);
    assert.deepEqual([answers.get(1)!.status, answers.get(1)!.end, JSON.parse(lines()[0]).projects[0].id], [200, false, "mine"]);
    ask(2, "/api/projects/mine/answer", { body: JSON.stringify({ card: `q${id}`, pick: 0 }) });
    await until("it's answered", () => answers.get(2)?.end === true);
    assert.ok(answers.get(2)!.status < 300, `${answers.get(2)!.status} ${answers.get(2)!.body}`);
    await until("and the news say so", () => lines().some((line) => JSON.parse(line).projects?.[0]?.settled?.length > 0));
    ask(1, "", { stop: true });
    ask(3, "/api/devices");
    await until("the next one is there", () => answers.get(3)?.end === true);
    assert.equal(JSON.parse(answers.get(3)!.body.toString()).devices.length, 1);
    assert.equal(answers.get(1)!.end, false, "what was stopped says nothing more");
  });

  test("packs the live data for a page that can unpack it", async (t) => {
    const { signedIn, road } = await setup(t), { answers, enter, ask } = await road();
    enter(await signedIn());
    ask(1, "/api/live", { packs: true });
    await until("the first line is there", () => { try { return gunzipSync(answers.get(1)!.body, { finishFlush: constants.Z_SYNC_FLUSH }).includes("\n"); } catch { return false; } });
    assert.equal(answers.get(1)!.packs, true);
  });

  test("takes long messages, whole and in pieces, and refuses what the app refuses", async (t) => {
    const { signedIn, road } = await setup(t), { answers, enter, ask } = await road();
    enter(await signedIn());
    ask(1, "/api/leave", { body: JSON.stringify({ x: "ä".repeat(200_000) }) }); // the browser may cut it up
    ask(2, "/api/leave", { body: JSON.stringify({ x: "x".repeat(1_100_000) }) });
    ask(3, "/api/projects/other/seen", { body: "{}" });
    await until("all are there", () => [1, 2, 3].every((n) => answers.get(n)?.end));
    assert.deepEqual([1, 2, 3].map((n) => answers.get(n)!.status), [204, 413, 404]);
  });

  test("opens only for the page itself: not for another address, another website, the internet, or without a word where it comes from", async (t) => {
    const { upgrade, mac } = await setup(t);
    assert.equal(await upgrade({}), 101);
    assert.equal(await upgrade({ host: "evil.example" }), 403);
    assert.equal(await upgrade({ origin: "https://evil.example" }), 403);
    assert.equal(await upgrade({ origin: "null" }), 403);
    assert.equal(await upgrade({ origin: undefined }), 403);
    assert.equal(await upgrade({ "tailscale-funnel-request": "?1" }), 403);
    assert.equal(await upgrade({}, undefined, "/api/live"), 404);
    assert.equal(await upgrade({}, undefined, "/api/road?token=x"), 404);
    assert.equal(await upgrade({ "sec-websocket-version": "8" }), 400);
    assert.equal(await upgrade({ "sec-websocket-key": "short" }), 400);
    // The Mac's own page has no need of it, so there it's a request like any other, and nobody answers it without a sign-in.
    assert.equal(await upgrade({ host: mac.host, origin: mac.origin }, Number(mac.port)), 401);
  });

  test("whoever isn't signed in hears nothing, and it ends", async (t) => {
    const { signedIn, road, web } = await setup(t), token = await signedIn();
    const mac = await (await fetch(new URL("/api/signin", web.signInLink()), { method: "POST", body: JSON.stringify({ code: new URL(web.signInLink()).hash.slice(1) }) })).json();
    for (const first of [{ token: "0".repeat(64), page: "page-one-1" }, { token: mac.token, page: "page-one-1" }, { n: 1, path: "/api/live", token }, { token }, { token, page: "a\r\nb: c" }, { token, page: "page-one-1", more: "x".repeat(1000) }]) {
      const { socket, answers, is, heard } = await road();
      socket.send(JSON.stringify(first));
      if (is.open) try { socket.send(JSON.stringify({ n: 1, path: "/api/live" })); } catch {}
      await until("it's over", () => is.closed);
      // Only a key that's no good hears so, as on the usual way, and nothing else.
      const { token: key = null, page = null, more = null } = first as { token?: string; page?: string; more?: string }, no = key !== null && key !== token && page !== null && more === null;
      assert.deepEqual([answers.size, heard.count, is.code], [0, 0, no ? 4401 : 1006], JSON.stringify(first).slice(0, 80));
    }
  });

  test("takes only a few that say nothing, and they keep nobody out: the oldest goes for a new one", async (t) => {
    const { signedIn, road } = await setup(t), token = await signedIn(), quiet = [];
    for (let i = 0; i < 10; i++) quiet.push(await road());
    const { enter, ask, answers } = await road();
    await until("the oldest is over", () => quiet[0].is.closed);
    enter(token);
    ask(1, "/api/devices");
    await until("this one gets in", () => answers.get(1)?.status === 200);
    assert.deepEqual(quiet.map(({ is }) => is.closed), [true, ...Array(9).fill(false)]);
  });

  test("whoever opens one after the other without a sign-in only pushes out their own", async (t) => {
    const { signedIn, road } = await setup(t), token = await signedIn(), { enter, ask, answers, is } = await road(), many = [];
    for (let i = 0; i < 30; i++) many.push(await road("100.64.0.9"));
    await until("only a few are left", () => many.filter(({ is }) => !is.closed).length === 9);
    assert.equal(is.closed, false);
    enter(token); // the phone's key took its time
    ask(1, "/api/devices");
    await until("the phone gets in", () => answers.get(1)?.status === 200);
  });

  test("a device that left some behind still gets a new one: its oldest goes", async (t) => {
    const { signedIn, road } = await setup(t), token = await signedIn(), left = [];
    for (let i = 0; i < 11; i++) { const one = await road(); one.enter(token); one.ask(1, "/api/live"); await until("it's in", () => one.answers.get(1)?.status === 200); left.push(one); }
    await until("the oldest is over", () => left[0].is.closed);
    assert.equal(left.slice(1).some(({ is }) => is.closed), false);
  });

  test("before the sign-in it answers nothing and takes no pieces: not one ping, and not one empty piece", async (t) => {
    const { raw } = await setup(t);
    for (const frame of [[0x89, 0x80, 0, 0, 0, 0], [0x01, 0x80, 0, 0, 0, 0], [0x8a, 0x80, 0, 0, 0, 0]]) {
      const { socket, is } = await raw(), before = is.got.length;
      socket.write(Buffer.from(frame));
      await until("it's over", () => is.closed);
      assert.equal(is.got.length, before);
    }
  });

  test("and later no empty pieces, and no more pings than are read", async (t) => {
    const { raw, signedIn } = await setup(t), token = await signedIn(), hello = Buffer.from(JSON.stringify({ token, page: "page-one-1" }));
    const enter = Buffer.concat([Buffer.from([0x81, 0x80 | 126, hello.length >> 8, hello.length & 255, 0, 0, 0, 0]), hello]);
    const empty = await raw();
    empty.socket.write(Buffer.concat([enter, Buffer.from([0x01, 0x81, 0, 0, 0, 0, 0x20, 0x00, 0x80, 0, 0, 0, 0])]));
    await until("the one with an empty piece is over", () => empty.is.closed);
    const deaf = await raw(), pings = Buffer.concat(Array.from({ length: 8000 }, () => Buffer.concat([Buffer.from([0x89, 0x80 | 125, 0, 0, 0, 0]), Buffer.alloc(125)])));
    deaf.socket.pause();
    deaf.socket.write(enter);
    let sent = 0;
    // It never reads, so it only finds out by an error or the end of its own writing.
    await until("the one that doesn't read is over", async () => { if (deaf.is.closed) return true; if (sent++ < 200) deaf.socket.write(pings); return false; });
  });

  test("one that was refused is gone at once, and doesn't keep the app from stopping", async (t) => {
    const { web, port, host } = await setup(t), sockets = Array.from({ length: 5 }, () => {
      const socket = connect({ port, host: "127.0.0.1", allowHalfOpen: true }), is = { socket, got: "", ended: false };
      socket.on("data", (part) => { is.got += part; }).on("end", () => { is.ended = true; }).on("error", () => {});
      socket.write(`GET /api/road HTTP/1.1\r\nHost: ${host}\r\nOrigin: https://evil.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
      t.after(() => socket.destroy());
      return is;
    });
    await until("all have their no", () => sockets.every(({ got, ended }) => got.startsWith("HTTP/1.1 403") && ended));
    let stopped = false;
    web.closePhone().then(() => { stopped = true; });
    // Each of them still holds its end. They let go in any case, so a test that fails ends too.
    try { await until("the door is closed", () => stopped); } finally { for (const { socket } of sockets) socket.destroy(); }
  });

  test("without a sign-in it ends after a while, for one that says nothing and for one whose sign-in comes one byte after the other", async (t) => {
    const { raw } = await setup(t, 300), quiet = await raw(), slow = await raw();
    // As long as a sign-in may be, and so slow that it wouldn't be all there before this test gives up. So neither its end nor its length ends it.
    slow.socket.write(Buffer.from([0x81, 0x80 | 126, 1000 >> 8, 1000 & 255, 0, 0, 0, 0]));
    const drip = setInterval(() => slow.socket.write(" "), 100);
    t.after(() => clearInterval(drip));
    await until("the one that says nothing is over", () => quiet.is.closed);
    await until("the slow one is over too", () => slow.is.closed);
  });

  test("ends at once for a device that's signed out", async (t) => {
    const { store, signedIn, road } = await setup(t), { answers, enter, ask, is } = await road(), other = await road(); // with nothing going on there it would end only after an hour
    enter(await signedIn());
    ask(1, "/api/live");
    await until("it's there", () => (answers.get(1)?.body.length ?? 0) > 0);
    const { id } = store.devices.list()[0];
    other.enter(await signedIn());
    other.ask(1, "/api/live");
    await until("another one too", () => (other.answers.get(1)?.body.length ?? 0) > 0);
    store.devices.out(id);
    await until("the first is over", () => is.closed);
    assert.deepEqual([is.code, other.is.closed], [4401, false], "it says why, because with the last phone the door closes too");
  });

  test("ends when phones are shut out, and when nothing goes on there any more", async (t) => {
    const TIME = 4321, waits = timers(t, TIME), { web, signedIn, road, raw } = await setup(t, TIME), token = await signedIn(), quiet = await road(), used = await road();
    quiet.enter(token);
    used.enter(token);
    used.ask(1, "/api/live");
    await until("it's there", () => (used.answers.get(1)?.body.length ?? 0) > 0);
    assert.equal(waits.count(), 1, "only the one without a request");
    waits.over();
    await until("that one is over", () => quiet.is.closed);
    assert.equal(used.is.closed, false);
    // This one says that it closes, with one request that goes on and one that then ends, and keeps its own end open.
    const theirs = await signedIn(), stays = await raw(true), page = JSON.stringify({ token: theirs, page: "page-two-2" }), live = async () => {
      used.ask(++asked, "/api/devices");
      const mine = asked;
      await until("the devices are there", () => used.answers.get(mine)?.end === true);
      return JSON.parse(used.answers.get(mine)!.body.toString()).devices.filter(({ live }: { live: boolean }) => live).length as number;
    };
    let asked = 1;
    stays.socket.write(Buffer.concat([masked(TEXT, page), masked(TEXT, JSON.stringify({ n: 1, path: "/api/live" }))]));
    await until("it has the live data", async () => (await live()) === 2);
    stays.socket.write(Buffer.concat([masked(TEXT, JSON.stringify({ n: 2, path: "/api/devices" })), masked(CLOSE, "")]));
    await until("the app has closed its end", () => stays.is.ended);
    for (let i = 0; i < 5; i++) await live(); // meanwhile its last request ends too
    waits.over();
    await until("it doesn't count as open any more", async () => (await live()) === 1);
    await web.closePhone();
    await until("the other one is too", () => used.is.closed);
  });

  test("ends at anything that isn't a request, and the app goes on", async (t) => {
    // `setup` has so much patience that none of them ends only because nothing goes on there.
    const { raw, signedIn, road } = await setup(t), token = await signedIn();
    for (const bad of ["not json", "[]", "null", "{}", JSON.stringify({ n: 1, path: "/app.js" }), JSON.stringify({ n: 1, path: "http://example.com/api/x" }), JSON.stringify({ n: 1, path: "/api/live HTTP/1.1\r\nx: y" }), JSON.stringify({ n: 1, path: ["/api/live"] }), JSON.stringify({ n: 1, path: "/api/leave", body: {} }), JSON.stringify({ n: 1, path: "/api/leave", body: null }), JSON.stringify({ n: -1, path: "/api/live" }), new Uint8Array([1, 2, 3])]) {
      const { socket, is, answers, enter } = await road();
      enter(token);
      socket.send(bad);
      await until(`it's over after ${bad}`, () => is.closed);
      assert.equal(answers.size, 0);
    }
    // What no browser sends. Each comes right behind a good sign-in, and would be a good request or a good ping but for that one thing.
    const hello = masked(1, Buffer.from(JSON.stringify({ token, page: "page-one-1" })));
    const huge = Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0]), piece = masked(0, Buffer.alloc(60_000, 32), true);
    const good = Buffer.from(JSON.stringify({ n: 1, path: "/api/leave", body: "{}" })), odd = masked(1, good);
    odd[0] |= 0x40;
    for (const [what, frame] of Object.entries({
      "not masked": Buffer.from([0x81, 2, 0x7b, 0x7d]), "too long": huge, "too long in pieces": Buffer.concat([masked(1, Buffer.from(" "), true), ...Array.from({ length: 80 }, () => piece)]),
      "a piece of nothing": masked(0, good), "a new one inside another": Buffer.concat([masked(1, good.subarray(0, 9), true), masked(1, good.subarray(9))]),
      "broken text": masked(1, Buffer.from(good.toString("latin1").replace("{}", "\xff\xfe"), "latin1")), "an unknown kind": masked(5, Buffer.from("{}")), "a long ping": masked(9, Buffer.alloc(200)), "a ping in pieces": Buffer.from([0x09, 0x81, 0, 0, 0, 0, 0x20]), "bits that mean nothing": odd,
    })) {
      const { socket, is } = await raw();
      socket.write(Buffer.concat([hello, frame]));
      await until(`it's over: ${what}`, () => is.closed);
    }
    const { enter, ask, answers } = await road();
    enter(token);
    ask(1, "/api/devices");
    await until("the app is well", () => answers.get(1)?.status === 200);
  });

  test("what goes out on both ways counts once, whichever comes first: an answer, Undo and a message", async (t) => {
    const { store, standin, origin, signedIn, road } = await setup(t), token = await signedIn(), { answers, enter, ask } = await road(), task = () => store.board.addTask("mine", { title: "Paint" }).id;
    enter(token);
    let n = 0;
    const ways = {
      usual: async (path: string, body: object) => (await fetch(origin + path, { method: "POST", headers: { "x-page-token": token }, body: JSON.stringify(body) })).status,
      second: async (path: string, body: object) => { const mine = ++n; ask(mine, path, { body: JSON.stringify(body) }); await until("it's answered", () => answers.get(mine)?.end === true); return answers.get(mine)!.status; },
    };
    const sent = () => standin.taken.filter(({ type }) => type === "message.dispatch").length, held = () => store.board.answers("mine").filter(({ state }) => state === "held");
    for (const [first, late] of [["usual", "second"], ["second", "usual"]] as const) {
      const card = `q${store.board.ask("mine", task(), { text: "Blue?", why: "x", answers: ["Yes", "No"] }).id}`, tap = { card, pick: 0, once: `tap-${card}-${first}` };
      assert.equal(await ways[first]("/api/projects/mine/answer", tap), 204);
      await ways[late]("/api/projects/mine/answer", tap);
      assert.equal(held().length, 1, `${first} first: one answer`);
      const [{ id }] = held();
      for (const way of [first, late]) assert.equal(await ways[way]("/api/projects/mine/undo", { id, once: `undo-for-${card}` }), 204);
      await ways[late]("/api/projects/mine/answer", tap);
      assert.equal(held().length, 0, `${first} first: a late one doesn't take back the Undo`);
      const message = { id: `message-${first}`, text: "Hello there", saw: Date.now(), files: [] }, before = sent();
      assert.equal(await ways[first]("/api/projects/mine/send", message), 204);
      await ways[late]("/api/projects/mine/send", message);
      assert.equal(sent(), before + 1, `${first} first: one message`);
    }
  });
});
