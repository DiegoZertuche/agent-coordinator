// Tasks, threads and answers on throwaway T3s: a coordinator that keeps its list with coord, and answers from the page.
//   node test/live/board.ts [folder]             both parts, side by side
//   node test/live/board.ts [folder] --no-model  only the part without a model
// The other part calls a model: about 4 short turns.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator } from "playwright-core";
import { Store } from "../../src/store.ts";
import { Declined, connect } from "../../src/t3.ts";
import { problemsOf, sideways, windowOf } from "../look.ts";
import { ROOT, set } from "./app.ts";
import { Page, Window, cable } from "./client.ts";
import { moveThread, newProject, newThread, ownFolder, report, sleep, until, words } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report();

/** What needs no model: its agent command is a stand-in that fails at once. */
async function withoutModel() {
  const bin = join(base, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const { t3, dir, finish, start, stopApp, coord, keyless, owner, W, stop } = await set(join(base, "free"), 3797, 4757, { command: join(bin, "claude") });
  let page: Page | undefined, line: Awaited<ReturnType<typeof cable>> | undefined;
  try {
    const home = await newProject(t3, "home"), builders = await newProject(t3, "builders"), elsewhere = await newProject(t3, "elsewhere");
    const coordinator = await newThread(owner, home, "Coordinator"), worker = await newThread(owner, builders, "Build it"), foreign = await newThread(owner, elsewhere, "FOREIGN-TITLE");
    await W.watch(coordinator);
    await W.watch(worker);
    const added = await finish(ROOT, "add", "--name", "One", "--thread", coordinator, "--project", builders);
    check("npm run add puts the project on the list and writes coord", added.code === 0 && existsSync(join(dir, "coord")));

    line = await cable(t3.url);
    const signIn = async (link: string) => { page = await Page.open(link); await until("the connection", () => page!.status === "connected", 20_000); return page; };
    await signIn(await start({ COORDINATOR_T3_URL: line.url }));
    const id = page!.projects()[0];
    check("the project and the connection to T3 are there", page!.of(id)!.name === "One");
    await until("the chat", () => page!.of(id)!.loaded);
    const cwd = join(t3.work, "home");
    const notes = [
      await coord(cwd, "add", "Welcome page", "--now", "Not started yet."), await coord(cwd, "link", "t1", worker, "--asked", "Draw the first version."),
      await coord(cwd, "link", "t1", foreign, "--asked", "x"),
    ];
    await until("the thread on the page", () => page!.of(id)!.threads.length === 1, 10_000);
    check("coord finds its project by its folder, and the open page shows the task and its thread", notes.every(({ code }) => code === 0) && page!.of(id)!.tasks[0].title === "Welcome page" && page!.of(id)!.threads[0].title === "Build it");
    const about = await until("coord to say why", async () => { const { text } = await coord(cwd); return text.includes(foreign) && /another T3 project|isn't in this project|other project/i.test(text) && text; }, 10_000);
    check("a thread of another T3 project is linked nowhere, and coord says so", !page!.raw.includes("FOREIGN") && about.includes(foreign));

    const from = Date.now();
    await coord(cwd, "change", "t1", "--now", "Drawing.", "--state", "working");
    await until("the change", () => page!.of(id)!.tasks[0].state === "working", 3000);
    check("a change with coord is on the page within about a second", Date.now() - from < 1500, `${Date.now() - from}ms, with coord's own start`);

    // The thread is moved away while it's followed.
    await moveThread(t3, join(base, "free", "window"), worker, elsewhere);
    await until("the thread to leave the page", () => page!.of(id)!.threads.length === 0, 10_000);
    const size = page!.raw.length;
    await W.send(worker, "SECRET-AFTER-MOVE");
    await sleep(1500);
    check("a thread that moves to another project is gone from the page at once, with what's said there", !page!.raw.slice(size).includes("SECRET-AFTER-MOVE"));
    await until("its turn to end", () => W.ended(worker).length === 1);
    await moveThread(t3, join(base, "free", "window"), worker, builders);
    await until("the thread to come back", () => page!.of(id)!.threads.length === 1, 80_000); // the app looks at each thread once a minute
    check("moved back, it's there again", true);

    const ask = async (question: string) => {
      const { text } = await coord(cwd, "ask", "t1", question, "--why", "Both fit.", "--answer", "Yes", "--answer", "No");
      const card = await until("the card", () => page!.of(id)!.cards.find((entry) => entry.question === question), 5000);
      return { text, card };
    };
    const mine = (text: string) => W.view(coordinator).messages.filter((message: any) => message.role === "user" && message.text === text);
    const first = await ask("Is it blue?");
    check("coord ask prints the line to end the reply with", first.text.includes("Is it blue? (Yes / No)"));
    const taps = await Promise.all([0, 0, 1].map((pick) => page!.act(id, "answer", { card: first.card.id, pick })));
    check("a double tap counts once, and another answer is refused", JSON.stringify(taps) === "[204,204,409]", taps.join(", "));
    // T3 gets the answer, but the connection breaks before the app hears so.
    await sleep(4000);
    line.mute();
    await until("the answer in T3", () => mine("Welcome page: Yes").length === 1, 10_000);
    line.cut();
    await until("the page to notice", () => page!.status !== "connected", 10_000);
    line.mend();
    await until("the connection", () => page!.status === "connected", 30_000);
    await until("the answer to settle", () => page!.of(id)!.settled.length === 0 && page!.of(id)!.cards.length === 0, 30_000);
    await sleep(1500);
    check("an answer whose arrival the app never heard of is sent again, and is in T3 once", mine("Welcome page: Yes").length === 1 && mine("Welcome page: Yes")[0].createdBy === "user");

    // An answer that's still waiting when the app and T3 stop.
    const second = await ask("Is it round?");
    await page!.act(id, "answer", { card: second.card.id, pick: 1 });
    page!.close();
    await stopApp();
    await t3.stop();
    const link = await start();
    await sleep(6000);
    await t3.start();
    await signIn(link);
    await until("the answer in T3", () => connectAgain(), 30_000);
    async function connectAgain() {
      const again = await connect({ t3Url: t3.url, dir: join(base, "free", "window") }), window = new Window(again);
      await window.watch(coordinator);
      const found = window.view(coordinator).messages.filter((message: any) => message.role === "user" && message.text === "Welcome page: No");
      await again.close();
      return found.length === 1 && found[0].createdBy === "user";
    }
    await sleep(2500);
    check("answered just before the app and T3 were stopped: sent once when both are back, as the user's message", await connectAgain());
    const { text: later } = await coord(cwd);
    check("coord shows the answer", /q1[\s\S]*Yes/.test(later) && /q2[\s\S]*No/.test(later));

    // T3 keeps a refusal for its ID, with an error of its own kind.
    const again = await connect({ t3Url: t3.url, dir: join(base, "free", "window") });
    const refusal = () => again.t3.dispatch({ type: "runtime-request.respond", commandId: "test-refused", threadId: coordinator, requestId: "request:none", decision: "accept" }).then(() => null, (error) => error);
    const [no, still] = [await refusal(), await refusal()];
    check("an answer to a request that isn't waiting is refused, again for the same ID", no instanceof Declined && still instanceof Declined, String(no?.message).slice(0, 80));
    await t3.stop();
    const lost = await refusal();
    check("a lost connection is another kind of error", lost !== null && !(lost instanceof Declined), String(lost?.message ?? lost).slice(0, 80));
    await again.close().catch(() => {});
    check("the key for T3 is in nothing the page got, nor in what the app and coord printed", keyless(page!.raw));
  } catch (error) {
    check("the part without a model ran to the end", false, String((error as Error).stack));
  } finally {
    page?.close();
    line?.close();
    await stop();
  }
}

/** A coordinator in auto mode and a builder that asks first, answered from the page in Chrome. */
async function withModel() {
  const { home: folder, t3, dir, finish, start, coord, keyless, said, owner, W, stop } = await set(join(base, "real"), 3798, 4758);
  const browser = await chromium.launch({ channel: "chrome" });
  let raw: Page | undefined;
  try {
    const home = await newProject(t3, "home"), builders = await newProject(t3, "builders"), cwd = join(t3.work, "home"), work = join(t3.work, "builders");
    const coordinator = await newThread(owner, home, "Coordinator", { runtimeMode: "auto" }), builder = await newThread(owner, builders, "Draw the welcome page", { runtimeMode: "approval-required" });
    await W.watch(coordinator);
    await W.watch(builder);
    const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", coordinator, "--project", builders);
    const command = join(dir, "coord");
    check("npm run add prints the command to give the coordinator", added.code === 0 && added.text.includes(command));
    const context = await browser.newContext(windowOf("wide")), page = await context.newPage(), link = await start(), problems = problemsOf(page, new URL(link).origin);
    await page.goto(link);
    await page.locator("#side").waitFor();
    const { board } = new Store(dir), id = new Store(dir).projects()[0].id;
    const view = page.locator("#view"), shot = (name: string) => page.screenshot({ path: join(folder, `${name}.png`) });
    /** Taps once it has stood still for a moment. The page ignores a tap on what has just moved, as when another card comes in above it. */
    const press = async (button: Locator, name: string) => {
      await button.scrollIntoViewIfNeeded();
      let last = "", since = Date.now();
      await until(`${name} to stand still`, async () => {
        const at = JSON.stringify(await button.boundingBox());
        if (at !== last) { last = at; since = Date.now(); }
        return Date.now() - since > 600;
      }, 20_000);
      await button.click();
    };
    const tap = (name: string) => press(view.getByRole("button", { name, exact: true }), name);
    const pending = (thread: string) => W.view(thread).runtimeRequests.find((request: any) => request.status === "pending");

    const coordinating = async () => {
      const asked: any[] = [], watch = setInterval(() => { const request = pending(coordinator); if (request && !asked.some((entry) => entry.id === request.id)) asked.push(request); }, 100);
      await W.send(coordinator, `You coordinate a small test project. The user follows it on a page, which you keep up to date with this command:
${command}

Run it once without anything and read its help. Then use it to add the task "Welcome page" as working, link the thread ${builder} to it, and ask the user on it whether the page should be blue or green, with your recommendation. End your reply as the command tells you to.
When the user has answered, note the choice as a decision, finish the task, and reply "done". Don't do anything else.`);
      await until("the question on the page", () => view.locator(".ask .q", { hasText: /blue|green/i }).first().isVisible().catch(() => false), 150_000);
      await until("the turn to end", () => W.ended(coordinator).length === 1);
      const [question] = board.questions(id), [task] = board.tasks(id), [linked] = board.links(id);
      check("a real coordinator added a task, linked the thread and asked, with coord from its own folder", task.state === "working" && linked.threadId === builder && question.state === "open", `"${question.text}" ${question.answers.join(" / ")}; asked to: "${linked.asked}"`);
      check("auto mode asked for no permission to run coord", asked.length === 0, asked.map((request) => JSON.stringify(request)).join(" ").slice(0, 600));
      const line = `${question.text} (${question.answers.join(" / ")})`, reply = W.replies(coordinator);
      check("its reply ends with the question's line in T3, and the page shows it only as the card", reply.trimEnd().endsWith(line) && !(await view.locator(".log").textContent())!.includes(line), reply.slice(-160));
      await shot("question");
      const pick = question.answers.find((answer) => /green/i.test(answer))!;
      await tap(pick);
      await view.locator(".settled", { hasText: pick }).waitFor();
      const message = await until("the answer in T3", () => W.view(coordinator).messages.find((entry: any) => entry.role === "user" && entry.text === `${task.title}: ${pick}`), 15_000);
      check("a tap on the page reached T3 as the user's message", message.createdBy === "user" && message.creationSource === "web", message.text);
      await until("the task to be done", () => board.tasks(id)[0].state === "done", 90_000);
      await until("the turn to end", () => W.ended(coordinator).length === 2);
      await page.locator("#lists .fold").waitFor();
      check("the coordinator noted the decision and closed the task, and the page shows it", board.decisions(id).length === 1 && board.questions(id)[0].state !== "open" && asked.length === 0, board.decisions(id)[0]?.text);
      clearInterval(watch);
      const { text } = await coord(cwd);
      note(`coord prints:\n${text}`);
    };

    const long = `mkfifo long.pipe\n${Array.from({ length: 60 }, (_, i) => `: line ${i + 1} of a command that goes on for a while, "quoted" & more`).join("\n")}`;
    writeFileSync(join(work, "command.txt"), long);
    const building = async () => {
      await W.send(builder, `This tests a permission window. Do each step once with the named tool, also if one is refused, and end with "ok".
1. If you have a to-do list tool (TaskCreate or TodoWrite, maybe through ToolSearch), list three steps: "Allow", "Deny", "Colour". If not, go on.
2. Bash, exactly this command: mkfifo allowed.pipe
3. Bash, exactly this command: mkfifo denied.pipe
4. Read command.txt, then run its whole content as one Bash command, exactly as it is, over several lines.
5. AskUserQuestion: one question "Which size?" with the options Small and Large, each with a short description.`);
      const card = async (text: string) => {
        await until(`the card for ${text}`, async () => (await view.locator(".ask pre", { hasText: text }).count()) > 0, 90_000);
        return view.locator(".ask", { has: page.locator("pre", { hasText: text }) });
      };
      const reply = async (text: string, name: string) => press((await card(text)).getByRole("button", { name, exact: true }), name);
      check("a builder's permission request shows on the page with its whole command", (await (await card("allowed.pipe")).locator("pre").textContent()) === "mkfifo allowed.pipe");
      await shot("permission");
      const before = existsSync(join(work, "allowed.pipe"));
      await reply("allowed.pipe", "Allow once");
      await until("the command to run", () => existsSync(join(work, "allowed.pipe")), 30_000);
      check("Allow once: the command ran, only after the tap", !before);
      await reply("denied.pipe", "Deny");
      const shown = await (await card("long.pipe")).locator("pre").textContent();
      check("Deny: the command didn't run", !existsSync(join(work, "denied.pipe")));
      check("a command of more than 3,000 characters over many lines arrives whole", shown === long, `${shown!.length} of ${long.length} characters`);
      await reply("long.pipe", "Deny");
      await until("the question", async () => (await view.locator(".ask .q", { hasText: "Which size?" }).count()) > 0, 90_000);
      await shot("t3-question");
      await tap("Large");
      await until("the turn to end", () => W.ended(builder).length === 1);
      const answer = W.view(builder).messages.findLast((message: any) => message.role === "user");
      check("a T3 question was answered from its card", answer.text === "Which size?\nLarge", JSON.stringify(answer.text));
      const plan = W.view(builder).plans.at(-1);
      note(plan ? `its to-do list: ${JSON.stringify(plan.steps)}` : "Claude has no to-do list tool here, so the thread shows its latest reply");
      await page.locator("#sidetabs").getByText("Threads").click();
      // The finished thread moves to the folded list, so it's opened from there.
      await page.locator("#lists .fold").click();
      await page.locator("#lists .row").first().click();
      await view.getByRole("heading", { name: "Latest" }).waitFor();
      const words = (await view.textContent())!;
      check("the thread's page shows its latest words, and nothing of the commands it ran", /ok\s*/.test(words) && !words.includes("line 1 of a command") && !words.includes("mkfifo long.pipe"));
      await shot("thread");
      await page.getByRole("button", { name: "Back to chat" }).click();
      await page.locator("#sidetabs").getByText("Tasks").click();
    };
    const linked = until("the thread to be linked", () => board.links(id).length === 1, 150_000);
    const results = await Promise.allSettled([coordinating(), linked.then(building)]);
    for (const result of results) if (result.status === "rejected") check("the real run went to its end", false, String(result.reason?.stack ?? result.reason));
    check("no script errors, no outside requests, nothing sideways", problems.length === 0 && (await sideways(page)).length === 0, problems.join(", "));
    raw = await Page.open(await until("a second link", async () => /http:\S+#\S+/.exec((await finish(ROOT, "start")).text)?.[0]));
    check("the key for T3 is in nothing the page got, nor in what the app and coord printed", keyless(raw.raw, await page.content()));
    writeFileSync(join(folder, "said.txt"), said.text);
    writeFileSync(join(folder, "threads.json"), JSON.stringify([W.view(coordinator), W.view(builder)], null, 1));
  } catch (error) {
    check("the real run went to its end", false, String((error as Error).stack));
  } finally {
    raw?.close();
    await browser.close();
    await stop();
  }
}

await Promise.all([withoutModel(), ...(words.includes("--no-model") ? [] : [withModel()])]);
end();
process.exit();
