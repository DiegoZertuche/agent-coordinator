// The user writes to linked threads from the app, as T3 really takes it. A stand-in for the model, so it costs nothing: about a minute.
//   node test/live/write-thread.ts [folder]
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../../src/store.ts";
import { ROOT, set } from "./app.ts";
import { Page, cable } from "./client.ts";
import { model } from "./model.ts";
import { moveThread, newProject, newThread, ownFolder, report, sleep, until } from "./throwaway.ts";

const base = ownFolder(), go = join(base, "go"), { note, check, end } = report();
/** Where the coordinator launches a thread. */
const project = { id: "" };
const fake = await model(base, ({ last }) => {
  if (last.includes("RESULT")) return "Done with the work.";
  if (last.includes("LAUNCH")) return { tool: "mcp__t3-code__t3_thread_launch", input: { projectId: project.id, title: "Launched", message: "Begin", notifyOnCompletion: true, runtimeMode: "full-access" } };
  if (last.includes("WORK")) return { tool: "Bash", input: { command: `while [ ! -e '${go}' ]; do sleep 0.2; done`, description: "Work" } };
  if (last.includes("ASK")) return { tool: "Bash", input: { command: "touch asked", description: "Make a file" } };
  return `Answer to: ${last.trim().split("\n").at(-1)}`;
});
const { t3, owner, W, start, stopApp, finish, coord, dir, keyless, stop } = await set(join(base, "app"), 3765, 4776, fake), line = await cable(t3.url), through = { COORDINATOR_T3_URL: line.url };
try {
  const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), elsewhere = await newProject(t3, "elsewhere"), coordinator = await newThread(owner, home, "Juniper (coordinator)");
  await W.watch(coordinator);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", coordinator, "--project", work);
  if (added.code !== 0) throw new Error(added.text);
  const store = new Store(dir), { id: juniper } = store.projects()[0], ids: Record<string, string> = {}, names = ["resting", "working", "settled", "asking", "archived", "moved"];
  for (const [at, name] of names.entries()) {
    await W.watch(ids[name] = await newThread(owner, work, name, name === "asking" ? { runtimeMode: "approval-required" } : {}));
    store.board.addTask(juniper, { title: name, state: "working" });
    store.board.link(juniper, at + 1, ids[name], "Work.");
  }
  const h = (name: string) => `h${names.indexOf(name) + 1}`, of = (name: string) => W.view(ids[name]), listed = async (name: string): Promise<any> => (await owner.t3.threads(true)).find((one) => one.id === ids[name]);
  const mine = (name: string, text: string) => of(name).messages.filter((one: any) => one.role === "user" && one.text === text), rests = (name: string, turns: number) => until(`${name} to rest`, () => W.ended(ids[name]).length >= turns && !W.running(ids[name]), 30_000);
  await Promise.all(names.map((name) => W.send(ids[name], name === "working" ? "WORK" : "Begin")));
  await Promise.all(names.filter((name) => name !== "working").map((name) => rests(name, 1)));
  await W.command(ids.settled, { type: "thread.settle" });
  await W.command(ids.archived, { type: "thread.archive" });
  await moveThread(t3, join(base, "app", "window"), ids.moved, elsewhere);
  note("the threads are there");
  // One that the coordinator launched itself, so T3 tells it when that ends.
  project.id = work;
  await W.send(coordinator, "LAUNCH");
  const { id: launched } = await until("the launched thread", async () => (await owner.t3.threads(true)).find((one: any) => one.title === "Launched"), 30_000) as { id: string };
  names.push("launched");
  await W.watch(ids.launched = launched);
  await rests("launched", 1);
  const told = () => W.view(coordinator).messages.filter((one: any) => one.role === "user" && one.text.startsWith("The thread you launched"));
  await until("T3 to tell the coordinator", () => told().length === 1 && !W.running(coordinator), 30_000);
  store.board.addTask(juniper, { title: "launched", state: "working" });
  store.board.link(juniper, names.length, launched, "Work.");
  let page = await Page.open(await start(through));
  const write = (name: string, text: string, id: string = randomUUID()) => page.post(`projects/${juniper}/write`, { id, thread: h(name), text });
  await until("the threads", () => (page.of(juniper)?.threads.length ?? 0) >= 5, 30_000);
  note("the page has them");
  const turns = W.view(coordinator).runs.length;

  await page.act(juniper, "open", { thread: h("resting") });
  const first = await write("resting", "Can it be smaller?");
  await rests("resting", 2);
  const [message] = mine("resting", "Can it be smaller?"), run = of("resting").runs.find((one: any) => one.userMessageId === message?.id);
  check("a resting thread gets it as the user's own message, and answers", first.status === 204 && message?.createdBy === "user" && run?.status === "completed" && W.replies(ids.resting).includes("Answer to: Can it be smaller?"), JSON.stringify({ first, by: message?.createdBy, run: run?.status }));
  await until("the answer on the page", () => page.raw.includes("Answer to: Can it be smaller?"), 10_000);
  check("the page shows what was said there", page.raw.includes(`${juniper}:${h("resting")}`));

  const joined = await write("working", "Leave the footer out.");
  await sleep(1_000);
  check("a working one gets it in the turn that runs", joined.status === 204 && mine("working", "Leave the footer out.").length === 1 && W.running(ids.working) !== undefined);
  note(`in the working thread: ${JSON.stringify(of("working").runs.map((one: any) => one.status))}`);
  writeFileSync(go, "");
  await rests("working", 1);
  await until("its answer", () => /Leave the footer out\.|Done with the work\./.test(W.replies(ids.working)));

  check("one that's settled comes back and answers", (await write("settled", "One more thing")).status === 204 && await rests("settled", 2).then(() => true) && (await listed("settled")).settledOverride == null, JSON.stringify((await listed("settled")).settledOverride));

  await W.send(ids.asking, "ASK");
  await until("the request", async () => (await listed("asking")).pendingRuntimeRequest, 30_000);
  const asks = await write("asking", "Yes, do it");
  check("one that waits for a permission gets nothing, and still waits", asks.status === 409 && asks.body.error === "asks" && mine("asking", "Yes, do it").length === 0 && Boolean((await listed("asking")).pendingRuntimeRequest) && !existsSync(join(t3.work, "juniper", "asked")), JSON.stringify(asks));
  const archived = await write("archived", "Are you there?"), moved = await write("moved", "And you?");
  check("an archived one says so, and gets nothing", archived.status !== 204 && mine("archived", "Are you there?").length === 0, JSON.stringify(archived));
  check("one in another T3 project isn't there for the app", moved.status === 404 && mine("moved", "And you?").length === 0, JSON.stringify(moved));

  await write("launched", "A question for you");
  await rests("launched", 2);
  await sleep(5_000);
  check("T3 tells the coordinator about the turn it launched, and not about the user's", told().length === 1 && W.view(coordinator).runs.length === turns);

  // T3 takes it, and the app never hears of that. Then the page tries the same message again.
  const id = randomUUID(), sent = line.loseAnswerTo("Only once"), lost = write("resting", "Only once", id).catch(() => {}); // it fails as soon as the app is killed
  await sent;
  await until("T3 has it", () => mine("resting", "Only once").length === 1, 15_000);
  await stopApp("SIGKILL");
  await lost;
  page.close();
  page = await Page.open(await start(through));
  await until("the threads again", () => (page.of(juniper)?.threads.length ?? 0) >= 4 && page.status === "connected", 30_000);
  const again = await write("resting", "Only once", id);
  await rests("resting", 3);
  await sleep(1_000);
  check("sent again after a lost answer and a killed app, it's there once, with one turn", again.status === 204 && mine("resting", "Only once").length === 1 && W.ended(ids.resting).length === 3, JSON.stringify({ again, turns: W.ended(ids.resting).length }));

  check("the coordinator got no turn for any of it", W.view(coordinator).runs.length === turns);
  const { text } = await coord(join(t3.work, "juniper-home"), "change", "t1", "--now", "Going on.");
  check("it hears of it with its next command", ["Can it be smaller?", "Leave the footer out.", "One more thing", "Only once"].every((said) => text.includes(said)) && !text.includes("Yes, do it"), text);
  check("and only once", !(await coord(join(t3.work, "juniper-home"), "change", "t1", "--now", "Still.")).text.includes("Only once"));
  check("the key is in nothing the app printed or sent", keyless(page.raw));
  page.close();
  store.close();
} catch (error) {
  check(`it ran to its end: ${(error as Error).message}`, false);
} finally {
  await stop();
  line.close();
  fake.close();
}
end();
process.exit();
