// A coordinator's model on the page's side: what the live feed says of it, and what a tap does.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { catalogOf } from "../src/models.ts";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { OPUS, providersWith } from "./catalog.ts";
import { Page } from "./live/client.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

const LUNA = { provider: "codex", model: "gpt-6-luna" }, SONNET = { provider: "claudeAgent", model: "claude-sonnet-5-6" };

async function setup(t: TestContext, chat = new Thread().ask("One").says("First.").end()) {
  const dir = temp(t), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", chat));
  store.board.addTask("mine", { title: "Write", state: "working" });
  store.board.link("mine", 1, standin.work("mine", "worker", new Thread().ask("x", { from: "agent" })), "x");
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "Coordinators"), user: dir, coord: "coord", delay: () => pause(5), tendEvery: 5, every: 5, noteWait: 3_600_000 });
  const base = await app.web.listen();
  app.start();
  const page = await Page.open(app.web.signInLink());
  t.after(async () => { page.close(); await app.stop(); store.close(); });
  await until("the page has it all", () => page.of("mine")?.model?.label === "Opus 5.6" && page.feed.offers?.groups.length === 2);
  const mine = () => page.of("mine")!.model!, pick = (body: object) => page.post("projects/mine/model", body);
  const sent = () => standin.taken.filter(({ modelSelection }) => modelSelection).map(({ type, modelSelection }) => [type, modelSelection.model]);
  return { standin, store, app, base, page, chat, mine, pick, sent };
}

test("the page gets the present model and what there is to choose from, and nothing about the accounts", async (t) => {
  const { page, mine } = await setup(t);
  assert.deepEqual(mine(), { provider: "claudeAgent", model: "claude-opus-5-6", label: "Opus 5.6", effort: "high", levels: ["low", "medium", "high", "xhigh", "max"], name: "Claude", waits: false, handoff: null, problem: null });
  assert.deepEqual(page.of("mine")!.models!.map(({ name, models }) => [name, models.map(({ label, on }) => (on ? `${label} *` : label))]), [["Claude", ["Opus 5.6 *", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"]], ["Codex", ["GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna"]]]);
  assert.deepEqual(page.feed.offers.usual, { provider: "claudeAgent", model: "claude-opus-5-6", label: "Opus 5.6", effort: "high" });
  assert.doesNotMatch(page.raw, /someone@|SECRET|authenticated/);
});

test("a tap reaches T3, and the page shows it", async (t) => {
  const { mine, pick, sent, chat } = await setup(t);
  assert.equal((await pick(SONNET)).status, 204);
  await until("the page shows it", () => mine().label === "Sonnet 5.6");
  await until("T3 has it", () => chat.model.model === SONNET.model);
  assert.equal((await pick({ ...SONNET, effort: "max" })).status, 204);
  await until("and the effort", () => mine().effort === "max");
  await until("T3 has that too", () => sent().length === 2);
  assert.deepEqual(sent(), [["thread.model-selection.set", SONNET.model], ["thread.model-selection.set", SONNET.model]]);
});

test("a change in T3 shows on the page", async (t) => {
  const { mine, standin, chat } = await setup(t);
  chat.model = { instanceId: "codex", model: "gpt-6.2-astra", options: [{ id: "reasoningEffort", value: "ultra" }] };
  standin.push("mine");
  await until("the page follows", () => mine().label === "GPT-6.2 Astra");
  assert.deepEqual([mine().effort, mine().levels.at(-1), mine().handoff], ["ultra", "ultra", "Codex"]);
});

test("during a reply it waits, and says so. Another provider says who takes over until its first turn", async (t) => {
  const { mine, pick, standin, chat, sent } = await setup(t, new Thread().ask("One").tool());
  await pick(SONNET);
  await until("it waits", () => mine().waits);
  assert.equal(mine().handoff, null);
  await pick(LUNA);
  await until("it says who takes over", () => mine().handoff === "Codex");
  assert.deepEqual([mine().label, mine().waits, sent()], ["GPT-6 Luna", true, []]);
  chat.says("Done.").end();
  standin.push("mine");
  await until("T3 has it", () => sent().length === 1 && !mine().waits);
  assert.equal(mine().handoff, "Codex", "its next turn is the first one there");
  chat.ask("Two").tool();
  standin.push("mine");
  await until("it has taken over", () => mine().handoff === null);
});

test("what can't be done is said: the wrong model for an effort, a model that's gone, T3's no, and T3 away", async (t) => {
  const { mine, pick, standin, app, sent } = await setup(t);
  assert.deepEqual([(await pick({ ...SONNET, effort: "low" })).status, (await pick({ ...SONNET, model: "claude-old" })).status, (await pick({ provider: "opencode", model: "x" })).status], [409, 410, 410]);
  standin.refuse = "always";
  assert.equal((await pick(SONNET)).status, 204);
  await until("T3's no", () => mine().problem !== null);
  assert.deepEqual([mine().problem, mine().label], ["T3 didn’t change the model.", "Opus 5.6"]);
  standin.problem = new Error("away");
  standin.drop();
  await until("it's away", () => app.link.status !== "connected");
  assert.equal((await pick(SONNET)).status, 503);
  assert.deepEqual(sent(), []);
});

test("only the signed-in page of a coordinator on the list gets there, with nothing but a model and an effort", async (t) => {
  const { page, pick, store, sent, base } = await setup(t), body = JSON.stringify(SONNET);
  assert.equal((await fetch(`${base}/api/projects/mine/model`, { method: "POST", body })).status, 401);
  assert.equal((await fetch(`${base}/api/models`, { method: "POST", body: "{}" })).status, 401);
  for (const id of ["h1", "t1", "thread-worker", "other", "thread-mine"]) assert.equal((await page.post(`projects/${id}/model`, SONNET)).status, 404, id);
  for (const bad of [{}, { provider: "codex" }, { ...SONNET, model: 5 }, { ...SONNET, effort: 1 }, { ...SONNET, effort: "x".repeat(200) }, { ...SONNET, model: "x".repeat(5000) }]) assert.equal((await pick(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  store.archive("mine");
  assert.equal((await pick(SONNET)).status, 410);
  assert.deepEqual(sent(), []);
});

test("a message sent right after a choice comes after it in T3", async (t) => {
  const { page, pick, standin } = await setup(t);
  standin.onTheWay = async (command) => { if (command.modelSelection) await pause(120); };
  await pick(SONNET);
  assert.equal(await page.send("mine", "Two"), 204);
  assert.deepEqual(standin.taken.filter(({ type }) => type !== "thread.visit").map(({ type }) => type), ["thread.model-selection.set", "message.dispatch"]);
});

test("opening the list asks T3 what it offers now", async (t) => {
  const { page, standin } = await setup(t), before = standin.asked;
  standin.catalog = catalogOf(providersWith("codex", { enabled: false }));
  assert.equal((await page.post("models")).status, 204);
  assert.ok(standin.asked > before);
  await until("the page has it", () => page.of("mine")!.models!.length === 1 && page.feed.offers.groups.length === 1);
});

test("New project takes a model, and says at its field what's wrong with it", async (t) => {
  const { page, standin } = await setup(t), id = "00000000-0000-4000-8000-000000000001", given = { id, name: "Juniper", purpose: "A booking site.", folder: "~/Projects/juniper" };
  assert.deepEqual(await page.post("new", { ...given, model: { provider: "codex", model: "gpt-9", effort: null } }), { status: 400, body: { error: "T3 doesn’t offer this model any more. Choose another one.", field: "model" } });
  assert.equal((await page.post("new", { ...given, model: "gpt-6-luna" })).status, 400);
  assert.equal((await page.post("new", { ...given, model: { ...LUNA, effort: "max" } })).status, 204);
  await until("it's there", () => standin.took("thread.create").length === 1 && page.of(id)?.model?.label === "GPT-6 Luna");
  assert.deepEqual(standin.took("thread.create")[0].modelSelection, { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "max" }] });
  assert.notDeepEqual(OPUS, standin.took("thread.create")[0].modelSelection);
});
