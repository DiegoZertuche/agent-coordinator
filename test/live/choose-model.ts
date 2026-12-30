// The user changes the model, the effort and the provider of a coordinator, as T3 really takes it. A stand-in for Claude's model, and Codex gets no turn, so it costs nothing: about 15 seconds.
//   node test/live/choose-model.ts [folder]
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../../src/store.ts";
import { connect } from "../../src/t3.ts";
import { ROOT, set } from "./app.ts";
import { Page, cable } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, until as patiently } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report(), go = join(base, "go"), until: typeof patiently = (what, look, ms = 20_000) => patiently(what, look, ms);
/** What the model was asked for, by the last line it was sent. */
const ran: { model: string; effort: string | undefined; last: string }[] = [];
const fake = await model(base, async ({ last, all }) => {
  const body = JSON.parse(all);
  ran.push({ model: body.model, effort: body.output_config?.effort, last: last.slice(-200) });
  if (last.includes("A LONG ONE")) await until("the end of the reply", () => existsSync(go));
  return "Nothing for you.";
});
const { t3, owner, W, start, stopApp, finish, dir, keyless, stop } = await set(join(base, "app"), 3764, 4777, fake), line = await cable(t3.url), through = { COORDINATOR_T3_URL: line.url };
try {
  const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), chat = await newThread(owner, home, "Juniper (coordinator)", { runtimeMode: "auto" });
  await W.watch(chat);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", chat, "--project", work);
  if (added.code !== 0) throw new Error(added.text);
  const store = new Store(dir), { id } = store.projects()[0], has = () => W.view(chat).thread.modelSelection, said = () => JSON.stringify(has());
  const value = (name: string) => has().options?.find((one: any) => one.id === name)?.value;
  let page = await Page.open(await start(through));
  const shows = () => page.of(id)?.model, tap = (provider: string, name: string, effort?: string) => page.post(`projects/${id}/model`, { provider, model: name, effort });
  const rests = (turns: number) => until("a turn", () => W.ended(chat).length >= turns && !W.running(chat), 30_000), asked = (text: string) => ran.find(({ last }) => last.includes(text));
  await until("the models on the page", () => (page.of(id)?.models?.find(({ provider }) => provider === "claudeAgent")?.models.length ?? 0) > 1, 20_000);
  await until("Codex", () => page.of(id)!.models!.some(({ provider }) => provider === "codex"), 15_000).catch(() => {}); // T3 may need a moment to look at it, or it isn't here
  await page.post("models");
  const { models } = page.of(id)!;
  note(models!.map(({ name, models }) => `${name}: ${models.map(({ label }) => label).join(", ")}`).join("; "));
  const claude = models!.find(({ provider }) => provider === "claudeAgent")!.models, codex = models!.find(({ provider }) => provider === "codex"), other = claude.find(({ model }) => model.includes("sonnet"))!.model;
  check("the page shows what T3 has", shows()?.model === "claude-opus-5-6" && shows()?.effort === "low" && claude.find(({ on }) => on)?.model === "claude-opus-5-6", JSON.stringify(shows()));

  check("another model is taken", (await tap("claudeAgent", other)).status === 204);
  await until("T3 to have it", () => has().model === other);
  check("the effort stays, and so does the permission mode", value("effort") === "low" && W.view(chat).thread.runtimeMode === "auto", said());
  await page.send(id, "First words");
  await rests(1);
  check("the next reply runs on it", asked("First words")?.model === other && asked("First words")?.effort === "low", JSON.stringify(asked("First words")));

  // T3's own window gives it a setting that the app knows nothing of.
  await W.command(chat, { type: "thread.model-selection.set", modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "fastMode", value: true }, { id: "effort", value: "medium" }] } });
  await until("the page to follow", () => shows()?.model === "claude-opus-5-5" && shows()?.effort === "medium");
  check("a change in T3's own window shows here, also an older model", page.of(id)!.models!.some(({ models }) => models.some((one) => one.on && one.model === "claude-opus-5-5")));
  await tap("claudeAgent", "claude-opus-5-5", "high");
  await until("T3 to have the effort", () => value("effort") === "high");
  check("another effort leaves the rest as it is", value("fastMode") === true && has().model === "claude-opus-5-5", said());

  await page.send(id, "A LONG ONE");
  await until("a running turn", () => asked("A LONG ONE") && W.running(chat));
  const before = said();
  await tap("claudeAgent", "claude-opus-5-6");
  await tap("claudeAgent", "claude-opus-5-6", "low");
  await until("the page to show it", () => shows()?.effort === "low" && shows()?.waits);
  await sleep(1_500);
  check("during a reply T3 keeps what it had, and the page says from when it counts", said() === before && W.running(chat) !== undefined);
  writeFileSync(go, "");
  await rests(2);
  await until("T3 to have the last of both", () => has().model === "claude-opus-5-6" && value("effort") === "low");
  check("the reply ran on the model it began with", W.ended(chat).at(-1).modelSelection.model === "claude-opus-5-5" && asked("A LONG ONE")!.effort === "high");

  // T3 takes it, and the app never hears of that.
  const sent = line.loseAnswerTo("thread.model-selection.set"), lost = tap("claudeAgent", other).catch(() => {}); // it fails as soon as the app is killed
  await sent;
  await until("T3 to have it", () => has().model === other, 15_000);
  await stopApp("SIGKILL");
  await lost;
  page.close();
  await W.command(chat, { type: "thread.model-selection.set", modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "medium" }] } });
  page = await Page.open(await start(through));
  await until("the page again", () => page.status === "connected" && shows()?.effort === "medium", 30_000);
  await sleep(3_000);
  check("after a lost answer and a killed app, a later change in T3 stays", has().model === "claude-opus-5-6" && value("effort") === "medium", said());

  await t3.stop();
  await until("the page to know that T3 is away", () => page.status !== "connected", 30_000);
  const away = await tap("claudeAgent", other);
  check("without T3 a tap says so and changes nothing", away.status === 503 && shows()?.model === "claude-opus-5-6", JSON.stringify([away, shows()]));
  await t3.start();
  await until("T3 again", () => page.status === "connected" && page.of(id)?.loaded, 20_000);
  const again = await connect({ t3Url: t3.url, dir: join(base, "app", "window") }); // T3's window from before was cut off
  const listed = async (threadId: string): Promise<any> => (await again.t3.threads(true)).find((one) => one.id === threadId);
  check("and nothing of it is caught up on", (await listed(chat)).modelSelection.model === "claude-opus-5-6");

  if (codex) {
    const { model: name } = codex.models.at(-1)!;
    check("the other provider is taken", (await tap("codex", name)).status === 204);
    await until("T3 to have it", async () => (await listed(chat)).modelSelection.instanceId === "codex", 30_000);
    const { modelSelection: now, runtimeMode } = await listed(chat);
    check("with the same effort under its own name, and the same permission mode", now.model === name && now.options.find((one: any) => one.id === "reasoningEffort")?.value === "medium" && runtimeMode === "auto", JSON.stringify([now, runtimeMode]));
    await until("the page to say who takes over", () => shows()?.handoff === codex.name, 10_000);
    await tap("claudeAgent", "claude-opus-5-6");
    await until("T3 to have Claude again", async () => (await listed(chat)).modelSelection.instanceId === "claudeAgent", 30_000);
    await until("the page to say nothing more", () => shows()?.handoff === null, 10_000);
    await page.send(id, "Back again");
    await until("the answer", () => asked("Back again") !== undefined, 30_000);
    check("and back, where the next reply runs", asked("Back again")!.model === "claude-opus-5-6", JSON.stringify(asked("Back again")));
  } else note("Codex isn't usable in T3 here, so the change of provider wasn't tried");

  const made = await page.post("new", { id: randomUUID(), name: "Picnic Club", purpose: "Plan summer picnics.", folder: join(base, "picnic"), model: { provider: "claudeAgent", model: other, effort: "max" } });
  if (made.status !== 204) throw new Error(JSON.stringify(made));
  const its = await until("the new coordinator", () => store.projects().find((one) => one.name === "Picnic Club"), 20_000);
  await until("its hello", () => ran.some((one) => one.model === other && one.effort === "max"), 20_000);
  const fresh = await listed(its.threadId);
  check("a new coordinator begins on the model picked for it, in auto mode", made.status === 204 && fresh.modelSelection.model === other && fresh.runtimeMode === "auto", JSON.stringify([made, fresh.modelSelection]));
  check("Ways of working says what it said", store.pages.versions("ways").length === 1 && existsSync(join(base, "picnic")));
  check("the key is in nothing the app printed or sent", keyless(page.raw));
  await again.close();
  page.close();
  store.close();
} catch (error) {
  check(`it ran to its end: ${(error as Error).stack}`, false);
} finally {
  await stop();
  line.close();
  fake.close();
}
end();
process.exit();
