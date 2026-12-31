// How full a coordinator's session is, as T3 really says it: when it comes, that it follows a reply, drops after a compaction, and never shows one model's size
// for another. The real Claude Code and the real Codex, each with a stand-in for its model, so it costs nothing: about 15 seconds.
//   node test/live/context.ts [folder]
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tell } from "../../src/changes.ts";
import { Store } from "../../src/store.ts";
import { connect } from "../../src/t3.ts";
import { ROOT, set } from "./app.ts";
import { Page, Window } from "./client.ts";
import { codexModel } from "./codex-model.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, until as patiently } from "./throwaway.ts";

const base = ownFolder(), { check, end } = report(), until: typeof patiently = (what, look, ms = 30_000) => patiently(what, look, ms);
const gate = (name: string) => { const file = join(base, name); return { open: () => writeFileSync(file, ""), opened: () => until(`the go for ${name}`, () => existsSync(file), 60_000) }; };
const tool = gate("tool"), helper = gate("helper"), long = gate("long"), back = gate("back"), second = gate("second");
/** What the model says it was sent. A subagent says something else, so the two can't be taken for each other. */
let used = 0;
const isHelper = (all: string) => JSON.stringify(JSON.parse(all).messages[0]).includes("SUBTASK");
let helperAsked = 0, longAsked = false, backAsked = false, waits = false;
const fake = await model(base, async ({ last, all }) => {
  if (isHelper(all)) {
    if (++helperAsked === 1) return { tool: "Bash", input: { command: "echo one" } };
    await helper.opened();
    return "The helper is done.";
  }
  if (last.includes("BACK HERE")) { backAsked = true; await back.opened(); return "Nothing for you."; }
  if (last.includes("A SECOND TOOL")) return { tool: "Bash", input: { command: "echo three" } };
  if (last.includes("USE A TOOL")) return { tool: "Bash", input: { command: "echo two" } };
  if (last.includes("ASK A HELPER")) return { tool: "Agent", input: { description: "Look", prompt: "SUBTASK", subagent_type: "general-purpose", run_in_background: false } };
  if (last.includes("RESULT") && all.includes("USE A TOOL") && !all.includes("ASK A HELPER")) await tool.opened();
  if (last.includes("RESULT") && last.includes("three")) { waits = true; await second.opened(); }
  if (last.includes("A LONG ONE")) { longAsked = true; await long.opened(); }
  return "Nothing for you.";
}, ({ last, all }) => (isHelper(all) ? 900_000 : last.includes("USE A TOOL") && !last.includes("BACK HERE") ? 251_000 : used));
let codexUsed = 0;
const codex = await codexModel(base, () => "Nothing for you.", () => codexUsed);
const { t3, owner, W: first, start, stopApp, finish, dir, stop } = await set(join(base, "app"), 3761, 4779, { ...fake, codex });
let W = first;
try {
  const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), chat = await newThread(owner, home, "Juniper (coordinator)");
  await W.watch(chat);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", chat, "--project", work);
  if (added.code !== 0) throw new Error(added.text);
  const store = new Store(dir), { id } = store.projects()[0];
  tell(store, id); // so no note of the app begins a turn of its own
  store.close();
  let page = await Page.open(await start());
  const now = () => page.of(id)?.context ?? null, says = () => now()?.says ?? null, shown = () => JSON.stringify(now());
  const pick = async (provider: string, name: string, effort?: string) => {
    const { status } = await page.post(`projects/${id}/model`, { provider, model: name, effort });
    if (status !== 204) throw new Error(`${name} wasn't taken: ${status}`);
    await until(name, () => W.view(chat).thread.modelSelection.model === name && page.of(id)?.model?.model === name);
  };
  const turns = () => W.ended(chat).length;
  const turn = async (text: string) => { const n = turns(); await page.send(id, text); await until(`the end of "${text}"`, () => turns() > n && !W.running(chat)); };
  /** Waits for the numbers, and says what was there if they don't come. */
  const comes = async (what: string, numbers: string | null, percent?: number) => {
    await until(what, () => page.of(id)?.loaded && says() === numbers && now()?.percent === percent).catch(() => {});
    check(what, says() === numbers && now()?.percent === percent, shown());
  };
  await until("the models", () => ["claudeAgent", "codex"].every((name) => page.of(id)?.models?.some(({ provider, models }) => provider === name && models.length > 1)));

  check("before the first reply there's nothing", page.of(id)!.loaded && now() === null, shown());
  used = 142_000;
  await turn("One");
  await comes("after it, what T3 said", "142k of 1M", 14);

  used = 312_000;
  const n = turns();
  await page.send(id, "USE A TOOL");
  await comes("it follows during a reply, while a tool is used", "251k of 1M", 25);
  check("and the reply is still running then", W.running(chat) !== undefined && turns() === n);
  tool.open();
  await comes("and goes on with it", "312k of 1M", 31);
  await until("the end of it", () => turns() > n && !W.running(chat));

  const before = turns();
  await page.send(id, "ASK A HELPER");
  await until("the subagent, after its first answer", () => helperAsked === 2);
  check("a subagent's own number doesn't show", says() === "312k of 1M", shown());
  used = 330_000;
  helper.open();
  await until("the end of it", () => turns() > before && !W.running(chat));
  await comes("also not after it", "330k of 1M", 33);

  await pick("claudeAgent", "claude-opus-5-6", "high");
  check("another effort keeps it", says() === "330k of 1M", shown());

  await turn("/compact");
  await until("a drop", () => (now()?.percent ?? 100) < 5).catch(() => {});
  const compacted = W.view(chat).visibleTurnItems.map((row: any) => row.item).findLast((item: any) => item.type === "compaction");
  check("after a compaction it drops to what T3 says is left", compacted?.status === "completed" && now()?.percent === Math.round(compacted.afterTokenCount / 10_000), `${shown()}, T3: ${compacted?.beforeTokenCount} → ${compacted?.afterTokenCount}`);
  used = 18_000;
  await turn("After it");
  await comes("and the next reply says its own", "18k of 1M", 2);

  await stopApp();
  page.close();
  page = await Page.open(await start());
  await comes("the app started again shows the same", "18k of 1M", 2);
  await t3.stop();
  await until("the page to know that T3 is away", () => page.status !== "connected");
  await t3.start();
  await until("T3 again", () => page.status === "connected");
  await comes("and so it does after T3 was away", "18k of 1M", 2);
  const window = await connect({ t3Url: t3.url, dir: join(base, "app", "window") }); // T3's window from before was cut off
  W = new Window(window);
  await W.watch(chat);

  const small = "claude-haiku-4-5";
  await page.send(id, "A LONG ONE");
  await until("a running reply", () => longAsked);
  used = 40_000;
  await page.post(`projects/${id}/model`, { provider: "claudeAgent", model: small });
  await comes("a smaller model picked during a reply: nothing at once", null);
  long.open();
  await until("T3 to have it", () => W.view(chat).thread.modelSelection.model === small && !W.running(chat));
  check("and nothing once that reply is over", now() === null, shown());
  await turn("On the small one");
  await comes("until its own first reply, with its own size", "40k of 200k", 20);

  const offered = page.of(id)!.models!.find(({ provider }) => provider === "codex")!.models.map(({ model }) => model);
  await pick("codex", "gpt-6.3-astra");
  await comes("another provider: nothing", null);
  codexUsed = 100_000;
  await turn("Hello Codex");
  await comes("until it says its own", "100k of 258k", 39);
  codexUsed = 120_000;
  await turn("Again");
  await comes("Codex follows too", "120k of 258k", 46);
  await turn("/compact");
  await until("a drop", () => (now()?.percent ?? 100) < 46).catch(() => {});
  const its = W.view(chat).visibleTurnItems.map((row: any) => row.item).findLast((item: any) => item.type === "compaction");
  check("and drops after a compaction", its?.status === "completed" && now()?.percent === Math.round(its.afterTokenCount / 2_584), `${shown()}, T3: ${its?.beforeTokenCount} → ${its?.afterTokenCount}`);

  await pick("codex", offered.findLast((name) => name !== "gpt-6.3-astra")!);
  await comes("another model of Codex: nothing", null);
  codexUsed = 30_000;
  const seen = new Set<string | null>(), look = setInterval(() => seen.add(says()), 10);
  await turn("On the other one");
  await until("its numbers", () => now() !== null);
  clearInterval(look);
  check("until it says its own, and never the numbers from before", [...seen].every((one) => one === null || one.startsWith("30k of ")) && says()!.startsWith("30k of "), JSON.stringify([...seen]));

  await pick("claudeAgent", small);
  await comes("back at Claude: nothing", null);
  used = 44_000;
  await page.send(id, "BACK HERE");
  await until("a running reply", () => backAsked && W.running(chat) && page.of(id)!.replying);
  check("also nothing while it hasn't answered yet", now() === null, shown());
  back.open();
  await comes("until it says its own", "44k of 200k", 22);
  await until("the end of it", () => !W.running(chat));

  await pick("claudeAgent", "claude-opus-5-6");
  await comes("another model: nothing", null);
  used = 55_000;
  await turn("Back again");
  await comes("until it says its own again", "55k of 1M", 6);

  // T3's window can begin a running reply again, and with another model.
  used = 312_000;
  await page.send(id, "A SECOND TOOL");
  await comes("a running reply says its own", "312k of 1M", 31);
  await until("its next answer", () => waits);
  used = 50_000;
  await W.send(chat, "BEGUN AGAIN", { deliveryIntent: "restart", dispatchMode: { type: "restart_active", targetRunId: W.running(chat).id }, modelSelection: { instanceId: "claudeAgent", model: small, options: [] } });
  await until("T3 to begin it again", () => W.running(chat)?.modelSelection.model === small && page.of(id)?.model?.model === small);
  check("begun again with a smaller model: nothing until that has said its own", now() === null, shown());
  await window.close();
  page.close();
} catch (error) {
  check(`it ran to its end: ${(error as Error).stack}`, false);
} finally {
  await stop();
  fake.close();
  codex.close();
}
end();
process.exit();
