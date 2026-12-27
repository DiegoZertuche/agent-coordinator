// What the user writes while a question is open, and a thread that waits for its own command, on a throwaway T3 with the app as a user runs it.
//   node test/live/written.ts [folder]    a stand-in for the model, so it costs nothing: about a minute
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../../src/store.ts";
import { ROOT, set } from "./app.ts";
import { Page } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, until } from "./throwaway.ts";

const { check, end } = report();
const base = ownFolder();
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");

let coord = "";
const flag = (name: string) => join(base, `go-${name}`), go = (name: string) => writeFileSync(flag(name), "");
const waitFor = (name: string) => `while [ ! -e '${flag(name)}' ]; do sleep 0.05; done`;
const fake = await model(base, ({ last }) => {
  const [, work] = /WORK-UNTIL-(\w+)/.exec(last) ?? [], [, behind] = /LEAVE-UNTIL-(\w+)/.exec(last) ?? [];
  // As T3 asks its agents to: it says that it waits for the command, so that its thread doesn't look finished.
  const [, task] = /RESULT[^]*background with ID: (\w+)/.exec(last) ?? [];
  if (task) return { tool: "mcp__t3-code__t3_background_wait", input: { taskIds: [task], waiting: true } };
  if (last.includes("RESULT")) return "Something else is done.";
  if (behind) return { tool: "Bash", input: { command: waitFor(behind), description: "Build", run_in_background: true } };
  if (work) return { tool: "Bash", input: { command: waitFor(work), description: "Work", timeout: 600_000 } };
  if (last.includes("CLOSE-Q1")) return { tool: "Bash", input: { command: `'${coord}' close q1 --answer "Blue"`, description: "Close the question" } };
  return last.includes("task-notification") ? "The build is done." : "Fine.";
});
const app = await set(join(base, "written"), 3784, 4766, fake), { t3, owner, W, dir, finish, start, stopApp, stop, said, keyless } = app;
coord = join(dir, "coord");
let page: Page | undefined;
try {
  const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), thread = await newThread(owner, home, "Juniper (coordinator)"), place = join(t3.work, "juniper-home");
  await W.watch(thread);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", thread, "--project", work);
  if (added.code !== 0) throw new Error(added.text);
  const store = new Store(dir), { id } = store.projects()[0], open = async () => { page?.close(); page = await Page.open(await start()); await until("the chat", () => page!.status === "connected" && page!.of(id)?.loaded, 40_000); };
  const cards = () => page!.of(id)!.cards.map((card) => card.question).join(), rest = (turns: number) => until("the turn's end", () => W.ended(thread).length >= turns && !W.running(thread), 60_000);
  /** The one in the chat. The others are only under their tasks and in the list. */
  const inChat = () => page!.of(id)!.cards.filter((card) => !card.away).map((card) => card.question).join();
  /** For half a second, so that a card that only flashes shows. */
  const stays = async (what: string) => { for (let i = 0; i < 25; i++, await sleep(20)) if (cards() !== what) return false; return true; };
  const ask = async (task: string, question: string) => { const { code, text } = await app.coord(place, "ask", task, question, "--why", "Both fit.", "--answer", "Blue", "--answer", "Green"); if (code !== 0) throw new Error(text); };
  await open();
  await app.coord(place, "add", "Welcome page", "--now", "Drawing.");
  await app.coord(place, "add", "Logo");
  await ask("t1", "Which colour?");
  await until("the card", () => cards() === "Which colour?", 5_000);

  await page!.send(id, "WORK-UNTIL-one");
  const sent = Date.now();
  await until("the card to step aside", () => cards() === "", 5_000);
  const took = Date.now() - sent;
  await until("the turn to work", () => fake.asked.some(({ last }) => last.includes("WORK-UNTIL-one")), 40_000);
  check("written in the app, the question steps aside and its project needs nobody", await stays("") && page!.of(id)!.mood !== "needs", `after ${took} ms`);
  check("coord still says that it's open", /q1\s+Which colour\?/.test((await app.coord(place)).text) && store.board.questions(id)[0].state === "open");
  await stopApp("SIGKILL");
  await open();
  check("the app is killed and started again: it's still aside", await stays(""));
  go("one");
  await rest(1);
  await until("it to need the user again", () => cards() === "Which colour?", 5_000);
  const order = page!.items(id);
  check("the turn ends without closing it: it's back under its task, and not in the chat", await stays("Which colour?") && inChat() === "" && order.at(-1)!.html!.includes("Something else is done."));

  // Asked during a turn, and then written in T3's own window into that same turn.
  await W.send(thread, "WORK-UNTIL-two");
  await until("the turn to work", () => fake.asked.some(({ last }) => last.includes("WORK-UNTIL-two")), 40_000);
  await ask("t2", "Which size?");
  await until("only the new one", () => cards() === "Which size?", 5_000);
  check("one that's asked after the message shows at once, and the older one waits", await stays("Which size?") && inChat() === "Which size?");
  await W.send(thread, "AND-THIS-TOO");
  await until("both to step aside", () => cards() === "", 5_000);
  check("written in T3 into a turn that already runs, both step aside", await stays(""), JSON.stringify(W.view(thread).visibleTurnItems.map(({ item }: any) => item).filter((item: any) => item.type === "user_message").map((item: any) => `${item.inputIntent} ${item.status}`)));
  go("two");
  await rest(2);
  await until("both back", () => cards().includes("size") && cards().includes("colour"), 5_000);
  check("both are back after it, and neither is in the chat", inChat() === "", cards());
  await stopApp("SIGKILL");
  await open();
  check("the app is killed and started again: they're still not in the chat", await stays("Which colour?,Which size?") && inChat() === "", cards());
  const { text: said1 } = await app.coord(place), { text: said2 } = await app.coord(place, "ask", "q1");
  await until("it to be back", () => inChat() === "Which colour?", 5_000);
  check("coord says which ones aren't in the chat, and brings one back", said1.includes("no longer in the chat: q1, q2.") && said2.startsWith("q1 is back in the chat"), said2.split("\n").at(-1));

  // Asked while a message of the user waits for its turn. Then so much happens that T3 no longer sends that turn after a start.
  const ended = W.ended(thread).length;
  await t3.t3("thread", "send", thread, "WORK-UNTIL-three");
  await until("the turn to work", () => fake.asked.some(({ last }) => last.includes("WORK-UNTIL-three")), 40_000);
  await W.queue(thread, "WAITS-ITS-TURN");
  await app.coord(place, "add", "Shop");
  await ask("t3", "Which shelf?");
  await until("the new one", () => cards() === "Which shelf?", 5_000);
  await sleep(1_000);
  go("three");
  await rest(ended + 2);
  await until("the others under their tasks", () => cards().includes("size"), 5_000);
  check("asked while the user's message waited for its turn, a question stays in the chat", inChat() === "Which shelf?", cards());
  await stopApp("SIGKILL");
  for (let i = 0; i < 12; i++) await t3.t3("thread", "send", thread, `Note ${i}`), await until("its turn", () => W.ended(thread).length > ended + 2 + i && !W.running(thread), 20_000);
  await open();
  await sleep(2_000);
  check("also after a restart, when T3 no longer sends that turn", inChat() === "Which shelf?" && !(await app.coord(place)).text.includes("q3."), cards());
  await app.coord(place, "close", "q3");
  await app.coord(place, "ask", "q1");
  await until("the first one again", () => inChat() === "Which colour?", 5_000);

  const before = W.ended(thread).length, frames = page!.raw.length;
  await page!.send(id, "CLOSE-Q1");
  await rest(before + 1);
  await until("the other one", () => cards() === "Which size?", 5_000);
  check("the coordinator closes one: that one is gone for good and never came back in between, and the other one is back", await stays("Which size?") && !page!.raw.slice(frames).includes(`"question":"Which colour?"`));

  // What the app or another coordinator says goes this way.
  const turns = W.ended(thread).length;
  await t3.t3("thread", "send", thread, "WORK-UNTIL-note");
  await until("the note's turn", () => W.running(thread) !== undefined, 20_000);
  check("a message that isn't from the user hides nothing", await stays("Which size?") && W.view(thread).messages.at(-1).createdBy !== "user");
  await page!.send(id, "QUEUED-OR-JOINED");
  await until("it to step aside", () => cards() === "", 5_000);
  await sleep(1_000);
  await page!.act(id, "stop", { runId: page!.of(id)!.runId });
  await until("the end", () => W.ended(thread).length > turns && !W.running(thread), 40_000);
  await until("the card to come back", () => cards() === "Which size?", 40_000);
  check("a turn that's stopped brings it back", await stays("Which size?"), W.ended(thread).at(-1).status);

  const worker = await newThread(owner, work, "Build it"), of = () => page!.of(id)!.threads[0]?.state;
  await W.watch(worker);
  await app.coord(place, "link", "t1", worker, "--asked", "Build it.");
  await W.send(worker, "LEAVE-UNTIL-build");
  await until("its turn to end", () => W.ended(worker).length === 1 && !W.running(worker), 60_000);
  const left = () => W.view(worker).providerThreads.flatMap((one: any) => one.pendingBackgroundTasks ?? []), tasks = JSON.stringify(left()), listed = (await owner.t3.threads(true)).find((one: any) => one.id === worker);
  await sleep(1_500);
  check("a thread whose turn is over but that waits for its own command is working", left().length === 1 && left()[0].awaited === true && of() === "working", `${tasks}; T3's list says ${listed?.status}`);
  go("build");
  await until("it to be done", () => of() === "done", 60_000);
  check("and done once that's through", left().length === 0 && W.replies(worker).includes("The build is done."), `${W.ended(worker).length} turns`);
  check("the key for T3 is in nothing the page got, nor in what the app and coord printed", keyless(page!.raw));
  store.close();
} catch (error) {
  check("the check ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
} finally {
  page?.close();
  await stop();
  fake.close();
}
end();
process.exit();
