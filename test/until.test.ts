// Waiting for something that many steps lead to: how long it takes says nothing, and standing still does.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { after, pause, untilSteps } from "./until.ts";

/** From now on a pause takes no time, and the clock goes by just what was waited. Gives the time. */
function clock(t: TestContext) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setTimeout", ((then: () => void, ms = 0) => setImmediate(() => { now += ms; then(); })) as unknown as typeof setTimeout);
  return () => now;
}

test("what takes far longer than the limit is waited for as long as something moves, and given up soon after nothing does", async (t) => {
  const now = clock(t), steps = () => Math.min(now(), 3_100);
  await untilSteps("ten times the limit", () => now() > 3_000, steps, 300);
  assert.ok(now() < 3_500);
  const still = now();
  await assert.rejects(untilSteps("the goal", () => false, steps, 300), /^Error: Nothing has moved for 0\.3 s: the goal$/);
  assert.ok(now() - still >= 300 && now() - still < 600, `${now() - still}`);
  await assert.rejects(untilSteps("the goal", () => pause(1), () => { throw new Error("can't be read"); }, 300), /can't be read/);
});

test("a time that a program has passes only while it goes on, so one that stood still isn't late", async (t) => {
  let late = false, news = false;
  after(300, () => { late = true; });
  setTimeout(() => setImmediate(() => { news = true; }), 100); // it comes in time, only a step after a timer
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  while (!news) await pause(1);
  assert.equal(late, false);
  while (!late) await pause(1);
  const stop = after(60, () => assert.fail("it was stopped"));
  stop();
  await pause(200);
  const now = clock(t);
  let over = false;
  after(300, () => { over = true; });
  while (!over) await new Promise(setImmediate);
  assert.equal(now(), 300, "and it does pass");
});

test("no `timeout` in the tests is shorter than a minute, because a slow computer can take longer", () => {
  const dirs = [import.meta.dirname, join(import.meta.dirname, "../team/test")], files = dirs.flatMap((dir) => readdirSync(dir).filter((name) => /\.(ts|mjs)$/.test(name)).map((name) => join(dir, name)));
  const short = (text: string) => [...text.matchAll(/\btimeout(?:: |\()([\d_]+)(?![\d_]| \*)/g)].filter(([, ms]) => Number(ms.replaceAll("_", "")) < 60_000).map(([found]) => found);
  assert.deepEqual(short("{ timeout: 5_000 }, AbortSignal.timeout(300), { timeout: 60_000 }, { timeout: 5 * LIMIT }"), ["timeout: 5_000", "timeout(300"]);
  assert.deepEqual(files.filter((file) => file !== import.meta.filename).flatMap((file) => short(readFileSync(file, "utf8")).map((found) => `${basename(file)}: ${found}`)), []);
});
