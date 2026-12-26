// Stage 3 with a real model on a throwaway T3: New project from the page to the hello, a worker, a suggestion that a tap
// applies, and a compaction. About 8 short turns.
//   node test/live/instructions.ts [folder]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { Store } from "../../src/store.ts";
import { problemsOf, sideways, windowOf } from "../look.ts";
import { set } from "./app.ts";
import { ownFolder, report, sleep, until } from "./throwaway.ts";

const { note, check, end } = report();
const base = ownFolder();
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");

const { home, t3, dir, start, keyless, said, owner, W, stop } = await set(join(base, "real"), 3792, 4753), browser = await chromium.launch({ channel: "chrome" });
try {
  // The words say later which files a chat has. The low effort keeps this cheap.
  const store = new Store(dir), { pages } = store, ways = pages.current("ways")!.body;
  pages.addVersion({ page: "ways", projectId: null, name: null, body: `${ways.replace("with `high` effort", "with `low` effort").trimEnd()}\n\n## Test words\n- The word of the ways of working is OTTER.\n`, by: "user", suggestedBy: null, label: "Test" });
  const link = await start(), context = await browser.newContext(windowOf("wide")), page = await context.newPage(), problems = problemsOf(page, new URL(link).origin);
  page.setDefaultTimeout(20_000);
  const view = page.locator("#view"), shot = (name: string) => page.screenshot({ path: join(home, `${name}.png`) });
  const press = async (name: string) => { const button = view.getByRole("button", { name, exact: true }); await button.scrollIntoViewIfNeeded(); await sleep(500); await button.click(); };
  await page.goto(link);
  await page.getByLabel("Name").fill("Picnic Club");
  await page.getByLabel("What’s it for?").fill("Plan summer picnics. The word of the project is CEDAR.");
  await page.getByLabel("Folder").fill(join(home, "Projects", "picnic-club"));
  await shot("form");
  await press("Create");
  await view.locator(".hello .msg.them").waitFor({ timeout: 90_000 });
  const [project] = store.projects(), id = project.id, coordinator = project.threadId, place = join(home, "Coordinators", "picnic-club");
  await W.watch(coordinator);
  await until("the turn to end", () => W.ended(coordinator).length === 1);
  await sleep(500);
  await shot("hello");
  check("New project ran from the page to the hello", W.view(coordinator).messages.length >= 2, W.replies(coordinator).slice(0, 300));

  const requests: any[] = [], watch = setInterval(() => { for (const request of W.view(coordinator).runtimeRequests) if (!requests.some((entry) => entry.id === request.id)) requests.push(request); }, 100);
  await page.locator("#text").fill(`This only tests the app, so do these four things and nothing else:
1. With \`coord\`, add the task "Welcome page".
2. Start one worker with t3_thread_launch, in a worktree of its own, with exactly this prompt: "This is a test. Don't use any tool. Which test words, such as the word of the project, do your instruction files give you? Reply with only the words, or with NONE."
3. Link that thread to the task with \`coord\`.
4. With \`coord\`, suggest a new line for the ways of working, under "Test words": "The word of the day is HERON." The question is "Add the word of the day?"
Then end your reply as \`coord\` tells you to.`);
  await page.locator("#text").press("Enter");
  await view.locator(".ask.sug").waitFor({ timeout: 180_000 });
  await until("the turn to end", () => W.ended(coordinator).length === 2 && !W.running(coordinator), 120_000);
  await sleep(500);
  await shot("suggestion");
  const { board } = store, [task] = board.tasks(id), links = board.links(id), threads = await owner.t3.threads(true) as any[], mine = threads.filter((thread) => thread.projectId === project.t3ProjectId), worker = mine[0];
  check("in auto mode, and without asking for permission, it kept its list with coord", W.view(coordinator).thread.runtimeMode === "auto" && requests.length === 0 && task?.title === "Welcome page" && links.length === 1, `${JSON.stringify(board.tasks(id).map(({ title, state }) => [title, state]))} ${requests.map((request) => JSON.stringify(request)).join(" ").slice(0, 400)}`);
  check("its worker landed in the project's T3 project, in a worktree of its own, and is linked", mine.length === 1 && worker.worktreePath !== null && links[0]?.threadId === worker.id, `${worker?.id} ${worker?.worktreePath}`);
  const ending = W.replies(coordinator).trimEnd().split("\n").at(-1)!;
  check("its reply ends with the line for T3, and the page shows the card instead", ending === "Add the word of the day? Open the app to tap Add or Don't." && !(await view.locator(".log").textContent())!.includes("Open the app to tap"), ending);
  const file = () => readFileSync(join(place, "ways-of-working.md"), "utf8");
  check("nothing changed before the tap", !file().includes("HERON"));
  await press("Add");
  await until("the file", () => file().includes("The word of the day is HERON."), 15_000);
  const told = await until("the note", () => W.view(coordinator).messages.find((message: any) => message.role === "user" && message.text.startsWith("Your instructions changed.")), 60_000);
  await until("its turn to end", () => !W.running(coordinator) && W.ended(coordinator).length >= 3, 90_000);
  check("the tap applied it, and the coordinator got a note that isn't from the user", told.createdBy === "agent" && told.text.includes("HERON") && W.view(coordinator).thread.runtimeMode === "auto", W.view(coordinator).messages.at(-1).text.slice(0, 200));

  const turn = async (text: string) => {
    const from = W.ended(coordinator).length;
    await W.send(coordinator, text);
    await until("the turn", () => W.ended(coordinator).length > from && !W.running(coordinator), 120_000);
    return W.view(coordinator).messages.filter((message: any) => message.role === "assistant").at(-1).text as string;
  };
  await turn("/compact");
  check("the chat was compacted", W.view(coordinator).turnItems.some((item: any) => item.type === "compaction"));
  const knows = await turn("This is a test. Without using any tool, from your instruction files: the word of the ways of working, the word of the project, the word of the day, your thread ID, and whether you may edit code in the project yourself. One line each, only the answers.");
  check("after the compaction it knows its rules, also the one that changed after its chat began", ["OTTER", "CEDAR", "HERON", coordinator].every((word) => knows.includes(word)) && /\bno\b|not|don.t/i.test(knows), JSON.stringify(knows));
  await W.watch(worker.id);
  await until("the worker", () => W.ended(worker.id).length >= 1, 90_000);
  const words = W.replies(worker.id);
  check("the worker knows none of it", !/OTTER|CEDAR|HERON/.test(words) && /NONE/.test(words), JSON.stringify(words.slice(0, 200)));
  clearInterval(watch);
  await shot("end");
  check("no script errors, no outside requests, nothing sideways, and the key for T3 is nowhere", problems.length === 0 && (await sideways(page)).length === 0 && keyless(await page.content()), problems.join(", "));
  note(`turns: ${W.view(coordinator).runs.length} of the coordinator, ${W.view(worker.id).runs.length} of the worker`);
  writeFileSync(join(home, "threads.json"), JSON.stringify([W.view(coordinator), W.view(worker.id)], null, 1));
  store.close();
} catch (error) {
  check("the real run went to its end", false, `${(error as Error).stack}\n${said.text.slice(-800)}`);
} finally {
  await browser.close();
  await stop();
}
end();
process.exit();
