// The two ways in: the Mac's own address, and the one phones use through Tailscale. Real requests, as a device in the tailnet could make them.
import { names } from "../src/copy.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { request } from "node:http";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import type { Address } from "../src/web.ts";
import { ownPort } from "../team/test/port.ts";
import { OTHERS, standTailscale } from "./stand-tailscale.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until } from "./until.ts";

const DAY = 24 * 3600_000, AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)";
const PHONE: Address = { host: "my-mac.example.ts.net:8444", origin: "https://my-mac.example.ts.net:8444" };

async function setup(t: TestContext, { beat, post }: { beat?: number; post?: typeof fetch } = {}) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", new Thread().ask("One").says("SECRET OF MINE").end()));
  const time = { shift: 0 }, at: { now: Address | null } = { now: PHONE };
  const app = parts({
    store, connect: standin.connect, port: 0, phone: { port: 0, address: () => at.now }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord",
    delay: () => new Promise((resolve) => setTimeout(resolve, 5)), tendEvery: 5, every: 5, noteWait: 3_600_000, beat, post, now: () => Date.now() + time.shift,
  }), { web, link } = app;
  const base = await web.listen();
  assert.equal(await web.openPhone(), true);
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  await until("connected", () => link.status === "connected");

  const doors = { mac: { port: Number(new URL(base).port), host: new URL(base).host }, phone: { port: web.phonePort!, host: PHONE.host } };
  type Ask = { method?: string; headers?: Record<string, string>; body?: object };
  const ask = (door: "mac" | "phone", path: string, { method = "GET", headers = {}, body }: Ask = {}) => new Promise<{ status: number; body: string; json: any }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: doors[door].port, path, method, headers: { host: doors[door].host, "user-agent": AGENT, ...headers } }, async (res) => {
      let text = "";
      for await (const chunk of res) text += chunk;
      let json = null;
      try { json = JSON.parse(text); } catch {}
      resolve({ status: res.statusCode!, body: text, json });
    });
    req.on("error", reject);
    req.end(body && JSON.stringify(body));
  });
  const signin = (door: "mac" | "phone", body: object, headers = {}) => ask(door, "/api/signin", { method: "POST", body, headers });
  const mac = async () => ({ "x-page-token": (await signin("mac", { code: new URL(web.signInLink()).hash.slice(1) })).json.token as string });
  const phone = async (headers = {}) => ({ "x-page-token": (await signin("phone", { digits: web.phoneCode()!.digits }, headers)).json.token as string });
  /** A live stream, and how it ends. */
  const live = (door: "mac" | "phone", headers: object) => new Promise<{ ended: Promise<void> }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: doors[door].port, path: "/api/live", headers: { host: doors[door].host, ...headers } }, (res) => {
      res.once("data", () => resolve({ ended: new Promise((done) => { res.on("close", () => done()); }) }));
      res.on("error", () => {});
    });
    req.on("error", reject);
    req.end();
    t.after(() => req.destroy());
  });
  return { app, web, store, time, at, ask, signin, mac, phone, live, doors };
}

test("a device in the tailnet that isn't signed in gets the empty page and nothing else", async (t) => {
  const { ask } = await setup(t);
  const page = await ask("phone", "/");
  assert.equal(page.status, 200);
  assert.equal(page.body.includes("SECRET"), false);
  for (const [method, path] of [["GET", "/api/live"], ["GET", "/api/devices"], ["POST", "/api/devices/out"], ["POST", "/api/devices/x/out"], ["POST", "/api/phone"], ["POST", "/api/new"],
    ["GET", "/api/pages/ways"], ["GET", "/api/projects/mine/picture?path=/a.png"], ["POST", "/api/projects/mine/send"], ["GET", "/api/models"], ["POST", "/api/models"], ["POST", "/api/projects/mine/model"], ["GET", "/api/nothing"]]) {
    for (const headers of [{}, { "x-page-token": "wrong" }, { cookie: "x-page-token=wrong" }, { authorization: "Bearer x" }, { "tailscale-user-login": "someone@example.com" }] as Record<string, string>[]) {
      const answer = await ask("phone", path, { method, headers });
      assert.equal(answer.status, 401, `${method} ${path}`);
      assert.equal(answer.body.includes("SECRET"), false);
    }
  }
});

test("a made-up address at the phone's port is refused, also the Mac's own", async (t) => {
  const { ask, phone, mac, doors } = await setup(t), signedIn = { ...(await phone()) }, own = await mac();
  for (const host of [doors.mac.host, `127.0.0.1:${doors.phone.port}`, "localhost", "my-mac.example.ts.net", "my-mac.example.ts.net:443", "my-mac.example.ts.net:8444.evil.test", "evil.test"]) {
    for (const path of ["/", "/api/live", "/api/signin"]) assert.equal((await ask("phone", path, { headers: { ...signedIn, host } })).status, 403, `${host} ${path}`);
    assert.equal((await ask("phone", "/", { headers: { ...own, host, "x-forwarded-host": PHONE.host } })).status, 403);
  }
  assert.equal((await ask("mac", "/", { headers: { host: PHONE.host } })).status, 403, "and the phone's address at the Mac's port");
});

test("a sign-in of one door is nothing at the other", async (t) => {
  const { ask, phone, mac } = await setup(t), a = await phone(), b = await mac();
  assert.equal((await ask("phone", "/api/devices", { headers: a })).status, 200);
  assert.equal((await ask("mac", "/api/devices", { headers: a })).status, 401);
  assert.equal((await ask("phone", "/api/devices", { headers: b })).status, 401);
});

test("another web page is refused by its origin, also one on another port of the same Mac", async (t) => {
  const { ask, phone } = await setup(t), headers = await phone();
  for (const origin of ["https://evil.test", "https://my-mac.example.ts.net", "https://my-mac.example.ts.net:8443", "http://my-mac.example.ts.net:8444", "null", "http://127.0.0.1:4747"]) {
    assert.equal((await ask("phone", "/api/projects/mine/older", { method: "POST", headers: { ...headers, origin }, body: {} })).status, 403, origin);
  }
  assert.equal((await ask("phone", "/api/projects/mine/older", { method: "POST", headers: { ...headers, origin: PHONE.origin }, body: {} })).status, 204);
});

test("a request marked as from Funnel is refused, signed in or not", async (t) => {
  const { ask, phone } = await setup(t), headers = await phone();
  for (const path of ["/", "/api/devices"]) assert.equal((await ask("phone", path, { headers: { ...headers, "tailscale-funnel-request": "?1" } })).status, 403);
});

test("while the address isn't right, the phone's port refuses everything", async (t) => {
  const { ask, phone, at } = await setup(t), headers = await phone();
  at.now = null;
  for (const path of ["/", "/api/devices", "/app.js"]) assert.equal((await ask("phone", path, { headers })).status, 403);
  at.now = { host: "new-name.example.ts.net:8444", origin: "https://new-name.example.ts.net:8444" };
  assert.equal((await ask("phone", "/", { headers })).status, 403, "the old name");
  assert.equal((await ask("phone", "/", { headers: { ...headers, host: at.now.host } })).status, 200);
});

test("a photo of the code works once, not after 10 minutes, and not on the Mac's port", async (t) => {
  const { web, signin, time } = await setup(t), first = web.phoneCode()!;
  const code = new URL(first.link).hash.slice(1);
  assert.equal(first.link, `${PHONE.origin}/#${code}`);
  assert.equal((await signin("mac", { code })).status, 401);
  assert.equal((await signin("mac", { digits: first.digits })).status, 401);
  assert.equal((await signin("phone", { code })).status, 200);
  assert.equal((await signin("phone", { code })).status, 401);
  assert.equal((await signin("phone", { digits: first.digits })).status, 401);
  const late = web.phoneCode()!;
  time.shift = 10 * 60_000;
  assert.equal((await signin("phone", { digits: late.digits })).status, 401);
});

test("five wrong guesses end the code, and without one there's nothing to guess", async (t) => {
  const { web, signin } = await setup(t);
  assert.equal((await signin("phone", { digits: "00000000" })).status, 401);
  const { digits } = web.phoneCode()!, wrong = digits.replace(/^./, (first) => String((Number(first) + 1) % 10));
  for (let i = 0; i < 5; i++) assert.equal((await signin("phone", { digits: wrong })).status, 401);
  assert.equal((await signin("phone", { digits })).status, 401);
});

/** What a page makes for itself before it asks, and sends along with the code. */
const token = () => randomBytes(32).toString("hex");

for (const [door, what] of [["phone", "code"], ["phone", "digits"], ["mac", "code"]] as const) test(`${door}, ${what}: asked again with its own token, a page has its answer again, and nobody else has it`, async (t) => {
  const { web, store, ask, signin } = await setup(t), shown = door === "phone" ? web.phoneCode()! : { link: web.signInLink(), digits: "" };
  const given = what === "digits" ? { digits: shown.digits } : { code: new URL(shown.link).hash.slice(1) }, mine = token(), list = () => store.devices.list().map(({ id }) => id);
  const others = async () => { for (const other of [{}, { token: token() }]) assert.equal((await signin(door, { ...given, ...other })).status, 401); };
  assert.equal((await signin(door, { ...given, token: mine })).json.token, mine);
  const [me, ...rest] = list();
  assert.deepEqual(rest, []);
  await others();
  assert.deepEqual([(await signin(door, { code: "", token: mine })).status, (await signin(door, { code: "", token: token() })).status], [200, 401], "a page that was loaded again has only its token left");
  const twice = await Promise.all([signin(door, { ...given, token: mine }), signin(door, { ...given, token: mine })]);
  assert.deepEqual(twice.map(({ status, json }) => [status, json?.token]), [[200, mine], [200, mine]]);
  await others();
  assert.equal((await ask(door, "/api/devices", { headers: { "x-page-token": mine } })).status, 200);
  assert.deepEqual([list(), web.codes.came], [[me], door === "phone" ? 1 : 0]);
});

test("a try that comes again counts no wrong guess, and wrong digits still do", async (t) => {
  const { web, signin, store } = await setup(t), mine = token(), first = web.phoneCode()!.digits;
  assert.equal((await signin("phone", { digits: first, token: mine })).status, 200);
  const { digits } = web.phoneCode()!;
  for (let i = 0; i < 6; i++) assert.equal((await signin("phone", { digits: first, token: mine })).status, 200);
  assert.equal(web.codes.open(Date.now()), true, "the next code is still good");
  assert.equal((await signin("phone", { digits, token: mine })).status, 200);
  assert.equal(store.devices.list().length, 1, "and the same page stays one device");
  assert.equal((await signin("phone", { digits, token: token() })).status, 401, "and that code is used up");
  const last = web.phoneCode()!.digits, wrong = last.replace(/^./, (first) => String((Number(first) + 1) % 10)), other = token();
  for (let i = 0; i < 5; i++) assert.equal((await signin("phone", { digits: wrong, token: other })).status, 401);
  assert.equal((await signin("phone", { digits: last, token: other })).status, 401);
});

test("a page that was signed out, or whose code ended before it was used, doesn't get in by asking again", async (t) => {
  const { web, signin, store, time } = await setup(t), mine = token(), { digits } = web.phoneCode()!;
  assert.equal((await signin("phone", { digits, token: mine })).status, 200);
  store.devices.out(store.devices.list()[0].id);
  assert.equal((await signin("phone", { digits, token: mine })).status, 401);
  const late = web.phoneCode()!;
  time.shift = 10 * 60_000;
  assert.equal((await signin("phone", { digits: late.digits, token: mine })).status, 401);
  assert.deepEqual(store.devices.list(), []);
});

test("a token of the other door, or one that a page wouldn't make, gets nobody in, and uses no code up", async (t) => {
  const { web, signin, store } = await setup(t), { digits } = web.phoneCode()!, own = token();
  assert.equal((await signin("mac", { code: new URL(web.signInLink()).hash.slice(1), token: own })).status, 200);
  assert.equal((await signin("phone", { code: "used-or-made-up", token: own })).status, 401);
  for (const bad of ["", "short", "g".repeat(64), "a".repeat(63), "a".repeat(65), null, 1, ["a".repeat(64)], {}]) assert.equal((await signin("phone", { digits, token: bad })).status, 400, JSON.stringify(bad));
  assert.equal(store.devices.list().length, 1);
  assert.equal((await signin("phone", { digits, token: token() })).status, 200);
});

test("without an address there's no code for a phone", async (t) => {
  const { web, at } = await setup(t);
  at.now = null;
  assert.equal(web.phoneCode(), null);
});

test("a lost phone signed out on the Mac loses its open connection at once", async (t) => {
  const { ask, mac, phone, live } = await setup(t), own = await mac(), lost = await phone();
  const { ended } = await live("phone", lost), { devices } = (await ask("mac", "/api/devices", { headers: own })).json;
  assert.deepEqual(devices.map(({ name, here, live, phone }: any) => [name, here, live, phone]), [["iPhone", true, false, false], ["iPhone", false, true, true]]);
  assert.equal((await ask("mac", `/api/devices/${devices[1].id}/out`, { method: "POST", headers: own, body: {} })).status, 204);
  await ended;
  assert.equal((await ask("phone", "/api/devices", { headers: lost })).status, 401);
  assert.equal((await ask("mac", "/api/devices", { headers: own })).json.devices.length, 1);
});

test("a phone can sign out itself, and no one else", async (t) => {
  const { ask, mac, phone } = await setup(t), own = await mac(), headers = await phone();
  const { devices } = (await ask("phone", "/api/devices", { headers })).json, [other, self] = devices;
  assert.equal(self.here, true);
  assert.equal((await ask("phone", `/api/devices/${other.id}/out`, { method: "POST", headers, body: {} })).status, 403);
  assert.equal((await ask("phone", "/api/devices/out", { method: "POST", headers, body: {} })).status, 403);
  assert.equal((await ask("mac", "/api/devices", { headers: own })).status, 200);
  assert.equal((await ask("phone", `/api/devices/${self.id}/out`, { method: "POST", headers, body: {} })).status, 204);
  assert.equal((await ask("phone", "/api/devices", { headers })).status, 401);
});

test("signing out all ends every sign-in, the page that asked too", async (t) => {
  const { ask, mac, phone, live } = await setup(t), own = await mac(), headers = await phone(), { ended } = await live("phone", headers);
  for (const path of ["/api/devices//out", "/api/devices/x/y/out", "/api/devices/out/"]) assert.equal((await ask("mac", path, { method: "POST", headers: own, body: {} })).status, 404);
  assert.equal((await ask("mac", "/api/devices/out", { method: "POST", headers: own, body: {} })).status, 204);
  await ended;
  assert.equal((await ask("mac", "/api/devices", { headers: own })).status, 401);
  assert.equal((await ask("phone", "/api/devices", { headers })).status, 401);
});

test("signing in again from the same page keeps one device, and a phone added a second time is a second one", async (t) => {
  const { ask, mac, phone } = await setup(t), own = await mac(), first = await phone();
  const again = await phone(first);
  assert.equal((await ask("phone", "/api/devices", { headers: first })).status, 401);
  await phone();
  const { devices } = (await ask("mac", "/api/devices", { headers: own })).json;
  assert.equal(devices.filter(({ phone }: any) => phone).length, 2);
  assert.equal((await ask("mac", `/api/devices/${devices[1].id}/out`, { method: "POST", headers: own, body: {} })).status, 204);
  assert.equal((await ask("phone", "/api/devices", { headers: again })).status, 401, "the first can still be signed out");
});

test("a sign-in unused for 30 days ends, and no answer about devices holds a token or a hash", async (t) => {
  const { ask, mac, phone, time } = await setup(t), own = await mac(), headers = await phone();
  const all = await ask("mac", "/api/devices", { headers: own });
  assert.deepEqual(Object.keys(all.json.devices[0]).sort(), ["here", "id", "live", "name", "phone", "usedAt"]);
  time.shift = 29 * DAY;
  assert.equal((await ask("phone", "/api/devices", { headers })).status, 200);
  time.shift = 31 * DAY;
  assert.equal((await ask("mac", "/api/devices", { headers: own })).status, 401);
  assert.equal((await ask("phone", "/api/devices", { headers })).status, 200);
});

test("the last phone signed out on the Mac takes the address away, and the phone's port closes", async (t) => {
  const dir = temp(t), stand = standTailscale(dir), store = new Store(join(dir, "data")), standin = new Standin(), port = await ownPort();
  const { web, tailscale, ...app } = parts({ store, connect: standin.connect, port: 0, phone: { port, tailscale: stand.command }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord" });
  await web.listen();
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  assert.equal(web.phonePort, null, "without a phone the port isn't even open");
  web.adding++;
  await tailscale!.publish();
  const { digits } = web.phoneCode()!;
  web.adding--;
  assert.equal(web.phonePort, port);
  assert.equal(web.codes.take("phone", { digits }, Date.now()), true);
  const one = store.devices.add("one", "phone", "iPhone", Date.now()), two = store.devices.add("two", "phone", "iPhone", Date.now());
  store.devices.out(one.id);
  await tailscale!.look();
  assert.equal(web.phonePort, port);
  store.devices.out(two.id);
  await until("the port is closed", () => web.phonePort === null);
  assert.deepEqual(stand.config(), OTHERS);
});

test("an open page counts as used, and one whose sign-in ran out is cut off", async (t) => {
  const { store, time, phone, live } = await setup(t, { beat: 20 });
  const me = await phone(), { ended } = await live("phone", me);
  let cut = false;
  void ended.then(() => { cut = true; });
  const first = store.devices.list()[0].usedAt, used = () => store.devices.list(Date.now() + time.shift)[0]?.usedAt;
  for (const day of [20, 40]) {
    time.shift = day * DAY;
    await until(`used on day ${day}`, () => cut || used() >= first + (day - 1) * DAY);
    assert.equal(cut, false, "used on day 20, so day 40 is fine");
  }
  assert.ok(used() >= first + 39 * DAY);
  time.shift = 75 * DAY;
  await until("it's cut off", () => cut);
});

test("only a phone keeps the page's files, and each page knows its door and its version", async (t) => {
  const { web, ask } = await setup(t);
  for (const door of ["mac", "phone"] as const) {
    assert.ok((await ask(door, "/")).body.includes(`<html data-door="${door}" data-build="${web.build}" lang="en">`));
    const [, build, keep] = /^const BUILD = "(\w+)", KEEP = (.*);\n/.exec((await ask(door, "/sw.js")).body)!;
    assert.equal(build, web.build);
    for (const path of ["/", "/sw.js", "/manifest.webmanifest"]) { const { body } = await ask(door, path); assert.ok(body.includes(names().app) && !body.includes("{{"), path); }
    if (door === "mac") { assert.equal(keep, "[]"); continue; }
    for (const path of JSON.parse(keep)) assert.equal((await ask(door, path)).status, 200, path);
    assert.ok(JSON.parse(keep).includes("/") && JSON.parse(keep).includes("/setup.js"));
    assert.equal(keep.includes("/api/"), false);
  }
});

test("the Mac gets a code for a phone, with its picture as squares, and a phone never does", async (t) => {
  const { ask, mac, phone, signin, web } = await setup(t), me = await mac();
  const got = await ask("mac", "/api/phone", { method: "POST", headers: me, body: {} });
  assert.equal(got.status, 200);
  assert.match(got.json.digits, /^\d{8}$/);
  assert.ok(got.json.squares.length >= 21 && got.json.squares.every((row: string) => row.length === got.json.squares.length && /^[01]+$/.test(row)));
  assert.equal(got.json.link, undefined, "the picture is enough");
  assert.equal((await ask("mac", "/api/devices", { headers: me })).json.adding, true);
  const added = await signin("phone", { digits: got.json.digits });
  assert.equal(added.status, 200);
  const { json } = await ask("mac", "/api/devices", { headers: me });
  assert.deepEqual([json.adding, json.reach, json.devices.length], [false, "on", 2]);
  const theirs = { "x-page-token": added.json.token };
  assert.equal((await ask("phone", "/api/phone", { method: "POST", headers: theirs, body: {} })).status, 403);
  assert.equal("reach" in (await ask("phone", "/api/devices", { headers: theirs })).json, false);
  assert.equal(web.codes.open(Date.now()), false);
  void phone;
});

test("the Mac's page hears when a code ended because of wrong guesses", async (t) => {
  const { app, ask, mac, signin } = await setup(t), me = await mac(), { json } = await ask("mac", "/api/phone", { method: "POST", headers: me, body: {} });
  const wrong = String((Number(json.digits) + 1) % 1e8).padStart(8, "0");
  let heard = 0;
  app.web.onDevices = () => { heard++; };
  for (let i = 0; i < 5; i++) assert.equal((await signin("phone", { digits: wrong })).status, 401);
  assert.equal(heard, 1);
  assert.equal((await ask("mac", "/api/devices", { headers: me })).json.adding, false);
});

test("a tap on Add a phone makes the entry in Tailscale, or says why it can't", async (t) => {
  const dir = temp(t), tail = standTailscale(dir), standin = new Standin(), store = new Store(join(dir, "data")), port = await ownPort();
  store.addProject(standin.add("mine", new Thread().ask("One").end()));
  const app = parts({ store, connect: standin.connect, port: 0, phone: { port, tailscale: tail.command }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord" });
  const base = await app.web.listen();
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  const post = (path: string, body: object, token = "") => fetch(`${base}${path}`, { method: "POST", headers: { "x-page-token": token }, body: JSON.stringify(body) }).then((answer) => answer.json() as any);
  const { token } = await post("/api/signin", { code: new URL(app.web.signInLink()).hash.slice(1) });
  tail.change((state) => { state.backend = "Stopped"; });
  assert.deepEqual(await post("/api/phone", {}, token), { why: "stopped", port });
  assert.deepEqual(tail.changes(), []);
  tail.change((state) => { state.backend = "Running"; });
  const got = await post("/api/phone", {}, token);
  assert.equal(got.digits.length, 8);
  assert.equal(got.moved, false);
  assert.equal(tail.changes().length, 1);
  assert.deepEqual(tail.config().Web[`${tail.name}:443`], OTHERS.Web[`${tail.name}:443`]);
});

test("at another address the other phones have to be added again, and the Mac's page is told", async (t) => {
  const dir = temp(t), tail = standTailscale(dir), standin = new Standin(), store = new Store(join(dir, "data"));
  const app = parts({ store, connect: standin.connect, port: 0, phone: { port: await ownPort(), tailscale: tail.command }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord" });
  const base = await app.web.listen();
  t.after(async () => { await app.stop(); store.close(); });
  app.start();
  const post = (path: string, body: object, token = "") => fetch(`${base}${path}`, { method: "POST", headers: { "x-page-token": token }, body: JSON.stringify(body) }).then((answer) => answer.json() as any);
  const { token } = await post("/api/signin", { code: new URL(app.web.signInLink()).hash.slice(1) });
  const first = await post("/api/phone", {}, token);
  store.devices.add("a".repeat(64), "phone", AGENT, Date.now());
  assert.equal(first.moved, false);
  tail.change((state) => { state.config.Web[`${tail.name}:${names().httpsPort}`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } }; });
  assert.equal((await post("/api/phone", {}, token)).moved, true);
});

test("each device turns its own alerts on and off, and hears at once that they're on", async (t) => {
  const sent: string[] = [], answer = { status: 201 };
  const { ask, mac, phone } = await setup(t, { post: (async (url: string) => { sent.push(url); return new Response("", answer); }) as typeof fetch }), me = await mac(), theirs = await phone();
  const key = createECDH("prime256v1");
  key.generateKeys();
  const subscription = (name: string) => ({ endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: key.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } });
  const on = (door: "mac" | "phone", headers: Record<string, string>, body: object) => ask(door, "/api/alerts/on", { method: "POST", headers, body });
  const mine = async (door: "mac" | "phone", headers: Record<string, string>) => { const { json, body } = await ask(door, "/api/devices", { headers }); assert.equal(body.includes("googleapis"), false); return json; };
  assert.equal((await mine("phone", theirs)).alerts, "off");
  assert.equal(Buffer.from((await mine("phone", theirs)).pushKey, "base64url").length, 65);
  assert.deepEqual((await on("phone", theirs, { subscription: subscription("a") })).json, { sent: "sent" });
  assert.deepEqual(sent, ["https://fcm.googleapis.com/a"]);
  assert.deepEqual([(await mine("phone", theirs)).alerts, (await mine("mac", me)).alerts], ["on", "off"]);
  assert.equal((await on("mac", me, { subscription: { ...subscription("b"), endpoint: "https://127.0.0.1:3773/" } })).status, 400);
  assert.equal((await on("mac", {}, { subscription: subscription("b") })).status, 401);
  // The page sends it again each time it starts, in case the browser made a new one. That needs no alert.
  assert.deepEqual((await on("phone", theirs, { subscription: subscription("a2"), again: true })).json, { sent: null });
  assert.equal(sent.length, 1);
  assert.equal((await ask("phone", "/api/alerts/off", { method: "POST", headers: theirs, body: {} })).status, 204);
  assert.equal((await mine("phone", theirs)).alerts, "off");
  assert.equal((await on("phone", theirs, { subscription: subscription("a3"), again: true })).status, 409, "turned off stays off");
  answer.status = 410;
  assert.deepEqual((await on("mac", me, { subscription: subscription("c") })).json, { sent: "gone" });
  assert.equal((await mine("mac", me)).alerts, "off");
});

test("a push service that refuses, at first or later, is trouble and not on, and every open page asks again", async (t) => {
  const answer = { status: 403 };
  const { app, ask, phone, store } = await setup(t, { post: (async () => new Response("", answer)) as typeof fetch }), theirs = await phone(), key = createECDH("prime256v1");
  key.generateKeys();
  const subscription = { endpoint: "https://web.push.apple.com/a", keys: { p256dh: key.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } };
  const on = async () => (await ask("phone", "/api/alerts/on", { method: "POST", headers: theirs, body: { subscription } })).json.sent, state = async () => (await ask("phone", "/api/devices", { headers: theirs })).json.alerts;
  assert.equal(await on(), "later");
  assert.equal(await state(), "trouble");
  answer.status = 201;
  assert.equal(await on(), "sent");
  assert.equal(await state(), "on");
  let asked = 0;
  store.devices.on("change", () => asked++);
  const [{ id }] = store.devices.list();
  answer.status = 400;
  await app.push.send(id, { topic: "x", title: "x", body: "x", open: "" });
  assert.deepEqual([await state(), asked], ["trouble", 1]);
  await app.push.send(id, { topic: "x", title: "x", body: "x", open: "" });
  assert.equal(asked, 1, "nothing new");
  answer.status = 503;
  await on();
  answer.status = 201;
  await app.push.send(id, { topic: "x", title: "x", body: "x", open: "" });
  assert.deepEqual([await state(), asked > 1], ["on", true]);
});

test("one push that isn't answered is no trouble yet, three are", async (t) => {
  const answer = { status: 201 };
  const { app, ask, phone, store } = await setup(t, { post: (async () => new Response("", answer)) as typeof fetch }), theirs = await phone(), key = createECDH("prime256v1");
  key.generateKeys();
  await ask("phone", "/api/alerts/on", { method: "POST", headers: theirs, body: { subscription: { endpoint: "https://web.push.apple.com/a", keys: { p256dh: key.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } } } });
  answer.status = 503;
  const states: string[] = [];
  for (let i = 0; i < 3; i++) { await app.push.send(store.devices.list()[0].id, { topic: "x", title: "x", body: "x", open: "" }); states.push((await ask("phone", "/api/devices", { headers: theirs })).json.alerts); }
  assert.deepEqual(states, ["on", "on", "trouble"]);
});

test("a page says what it shows, and asks which of its alerts are still open", async (t) => {
  const { app, ask, phone, store } = await setup(t, { post: (async () => new Response("", { status: 201 })) as typeof fetch }), theirs = await phone(), seen: unknown[] = [];
  const [{ id }] = store.devices.list();
  app.alerts.here = (...args: unknown[]) => { seen.push(args); };
  app.alerts.open = (device: string) => [`${device} topic`];
  const here = async (body: object, headers = theirs) => (await ask("phone", "/api/here", { method: "POST", headers, body })).status, page = "page-1234";
  assert.equal(await here({ page, view: "chat", project: "mine", active: true }), 204);
  assert.equal(await here({ page, view: "home", project: null, active: false, more: 1 }), 204);
  assert.equal(await here({ page, view: "thread", project: "mine", active: true, asks: ["mine q1"], open: "h7" }), 204);
  assert.deepEqual(seen, [[id, { page, view: "chat", project: "mine", active: true, asks: [], open: null }], [id, { page, view: "home", project: null, active: false, asks: [], open: null }], [id, { page, view: "thread", project: "mine", active: true, asks: ["mine q1"], open: "h7" }]]);
  for (const bad of [{}, { page, view: "thread", project: "mine", active: true, open: 7 }, { page, view: "thread", project: "mine", active: true, open: "x".repeat(101) }, { page, view: "chat", project: null, active: true, asks: "mine q1" }, { page, view: "chat", project: null, active: true, asks: [1] }, { page, view: "chat", project: null, active: true, asks: ["x".repeat(300)] }, { page, view: 1, project: null, active: true }, { page, view: "chat", project: {}, active: true }, { page, view: "chat", project: null, active: "yes" }, { page: "x".repeat(70), view: "chat", project: null, active: true }, { page, view: "x".repeat(50), project: null, active: true }]) assert.equal(await here(bad), 400);
  assert.equal(await here({ page, view: "chat", project: "mine", active: true }, {} as any), 401);
  assert.deepEqual((await ask("phone", "/api/alerts", { headers: theirs })).json, { open: [`${id} topic`] });
  assert.equal((await ask("phone", "/api/alerts")).status, 401);
});

test("what this page tells T3 it has seen is known as its own", async (t) => {
  const { app, ask, phone } = await setup(t), theirs = await phone(), own: unknown[] = [], at = "2026-12-25T10:00:00.000Z";
  app.alerts.visited = (...args: unknown[]) => { own.push(args); };
  assert.equal((await ask("phone", "/api/projects/mine/seen", { method: "POST", headers: theirs, body: { at } })).status, 204);
  assert.deepEqual(own, [["mine", at]]);
});
