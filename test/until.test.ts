// Waiting for something that many steps lead to: how long it takes says nothing, and standing still does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { after, pause, untilSteps } from "./until.ts";

test("what takes far longer than the limit is waited for as long as something moves, and given up soon after nothing does", async () => {
  let steps = 0;
  const from = performance.now(), took = () => performance.now() - from, moves = setInterval(() => steps++, 20);
  await untilSteps("ten times the limit", () => took() > 3000, () => steps, 300);
  clearInterval(moves);
  const still = performance.now();
  await assert.rejects(untilSteps("the goal", () => false, () => steps, 300), /^Error: Nothing has moved for 0\.3 s: the goal$/);
  assert.ok(performance.now() - still < 3000);
  await assert.rejects(untilSteps("the goal", () => pause(1), () => { throw new Error("can't be read"); }, 300), /can't be read/);
});

test("a time that a program has passes only while it goes on, so one that stood still isn't late", async () => {
  let late = false, news = false;
  const from = performance.now();
  after(300, () => { late = true; });
  setTimeout(() => setImmediate(() => { news = true; }), 100); // it comes in time, only a step after a timer
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  while (!news) await pause(1);
  assert.equal(late, false);
  while (!late) await pause(1);
  assert.ok(performance.now() - from < 3000, "and it does pass");
  const stop = after(60, () => assert.fail("it was stopped"));
  stop();
  await pause(200);
});
