// Sending an alert through a browser's push service. No test sends to a real one.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createPublicKey, verify } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { CONTACT, Push, allowed, encrypt } from "../src/push.ts";
import { Store } from "../src/store.ts";
import { browser } from "./stand-push.ts";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 11, 24, 10);
const FCM = "https://fcm.googleapis.com/fcm/send/SECRET-ADDRESS", APPLE = "https://web.push.apple.com/SECRET-ADDRESS";
const text = (value: string) => Buffer.from(value, "base64url");

type Answer = { status: number } | "silent" | "broken";
function setup(t: TestContext, { answers = [] as Answer[], patience = 10_000, dir = temp(t) } = {}) {
  const store = new Store(join(dir, "data")), time = { now: START }, sent: { url: string; init: any }[] = [];
  const post = async (url: any, init: any) => {
    sent.push({ url: String(url), init });
    const answer = answers.shift() ?? { status: 201 };
    if (answer === "broken") throw new Error(`could not reach ${url}`);
    if (answer === "silent") return new Promise<Response>((_, reject) => { const open = setInterval(() => {}, 1000); init.signal.addEventListener("abort", () => { clearInterval(open); reject(new Error("aborted")); }); });
    return new Response(answer.status === 204 ? null : "{}", { status: answer.status });
  };
  const push = new Push({ store, post: post as typeof fetch, now: () => time.now, patience });
  t.after(() => store.close());
  const phone = (name = "phone", endpoint = FCM) => {
    const device = store.devices.add(name, "phone", "iPhone", time.now), their = browser();
    assert.equal(push.subscribe(device.id, { endpoint, keys: their.keys }, "https://my-mac.example.ts.net:8444"), true);
    return { id: device.id, ...their };
  };
  return { dir, store, time, sent, push, phone };
}
const ALERT = { topic: "one q1", title: "Juniper", body: "When should reminders go out?", open: "#open=one.q1" };

test("the example of RFC 8291 gives its exact bytes", () => {
  const key = createECDH("prime256v1");
  key.setPrivateKey(text("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  const to = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  assert.equal(encrypt("When I grow up, I want to be a watermelon", to, { salt: text("DGv6ra1nlYgDCS1FRnbzlw"), key }).toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("the browser can read it, and it has the form that iOS shows by itself", async (t) => {
  const { push, phone, sent } = setup(t), one = phone();
  assert.equal(await push.send(one.id, ALERT), "sent");
  const { url, init } = sent[0];
  assert.equal(url, FCM);
  assert.deepEqual([init.method, init.redirect, init.headers["content-encoding"], init.headers.urgency, init.headers.ttl], ["POST", "manual", "aes128gcm", "high", String(12 * 3600)]);
  assert.match(init.headers.topic, /^[\w-]{1,32}$/);
  const read = one.read(Buffer.from(init.body));
  assert.deepEqual([read.web_push, read.notification.title, read.notification.body, read.notification.navigate], [8030, "Juniper", ALERT.body, "https://my-mac.example.ts.net:8444/#open=one.q1"]);
  await push.send(one.id, ALERT);
  await push.send(one.id, { ...ALERT, topic: "one q2" });
  assert.equal(sent[1].init.headers.topic, init.headers.topic, "a repeat takes the place of the first");
  assert.notEqual(sent[2].init.headers.topic, init.headers.topic);
  assert.equal(read.notification.tag, init.headers.topic);
});

test("the token has the service's address, an end within 24 hours and the app's contact", async (t) => {
  const { push, phone, sent, time } = setup(t), one = phone("one", APPLE);
  await push.send(one.id, ALERT);
  const [, token, key] = /^vapid t=([^,]+), k=([\w-]+)$/.exec(sent[0].init.headers.authorization)!, [head, claims, signature] = token.split(".");
  assert.equal(key, push.publicKey());
  assert.deepEqual(JSON.parse(text(head).toString()), { typ: "JWT", alg: "ES256" });
  const { aud, exp, sub } = JSON.parse(text(claims).toString());
  assert.deepEqual([aud, sub], ["https://web.push.apple.com", CONTACT]);
  assert.ok(exp * 1000 > time.now + HOUR && exp * 1000 <= time.now + DAY);
  const point = text(key), publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
  assert.equal(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, text(signature)), true);
  // Apple asks for no more than one an hour.
  time.now += 11 * HOUR;
  await push.send(one.id, ALERT);
  assert.equal(sent[1].init.headers.authorization, sent[0].init.headers.authorization);
  time.now += 2 * HOUR;
  await push.send(one.id, ALERT);
  assert.notEqual(sent[2].init.headers.authorization, sent[0].init.headers.authorization);
});

test("the app's key stays the same after a restart, so the devices needn't turn alerts on again", (t) => {
  const { push, dir, store } = setup(t), key = push.publicKey();
  assert.equal(text(key).length, 65);
  const again = new Store(join(dir, "data"));
  t.after(() => again.close());
  assert.equal(new Push({ store: again, post: fetch }).publicKey(), key);
  void store;
});

test("only the push services of the browsers are ever called", (t) => {
  for (const good of [FCM, APPLE, "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.equal(allowed(good), true, good);
  for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://me@fcm.googleapis.com/x", "https://me:pw@fcm.googleapis.com/x", "https://push.apple.com.example.com/x",
    "https://example.com/#.push.apple.com", "https://example.com\\@fcm.googleapis.com", "https://example.com/?x=.push.apple.com", "https://evilpush.apple.com/x", "https://xfcm.googleapis.com/x", "https://127.0.0.1:3773/",
    "https://localhost/", "https://[::1]/", "file:///etc/passwd", "javascript:1", "", "fcm.googleapis.com", `https://fcm.googleapis.com/${"x".repeat(3000)}`, "https://notify.windows.com.evil.test/", "https://fcm.googleapis.com./x"]) assert.equal(allowed(bad), false, bad);
  const { push, store } = setup(t), device = store.devices.add("one", "phone", "iPhone", START), good = browser().keys;
  for (const given of [null, "x", {}, { endpoint: FCM }, { endpoint: "https://127.0.0.1/", keys: good }, { endpoint: FCM, keys: { ...good, auth: "short" } }, { endpoint: FCM, keys: { ...good, p256dh: "x" } },
    { endpoint: FCM, keys: { ...good, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") } }, { endpoint: [FCM], keys: good }]) assert.equal(push.subscribe(device.id, given, "https://x"), false, JSON.stringify(given));
  assert.equal(push.has(device.id), false);
});

test("a redirect isn't followed", async (t) => {
  let reached = 0;
  const server = createServer((req, res) => { reached++; res.writeHead(307, { location: "/elsewhere" }).end(); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { store, phone } = setup(t), one = phone();
  // The real fetch, led to a server of this test.
  const push = new Push({ store, post: (_, init) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, init) });
  assert.equal(await push.send(one.id, ALERT), "later");
  assert.equal(reached, 1);
});

test("404 and 410 end it, and the same phone added again gets one alert, not two", async (t) => {
  for (const status of [404, 410]) {
    const { push, phone, sent } = setup(t, { answers: [{ status }] }), one = phone();
    assert.equal(await push.send(one.id, ALERT), "gone");
    assert.equal(push.has(one.id), false);
    assert.equal(await push.send(one.id, ALERT), "gone");
    assert.equal(sent.length, 1, "nothing more goes there");
  }
  const { push, phone, sent } = setup(t), before = phone("before"), after = phone("after");
  assert.deepEqual([push.has(before.id), push.has(after.id)], [false, true], "the push address moved along");
  await Promise.all([before, after].map(({ id }) => push.send(id, ALERT)));
  assert.equal(sent.length, 1);
});

test("busy, broken and silent services mean later", { timeout: LIMIT }, async (t) => {
  const { push, phone, sent } = setup(t, { answers: [{ status: 429 }, { status: 500 }, { status: 503 }, "broken", "silent"], patience: 50 }), one = phone();
  for (let i = 0; i < 5; i++) assert.equal(await push.send(one.id, ALERT), "later", String(i));
  assert.equal(await push.send(one.id, ALERT), "sent");
  assert.equal(sent.length, 6);
});

test("whether a device really gets alerts", async (t) => {
  const answers: Answer[] = [], { push, phone, store, time } = setup(t, { answers }), one = phone();
  assert.equal(push.reaches(one.id), false, "nothing has arrived yet");
  await push.send(one.id, ALERT);
  assert.equal(push.reaches(one.id), true);
  answers.push("broken", "broken");
  await push.send(one.id, ALERT);
  await push.send(one.id, ALERT);
  assert.equal(push.reaches(one.id), true, "two can be bad luck");
  answers.push("broken");
  await push.send(one.id, ALERT);
  assert.equal(push.reaches(one.id), false);
  await push.send(one.id, ALERT);
  assert.equal(push.reaches(one.id), true, "one that arrives brings it back");
  answers.push({ status: 403 });
  assert.equal(await push.send(one.id, ALERT), "later");
  assert.equal(push.reaches(one.id), false, "refused is refused, there's no need to wait for three");
  await push.send(one.id, ALERT);
  time.now += 13 * DAY;
  assert.equal(push.reaches(one.id), true);
  time.now += 2 * DAY;
  assert.equal(push.reaches(one.id), false, "nobody has used that phone for 14 days");
  store.devices.use("phone", "phone", "iPhone", time.now);
  assert.equal(push.reaches(one.id), true);
  store.devices.out(one.id);
  assert.deepEqual([push.reaches(one.id), push.has(one.id)], [false, false]);
  assert.equal(push.reaches("nobody"), false);
});

test("a long text is cut to fit, and never inside a letter", async (t) => {
  const { push, phone, sent } = setup(t), one = phone();
  await push.send(one.id, { ...ALERT, title: "P".repeat(40), body: "Größe 👩‍👩‍👧 ".repeat(500) });
  const body = Buffer.from(sent[0].init.body), { notification } = one.read(body);
  assert.ok(body.length <= 3000 + 150);
  assert.ok(notification.body.endsWith("…") && !notification.body.includes("\ufffd"));
  assert.equal(notification.body.isWellFormed(), true);
});

test("no error or log line holds the push address or the text", async (t) => {
  const { push, phone } = setup(t, { answers: ["broken", { status: 403 }, { status: 410 }] }), one = phone(), said: string[] = [];
  for (const name of ["log", "error", "warn", "info"] as const) t.mock.method(console, name, (...all: unknown[]) => { said.push(all.map(String).join(" ")); });
  for (let i = 0; i < 3; i++) await push.send(one.id, ALERT);
  assert.deepEqual(said, []);
});
