import { after, test } from "node:test";
import { names } from "../src/copy.ts";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Device, SignedOut } from "../src/device.ts";
import { FakeT3 } from "./fake-signin.ts";
import { temp } from "./temp.ts";

const HOUR = 3600_000;

const servers: FakeT3[] = [];
async function start() {
  const t3 = new FakeT3();
  servers.push(t3);
  await new Promise<void>((resolve) => t3.server.listen(0, "127.0.0.1", resolve));
  t3.url = `http://127.0.0.1:${(t3.server.address() as { port: number }).port}`;
  return { t3, dir: join(temp(), "data") };
}
async function paired() {
  const { t3, dir } = await start();
  await Device.pair("SECRET-CODE", t3.url, dir);
  t3.requests.length = 0;
  return { t3, dir, load: (now = Date.now) => Device.load(t3.url, dir, now)! };
}
after(() => { for (const { server } of servers) { server.closeAllConnections(); server.close(); } });

test("pairing asks for the two permissions and keeps the key in a file only this user can read", async () => {
  const { t3, dir } = await start();
  assert.equal(Device.load(t3.url, dir), null);
  await Device.pair("SECRET-CODE", t3.url, dir);
  assert.equal(t3.requests[0].body.get("scope"), "orchestration:read orchestration:operate");
  assert.equal(t3.requests[0].body.get("client_label"), names().inT3);
  assert.deepEqual(readdirSync(dir), ["t3-device.json"]);
  assert.equal((statSync(join(dir, "t3-device.json")).mode & 0o777).toString(8), "600");
  assert.equal((statSync(dir).mode & 0o777).toString(8), "700");
});

test("saving again over a file with loose permissions tightens it", async () => {
  const { t3, dir } = await paired();
  chmodSync(join(dir, "t3-device.json"), 0o644);
  t3.key = "";
  await Device.pair("SECRET-CODE", t3.url, dir);
  assert.equal((statSync(join(dir, "t3-device.json")).mode & 0o777).toString(8), "600");
});

test("a request carries a proof T3 accepts, each one once", async () => {
  const { t3, load } = await paired();
  const device = load();
  for (const path of ["/api/x?cursor=a%20b", "/api/x?cursor=a%20b"]) assert.deepEqual(await (await device.fetch(path)).json(), { path });
  assert.equal(t3.renewals(), 0);
});

test("the socket address has a one-use ticket with its own proof, and not the token", async () => {
  const { t3, load } = await paired();
  const url = new URL(await load().socketUrl());
  assert.equal(`${url.protocol}//${url.host}${url.pathname}`, `${t3.url.replace("http", "ws")}/ws`);
  assert.equal(url.searchParams.get("wsTicket"), "SECRET-TICKET");
  assert.equal(url.searchParams.get("orchestrationProtocol"), "2");
  assert.equal(t3.check(url.searchParams.get("dpop")!, "GET", `${t3.url}/ws`, "SECRET-TICKET"), null);
  assert.equal(url.href.includes("SECRET-TOKEN"), false);
});

test("the token renews 5 minutes before its end, not earlier", async () => {
  const { t3, load } = await paired();
  await load(() => Date.now() + HOUR - 6 * 60_000).fresh();
  assert.equal(t3.renewals(), 0);
  await load(() => Date.now() + HOUR - 4 * 60_000).fresh();
  assert.equal(t3.renewals(), 1);
});

test("an expired token still renews after a restart, and the new one is saved", async () => {
  const { t3, dir, load } = await paired();
  await load(() => Date.now() + 5 * HOUR).fresh();
  assert.equal(t3.renewals(), 1);
  assert.ok(readFileSync(join(dir, "t3-device.json"), "utf8").includes(t3.token));
  assert.equal((await load().fetch("/api/x")).status, 200);
});

test("two callers at once cause one renewal", async () => {
  const { t3, load } = await paired();
  const device = load(() => Date.now() + 5 * HOUR);
  await Promise.all([device.fetch("/api/a"), device.fetch("/api/b"), device.socketUrl()]);
  assert.equal(t3.renewals(), 1);
});

test("a revoked sign-in gives SignedOut, also while the token still looks valid", async () => {
  const { t3, load } = await paired();
  t3.revoked = true;
  await assert.rejects(() => load(() => Date.now() + 5 * HOUR).fresh(), SignedOut);
  await assert.rejects(() => load().fetch("/api/x"), SignedOut);
  await assert.rejects(() => load().socketUrl(), SignedOut);
});

test("a problem with T3, the network or the clock doesn't count as signed out", async () => {
  const { t3, load } = await paired();
  const late = () => load(() => Date.now() + 5 * HOUR);
  const other = (error: unknown) => error instanceof Error && !(error instanceof SignedOut);
  t3.next = { status: 500, body: {} };
  await assert.rejects(() => late().fresh(), other);
  t3.next = { status: 401, body: { reason: "invalid_credential", dpopFailureReason: "time_window" } };
  await assert.rejects(() => late().fresh(), other);
  t3.server.closeAllConnections();
  await new Promise((resolve) => t3.server.close(resolve));
  await assert.rejects(() => late().fresh(), other);
  await assert.rejects(() => load().fetch("/api/x"), other);
});

test("no error contains the code, a token, a ticket or the key", async () => {
  const { t3, dir, load } = await paired();
  const { d } = JSON.parse(readFileSync(join(dir, "t3-device.json"), "utf8")).key;
  const errors: unknown[] = [];
  const attempt = (action: () => Promise<unknown>) => action().catch((error) => errors.push(error));
  t3.next = { status: 500, body: { message: t3.token } };
  await attempt(() => load(() => Date.now() + 5 * HOUR).fresh());
  t3.revoked = true;
  await attempt(() => load().socketUrl());
  await attempt(() => Device.pair("SECRET-CODE-2", t3.url, join(dir, "x")));
  t3.server.closeAllConnections();
  await new Promise((resolve) => t3.server.close(resolve));
  await attempt(() => load().fetch("/api/x"));
  await attempt(() => Device.pair("SECRET-CODE-3", t3.url, join(dir, "x")));
  assert.equal(errors.length, 5);
  const { inspect } = await import("node:util");
  const text = errors.map((error) => inspect(error, { depth: 9, showHidden: true })).join() + inspect(load(), { depth: 9 });
  assert.doesNotMatch(text, /SECRET/);
  assert.equal(text.includes(d), false);
});
