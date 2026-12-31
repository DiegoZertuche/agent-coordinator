// How full a coordinator's session is: what T3 says, what the app makes of it, and when it says nothing.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { contextOf } from "../src/context.ts";
import type { Selection } from "../src/models.ts";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { OPUS, catalog } from "./catalog.ts";
import { Page } from "./live/client.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const SONNET: Selection = { instanceId: "claudeAgent", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "high" }] }, LUNA: Selection = { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "medium" }] };
const of = (thread: Thread, next: Selection = thread.model) => contextOf(thread.state(), catalog(), next);
const one = () => new Thread().ask("One").says("First.");

test("it's what T3 said last, as a share of what fits", () => {
  const thread = one().uses(142_000);
  assert.deepEqual(of(thread), { percent: 14, says: "142k of 1M" });
  thread.uses(155_100);
  assert.deepEqual(of(thread), { percent: 16, says: "155k of 1M" }, "also during the turn");
  thread.end().ask("Two");
  assert.deepEqual(of(thread), { percent: 16, says: "155k of 1M" }, "the next turn hasn't said anything yet");
  thread.uses(20_000);
  assert.deepEqual(of(thread), { percent: 2, says: "20k of 1M" });
});

test("the later one counts, whatever the order", () => {
  const thread = one().uses(100_000).end().ask("Two").uses(200_000).end();
  thread.usages.reverse();
  assert.equal(of(thread)?.percent, 20);
});

test("the numbers are written as T3 writes them, with a large M", () => {
  const says = (used: number, max: number) => of(one().uses(used, max))?.says;
  assert.deepEqual([says(0, 200_000), says(980, 200_000), says(3_595, 200_000), says(10_400, 258_400), says(199_600, 200_000), says(999_600, 1_000_000), says(1_049_000, 1_050_000)],
    ["0 of 200k", "980 of 200k", "3.6k of 200k", "10k of 258k", "200k of 200k", "1M of 1M", "1M of 1.1M"]);
});

test("the share is rounded as in T3, and never more than 100", () => {
  const share = (used: number, max: number) => of(one().uses(used, max))?.percent;
  assert.deepEqual([share(0, 200_000), share(900, 200_000), share(1_000, 200_000), share(199_000, 200_000), share(210_000, 200_000)], [0, 0, 1, 100, 100]);
});

test("nothing before a turn has said it, or if it isn't known how much fits", () => {
  assert.equal(of(new Thread()), null);
  assert.equal(of(one()), null);
  assert.equal(of(one().uses(142_000, null)), null);
  assert.equal(of(one().uses(142_000, 0)), null);
  assert.equal(contextOf({ projection: null }, null, OPUS), null);
});

test("another model or provider says it anew, another effort doesn't change it", () => {
  const thread = one().uses(142_000).end();
  assert.equal(of(thread, SONNET), null, "chosen, but T3 hasn't said anything about it");
  assert.equal(of(thread, LUNA), null);
  assert.equal(of(thread, { ...OPUS, options: [{ id: "effort", value: "low" }] })?.percent, 14);
  assert.equal(of(thread, { ...OPUS, options: [...OPUS.options, { id: "fastMode", value: false }] })?.percent, 14, "off is the same as not set");
  assert.equal(of(thread, { ...OPUS, options: [...OPUS.options, { id: "contextWindow", value: "200k" }] }), null, "a setting can change how much fits");
  thread.model = SONNET;
  thread.ask("Two");
  assert.equal(of(thread), null, "the new one's first turn hasn't said anything yet");
  assert.deepEqual(of(thread.uses(142_500, 200_000)), { percent: 71, says: "143k of 200k" });
});

test("back at a model from before, its old numbers don't come back", () => {
  for (const between of [LUNA, SONNET]) {
    const thread = one().uses(700_000).end(), session = thread.session;
    if (between === LUNA) thread.session = "behind-2";
    thread.model = between;
    thread.ask("Two").says("Second.").uses(100_000, 258_400).end();
    thread.session = session; // T3 goes on with the one from before
    thread.model = OPUS;
    assert.equal(of(thread), null);
    thread.ask("Three");
    assert.equal(of(thread), null, "it hasn't said anything since");
    assert.equal(of(thread.uses(720_000))?.percent, 72);
  }
  const back = one().uses(300_000).end();
  back.model = SONNET;
  back.ask("Two").end("rolled_back" as any);
  back.model = OPUS;
  assert.equal(of(back)?.percent, 30, "a turn that was taken back changes nothing");
});

test("a reply that's begun again with another model says it anew", () => {
  const thread = one().uses(100_000).end().ask("Two").uses(312_000);
  thread.model = thread.runs.at(-1).modelSelection = SONNET; // T3 changes the turn itself
  thread.restarted.add(thread.usages.at(-1)!.runAttemptId!);
  assert.equal(of(thread), null);
});

test("a model that the catalog doesn't know works the same", () => {
  const thread = one(), mine: Selection = { instanceId: "mine", model: "my-own", options: [{ id: "effort", value: "high" }] };
  thread.runs[0].modelSelection = mine;
  thread.uses(50_000, 100_000);
  assert.equal(contextOf(thread.state(), null, mine)?.percent, 50);
  assert.equal(contextOf(thread.state(), null, { ...mine, options: [{ id: "effort", value: "low" }] })?.percent, 50);
});

test("another session doesn't count: a subagent's, or the one from before a switch", () => {
  const thread = one().uses(142_000);
  const sub = { ...thread.usages[0], id: "turn-sub", providerThreadId: "sub-1", runAttemptId: null, tokenUsage: { usedTokens: 900_000, maxTokens: 1_000_000, updatedAt: "2027-01-01T00:00:00.000Z" } };
  thread.usages.push(sub);
  assert.equal(of(thread)?.percent, 14);
  thread.session = "behind-2";
  assert.equal(of(thread), null, "a new session of the same model hasn't said anything yet");
});

test("one that can't be told from which model it is says nothing", () => {
  const thread = one().uses(142_000), state = thread.state();
  state.projection.attempts = [];
  assert.equal(contextOf(state, catalog(), OPUS), null);
});

test("a turn that was taken back in T3 doesn't count", () => {
  const thread = one().uses(142_000).end().ask("Two").says("Second.").uses(300_000).end("rolled_back" as any);
  assert.equal(of(thread)?.percent, 14);
});

test("a compaction makes it less, and says nothing if nobody says how much is left", () => {
  const thread = one().uses(900_000).end().ask("/compact").compacts(3_595).end();
  assert.deepEqual(of(thread), { percent: 0, says: "3.6k of 1M" });
  thread.ask("Two").uses(18_000);
  assert.equal(of(thread)?.percent, 2, "what's said after it counts");
  assert.equal(of(one().uses(900_000).compacts()), null);
  const running = one().uses(900_000).compacts();
  running.update({ status: "running" });
  assert.equal(of(running)?.percent, 90, "it isn't over yet");
  const other = one().uses(900_000).compacts(10);
  other.update({ providerThreadId: "sub-1" });
  assert.equal(of(other)?.percent, 90, "a subagent's own");
});

async function setup(t: TestContext, chat: Thread) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data")), worker = new Thread().ask("x", { from: "agent" }).uses(700_000);
  store.addProject(standin.add("mine", chat));
  store.board.addTask("mine", { title: "Write", state: "working" });
  store.board.link("mine", 1, standin.work("mine", "worker", worker), "x");
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "Coordinators"), user: dir, coord: "coord", delay: () => pause(5), tendEvery: 5, every: 5, noteWait: 3_600_000 });
  await app.web.listen();
  app.start();
  const page = await Page.open(app.web.signInLink());
  t.after(async () => { page.close(); await app.stop(); store.close(); });
  await until("the page has it all", () => page.of("mine")?.model?.label === "Opus 5.6" && page.of("mine")!.threads.length === 1);
  return { standin, page, says: () => page.of("mine")!.context?.says ?? null, pick: (model: string, more = {}) => page.post("projects/mine/model", { provider: "claudeAgent", model, ...more }) };
}

test("the page gets it with each change, and it's the coordinator's own", async (t) => {
  const chat = one().uses(142_000), { standin, page, says } = await setup(t, chat);
  assert.deepEqual(page.of("mine")!.context, { percent: 14, says: "142k of 1M" });
  chat.uses(200_000);
  standin.push("mine");
  await until("the page follows", () => says() === "200k of 1M");
  chat.compacts(5_000);
  standin.push("mine");
  await until("it's less after a compaction", () => says() === "5k of 1M");
});

test("a tap on another model takes it away at once, also while the reply before still runs", async (t) => {
  const chat = one().uses(142_000), { standin, page, says, pick } = await setup(t, chat);
  assert.equal((await pick("claude-opus-5-6", { effort: "low" })).status, 204);
  await until("the effort is there", () => page.of("mine")!.model!.effort === "low");
  assert.equal(says(), "142k of 1M");
  assert.equal((await pick("claude-sonnet-5-6")).status, 204);
  await until("the model is there", () => page.of("mine")!.model!.label === "Sonnet 5.6");
  assert.equal(says(), null);
  chat.uses(150_000).end();
  standin.push("mine");
  await until("T3 has the model", () => chat.model.model === "claude-sonnet-5-6");
  chat.ask("Two").uses(150_000, 200_000);
  standin.push("mine");
  await until("the new one says it", () => says() === "150k of 200k");
});
