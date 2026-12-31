// Several slow runs share Docker: each takes only the places that are free, and waits if there's none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { places } from "./places.ts";

/** Docker as far as this needs it: a name is there once, `rm` takes an ID. `slow` are the process IDs of slow runs that are at work. */
function stand(all = 3, slow = new Set<number>()) {
  const there = new Map<string, { id: string; run: number }>(), said: string[] = [];
  let made = 0, waits = 0, broken = false, whenAsked = () => {};
  const docker = (...args: string[]) => {
    if (args[0] === "ps") {
      const one = there.get(/^name=\^\/(.+)\$$/.exec(args[args.indexOf("--filter") + 1])![1]), line = one && one.run > 0 ? `${one.id} ${one.run}` : "";
      whenAsked();
      return line;
    }
    if (args[0] === "rm") { for (const [name, one] of there) if (one.id === args.at(-1)) there.delete(name); return ""; }
    const name = args[args.indexOf("--name") + 1];
    if (broken || there.has(name)) throw new Error(broken ? "Docker is off" : `Conflict. The container name "/${name}" is already in use by container "x".`);
    there.set(name, { id: `id-${++made}`, run: Number(/^coordinator-run=(\d+)$/.exec(args[args.indexOf("--label") + 1])![1]) });
    return "";
  };
  const take = (pid: number, wanted: number, meanwhile = (_: number) => {}) => {
    slow.add(pid);
    const mine: string[] = [];
    return places({ docker, all, wanted, name: "slow", more: (place) => [`--cpuset-cpus=${place}`, "image"], got: (name) => mine.push(name), pid, runs: (pid) => slow.has(Number(pid)), say: (text) => said.push(text), wait: async () => { meanwhile(++waits); } }).then(() => mine);
  };
  return { there, said, slow, take, docker, set broken(on: boolean) { broken = on; }, set whenAsked(then: () => void) { whenAsked = then; }, has: () => [...there].map(([name, { run }]) => `${name} ${run}`).sort() };
}

test("a slow run takes only what others have left, and no more than it needs", async () => {
  const all = stand();
  assert.deepEqual(await all.take(1, 1), ["slow-0"]);
  assert.deepEqual(await all.take(2, 16), ["slow-1", "slow-2"]);
  assert.deepEqual([all.has(), all.said], [["slow-0 1", "slow-1 2", "slow-2 2"], []]);
});

test("without a free place it waits, says so once, and goes on when one is free", async () => {
  const all = stand(2);
  await all.take(1, 2);
  assert.deepEqual(await all.take(2, 2, (waits) => { if (waits === 3) all.there.delete("slow-1"); }), ["slow-1"]);
  assert.equal(all.said.length, 1);
  assert.match(all.said[0], /process 1\b.*waits/);
});

test("what a run left that has ended doesn't count and is cleared, and nothing else is", async () => {
  const all = stand();
  await all.take(1, 2);
  await all.take(2, 1);
  all.slow.delete(1);
  assert.deepEqual(await all.take(3, 3), ["slow-0", "slow-1"]);
  assert.deepEqual(all.has(), ["slow-0 3", "slow-1 3", "slow-2 2"]);
});

test("two runs that find the same leftover don't clear each other's place", async () => {
  const all = stand(1);
  await all.take(1, 1);
  all.slow.delete(1);
  // The other one clears it and takes the place just after this one has looked.
  all.whenAsked = () => { all.whenAsked = () => {}; all.there.set("slow-0", { id: "id-new", run: 2 }); all.slow.add(2); };
  assert.deepEqual(await all.take(3, 1, (waits) => { assert.deepEqual(all.has(), ["slow-0 2"]); if (waits === 2) all.there.clear(); }), ["slow-0"]);
});

test("a name that another run has just taken, before Docker shows its container, is that run's place", async () => {
  const all = stand(2);
  all.there.set("slow-0", { id: "id-hidden", run: 0 });
  assert.deepEqual(await all.take(1, 2), ["slow-1"]);
  assert.deepEqual(await all.take(2, 1, (waits) => { if (waits === 2) all.there.delete("slow-0"); }), ["slow-0"]);
  assert.match(all.said[0], /another one/);
});

test("a Docker that can't start anything is no reason to wait", async () => {
  const all = stand();
  all.broken = true;
  await assert.rejects(all.take(1, 1), /Docker is off/);
});
