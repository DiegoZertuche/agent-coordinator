import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { nameOf } from "../src/devices.ts";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

const DAY = 24 * 3600_000, NOW = 1_800_000_000_000;
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const open = () => { const dir = join(temp(), "data"); return { dir, store: new Store(dir) }; };

test("used on day 29 a sign-in lasts to day 59, and unused it ends on day 30", () => {
  const { store } = open(), { devices } = store;
  devices.add("used", "phone", PHONE, NOW);
  devices.add("unused", "phone", PHONE, NOW);
  assert.ok(devices.use("used", "phone", PHONE, NOW + 29 * DAY));
  assert.equal(devices.use("unused", "phone", PHONE, NOW + 30 * DAY), null);
  assert.ok(devices.use("used", "phone", PHONE, NOW + 59 * DAY - 1));
  assert.equal(devices.use("used", "phone", PHONE, NOW + 89 * DAY), null);
  store.close();
});

test("a token of one door is nothing at the other", () => {
  const { store } = open(), { devices } = store;
  devices.add("mac", "mac", CHROME, NOW);
  devices.add("phone", "phone", PHONE, NOW);
  assert.equal(devices.use("mac", "phone", PHONE, NOW), null);
  assert.equal(devices.use("phone", "mac", CHROME, NOW), null);
  assert.equal(devices.use("nobody", "mac", CHROME, NOW), null);
  store.close();
});

test("one that ran out isn't in the list, and its row goes with it", () => {
  const { store, dir } = open(), { devices } = store;
  devices.add("a", "phone", PHONE, NOW);
  assert.deepEqual(devices.list(NOW).map(({ door, name, addedAt, usedAt }) => [door, name, addedAt, usedAt]), [["phone", "iPhone", NOW, NOW]]);
  assert.deepEqual(devices.list(NOW + 30 * DAY), []);
  devices.tidy(NOW + 30 * DAY);
  const db = new DatabaseSync(join(dir, "coordinator.db"));
  assert.deepEqual([db.prepare("SELECT count(*) AS n FROM devices").get()!.n, db.prepare("SELECT count(*) AS n FROM signins").get()!.n], [0, 0]);
  db.close();
  store.close();
});

test("signing one out ends only that one, and says so", () => {
  const { store } = open(), { devices } = store, out: string[] = [];
  devices.on("out", (id) => out.push(id));
  const one = devices.add("one", "phone", PHONE, NOW), two = devices.add("two", "mac", CHROME, NOW);
  devices.out(one.id);
  devices.out("nothing");
  assert.equal(devices.use("one", "phone", PHONE, NOW), null);
  assert.equal(store.isSignedIn("one", NOW), false, "the code of stage 3 would refuse it too");
  assert.equal(devices.use("two", "mac", CHROME, NOW)?.id, two.id);
  devices.outAll();
  assert.deepEqual(out, [one.id, two.id]);
  assert.deepEqual(devices.list(NOW), []);
  store.close();
});

test("a sign-in of stage 3 still works on the Mac, and gets its row with the first use", () => {
  const { store } = open(), { devices } = store;
  store.addSignIn("old", NOW + 5 * DAY);
  assert.equal(devices.use("old", "phone", PHONE, NOW), null);
  assert.equal(devices.use("old", "mac", CHROME, NOW)?.name, "Mac, Chrome");
  assert.ok(devices.use("old", "mac", CHROME, NOW + 6 * DAY), "it's renewed like any other");
  assert.equal(devices.list(NOW + 6 * DAY).length, 1);
  store.close();
});

test("signing out all ends sign-ins of stage 3 that weren't used since", () => {
  const { store } = open();
  store.addSignIn("old", NOW + 5 * DAY);
  store.devices.outAll();
  assert.equal(store.devices.use("old", "mac", CHROME, NOW), null);
  store.close();
});

test("the time of use is written at most once a minute", () => {
  const { store } = open(), { devices } = store;
  devices.add("a", "mac", CHROME, NOW);
  const used = (at: number) => { devices.use("a", "mac", CHROME, at); return devices.list(at)[0].usedAt; };
  assert.equal(used(NOW + 59_000), NOW);
  assert.equal(used(NOW + 60_000), NOW + 60_000);
  store.close();
});

test("a new sign-in from a page that was in keeps its device", () => {
  const { store } = open(), { devices } = store, first = devices.add("a", "phone", PHONE, NOW);
  const again = devices.add("b", "phone", PHONE, NOW + DAY, "a");
  assert.equal(again.id, first.id);
  assert.equal(devices.use("a", "phone", PHONE, NOW + DAY), null);
  assert.equal(devices.list(NOW + DAY).length, 1);
  assert.notEqual(devices.add("c", "mac", CHROME, NOW + DAY, "b").id, first.id, "but not at the other door");
  store.close();
});

test("names that say which device it is", () => {
  for (const [agent, name] of [
    [PHONE, "iPhone"], [CHROME, "Mac, Chrome"],
    ["Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", "iPad"],
    ["Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36", "Android phone"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", "Mac, Safari"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0", "Mac, Firefox"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0", "Mac, Edge"],
    ["<b>curl</b>", "Browser"], ["", "Browser"],
  ]) assert.equal(nameOf(agent), name, agent);
});

test("a setting is kept, changed and taken away", () => {
  const { store, dir } = open();
  assert.equal(store.setting("httpsPort"), null);
  store.set("httpsPort", "8444");
  store.set("httpsPort", "8445");
  const again = new Store(dir);
  assert.equal(again.setting("httpsPort"), "8445");
  again.set("httpsPort", null);
  assert.equal(store.setting("httpsPort"), null);
  again.close();
  store.close();
});
