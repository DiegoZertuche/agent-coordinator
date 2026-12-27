import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Session } from "node:inspector/promises";
import { inspect } from "node:util";
import { NotAllowed } from "../src/gate.ts";
import { Store } from "../src/store.ts";
import { Teams } from "../src/teams.ts";
import { TAKES } from "../team/src/core/commands.ts";
import { asking, greeting } from "../team/src/greeting.ts";
import { StandTeams, type StandTeam } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

// What the app says to a team in the user's name.
async function setup(t: TestContext, options: Partial<ConstructorParameters<typeof Teams>[0]> = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data"));
  const door = new Teams({ store, session: false, home: stand.home, every: 20, ...options });
  t.after(async () => { await door.stop(); await stand.close(); store.close(); });
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }] });
  const add = (team: StandTeam, name: string) => store.addTeam({ name, repo: team.repo, place: team.place }).id;
  return { dir, stand, store, door, made, add, id: add(made, "Trail Map") };
}
/** Whether a text is anywhere in what an object keeps, also in private fields, which only a debugger sees. */
async function holds(it: object, text: string): Promise<boolean> {
  const session = new Session(), place = globalThis as { held?: object };
  session.connect();
  place.held = it;
  try {
    const look = async (objectId: string, depth: number): Promise<boolean> => {
      const found = (await session.post("Runtime.getProperties", { objectId, ownProperties: true })) as Record<string, { value?: { value?: unknown; objectId?: string; className?: string } }[]>;
      for (const { value } of [...found.result, ...(found.privateProperties ?? []), ...(found.internalProperties ?? [])]) {
        if (typeof value?.value === "string" && value.value.includes(text)) return true;
        // Not into what Node.js itself keeps, such as a running program, which has no end.
        if (value?.objectId && depth > 0 && /^(Object|Array|Map|Set|Reader)$/.test(value.className ?? "") && (await look(value.objectId, depth - 1))) return true;
      }
      return false;
    };
    const { result } = await session.post("Runtime.evaluate", { expression: "globalThis.held" });
    return await look(result.objectId!, 6);
  } finally {
    delete place.held;
    session.disconnect();
  }
}
const tell = { agent: "engineer-1", text: "Use tabs.", reads: true, once: "first-message" };

test("what the user says reaches the agent the team's own way", async (t) => {
  const { door, id, made, stand } = await setup(t);
  assert.equal((await door.call(id, "tell", tell)).is, "done");
  assert.equal(made.hears("engineer-1").length, 1);
  assert.deepEqual(stand.calls, [{ place: made.place, cmd: "tell", args: tell }]);
});

test("once a call is through, what the team keeps is read again before anything else", async (t) => {
  const { door, id, made } = await setup(t), ask = made.ask("Which size?");
  const leave = door.watch();
  await until("the question is there", () => door.of(id).team?.asks.length === 1);
  leave();
  await door.call(id, "answer", { id: ask, text: "Small", yes: false, once: "an-answer" });
  assert.deepEqual(door.of(id).team?.asks, []);
});

test("only a team on the list is ever called, also if it's taken off meanwhile", async (t) => {
  const { door, id, stand, store } = await setup(t), other = stand.make("other");
  for (const wrong of [other.place, "", "nothing"]) await assert.rejects(door.call(wrong, "tell", tell), NotAllowed);
  const call = door.call(id, "tell", tell);
  store.removeTeam("Trail Map");
  await assert.rejects(call, NotAllowed);
  assert.deepEqual(stand.calls, []);
});

test("a team that isn't running gets nothing, and its key isn't even needed", async (t) => {
  const { door, id, made, stand } = await setup(t);
  made.stop();
  rmSync(join(made.dir, "person.key"));
  assert.equal((await door.call(id, "tell", tell)).is, "down");
  made.crash();
  assert.equal((await door.call(id, "tell", tell)).is, "down");
  rmSync(join(made.dir, "team.db"));
  assert.equal((await door.call(id, "tell", tell)).is, "down");
  assert.deepEqual(stand.calls, []);
});

test("the key goes to nobody but the team's own program", async (t) => {
  const { door, id, made, stand } = await setup(t), got: string[] = [], elsewhere = stand.make("elsewhere"), all = () => got.filter((part) => part.includes("KEY"));
  // A team that ended by itself leaves its port behind. It can be another program's by now, also another team's.
  for (const says of [() => "{}", (url?: string) => JSON.stringify(greeting(url, asking(elsewhere.dir)))]) {
    const other = createServer((req, res) => { req.setEncoding("utf8").on("data", (part) => got.push(part)).on("end", () => res.writeHead(403).end(says(req.url))); });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    t.after(() => { other.closeAllConnections(); other.close(); });
    writeFileSync(join(made.dir, "port"), String((other.address() as AddressInfo).port));
    assert.equal((await door.call(id, "tell", tell)).is, "down");
    assert.deepEqual(all(), []);
  }
});

test("a team whose program doesn't understand all of a call gets nothing, not even its key", async (t) => {
  const { door, id, made } = await setup(t), got: string[] = [];
  for (const takes of [undefined, [], TAKES.slice(1)]) {
    const other = createServer((req, res) => { req.setEncoding("utf8").on("data", (part) => got.push(part)).on("end", () => res.writeHead(403).end(JSON.stringify({ error: "not allowed", ...(takes && { team: true, takes }) }))); });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    t.after(() => { other.closeAllConnections(); other.close(); });
    writeFileSync(join(made.dir, "port"), String((other.address() as AddressInfo).port));
    assert.equal((await door.call(id, "tell", tell)).is, "old");
    await door.refresh(id);
    assert.deepEqual([door.of(id).run, door.of(id).old], ["up", true]);
  }
  assert.deepEqual(got, []);
});

test("what a team couldn't do is no answer that it did, and nothing changed there", async (t) => {
  const { door, id, made } = await setup(t), { tx } = made.keeps;
  t.mock.method(console, "error", () => {});
  made.keeps.tx = () => { throw new Error(`no space for ${made.key}\nmore of it`); };
  assert.deepEqual(await door.call(id, "tell", tell), { is: "failed", why: "no space for …" });
  made.keeps.tx = tx;
  assert.equal((await door.call(id, "tell", tell)).is, "done", "the same call again");
  assert.equal(made.hears("engineer-1").length, 1);
});

test("what the team refuses says why, and whether it was dealt with elsewhere", async (t) => {
  const { door, id, made } = await setup(t), ask = made.ask("Which size?");
  made.answered(ask);
  assert.deepEqual({ ...(await door.call(id, "answer", { id: ask, text: "Small", yes: false, once: "a" })), why: "" }, { is: "refused", why: "", gone: true });
  const no = await door.call(id, "tell", { ...tell, agent: "nobody" });
  assert.equal(no.is, "refused");
  assert.equal(no.is === "refused" && no.gone, false);
});

test("without an answer nobody knows, and the same call again counts once", async (t) => {
  const { door, id, made, stand } = await setup(t);
  stand.cut = ["before", "after"];
  assert.equal((await door.call(id, "tell", tell)).is, "unknown");
  assert.equal((await door.call(id, "tell", tell)).is, "unknown");
  assert.equal((await door.call(id, "tell", tell)).is, "done");
  assert.equal(made.hears("engineer-1").length, 1);
});

test("a team that takes calls and says nothing doesn't hold the app up", async (t) => {
  const { door, id, stand } = await setup(t, { patience: 1500 });
  stand.silent = true;
  assert.equal((await door.call(id, "tell", tell)).is, "unknown");
});

test("the key is in nothing that the door gives, says or keeps", async (t) => {
  const { door, id, made, stand } = await setup(t), said: unknown[] = [];
  const leave = door.watch();
  await until("it's read", () => door.of(id).team !== null);
  stand.cut = ["before"];
  for (const args of [tell, tell, { ...tell, agent: "nobody", once: "b" }]) said.push(await door.call(id, "tell", args).catch((error) => error));
  said.push(await door.call(id, "tell", { ...tell, agent: made.key, once: "c" }));
  assert.deepEqual(said.at(-1), { is: "refused", why: "there is no agent called …", gone: false });
  assert.doesNotMatch(inspect([said, door.of(id), door], { depth: 12, showHidden: true }), /THE-KEY/);
  class Keeps { #all = new Map([["a", { key: made.key }]]); also() { return this.#all.size; } }
  assert.ok(await holds(new Keeps(), "THE-KEY"), "this looks into private fields too");
  assert.ok(await holds(door, "Work without signal."), "and gets as far as what a team keeps");
  assert.equal(await holds(door, "THE-KEY"), false);
  leave();
  assert.ok(existsSync(join(made.dir, "person.key")));
});
