// The user's choice of another model: held during a reply, sent once, and never more than T3 has.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Link } from "../src/link.ts";
import { ModelPicks } from "../src/model-picks.ts";
import { shownOf, type Selection } from "../src/models.ts";
import { Store } from "../src/store.ts";
import { catalog, OPUS, providersWith } from "./catalog.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const SONNET = { provider: "claudeAgent", model: "claude-sonnet-5-6" }, LUNA = { provider: "codex", model: "gpt-6-luna" }, effort = (level: string, model = "claude-opus-5-6") => ({ provider: "claudeAgent", model, effort: level });
const sonnet: Selection = { ...OPUS, model: SONNET.model }, luna: Selection = { instanceId: "codex", model: LUNA.model, options: [{ id: "reasoningEffort", value: "high" }] };

/** A running app without its page, whose project "a" has a coordinator. Time goes by only with `pass`. */
async function setup(t: TestContext, chat = new Thread().ask("One").says("First.").end()) {
  const dir = join(temp(t), "data"), standin = new Standin(), store = new Store(dir), { now } = Date;
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  store.addProject(standin.add("a", chat));
  t.after(() => store.close());
  const run = async () => {
    const link = new Link({ connect: standin.connect, projects: () => store.projects(), delay: () => pause(5), tendEvery: 5 }), picks = new ModelPicks({ store, link, every: 5, again: 10 });
    let looks = 0;
    t.mock.method(link, "ready", ((of) => (...args: [string, null]) => { looks++; return of.apply(link, args); })(link.ready));
    t.mock.method(store, "archived", ((of) => () => { looks++; return of.call(store); })(store.archived)); // it doesn't ask about one that's archived
    link.start();
    picks.start();
    const stop = async () => { picks.stop(); await link.stop(); };
    t.after(stop);
    await until("connected", () => link.ready("a", null) && link.catalog !== null);
    /** Once it has looked a few times more. */
    const looked = async () => { const from = looks; await until("it looked", () => looks >= from + 6 || picks.of("a") === null); };
    /** What the page would show. */
    const shown = () => { const pick = picks.of("a"), is = shownOf(link.catalog, pick && pick.state !== "refused" ? pick.want : link.selection("a")!); return `${is.label} · ${is.effort}`; };
    return { link, picks, stop, looked, shown };
  };
  const sent = () => standin.taken.filter(({ type }) => type === "thread.model-selection.set" || type === "provider.switch").map(({ type, modelSelection }) => [type, modelSelection]);
  return { standin, store, chat, run, sent, pass: (ms: number) => { shift += ms; } };
}

test("at rest a choice goes to T3 at once, and is over once T3 shows it", async (t) => {
  const { run, sent, chat } = await setup(t), { picks, shown, link } = await run();
  assert.equal(shown(), "Opus 5.6 · high");
  assert.equal(picks.tap("a", SONNET), "held");
  assert.equal(shown(), "Sonnet 5.6 · high", "the page shows it from the first moment");
  await until("T3 has it", () => picks.of("a") === null);
  assert.deepEqual([sent(), chat.model, link.selection("a")], [[["thread.model-selection.set", sonnet]], sonnet, sonnet]);
  assert.equal(picks.tap("a", LUNA), "held");
  await until("T3 has that too", () => picks.of("a") === null);
  assert.deepEqual([sent().at(-1), shown()], [["provider.switch", luna], "GPT-6 Luna · high"]);
});

test("a double tap, or one in a second window, counts once", async (t) => {
  const { run, sent } = await setup(t), { picks, looked } = await run();
  assert.deepEqual([picks.tap("a", effort("low")), picks.tap("a", effort("low"))], ["held", "same"]);
  await until("T3 has it", () => picks.of("a") === null);
  assert.equal(picks.tap("a", effort("low")), "same");
  await looked();
  assert.equal(sent().length, 1);
});

test("during a reply nothing reaches T3. The last choice goes out once, after it", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks, looked, shown } = await run();
  for (const pick of [effort("low"), LUNA, SONNET]) assert.equal(picks.tap("a", pick), "held");
  await looked();
  assert.deepEqual([sent(), shown(), picks.of("a")!.state], [[], "Sonnet 5.6 · low", "waiting"]);
  chat.says("Done.").end();
  standin.push("a");
  await until("T3 has it", () => picks.of("a") === null);
  assert.deepEqual(sent(), [["thread.model-selection.set", { ...sonnet, options: [{ id: "effort", value: "low" }] }]]);
});

test("choosing the present model again takes back what still waited", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks, looked, shown } = await run();
  picks.tap("a", SONNET);
  assert.equal(picks.tap("a", { provider: "claudeAgent", model: "claude-opus-5-6" }), "held");
  assert.deepEqual([picks.of("a"), shown()], [null, "Opus 5.6 · high"]);
  chat.end();
  standin.push("a");
  await looked();
  assert.deepEqual(sent(), []);
});

test("taking a choice back leaves the thread's other settings as T3 has them, also with another effort", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks, looked } = await run(), back = { provider: "claudeAgent", model: "claude-opus-5-5" };
  chat.model = { instanceId: "claudeAgent", model: back.model, options: [{ id: "fastMode", value: true }, { id: "effort", value: "high" }] };
  standin.push("a");
  await looked();
  picks.tap("a", SONNET);
  assert.equal(picks.tap("a", back), "held");
  assert.equal(picks.of("a"), null);
  // One without this effort takes its own default, which nobody chose for the present model.
  chat.model.options![1].value = "xhigh";
  standin.push("a");
  await looked();
  picks.tap("a", { provider: "claudeAgent", model: "claude-opus-4-5" });
  assert.equal(picks.of("a")!.want.options!.find(({ id }) => id === "effort")!.value, "high");
  picks.tap("a", back);
  assert.equal(picks.of("a"), null);
  picks.tap("a", { provider: "claudeAgent", model: "claude-opus-4-5" });
  picks.tap("a", SONNET);
  assert.equal(picks.of("a")!.want.options!.find(({ id }) => id === "effort")!.value, "high");
  picks.tap("a", back);
  assert.equal(picks.of("a"), null, "also with another one in between");
  picks.tap("a", SONNET);
  picks.tap("a", { ...SONNET, effort: "max" });
  picks.tap("a", back);
  assert.deepEqual(picks.of("a")!.want, { ...chat.model, options: [{ id: "fastMode", value: true }, { id: "effort", value: "max" }] });
  chat.end();
  standin.push("a");
  await until("T3 has it", () => sent().length === 1);
  assert.deepEqual(chat.model.options, [{ id: "fastMode", value: true }, { id: "effort", value: "max" }]);
});

test("fast mode is there again when a choice is taken back that T3 already had on its way", async (t) => {
  const { run, sent, chat, standin } = await setup(t), { picks, looked } = await run(), has = { instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "fastMode", value: true }, { id: "effort", value: "high" }] };
  chat.model = structuredClone(has);
  standin.push("a");
  await looked();
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  standin.onTheWay = async (command) => { if (command.modelSelection?.model === SONNET.model) await held; };
  picks.tap("a", SONNET);
  await until("it's on its way", () => picks.of("a")!.state === "sending");
  picks.tap("a", { provider: "claudeAgent", model: has.model });
  go();
  await until("both arrived", () => sent().length === 2 && picks.of("a") === null);
  assert.deepEqual(chat.model, has);
});

test("if the change would end work in the background, that's what the page says", async (t) => {
  const { run, standin } = await setup(t), { picks } = await run();
  standin.refuse = "always";
  standin.why = "The current session is still running background agents or commands, and this change would end them. Wait for them to finish, or press Stop, then try again.";
  picks.tap("a", SONNET);
  await until("T3 said no", () => picks.of("a")!.state === "refused");
  assert.equal(picks.of("a")!.why, "Work is still running in the background, and this would end it. Try again once it’s done.");
});

test("a choice that's taken back while it's on its way ends where the user left it", async (t) => {
  const { run, sent, chat, standin } = await setup(t), { picks, shown } = await run();
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  standin.onTheWay = async (command) => { if (command.modelSelection?.model === SONNET.model) await held; };
  picks.tap("a", SONNET);
  await until("it's on its way", () => picks.of("a")!.state === "sending");
  assert.equal(picks.tap("a", { provider: "claudeAgent", model: "claude-opus-5-6" }), "held");
  go();
  await until("both arrived", () => sent().length === 2 && picks.of("a") === null);
  assert.deepEqual([chat.model.model, shown()], ["claude-opus-5-6", "Opus 5.6 · high"]);
});

test("a change in T3, or on another device there, that comes later wins over one that waits here", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks, shown, looked } = await run();
  picks.tap("a", SONNET);
  chat.model = luna;
  standin.push("a");
  await until("the page follows T3", () => picks.of("a") === null);
  assert.equal(shown(), "GPT-6 Luna · high");
  chat.end();
  standin.push("a");
  await looked();
  assert.deepEqual(sent(), []);
});

test("the same change made in T3 meanwhile needs nothing more", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks } = await run();
  picks.tap("a", SONNET);
  chat.model = { ...sonnet };
  standin.push("a");
  await until("it's over", () => picks.of("a") === null);
  assert.deepEqual(sent(), []);
});

test("while T3 is away nothing can be chosen, and nothing is kept", async (t) => {
  const { run, standin } = await setup(t), { picks, link, shown } = await run();
  standin.problem = new Error("away");
  standin.drop();
  await until("it's gone", () => link.status !== "connected");
  assert.equal(picks.tap("a", SONNET), "away");
  assert.deepEqual([picks.of("a"), shown()], [null, "Opus 5.6 · high"]);
});

for (const [name, drop] of [["before it arrived", "dropBeforeDispatch"], ["after it arrived, so its answer got lost", "dropAfterDispatch"]] as const) {
  test(`the connection breaks ${name}: T3 takes it once`, async (t) => {
    const { run, sent, standin } = await setup(t), { picks, shown } = await run();
    standin[drop] = true;
    picks.tap("a", SONNET);
    await until("T3 has it", () => picks.of("a") === null);
    assert.deepEqual([sent(), shown()], [[["thread.model-selection.set", sonnet]], "Sonnet 5.6 · high"]);
  });
}

test("the app ends in between and goes on with it, also when T3's answer never came", async (t) => {
  const { run, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), first = await run();
  first.picks.tap("a", LUNA);
  await first.stop();
  chat.end();
  const second = await run();
  await until("T3 has it", () => second.picks.of("a") === null);
  assert.deepEqual(sent(), [["provider.switch", luna]]);
  standin.onTheWay = () => new Promise(() => {});
  second.picks.tap("a", SONNET);
  await until("it's on its way", () => second.picks.of("a")!.state === "sending");
  await second.stop();
  standin.onTheWay = null;
  const third = await run();
  await until("T3 has that too", () => third.picks.of("a") === null);
  assert.deepEqual([sent().length, third.shown()], [2, "Sonnet 5.6 · high"]);
});

test("T3's no is said, for a minute or until the next choice, and the page shows what T3 has", async (t) => {
  const { run, standin, pass, sent } = await setup(t), { picks, shown } = await run();
  standin.refuse = "always";
  picks.tap("a", SONNET);
  await until("T3 said no", () => picks.of("a")!.state === "refused");
  assert.deepEqual([picks.of("a")!.why, shown()], ["T3 didn’t change the model.", "Opus 5.6 · high"]);
  standin.refuse = null;
  assert.equal(picks.tap("a", SONNET), "held", "T3 remembers its no by the ID, so this one has another");
  await until("T3 has it", () => picks.of("a") === null);
  standin.refuse = "always";
  picks.tap("a", LUNA);
  await until("T3 said no again", () => picks.of("a")!.state === "refused");
  pass(61_000);
  await until("that's gone", () => picks.of("a") === null);
  assert.equal(sent().length, 1);
});

test("T3 has it although it said no", async (t) => {
  const { run, standin, sent } = await setup(t), { picks, shown } = await run();
  standin.refuse = "after";
  picks.tap("a", SONNET);
  await until("it's over", () => picks.of("a") === null);
  assert.deepEqual([sent().length, shown()], [1, "Sonnet 5.6 · high"]);
});

test("a turn that began just before keeps its provider, and the choice waits for the next one", async (t) => {
  const { run, standin, chat, sent } = await setup(t), { picks, looked } = await run();
  let first = true;
  standin.onTheWay = async (command) => { if (command.type === "provider.switch" && first) { first = false; chat.ask("Two").tool(); } };
  picks.tap("a", LUNA);
  await until("T3 said that it's busy", () => !first && picks.of("a")!.state === "waiting");
  standin.push("a");
  await looked();
  assert.deepEqual([sent(), picks.of("a")!.want], [[], luna]);
  chat.end();
  standin.push("a");
  await until("T3 has it", () => picks.of("a") === null);
  assert.deepEqual(sent(), [["provider.switch", luna]]);
});

test("a model or provider that's gone since isn't sent, and that's said", async (t) => {
  const { run, standin, sent } = await setup(t), { picks, link, shown } = await run();
  standin.providers = providersWith("codex", { enabled: false });
  assert.equal(picks.tap("a", LUNA), "held", "the page was from before");
  await until("it's said", () => picks.of("a")!.state === "refused");
  assert.deepEqual([picks.of("a")!.why, sent(), shown()], ["T3 doesn’t offer this model any more.", [], "Opus 5.6 · high"]);
  await link.askCatalog();
  assert.equal(picks.tap("a", LUNA), "gone");
  assert.equal(picks.tap("a", { provider: "nobody", model: "x" }), "gone");
});

test("an effort counts only for the model it was shown with", async (t) => {
  const { run, chat, standin, sent } = await setup(t, new Thread().ask("One").tool()), { picks, link } = await run();
  picks.tap("a", SONNET);
  assert.equal(picks.tap("a", effort("max")), "changed", "a second device still shows Opus");
  assert.equal(picks.tap("a", effort("max", SONNET.model)), "held");
  chat.model = luna;
  chat.end();
  standin.push("a");
  await until("the page follows T3", () => link.selection("a")!.model === LUNA.model && picks.of("a") === null);
  assert.equal(picks.tap("a", effort("low")), "changed");
  assert.deepEqual(sent(), []);
});

test("a thread with a model that the catalog doesn't know shows it, and can get another one", async (t) => {
  const chat = new Thread().ask("One").end();
  chat.model = { instanceId: "gone", model: "some-model" };
  const { run, sent } = await setup(t, chat), { picks, shown } = await run();
  assert.equal(shown(), "some-model · null");
  assert.equal(picks.tap("a", { provider: "claudeAgent", model: "claude-opus-5-6" }), "held");
  await until("T3 has it", () => picks.of("a") === null);
  assert.deepEqual(sent(), [["provider.switch", { ...OPUS, options: [{ id: "effort", value: "medium" }] }]]);
});

test("T3 keeps something else than it was given: the page shows what T3 has", async (t) => {
  const { run, standin, chat, pass, sent } = await setup(t), { picks, shown } = await run();
  standin.onCommand = () => {}; // it says yes and changes nothing
  picks.tap("a", SONNET);
  await until("T3 said yes", () => picks.of("a")!.state === "sent");
  pass(11_000);
  await until("it's over", () => picks.of("a") === null);
  assert.deepEqual([shown(), chat.model, sent().length], ["Opus 5.6 · high", OPUS, 1]);
});

test("a message that's written right after waits until T3 has the choice, and one during a reply doesn't", async (t) => {
  const { run, chat, standin } = await setup(t), { picks, looked } = await run();
  let go = () => {}, done = false;
  const held = new Promise<void>((resolve) => { go = resolve; });
  standin.onTheWay = () => held;
  picks.tap("a", SONNET);
  // It waits for 5 seconds at most, and they mustn't run out on a slow computer.
  const { now } = performance, clock = t.mock.method(performance, "now", () => now.call(performance) / 10);
  const settled = picks.settled("a").then(() => { done = true; });
  await looked();
  assert.equal(done, false);
  go();
  await settled;
  clock.mock.restore();
  assert.equal(chat.model.model, SONNET.model);
  standin.onTheWay = null;
  await until("it's over", () => picks.of("a") === null);
  chat.ask("Two").tool();
  standin.push("a");
  await until("a reply runs", () => picks.tap("a", LUNA) !== "away" && picks.of("a")?.state === "waiting");
  await picks.settled("a");
});

test("an archived project's choice waits, and one that's off the list is forgotten", async (t) => {
  const { run, store, sent, chat, standin } = await setup(t, new Thread().ask("One").tool()), { picks, looked } = await run();
  picks.tap("a", SONNET);
  store.archive("a");
  chat.end();
  standin.push("a");
  await looked();
  assert.deepEqual([sent(), picks.of("a")!.state], [[], "waiting"]);
  store.bringBack("a");
  await until("T3 has it", () => picks.of("a") === null);
  chat.ask("Two").tool();
  standin.push("a");
  await until("a reply runs", () => picks.tap("a", LUNA) !== "away" && picks.of("a")?.state === "waiting");
  store.takeOff("a");
  assert.equal(picks.of("a"), null);
});

test("the catalog is read again now and then, and trouble with it leaves the connection alone", async (t) => {
  const { run, standin } = await setup(t), { link } = await run(), before = standin.connections;
  standin.beforeCatalog = () => { throw new Error("no answer"); };
  await link.askCatalog();
  assert.deepEqual([link.catalog, link.status, standin.connections], [catalog(), "connected", before]);
  standin.beforeCatalog = () => {};
  standin.providers = [];
  let told = 0;
  link.on("change", () => told++);
  await link.askCatalog();
  assert.deepEqual([link.catalog, told > 0], [[], true]);
});
