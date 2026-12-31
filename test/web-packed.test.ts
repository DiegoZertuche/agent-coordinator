// The live data on its way to a phone is packed, line by line.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { request, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { constants, createGunzip, inflateRawSync } from "node:zlib";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import type { Address } from "../src/web.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until } from "./until.ts";

const PHONE: Address = { host: "my-mac.example.ts.net:8444", origin: "https://my-mac.example.ts.net:8444" };

async function setup(t: TestContext) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data")), thread = new Thread();
  for (let i = 0; i < 60; i++) thread.ask(`How is part ${i} going?`).says(`Part ${i} works now. I tried it on a new and an old phone.`).end();
  store.addProject(standin.add("mine", thread));
  const app = parts({
    store, connect: standin.connect, port: 0, phone: { port: 0, address: () => PHONE }, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord",
    delay: () => new Promise((resolve) => setTimeout(resolve, 5)), tendEvery: 5, every: 5, noteWait: 3_600_000, beat: 3_600_000,
  }), { web, link } = app, mac = await web.listen();
  assert.equal(await web.openPhone(), true);
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  await until("connected", () => link.status === "connected");
  const doors = { mac: { port: Number(new URL(mac).port), host: new URL(mac).host, body: () => ({ code: new URL(web.signInLink()).hash.slice(1) }) }, phone: { port: web.phonePort!, host: PHONE.host, body: () => ({ digits: web.phoneCode()!.digits }) } };
  const ask = (door: "mac" | "phone", path: string, headers: object, body?: object) => new Promise<IncomingMessage>((resolve, reject) => {
    const { port, host } = doors[door], req = request({ host: "127.0.0.1", port, path, method: body ? "POST" : "GET", headers: { host, ...headers } }, resolve).on("error", reject);
    req.end(body && JSON.stringify(body));
    t.after(() => req.destroy());
  });
  return {
    store,
    async live(door: "mac" | "phone", headers: object) {
      let text = "";
      for await (const part of await ask(door, "/api/signin", {}, doors[door].body())) text += part;
      const answer = await ask(door, "/api/live", { "x-page-token": JSON.parse(text).token, ...headers });
      assert.equal(answer.statusCode, 200);
      return answer.on("error", () => {});
    },
  };
}

test("a phone gets each line at once, whole and packed by itself", async (t) => {
  const { store, live } = await setup(t), answer = await live("phone", { "accept-encoding": "gzip, deflate, br" }), packed: Buffer[] = [], size = () => packed.reduce((sum, part) => sum + part.length, 0);
  assert.equal(answer.headers["content-encoding"], "gzip");
  const open = createGunzip();
  let text = "";
  open.on("data", (part) => { text += part; });
  answer.on("data", (part) => { packed.push(part); open.write(part); });
  const lines = () => text.split("\n").slice(0, -1);
  /** What has come ends where a line was packed. The last bytes of that can come after the line itself can be read. */
  const whole = () => Buffer.concat(packed).subarray(-4).equals(Buffer.from([0, 0, 0xff, 0xff]));
  await until("the first line is there, with the answer still going on", () => lines().length > 0 && whole());
  const before = size(), first = lines();
  assert.equal(JSON.parse(first[0]).projects[0].id, "mine");
  assert.ok(before < first.join().length / 4, `${before} of ${first.join().length}`);
  const title = "Part 7 works now. I tried it on a new and an old phone.", more = () => lines().slice(first.length);
  store.board.addTask("mine", { title });
  await until("the next one is too", () => more().some((line) => JSON.parse(line).projects?.[0]?.tasks[0]?.title === title) && whole());
  // It can be read without the one before, so it was packed without a look at that.
  const alone = inflateRawSync(Buffer.concat(packed).subarray(before), { finishFlush: constants.Z_SYNC_FLUSH }).toString();
  assert.equal(alone, more().map((line) => `${line}\n`).join(""));
});

test("without a word from the phone that it can unpack, and on the Mac itself, it goes as it is", async (t) => {
  const { live } = await setup(t);
  for (const [door, headers] of [["phone", {}], ["mac", { "accept-encoding": "gzip" }]] as const) {
    const answer = await live(door, headers);
    let text = "";
    answer.on("data", (part) => { text += part; });
    assert.equal(answer.headers["content-encoding"], undefined);
    await until("the first line is there", () => text.includes("\n"));
    assert.equal(JSON.parse(text.split("\n")[0]).projects[0].id, "mine");
  }
});
