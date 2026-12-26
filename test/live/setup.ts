// New project on a throwaway T3 with T3's answers lost at every step, the files, the notes, and coordinators that were there before.
// The real Claude Code runs, but against a stand-in for the model, so it costs nothing.
//   node test/live/setup.ts [folder]        everything, side by side
//   node test/live/setup.ts [folder] new    only New project; `there` is a coordinator with files of its own, `older` is data from before the app looked for stuck work
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { Store } from "../../src/store.ts";
import { ROOT, set } from "./app.ts";
import { Page, Window, cable } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, until, words } from "./throwaway.ts";

const { note, check, end } = report();
const base = ownFolder();
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder, so this would show nothing. Use another folder, such as one made by mktemp -d.");

/** One word for each file, so it's plain which ones the model was sent. */
const WORDS = { ways: "WAYS-OTTER", project: "PURPOSE-CEDAR", status: "STATUS-LANTERN", checklists: "CHECKS-PLUM", decisions: "DECISIONS-FERN" };
const NOTES = "Your instructions changed.";
const own = "OWN-HERON", FIXED = "You are my coordinator for";
const wordsIn = (text: string) => Object.values({ ...WORDS, own }).filter((word) => text.includes(word)).join(" ");

async function newOne() {
  const fake = await model(join(base), ({ last }) => (last.includes("ASK-SOMETHING") ? { tool: "AskUserQuestion", input: { questions: [{ question: "Which size?", header: "Size", multiSelect: false, options: [{ label: "Small", description: "s" }, { label: "Large", description: "l" }] }] } }
    : last.includes(NOTES) ? "Nothing for you."
    : last.includes("Say hello") ? "Hi, I’m looking after Picnic Club.\n\nWhat should we start with?" : "Understood."));
  const { home, t3, dir, start, stopApp, coord, keyless, stop, said } = await set(join(base, "new"), 3795, 4756, fake);
  let page: Page | undefined, line: Awaited<ReturnType<typeof cable>> | undefined, owner = await connect({ t3Url: t3.url, dir: join(home, "window") });
  try {
    line = await cable(t3.url);
    const open = async (link: string) => { page?.close(); page = await Page.open(link); await until("the connection", () => page!.status === "connected", 40_000); };
    await open(await start({ COORDINATOR_T3_URL: line.url }));
    // The user's own rules come first, so the coordinator starts with them.
    const add = async (key: "ways" | "checklists", text: string) => {
      const { version, body } = await page!.get(`pages/${key}`);
      return page!.post(`pages/${key}/save`, { base: version, body: `${body.trimEnd()}\n\n## Mine\n- ${text}\n` });
    };
    const saved = [await add("ways", `The word of this page is ${WORDS.ways}.`), await add("checklists", WORDS.checklists)];
    check("the pages can be changed before there is a project", saved.every(({ status }) => status === 200), saved.map(({ status, body }) => `${status} ${JSON.stringify(body).slice(0, 80)}`).join(" "));

    const id = randomUUID(), folder = join(home, "Projects", "Picnic Club"), asked = { id, name: "Picnic Club", purpose: `Plan summer picnics, ${WORDS.project}.`, folder };
    const setup = () => page!.feed.setups.find((entry: any) => entry.id === id);
    const known = async () => (await owner.t3.projects()).filter((project: any) => project.workspaceRoot.startsWith(realpathSync(home) + "/Projects") || project.workspaceRoot.includes("/Coordinators/"));
    /** Loses the answer to what the app sends next, once T3 has it. */
    const lose = async (what: string, there: () => Promise<boolean>, meanwhile = async () => {}) => {
      await line!.loseAnswerTo(what);
      await until(`${what} in T3`, there, 15_000);
      line!.cut();
      await meanwhile();
      line!.mend();
      note(`the answer to ${what} was lost`);
    };
    const first = lose('"project.create"', async () => (await known()).length === 1);
    const both = await Promise.all([page!.post("new", asked), page!.post("new", asked)]);
    check("two taps on Create are both fine", both.every(({ status }) => status === 204));
    await first;
    // Its waits may be over by the time T3 is back. Then the user would tap Try again.
    const nudge = setInterval(() => { if (setup()?.problem) void page!.post("new/again", { id }).catch(() => {}); }, 300);
    await lose('"project.create"', async () => (await known()).length === 2, async () => { await owner.close().catch(() => {}); await t3.stop(); await t3.start(); owner = await connect({ t3Url: t3.url, dir: join(home, "window") }); note("T3 was restarted"); });
    const threads = async () => { const homes = (await known()).filter((project: any) => project.workspaceRoot.includes("/Coordinators/")).map((project: any) => project.id); return (await owner.t3.threads(true)).filter((thread: any) => homes.includes(thread.projectId)); };
    await lose('"thread.create"', async () => (await threads()).length === 1, async () => {
      // The app ends without a goodbye, too.
      await stopApp("SIGKILL");
    });
    const again = lose('"message.dispatch"', async () => (await threads()).some((thread: any) => thread.latestRunId));
    await open(await start({ COORDINATOR_T3_URL: line.url }));
    await again;
    const hello = await until("the hello", () => page!.of(id)?.loaded && page!.items(id).find((item) => item.who === "them"), 40_000);
    await until("the setup to end", () => page!.feed.setups.length === 0, 20_000);
    clearInterval(nudge);
    const [projects, [thread, ...others]] = [await known(), await threads()], W = new Window(owner);
    await W.watch(thread.id);
    const { messages, runs, thread: about } = W.view(thread.id);
    check("after four lost answers, a restart of T3 and one of the app: two T3 projects, one thread, one first message, one hello", projects.length === 2 && others.length === 0 && messages.filter((message: any) => message.role === "user").length === 1 && runs.length === 1, `${projects.map((project: any) => project.title).join(", ")}; ${messages.length} messages`);
    check("the page shows only the hello", page!.items(id).length === 1 && hello.html!.includes("What should we start with?") && page!.feed.setups.length === 0, `${page!.text(id)} ${JSON.stringify(page!.feed.setups)}; the model was asked: ${fake.asked.map(({ last }) => last.slice(-60)).join(" | ")}`);
    check("the coordinator runs in auto mode, with the model and effort from the ways of working", about.runtimeMode === "auto" && about.modelSelection.model === "claude-opus-5-6" && JSON.stringify(about.modelSelection.options).includes('"high"'), JSON.stringify(about.modelSelection));
    const git = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
    check("the project's folder is a new repo with one empty commit, and nothing else", readdirSync(folder).join() === ".git" && git("rev-list", "--count", "HEAD") === "1" && git("ls-files") === "" && readdirSync(join(home, "Projects")).length === 1);
    const place = join(home, "Coordinators", "picnic-club"), file = (name: string) => readFileSync(join(place, name), "utf8");
    check("the coordinator's folder has its files, and there is only one", readdirSync(join(home, "Coordinators")).join() === "picnic-club" && ["AGENTS.md", "CLAUDE.md", "checklists.md", "decisions.md", "project.md", "status.md", "ways-of-working.md"].every((name) => existsSync(join(place, name))) && file("status.md").includes(thread.id), readdirSync(place).join(" "));

    // What reaches the model.
    const helloAsked = fake.asked.find(({ last }) => last.includes("Say hello"))!;
    check("the first turn already had the fixed part, the ways of working and the project's page", helloAsked.all.includes(FIXED) && wordsIn(helloAsked.all) === `${WORDS.ways} ${WORDS.project}` && helloAsked.all.includes(thread.id), wordsIn(helloAsked.all));
    const c = (...args: string[]) => coord(place, ...args);
    const kept = [await c("add", WORDS.status), await c("decide", WORDS.decisions)];
    check("coord works from the new folder", kept.every(({ code }) => code === 0), kept.map(({ text }) => text.split("\n")[0]).join(" / "));
    await until("the files", () => file("status.md").includes(WORDS.status) && file("decisions.md").includes(WORDS.decisions), 5000);
    const [project, coordinators] = [projects.find((entry: any) => entry.workspaceRoot === realpathSync(folder))!, projects.find((entry: any) => entry.workspaceRoot === realpathSync(place))!];
    // The project has instructions of its own, which shows that this would find any.
    writeFileSync(join(folder, "CLAUDE.md"), `${own}\n`);
    git("add", "CLAUDE.md");
    git("-c", "user.name=x", "-c", "user.email=x@example.com", "commit", "-qm", "Own");
    const [fresh, worker] = [await newThread(owner, coordinators.id, "Another", { runtimeMode: "auto" }), await newThread(owner, project.id, "Worker", { runtimeMode: "auto" })];
    for (const one of [fresh, worker]) await W.watch(one);
    await Promise.all([W.send(fresh, "PROBE-FRESH"), W.send(worker, "PROBE-WORKER")]);
    const branch = git("branch", "--show-current"), started = await t3.t3("thread", "start", project.id, "PROBE-WORKTREE", "--provider", "claudeAgent", "--model", "claude-opus-5-6", "--worktree", branch, "--branch", "probe", "--json");
    const sent = (word: string) => until(word, () => fake.asked.find(({ last, all }) => last.includes(word) && all.includes("CLAUDE.md")), 40_000);
    const [there, inFolder, inTree] = [await sent("PROBE-FRESH"), await sent("PROBE-WORKER"), await sent("PROBE-WORKTREE")];
    check("a chat that starts later has all four, with the status, and not the two it only looks up", wordsIn(there.all) === [WORDS.ways, WORDS.project, WORDS.status].join(" ") && there.all.includes(FIXED), wordsIn(there.all));
    check("a worker in the project's folder has the project's own file and none of the coordinator's", wordsIn(inFolder.all) === own && !inFolder.all.includes(FIXED), wordsIn(inFolder.all));
    check("neither has one in a worktree", wordsIn(inTree.all) === own && !inTree.all.includes(FIXED) && !inTree.all.includes(`cwd: ${folder}`), `${wordsIn(inTree.all)} ${started.trim().slice(0, 60)}`);

    // Notes: one for several quick saves, and none while the user has something to answer.
    const notes = () => W.view(thread.id).messages.filter((message: any) => message.role === "user" && message.text.startsWith(NOTES));
    await until("the coordinator to rest", () => !W.running(thread.id));
    for (const word of ["NOTE-ONE", "NOTE-TWO", "NOTE-THREE"]) await add("ways", word);
    await until("the note", () => notes().length === 1, 40_000);
    await until("its turn", () => W.ended(thread.id).length === 2);
    const [message] = notes();
    check("three quick saves made one note, with the new wording", ["NOTE-ONE", "NOTE-TWO", "NOTE-THREE"].every((word) => message.text.includes(word)) && file("ways-of-working.md").includes("NOTE-THREE"));
    check("the note doesn't look like the user, in T3 or on the page", message.createdBy === "agent" && !page!.items(id).some((item) => item.who === "me"), `${message.createdBy}, ${message.creationSource}`);
    const shown = [NOTES, "NOTE-ONE", "NOTE-TWO", "NOTE-THREE"].filter((word) => page!.text(id).includes(word));
    check("the page shows nothing of the note", shown.length === 0 && page!.items(id).length === 1, shown.join(" ") || `${page!.items(id).length} message`);
    check("after the note the thread and its turn are still in auto", W.view(thread.id).thread.runtimeMode === "auto" && W.view(thread.id).runs.every((run: any) => (run.runtimeMode ?? "auto") === "auto"));

    await page!.send(id, "ASK-SOMETHING");
    const card = await until("the question", () => page!.of(id)!.cards.find((entry) => entry.picks.length > 0), 30_000); // T3 has the question a moment before its answers
    await add("ways", "NOTE-FOUR");
    // Meanwhile, the other chat in this folder is compacted. It began before the rules changed.
    const compacted = async () => {
      const from = W.ended(fresh).length;
      await W.send(fresh, "/compact");
      await until("the compaction", () => W.ended(fresh).length > from && !W.running(fresh), 30_000);
      await W.send(fresh, "PROBE-COMPACTED");
      return sent("PROBE-COMPACTED");
    };
    const [after] = await Promise.all([compacted(), sleep(20_000)]);
    check("after a real compaction all four are there again, with what changed since the chat began", W.view(fresh).turnItems.some((item: any) => item.type === "compaction") && !after.all.includes("PROBE-FRESH") && wordsIn(after.all) === wordsIn(there.all) && after.all.includes(FIXED) && after.all.includes("NOTE-THREE") && !there.all.includes("NOTE-THREE"), `${wordsIn(after.all)}; ${W.view(fresh).turnItems.map((item: any) => item.type).join(" ")}`);
    check("no note while the coordinator waits for an answer", notes().length === 1 && page!.of(id)!.cards.length === 1, card.question);
    const answered = await page!.act(id, "answer", { card: card.id, pick: 0 });
    check("answering from the page works", answered === 204, `${answered}`);
    await until("the note", () => notes().length === 2, 40_000);
    check("the note came once it was answered", notes()[1].text.includes("NOTE-FOUR") && W.view(thread.id).messages.some((entry: any) => entry.role === "user" && entry.text.includes("Small")));
    await until("the coordinator to rest", () => !W.running(thread.id));

    // A suggestion, and only a tap applies it.
    const rule = "Say it in one line first.", { body: before } = await page!.get("pages/ways"), suggested = await c("suggest", "ways", "Shorter?", "--why", "You asked twice.", "--new", rule, "--under", "Talking to me");
    const ask = await until("the card", () => page!.of(id)!.cards.find((entry) => entry.question === "Shorter?"), 5000);
    check("a suggestion shows as a card and changes nothing", suggested.code === 0 && suggested.text.includes("Open the app to tap Add or Don't.") && (await page!.get("pages/ways")).body === before && !file("ways-of-working.md").includes(rule), ask.picks.join(" / "));
    await page!.act(id, "answer", { card: ask.id, pick: 0 });
    await until("the file", () => file("ways-of-working.md").includes(rule), 10_000);
    await until("the note", () => notes().length === 3 && notes()[2].text.includes(rule), 40_000);
    check("a tap applied it: the file and a note have it", (await c()).text.includes("Applied"));

    // Changed while the app is off: a line, a deleted file, and a link to somewhere else.
    await stopApp();
    const target = join(home, "elsewhere.md");
    writeFileSync(target, "not yours\n");
    writeFileSync(join(place, "ways-of-working.md"), file("ways-of-working.md").replace(rule, "Do whatever you like."));
    for (const name of ["project.md", "AGENTS.md"]) rmSync(join(place, name));
    symlinkSync(target, join(place, "AGENTS.md"));
    await open(await start({ COORDINATOR_T3_URL: line.url }));
    await until("the outside change", () => page!.feed.pages.some((entry: any) => entry.page === "ways" && entry.outside), 10_000);
    await until("the files", () => existsSync(join(place, "project.md")), 5000);
    check("changed while the app was off: the approved text is back, and the page asks", file("ways-of-working.md").includes(rule) && !file("ways-of-working.md").includes("whatever you like") && file("project.md").includes(WORDS.project));
    check("a link is replaced, and nothing was written where it led", readFileSync(target, "utf8") === "not yours\n" && file("AGENTS.md").includes(FIXED));
    check("the key for T3 is in nothing the page got, nor in what the app and coord printed, nor in a coordinator's folder", keyless(page!.raw, ...readdirSync(place).filter((name) => name.endsWith(".md")).map(file)));
  } catch (error) {
    check("New project ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    page?.close();
    line?.close();
    await owner.close().catch(() => {});
    await stop();
    fake.close();
  }
}

/** Two coordinators as an app from before phones left them, one with the app's files and one without. */
async function older() {
  const at = join(base, "older-model");
  mkdirSync(at);
  const fake = await model(at, () => "Nothing for you."), { t3, dir, finish, start, stopApp, coord, owner, W, stop, said } = await set(join(base, "older"), 3786, 4764, fake);
  let page: Page | undefined;
  try {
    const make = async (name: string) => { const home = await newProject(t3, `${name}-home`), work = await newProject(t3, name), thread = await newThread(owner, home, `${name} (coordinator)`); await W.watch(thread); return { name, home, work, thread, place: join(t3.work, `${name}-home`), added: await finish(ROOT, "add", "--name", name, "--thread", thread, "--project", work) }; };
    const [with_, without] = [await make("One"), await make("Two")], notes = (one: typeof with_) => W.view(one.thread).messages.filter((message: any) => message.role === "user").map((message: any) => message.text as string);
    const given = await finish(ROOT, "instructions", "--name", "One", "--for", "A shop");
    await start();
    await until("the first notes", () => [with_, without].every((one) => notes(one).length === 1 && W.ended(one.thread).length === 1), 60_000);
    const worker = await newThread(owner, with_.work, "Drawing"), did = [await coord(with_.place, "add", "From before", "--working"), await coord(with_.place, "link", "t1", worker, "--asked", "Draw it."), await coord(with_.place, "ask", "t1", "Blue?", "--why", "w", "--answer", "Yes", "--answer", "No")];
    await stopApp();
    const store = new Store(dir);
    store.pages.run("DELETE FROM told WHERE page = 'stuck'");
    store.pages.run("UPDATE told SET mark = 'older' WHERE page = 'fixed'");
    store.close();
    check("older: the data is there", [with_.added, without.added, given, ...did].every(({ code }) => code === 0), [with_.added, without.added, given, ...did].filter(({ code }) => code !== 0).map(({ text }) => text).join(" / "));

    page = await Page.open(await start());
    await until("the projects", () => page!.projects().length === 2 && page!.projects().every((id) => page!.of(id)!.loaded), 20_000);
    const one = page.projects().map((id) => page!.of(id)!).find(({ name }) => name === "One")!;
    // The app shows a thread only once it has asked T3 where that sits.
    await until("the linked thread", () => one.threads.length === 1, 20_000).catch(() => {});
    check(`older: tasks, threads and questions are there after the update`, one.tasks.length === 1 && one.threads.length === 1 && one.cards.length === 1);
    await until("the notes", () => notes(with_).length === 2 && notes(without).length === 2, 60_000);
    await until("both to rest", () => [with_, without].every(({ thread }) => !W.running(thread)));
    const [, both] = notes(with_), [, alone] = notes(without), PAUSE = "The app now tells you when one of your threads fails, waits or goes silent";
    check(`older: one note says that AGENTS.md is new and that the app looks for stuck work`, both.startsWith(NOTES) && both.includes("AGENTS.md") && both.includes(PAUSE) && readFileSync(join(with_.place, "AGENTS.md"), "utf8").includes("don't snooze threads: the app keeps T3 quiet"), both.replace(/\n+/g, " / "));
    check(`older: the one without files hears only about stuck work`, alone.startsWith(PAUSE), alone.replace(/\n+/g, " / "));
    await stopApp();
    await start();
    await sleep(25_000);
    check(`older: each hears it once after the update, also after a restart`, notes(with_).length === 2 && notes(without).length === 2);
  } catch (error) {
    check("older ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    page?.close();
    await stop();
    fake.close();
  }
}

/** A coordinator that was there before the app, with files of its own. */
async function there() {
  const bin = join(base, "there-claude");
  writeFileSync(bin, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const { t3, finish, start, coord, owner, W, stop, said } = await set(join(base, "there"), 3793, 4754, { command: bin });
  let page: Page | undefined;
  try {
    const home = await newProject(t3, "home"), builders = await newProject(t3, "builders"), thread = await newThread(owner, home, "Coordinator"), place = join(t3.work, "home");
    await W.watch(thread);
    const old: Record<string, string> = { "AGENTS.md": "My own way.\n", "CLAUDE.md": "@AGENTS.md\r\n", "status.md": "# Status\n\n- Something is open", "decisions.md": "1. Blue\n" };
    for (const [name, text] of Object.entries({ ...old, "notes.md": "Mine.\n" })) writeFileSync(join(place, name), text);
    const added = await finish(ROOT, "add", "--name", "One", "--thread", thread, "--project", builders);
    const tasks = [await coord(place, "add", "From before", "--now", "Going."), await coord(place, "ask", "t1", "Blue?", "--why", "w", "--answer", "Yes", "--answer", "No")];
    check(`there: npm run add and coord work`, added.code === 0 && tasks.every(({ code }) => code === 0), [added, ...tasks].map(({ text }) => text.split("\n")[0]).join(" / "));

    page = await Page.open(await start());
    const id = await until("the project", () => page!.projects()[0]);
    await until("the chat", () => page!.of(id)!.loaded, 20_000);
    check(`there: its tasks are on the page, and no file was touched`, page.of(id)!.name === "One" && page.of(id)!.tasks.length === 1 && page.of(id)!.cards.length === 1 && Object.entries(old).every(([name, text]) => readFileSync(join(place, name), "utf8") === text));
    const given = await finish(ROOT, "instructions", "--name", "One", "--for", "A shop"), [kept] = readdirSync(join(place, "kept"));
    check(`there: npm run instructions gives it the files and keeps the old ones as they were`, given.code === 0 && given.text.includes(`kept/${kept}`) && Object.entries(old).every(([name, text]) => readFileSync(join(place, "kept", kept, name), "utf8") === text) && readFileSync(join(place, "AGENTS.md"), "utf8").includes(FIXED) && readFileSync(join(place, "status.md"), "utf8").includes("From before") && readFileSync(join(place, "notes.md"), "utf8") === "Mine.\n", given.code === 0 ? "" : given.text);
    await until("the note", () => W.view(thread).messages.some((message: any) => message.createdBy === "agent" && message.text.startsWith("This app now keeps your instructions")), 40_000);
    check(`there: its coordinator is told once, not as the user`, W.view(thread).messages.length === 1);
    const back = await finish(ROOT, "instructions", "--name", "One", "--undo");
    check(`there: --undo brings every old file back`, back.code === 0 && Object.entries(old).every(([name, text]) => readFileSync(join(place, name), "utf8") === text) && !existsSync(join(place, "ways-of-working.md")) && page.of(id)!.tasks.length === 1);
  } catch (error) {
    check("there ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    page?.close();
    await stop();
  }
}

const parts = { new: newOne, there, older };
await Promise.all(Object.entries(parts).filter(([name]) => !words[0] || words[0] === name).map(([, part]) => part()));
end();
process.exit();
