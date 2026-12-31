// A tap can reach the app twice, and the second time long after the first: a connection that seemed dead can still bring what was sent on it.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until } from "./until.ts";

async function setup(t: TestContext) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", new Thread().ask("Ready?").says("Yes.").end()));
  const app = parts({
    store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", hold: 3_600_000,
    delay: () => new Promise((resolve) => setTimeout(resolve, 5)), tendEvery: 5, every: 5, noteWait: 3_600_000,
  }), { web, link } = app, base = await web.listen();
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  await until("connected", () => link.status === "connected");
  const { token } = await (await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(web.signInLink()).hash.slice(1) }) })).json();
  return { board: store.board, post: async (what: string, body: object, page = "page-one-1") => (await fetch(`${base}/api/projects/mine/${what}`, { method: "POST", headers: { "x-page-token": token, "x-page": page }, body: JSON.stringify(body) })).status };
}

test("the same tap that comes again gets the same answer and does nothing, also after Undo", async (t) => {
  const { board, post } = await setup(t), { id } = board.ask("mine", board.addTask("mine", { title: "Paint" }).id, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
  const held = () => board.answers("mine").filter(({ state }) => state === "held"), tap = { card: `q${id}`, pick: 0, once: "first-tap" };
  assert.deepEqual(await Promise.all([post("answer", tap), post("answer", tap)]), [204, 204]);
  assert.equal(held().length, 1);
  const undo = { id: held()[0].id, once: "the-undo" };
  assert.equal(await post("undo", undo), 204);
  assert.equal(await post("answer", tap), 204);
  assert.equal(held().length, 0, "a late one doesn't take back the Undo");
  assert.equal(await post("undo", undo), 204, "it did what was asked, so it doesn't say that it's too late");
  // The user's next tap is another one.
  assert.equal(await post("answer", { ...tap, pick: 1, once: "second-tap" }), 204);
  assert.deepEqual(held().map(({ label }) => label), ["No"]);
  assert.equal(await post("answer", tap), 204);
  assert.deepEqual(held().map(({ label }) => label), ["No"]);
});

test("one that failed says so again", async (t) => {
  const { board, post } = await setup(t), { id } = board.ask("mine", board.addTask("mine", { title: "Paint" }).id, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
  board.close("mine", id);
  for (const _ of [1, 2]) assert.equal(await post("answer", { card: `q${id}`, pick: 0, once: "first-tap" }), 410);
});

test("a tap that comes after a later one of the same page on the same card does nothing", async (t) => {
  const { board, post } = await setup(t), ask = () => `q${board.ask("mine", board.addTask("mine", { title: "Paint" }).id, { text: "Blue?", why: "x", answers: ["Yes", "No"] }).id}`, card = ask(), other = ask();
  const held = () => board.answers("mine").filter(({ state }) => state === "held");
  // The first tap got lost on the way. The user tapped again, and then took it back.
  const lost = { card, pick: 0, once: "first-tap", about: card, nth: 1 };
  assert.equal(await post("answer", { card, pick: 0, once: "second-tap", about: card, nth: 2 }), 204);
  assert.equal(await post("undo", { id: held()[0].id, once: "the-undo", about: card, nth: 3 }), 204);
  assert.equal(await post("answer", lost), 410);
  assert.equal(held().length, 0, "it doesn't take back the Undo");
  // Another card and another window have an order of their own.
  assert.equal(await post("answer", { card: other, pick: 0, once: "other-card", about: other, nth: 1 }), 204);
  assert.equal(await post("answer", { card, pick: 1, once: "other-page", about: card, nth: 1 }, "page-two-2"), 204);
  assert.deepEqual(held().map(({ label }) => label).sort(), ["No", "Yes"]);
});
