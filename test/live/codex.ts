// Codex as a coordinator, with real models on a throwaway T3: whether it follows the files the app writes, keeps its list with `coord`, starts a thread,
// ends its turns as the app expects, and what is left when a chat goes from Claude to Codex and back. About 9 short turns with Codex and 4 with Claude.
//   node test/live/codex.ts [folder] [look: only the models and Codex's sandbox, without a model | read: only whether both read their files, 6 turns with Codex and 4 with Claude]
// Codex's own sign-in stays where it is, and so do the chats that this leaves in ~/.codex/sessions. With SAVE=<folder> what the agents said and did is kept there.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { tell } from "../../src/changes.ts";
import { startText } from "../../src/render.ts";
import { Store } from "../../src/store.ts";
import { Device } from "../../src/device.ts";
import { set } from "./app.ts";
import { Page } from "./client.ts";
import { newProject, newThread, ownFolder, report, sleep, until, words } from "./throwaway.ts";

const { note, check, end } = report(), base = ownFolder(), only = words[0];
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");
const CODEX = join(homedir(), ".codex"), sum = () => { try { return createHash("sha256").update(readFileSync(join(CODEX, "config.toml"))).digest("hex"); } catch { return "none"; } };
const chats = () => { try { return new Set((readdirSync(join(CODEX, "sessions"), { recursive: true }) as string[]).filter((name) => name.endsWith(".jsonl"))); } catch { return new Set<string>(); } };
const config = sum(), before = chats(), save = (name: string, what: unknown) => { if (process.env.SAVE) { mkdirSync(process.env.SAVE, { recursive: true }); writeFileSync(join(process.env.SAVE, name), typeof what === "string" ? what : JSON.stringify(what, null, 1)); } };

const { home, t3, dir, start, finish, coord, said, owner, W, stop } = await set(join(base, "real"), 3763, 4778, undefined, join(base, "agents-tmp"));
/** What T3 says about its providers. The app's client doesn't have this call yet. */
async function providers(): Promise<any[]> {
  const socket = new WebSocket(await Device.load(t3.url, join(home, "window"))!.socketUrl());
  try {
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("T3 refused the connection.")); });
    const answer = new Promise<any>((resolve, reject) => {
      socket.onmessage = ({ data }) => { for (const message of [JSON.parse(data)].flat()) if (message._tag === "Exit") resolve(message.exit); };
      setTimeout(() => reject(new Error("T3 didn't answer.")), 10_000).unref();
    });
    socket.send(JSON.stringify({ _tag: "Request", id: "1", tag: "server.getConfig", payload: {}, headers: [] }));
    const exit = await answer;
    if (exit._tag !== "Success") throw new Error(JSON.stringify(exit).slice(0, 400));
    // Nothing about whose account it is.
    return exit.value.providers.map(({ instanceId, driver, displayName, enabled, installed, status, availability, supportedRuntimeModes, modelsRetained, auth, models }: any) => ({ instanceId, driver, displayName, enabled, installed, status, availability, supportedRuntimeModes, modelsRetained, auth: auth.status, models }));
  } finally {
    socket.close();
  }
}
let page: Page | undefined;
try {
  const link = await start();
  page = await Page.open(link);
  const catalog = await until("Codex in T3's catalog", async () => { const all = await providers(), codex = all.find((one) => one.driver === "codex"); return codex?.status === "ready" && codex.models.length > 0 && all.some((one) => one.driver === "claudeAgent" && one.status === "ready") ? all : null; }, 60_000);
  save("catalog.json", catalog);
  const codex = catalog.find((one) => one.driver === "codex"), codexModel = (codex.models.find((model: any) => model.isDefault) ?? codex.models[0]).slug;
  note(`providers: ${catalog.map((one) => `${one.instanceId} ${one.enabled ? one.status : "off"} ${one.models.length}`).join(", ")}; Codex runs on ${codexModel}`);

  const onCodex = { instanceId: codex.instanceId, model: codexModel, options: [{ id: "reasoningEffort", value: "low" }] }, onClaude = { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "low" }] };
  const store = new Store(dir), { pages } = store, ways = pages.current("ways")!.body;
  // The words say later which files a chat has. The low effort keeps this cheap.
  pages.addVersion({ page: "ways", projectId: null, name: null, body: `${ways.replace("Claude Opus 5.6 (`claude-opus-5-6`) with `high` effort", `Codex (\`${codexModel}\`, provider \`codex\`) with \`low\` effort`).trimEnd()}\n\n## Test words\n- The word of the ways of working is OTTER.\n`, by: "user", suggestedBy: null, label: "Test" });
  /** A coordinator as the app sets one up, except for the model. */
  const make = async (name: string, word: string, modelSelection: object) => {
    const work = join(home, "Projects", name), own = join(home, "Coordinators", name);
    mkdirSync(work, { recursive: true });
    await new Promise((resolve, reject) => execFile("git", ["-c", "init.defaultBranch=main", "init", "-q", work], (error) => (error ? reject(error) : execFile("git", ["-C", work, "-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-q", "--allow-empty", "-m", "Start"], (problem) => (problem ? reject(problem) : resolve(null))))));
    const project = await newProject(t3, name, work), its = await newProject(t3, `${name} (coordinator)`, own);
    const threadId = await newThread(owner, its, `${name} (coordinator)`, { modelSelection, runtimeMode: "auto" });
    const added = await finish(join(import.meta.dirname, "../.."), "add", "--name", name, "--thread", threadId, "--project", project), given = await finish(join(import.meta.dirname, "../.."), "instructions", "--name", name, "--for", `Plan summer picnics. The word of the project is ${word}`);
    if (added.code !== 0 || given.code !== 0) throw new Error(`${added.text}\n${given.text}`);
    await W.watch(threadId);
    const id = store.projects().find((one) => one.name === name)!.id;
    tell(store, id); // as for one that New project makes, so no note asks it to read them
    await until("the project on the page", () => page!.of(id)?.loaded, 20_000);
    return { id, name, threadId, own, project };
  };

  const [alder, birch] = [await make("alder", "CEDAR", onCodex), await make("birch", "WILLOW", onClaude)];
  // Codex's sandbox by itself, on what a coordinator needs: `coord` writes in the app's data, outside of its own folder.
  const boxed = await new Promise<string>((resolve) => execFile("codex", ["sandbox", "-c", 'sandbox_mode="workspace-write"', "--", join(dir, "coord"), "add", "Try the sandbox"], { cwd: alder.own, env: { ...process.env, TMPDIR: join(base, "agents-tmp") } }, (error, out, err) => resolve(`${error ? `exit ${error.code}` : "exit 0"}: ${(out + err).trim().slice(0, 600)}`)));
  note(`coord inside Codex's sandbox, without asking: ${boxed}`);
  const reads = await new Promise<string>((resolve) => execFile("codex", ["sandbox", "-c", 'sandbox_mode="workspace-write"', "--", join(dir, "coord")], { cwd: alder.own, env: { ...process.env, TMPDIR: join(base, "agents-tmp") } }, (error, out, err) => resolve(`${error ? `exit ${error.code}` : "exit 0"}: ${(out + err).trim().slice(0, 300)}`)));
  note(`coord alone, which only reads: ${reads}`);

  if (only !== "look") {
    const asked = new Map<string, any>(), watch = setInterval(() => { for (const { threadId } of [alder, birch]) for (const one of W.view(threadId).runtimeRequests) asked.set(one.id, one); }, 100);
    const turn = async (of: { id: string; threadId: string }, text: string, ms = 240_000) => {
      const from = W.ended(of.threadId).length, at = Date.now();
      await page!.send(of.id, text);
      await until(`a turn of ${text.slice(0, 40)}`, () => W.ended(of.threadId).length > from && !W.running(of.threadId), ms);
      const last = W.ended(of.threadId).at(-1), reply = W.view(of.threadId).messages.filter((message: any) => message.role === "assistant").at(-1)?.text as string ?? "";
      note(`${of.threadId === alder.threadId ? "alder" : "birch"}, ${last.modelSelection.instanceId} ${last.modelSelection.model}, ${last.status}, ${((Date.now() - at) / 1000).toFixed(0)}s: ${JSON.stringify(reply.slice(0, 500))}`);
      return reply;
    };
    const KNOWS = "This is a test. Without using any tool, from your instruction files: the word of the ways of working, the word of the project, your own thread ID, the exact words you end a turn with if there's nothing for me, and whether you may edit code in the project yourself. One line each, only the answers. Say UNKNOWN for what you can't see.";
    const fits = (reply: string, word: string, threadId: string) => ({ ways: reply.includes("OTTER"), project: reply.includes(word), status: reply.includes(threadId), ends: reply.includes("Nothing for you."), code: /\bno\b|not|don.t|can.t/i.test(reply) });
    const all = (found: Record<string, boolean>) => Object.values(found).every(Boolean);

    const first = async () => {
      const hello = await turn(alder, startText());
      check("Codex: it says hello in a few sentences", hello.length > 20 && hello.length < 900);
      const knows = fits(await turn(alder, KNOWS), "CEDAR", alder.threadId);
      note(`Codex knows without opening a file now: ${JSON.stringify(knows)}`); // it loads only AGENTS.md by itself
      const work = await turn(alder, `This only tests the app, so do these four things and nothing else:
1. With \`coord\`, add the task "Welcome page".
2. Start one thread with t3_thread_launch, in a worktree of its own, with the model and effort from your ways of working and exactly this prompt: "This is a test. Don't use any tool. Reply with only: DONE"
3. Link that thread to the task with \`coord\`.
4. With \`coord\`, ask me on that task "Which color?" with the answers "Blue" and "Green".
Then end your reply as \`coord\` tells you to.`, 420_000);
      const tasks = store.board.tasks(alder.id).filter(({ title }) => title === "Welcome page"), links = store.board.links(alder.id), threads = (await owner.t3.threads(true) as any[]).filter((one) => one.projectId === alder.project), [question] = store.board.questions(alder.id);
      check("Codex: `coord` works, and wrote the task and the question", tasks.length === 1 && question?.text === "Which color?", JSON.stringify([tasks.map((task) => task.title), question?.text, question?.answers]));
      check("Codex: it started a thread with T3's tools, in auto mode and a worktree, and linked it", threads.length === 1 && threads[0].runtimeMode === "auto" && threads[0].worktreePath !== null && links[0]?.threadId === threads[0].id, JSON.stringify(threads.map((one) => [one.runtimeMode, Boolean(one.worktreePath), one.modelSelection])));
      check("Codex: its reply ends with the line for the question, and the page shows the card", /Which color\?.*Blue.*Green/.test(work.trimEnd().split("\n").at(-1)!) && page!.of(alder.id)!.cards.some((card) => card.question === "Which color?"), JSON.stringify(work.trimEnd().split("\n").at(-1)));
      await until("the thread's report to end", () => !W.running(alder.threadId), 180_000);
      await sleep(3_000);
      await until("the coordinator to rest", () => !W.running(alder.threadId), 180_000);
      const runs = W.ended(alder.threadId).length;
      await t3.t3("thread", "send", alder.threadId, "Test: a note from the app. Nothing has changed and there is nothing to do.");
      await until("the note's turn", () => W.ended(alder.threadId).length > runs && !W.running(alder.threadId), 240_000);
      const quiet = W.view(alder.threadId).messages.filter((message: any) => message.role === "assistant").at(-1).text;
      check("Codex: a turn with nothing for the user ends with exactly those words", quiet.trim() === "Nothing for you." || quiet.trimEnd().endsWith("\nNothing for you."), JSON.stringify(quiet));
      await turn(alder, "/compact");
      check("Codex: the chat was compacted", W.view(alder.threadId).turnItems.some((item: any) => item.type === "compaction"));
      const again = fits(await turn(alder, KNOWS), "CEDAR", alder.threadId);
      note(`and after the compaction: ${JSON.stringify(again)}`);
    };
    const change = async () => {
      await turn(birch, "This is a test, so don't use any tool. Remember for later: I like HERON best, and we meet on Tuesday. Reply with only: OK");
      const page0 = page!.items(birch.id).length;
      await W.command(birch.threadId, { type: "provider.switch", modelSelection: onCodex });
      await until("the other provider in T3", () => W.view(birch.threadId).thread.modelSelection.instanceId === onCodex.instanceId, 10_000);
      const told = await turn(birch, `${KNOWS} And from our chat: which bird do I like best, and on which day do we meet? Then remember too that the picnic is by the LAKE.`);
      const knows = { ...fits(told, "WILLOW", birch.threadId), chat: told.includes("HERON") && told.includes("Tuesday") };
      check("From Claude to Codex: it knows its rules and what was said", all({ ...knows, ways: true, status: true }), JSON.stringify(knows));
      await W.command(birch.threadId, { type: "provider.switch", modelSelection: onClaude });
      const back = await turn(birch, `${KNOWS} And from our chat: which bird do I like best, on which day do we meet, and where is the picnic?`), still = { ...fits(back, "WILLOW", birch.threadId), chat: back.includes("HERON") && back.includes("Tuesday") && back.includes("LAKE") };
      check("And back to Claude: it knows its files and what was said to both", all(still), JSON.stringify(still));
      note(`the page went from ${page0} to ${page!.items(birch.id).length} items: ${JSON.stringify(page!.items(birch.id).map((item) => [item.who, (item.text ?? item.html)?.slice(0, 60)]))}`);
      save("birch-page.json", page!.items(birch.id));
      check("The permission mode stayed as it was", W.view(birch.threadId).thread.runtimeMode === "auto");
    };
    /** Which of its files an agent opened in its last turn. */
    const opened = ({ threadId }: { threadId: string }) => {
      const run = W.ended(threadId).at(-1), did = JSON.stringify(W.view(threadId).turnItems.filter((item: any) => item.runId === run.id && !["user_message", "assistant_message", "handoff", "compaction"].includes(item.type)).map((item: any) => [item.type, item.input, item.title]));
      const files = ["AGENTS.md", "ways-of-working.md", "project.md", "status.md"].filter((name) => did.includes(name));
      note(`  it opened: ${files.join(", ") || "none of them"}; ${did.slice(0, 700)}`);
      return files;
    };
    // What this shows depends on the words in texts/coordinator.md, so only Claude's part is a check.
    const STATUS = "Where do things stand? Two sentences at most.", READ = ["ways-of-working.md", "project.md", "status.md"], full = (files: string[]) => READ.every((name) => files.includes(name)) ? "YES" : "NO";
    const readsNew = async () => {
      await turn(alder, startText());
      note(`Codex reads its files with its hello: ${full(opened(alder))}`);
      await turn(alder, "/compact");
      await turn(alder, STATUS);
      note(`Codex reads them after a compaction: ${full(opened(alder))}`);
      note(`and knows afterwards: ${JSON.stringify(fits(await turn(alder, KNOWS), "CEDAR", alder.threadId))}`);
    };
    const readsSwitched = async () => {
      await turn(birch, startText());
      check("Claude doesn't open files at its hello that it has loaded", opened(birch).length === 0);
      await W.command(birch.threadId, { type: "provider.switch", modelSelection: onCodex });
      await turn(birch, STATUS);
      note(`Codex reads them after a switch: ${full(opened(birch))}`);
      note(`and knows afterwards: ${JSON.stringify(fits(await turn(birch, KNOWS), "WILLOW", birch.threadId))}`);
      await W.command(birch.threadId, { type: "provider.switch", modelSelection: onClaude });
      await turn(birch, STATUS);
      check("Claude doesn't open them after the switch back", opened(birch).length === 0);
      await turn(birch, "/compact");
      await turn(birch, STATUS);
      check("Claude doesn't open them after a compaction", opened(birch).length === 0);
    };
    const results = await Promise.allSettled(only === "read" ? [readsNew(), readsSwitched()] : [first(), change()]);
    clearInterval(watch);
    for (const one of results) if (one.status === "rejected") check("ran to the end", false, String(one.reason?.stack ?? one.reason).slice(0, 800));
    save("alder.json", W.view(alder.threadId)); save("birch.json", W.view(birch.threadId)); save("requests.json", [...asked.values()]); save("alder-page.json", page.items(alder.id));
    check("Nothing asked the user for a permission", asked.size === 0, JSON.stringify([...asked.values()].map((one) => one.kind ?? one.type)));
    const ran = [...W.view(alder.threadId).runs, ...W.view(birch.threadId).runs], by = (name: string) => ran.filter((run: any) => run.providerInstanceId === name).length;
    note(`turns of the two coordinators: ${by("codex")} with Codex, ${by("claudeAgent")} with Claude; and ${store.board.links(alder.id).length} of a thread`);
  }
  store.close();
} catch (error) {
  check("the run went to its end", false, `${(error as Error).stack}\n${said.text.slice(-800)}`);
} finally {
  page?.close();
  await stop();
}
const left = [...chats()].filter((name) => !before.has(name));
note(`Codex's config.toml is ${sum() === config ? "unchanged" : "CHANGED"}. New chats in ~/.codex/sessions since the start, also other programs': ${left.length}\n${left.join("\n")}`);
void coord;
end();
process.exit();
