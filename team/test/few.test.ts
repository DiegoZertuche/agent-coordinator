import { test } from "node:test";
import assert from "node:assert/strict";
import { AT_ONCE, few } from "./few.ts";

test("a few are at work at once, the next one begins when one is done, and the answers keep their order", async () => {
  const ends: (() => void)[] = [], begun: number[] = [], all = Array.from({ length: AT_ONCE * 2 + 1 }, (_, n) => n), turn = () => new Promise((r) => setImmediate(r));
  const answers = few(all, async (n) => { begun.push(n); await new Promise<void>((r) => { ends[n] = r; }); return `the ${n}th`; });
  await turn(); assert.deepEqual(begun, all.slice(0, AT_ONCE)); ends[1](); await turn(); assert.deepEqual(begun, all.slice(0, AT_ONCE + 1)); await turn(); assert.equal(begun.length, AT_ONCE + 1);
  for (let n = 0; n < all.length; n++) { if (n !== 1) ends[n](); await turn(); }
  assert.deepEqual(await answers, all.map((n) => `the ${n}th`)); assert.deepEqual(await few([], async () => assert.fail("there is none")), []);
});
test("one that fails is the failure of all", async () => {
  await assert.rejects(few([1, 2, 3], async (n) => { if (n === 2) throw new Error("the second"); }), /the second/);
});
