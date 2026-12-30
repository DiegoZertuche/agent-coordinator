// A linked thread read as a whole, as T3 really gives it: long, in parts, with what its coordinator wrote. A stand-in for the model, so it costs nothing: about a minute.
//   node test/live/whole-thread.ts [folder]
import { join } from "node:path";
import { Store } from "../../src/store.ts";
import { ROOT, set } from "./app.ts";
import { Page, cable } from "./client.ts";
import { model } from "./model.ts";
import { moveThread, newProject, newThread, ownFolder, report, until } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report(), TURNS = 45;
const ids = { project: "", long: "" };
const fake = await model(base, ({ last }) => {
  const asked = last.trim().split("\n").at(-1)!;
  if (last.includes("RESULT")) return last.includes("SECRET-OUTPUT") ? "**Done** with that." : "Nothing for you.";
  if (last.includes("LAUNCH")) return { tool: "mcp__t3-code__t3_thread_launch", input: { projectId: ids.project, title: "Launched", message: "The brief, with a WORK in it", runtimeMode: "full-access" } };
  if (last.includes("TELL")) return { tool: "mcp__t3-code__t3_thread_send", input: { threadId: ids.long, message: "Does it hold up in landscape?" } };
  if (last.includes("WORK")) return { says: "A remark on the way.", tool: "Bash", input: { command: "echo SECRET-OUTPUT # SECRET-COMMAND", description: "Work" } };
  return `Answer to: ${asked}`;
});
const { t3, owner, W, start, stopApp, finish, dir, keyless, stop } = await set(join(base, "app"), 3762, 4772, fake), line = await cable(t3.url), through = { COORDINATOR_T3_URL: line.url };
try {
  const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), elsewhere = await newProject(t3, "elsewhere"), coordinator = await newThread(owner, home, "Juniper (coordinator)");
  ids.project = work;
  await W.watch(coordinator);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", coordinator, "--project", work);
  if (added.code !== 0) throw new Error(added.text);
  const store = new Store(dir), { id: juniper } = store.projects()[0], rests = (id: string, turns: number) => until(`turn ${turns}`, () => W.ended(id).length >= turns && !W.running(id));
  store.board.addTask(juniper, { title: "Checkout", state: "working" });

  // A long one, whose first turns T3 gives only when it's asked for them.
  await W.watch(ids.long = await newThread(owner, work, "The long one"));
  store.board.link(juniper, 1, ids.long, "Make it fit.");
  for (let i = 1; i <= TURNS; i++) {
    await W.send(ids.long, i % 5 === 0 ? `Question ${i} with WORK` : `Question ${i}`);
    await rests(ids.long, i);
  }
  note(`a thread of ${TURNS} turns is there`);
  await W.send(coordinator, "LAUNCH");
  const { id: launched } = await until("the launched thread", async () => (await owner.t3.threads(true)).find((one: any) => one.title === "Launched"), 30_000) as { id: string };
  await W.watch(launched);
  await rests(launched, 1);
  await rests(coordinator, 1);
  store.board.link(juniper, 1, launched, "Work.");
  await W.send(coordinator, "TELL");
  await rests(ids.long, TURNS + 1);

  let page = await Page.open(await start(through)), other = page;
  await until("the threads", () => page.of(juniper)?.threads.length === 2, 30_000);
  const began = Date.now();
  await page.openThread(juniper, "h1");
  const items = (of = page) => of.talk(juniper, "h1")?.items ?? [], said = (of = page) => items(of).filter(({ behind }) => !behind).map((item) => item.text ?? item.html!);
  await until("its end", () => items().some(({ html }) => html?.includes("Does it hold up in landscape?")), 10_000);
  note(`it opened in ${Date.now() - began} ms, with ${items().length} of its entries`);
  const told = items().find(({ text }) => text === "Does it hold up in landscape?");
  check("what its coordinator wrote there with T3's own tool is from it", told?.who === "from" && told.from === "Juniper" && told.project === juniper, JSON.stringify(told));
  check("it opens with its end only", page.talk(juniper, "h1")!.hasOlder && !said().includes("Question 1"));

  // T3 is gone while an older part is on its way.
  const before = JSON.stringify(items());
  line.cut();
  const failed = await page.act(juniper, "older", { thread: "h1" });
  check("without T3 an older part doesn't come, and what's there stays", failed === 502 && JSON.stringify(items()) === before, String(failed));
  line.mend();
  await until("T3 is back", async () => page.status === "connected" && await page.act(juniper, "older", { thread: "h1" }) === 204, 30_000);
  let parts = 0;
  for (; page.talk(juniper, "h1")?.hasOlder !== false && parts < 60; parts++) {
    const had = items().length;
    if (await page.act(juniper, "older", { thread: "h1" }) === 204) await until("the next part", () => items().length > had || page.talk(juniper, "h1")?.hasOlder === false, 10_000);
  }
  const asked = said().filter((text) => /^Question \d+/.test(text)), whole = Array.from({ length: TURNS }, (_, i) => ((i + 1) % 5 === 0 ? `Question ${i + 1} with WORK` : `Question ${i + 1}`));
  check(`all ${TURNS} turns are there, each once and in order, after ${parts} parts`, JSON.stringify(asked) === JSON.stringify(whole), JSON.stringify(asked.slice(0, 3)));
  check("each has its answer, once", whole.every((text, i) => said().filter((one) => one === ((i + 1) % 5 === 0 ? "<p><strong>Done</strong> with that.</p>\n" : `<p>Answer to: ${text}</p>\n`)).length === ((i + 1) % 5 === 0 ? TURNS / 5 : 1)));
  const lines = items().filter(({ folds }) => folds), remarks = items().filter(({ behind }) => behind);
  check("the remarks stand behind a line of their turn", lines.length === TURNS / 5 && remarks.length === TURNS / 5 && remarks.every(({ behind }) => lines.some(({ id }) => id === behind)), JSON.stringify([lines.length, remarks.length, lines[0]?.text]));

  // Another page has another thread, and an app that was killed gives each its own again.
  await page.openThread(juniper, "h2");
  await until("the launched thread", () => page.talk(juniper, "h2")?.items.length);
  const [brief, , , reply] = page.talk(juniper, "h2")!.items;
  check("one that the coordinator launched begins with its brief", brief.who === "from" && brief.from === "Juniper" && brief.brief === true && brief.text === "The brief, with a WORK in it" && reply.html === "<p><strong>Done</strong> with that.</p>\n", JSON.stringify(page.talk(juniper, "h2")!.items));
  check("a page has only the thread that's open", page.talk(juniper, "h1") === undefined);
  await stopApp("SIGKILL");
  page.close();
  page = await Page.open(await start(through));
  await until("the threads again", () => page.of(juniper)?.threads.length === 2 && page.status === "connected", 30_000);
  check("after a new start nothing is open", page.talk(juniper, "h1") === undefined && page.talk(juniper, "h2") === undefined);
  await page.openThread(juniper, "h1");
  await until("its end again", () => items().length > 0);

  // It's moved to another T3 project while someone reads it.
  await moveThread(t3, join(base, "app", "window"), ids.long, elsewhere);
  const gone = await page.act(juniper, "older", { thread: "h1" });
  check("one that has moved gives no more parts", gone !== 204 && !page.raw.includes('"Question 1"'), String(gone));
  await until("it's gone from the page", () => page.talk(juniper, "h1") === undefined, 15_000);
  check("and is gone from the page", !page.of(juniper)!.threads.some(({ id }: any) => id === "h1"));
  const all = other.raw + page.raw;
  check("no command and no output ever reached a page", !/SECRET-(OUTPUT|COMMAND)/.test(all));
  check("the key is in nothing the app printed or sent", keyless(all));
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
