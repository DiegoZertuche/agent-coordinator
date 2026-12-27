// Settling the threads of done tasks and of checked work: what T3 does with a settled thread, and the app as a user runs it. A stand-in for the model, so it costs nothing: about 7 minutes.
//   The parts: snoozed, ranOut, background, awaited, queued, pinned, between, takenBack, worktrees, app
//   node test/live/settle.ts [folder] [only this part]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Gate } from "../../src/gate.ts";
import { Store } from "../../src/store.ts";
import { connect } from "../../src/t3.ts";
import { ROOT, set } from "./app.ts";
import { Window, cable } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until, words } from "./throwaway.ts";

const base = ownFolder(), [only] = words;
const { note, check, end } = report();
const beat = (name: string) => join(base, `beat-${name}`);
const fake = await model(base, ({ last, all }) => {
  const [, work] = /WORK-FOR-(\d+)/.exec(last) ?? [], [, behind] = /LEAVE-(\w+)/.exec(last) ?? [], [, awaited] = /AWAIT-(\w+)/.exec(last) ?? [];
  const [, task] = /RESULT[^]*background with ID: (\w+)/.exec(last) ?? [];
  if (task && all.includes("beat-awaited")) return { tool: "mcp__t3-code__t3_background_wait", input: { taskIds: [task], waiting: true } };
  if (last.includes("RESULT")) return "Done.";
  const [, server] = /SERVE-(\w+)/.exec(last) ?? [];
  if (!server && all.includes("SERVE-broken")) return { error: "made to fail" };
  if (last.includes("LAUNCH-ONE")) return { tool: "mcp__t3-code__t3_thread_launch", input: { message: "WORK-FOR-30", title: "launched", notifyOnCompletion: true } };
  if (server) return { tool: "Bash", input: { command: `while [ ! -e '${beat(server)}' ]; do sleep 0.2; done${server === "tests" ? "; exit 1" : ""}`, description: "A dev server", run_in_background: true } };
  const loop = (name: string) => `echo beat-${name}; while true; do date > '${beat(name)}'; sleep 0.2; done`;
  if (behind ?? awaited) return { tool: "Bash", input: { command: loop(behind ?? awaited), description: `beat-${behind ?? awaited}`, run_in_background: true } };
  if (work) return { tool: "Bash", input: { command: `sleep ${work}`, description: "Work" } };
  return "Fine.";
});
const servers: Awaited<ReturnType<typeof throwaway>>[] = [];
async function server(name: string, port: number) {
  const t3 = await throwaway(join(base, name), port, fake);
  servers.push(t3);
  const { version } = await t3.start();
  await t3.pair(join(base, `${name}-app`));
  const open = async () => { const connection = await connect({ t3Url: t3.url, dir: join(base, `${name}-app`) }); return { connection, W: new Window(connection) }; };
  return { t3, version, open, ...(await open()) };
}
const said = (work: Promise<unknown>) => work.then(() => "taken", (error) => String(error?.message ?? error).slice(0, 220));

const main = async () => {
  const { t3, version, connection, W } = await server("server", 3768), project = await newProject(t3, "settle");
  note(`T3 ${version}`);
  const thread = async (title: string, more = {}) => { const id = await newThread(connection, project, title, more); await W.watch(id); return id; };
  const listed = async (id: string): Promise<any> => (await connection.t3.threads(true)).find((one) => one.id === id);
  const rest = (id: string, turns = 1) => until("the turn to end", () => W.ended(id).length >= turns && !W.running(id));
  const works = (id: string) => until("the turn", () => W.view(id).turnItems.some((item: any) => item.type === "command_execution"));
  const settle = (id: string, more = {}) => said(W.command(id, { type: "thread.settle", ...more }));
  const snooze = (id: string, seconds: number) => W.command(id, { type: "thread.snooze", snoozedUntil: new Date(Date.now() + seconds * 1000).toISOString() });
  const about = (one: any) => JSON.stringify({ status: one.status, override: one.settledOverride, settledAt: Boolean(one.settledAt), snoozedUntil: one.snoozedUntil ?? null, snoozedAt: one.snoozedAt ?? null });

  /** The app's own gate, for one thread of a task that has just been done. `meanwhile` runs after each look at the list. */
  const gateFor = (threadId: string, meanwhile = async () => {}) => {
    const link = { id: 1, taskId: 1, threadId, asked: "x", problem: null }, mine = { id: "mine", name: "Mine", t3ProjectId: project, threadId: "another", threadProjectId: project };
    return new Gate({ ...connection.t3, threads: async () => { const list = await connection.t3.threads(true); await meanwhile(); return list; } }, () => [mine], { links: () => [link], due: () => ({ threadId, id: "1", at: Date.now(), done: 1, checked: null, checkedAt: null }) });
  };

  const parts = {
    async snoozed() {
      const id = await thread("snoozed");
      await W.send(id, "WORK-FOR-3");
      await works(id);
      await snooze(id, 300);
      check("while it works, T3 refuses to settle it", (await settle(id)).includes("still running"));
      await rest(id);
      const before = W.silent(id), was = await settle(id);
      await until("it to be settled", async () => (await listed(id)).settledOverride === "settled", 5_000);
      const one = await listed(id);
      note(`settled inside its snooze: ${was}, ${about(one)}, silent before ${before}, by the snooze alone after ${W.silent(id)}`);
      check("settling empties both fields of the snooze", one.snoozedUntil == null && one.snoozedAt == null);
      await W.send(id, "And this");
      await rest(id, 2);
      check("a new message takes it out of settled and is answered", (await listed(id)).settledOverride === null && W.replies(id).includes("Fine."), about(await listed(id)));
      await settle(id);
      await W.command(id, { type: "thread.unsettle", reason: "user" });
      check("the user takes it out: T3 marks it as active", (await listed(id)).settledOverride === "active", about(await listed(id)));
    },
    async ranOut() {
      const id = await thread("ran out");
      await W.send(id, "WORK-FOR-2");
      await works(id);
      await snooze(id, 6);
      await rest(id);
      await until("the snooze to run out", async () => Date.parse(String((await listed(id)).snoozedUntil)) < Date.now(), 15_000);
      const one = await listed(id);
      note(`after its snooze ran out: ${about(one)}`);
      check("a snooze that ran out leaves both fields in the list, so only the time tells", one.snoozedUntil != null && one.settledOverride == null);
      check("and it can be settled", await settle(id) === "taken" && (await listed(id)).snoozedUntil == null);
    },
    async background() {
      const id = await thread("left behind");
      await W.send(id, "LEAVE-loose");
      await rest(id);
      await until("the command", () => existsSync(beat("loose")));
      const { pendingBackgroundTasks: tasks } = await listed(id), moving = async () => { const was = statSync(beat("loose")).mtimeMs; await sleep(1_500); return statSync(beat("loose")).mtimeMs > was; };
      check("a command that isn't awaited runs on after the turn, and T3's list names it", await moving() && tasks?.length === 1, JSON.stringify(tasks));
      const was = await settle(id);
      await sleep(3_000);
      const alive = await moving();
      note(`settled with a command that isn't awaited: ${was}, and the command ${alive ? "runs on" : "was ended"}`);
      check("T3 settles it all the same, and ends the command", was === "taken" && !alive);
    },
    async awaited() {
      const id = await thread("awaited");
      await W.send(id, "AWAIT-awaited");
      await rest(id);
      await until("the mark", async () => (await listed(id)).pendingBackgroundTasks?.some((task: any) => task.awaited), 20_000);
      const was = await settle(id);
      check("with one that is awaited, T3 refuses", was.includes("background agents or commands"), was);
    },
    async queued() {
      const id = await thread("queued");
      await W.send(id, "WORK-FOR-60");
      await works(id);
      await t3.t3("thread", "send", id, "FROM-AN-AGENT");
      const run = W.running(id);
      await W.command(id, { type: "run.interrupt", runId: run.id, holdQueue: true });
      await until("the stop", () => !W.running(id));
      const waits = () => W.view(id).runs.filter((one: any) => one.status === "queued").length, before = waits(), old = await settle(id, { expectedLatestRunId: run.id });
      const status = (await listed(id)).status, was = await settle(id);
      await sleep(500);
      note(`an agent's message on hold: ${before} waiting, the list says ${status}; with the turn that was known: ${old}; without: ${was}; then ${waits()} waiting, ${JSON.stringify(W.view(id).runs.map((one: any) => one.status))}`);
      check("T3 throws an agent's waiting message away, unless it's told which turn has to be the latest", before === 1 && old.includes("another run") && was === "taken" && waits() === 0);
    },
    async pinned() {
      const id = await thread("pinned");
      await W.send(id, "Hello");
      await rest(id);
      await W.command(id, { type: "thread.pin" });
      const before = await listed(id);
      await settle(id);
      check("settling takes a pin away", before.pinnedAt != null && (await listed(id)).pinnedAt == null);
    },
    async between() {
      const id = await thread("between");
      await W.send(id, "Hello");
      await rest(id);
      // An agent's message reaches T3 after the app's last look at the list, and before its command.
      let looks = 0;
      const was = await said(gateFor(id, async () => { if (++looks === 2) await t3.t3("thread", "send", id, "FROM-AN-AGENT WORK-FOR-1"); }).settle("mine", 1, 0));
      await rest(id, 2);
      check("a message that arrives between the look and the command isn't lost: T3 refuses, and the message is answered", was.includes("another run") && (await listed(id)).settledOverride == null && W.replies(id).includes("Done."), was);
    },
    async takenBack() {
      for (const [how, type] of [["removed", "queued-run.cancel"], ["steered into the turn", "queued-message.promote-to-steer"]]) {
        const id = await thread(how);
        await W.send(id, "WORK-FOR-4");
        await works(id);
        const first = W.running(id);
        await W.queue(id, "Never mind");
        const waiting = await until("it to wait", () => W.view(id).runs.find((run: any) => run.status === "queued"));
        await W.command(id, type === "queued-run.cancel" ? { type, runId: waiting.id } : { type, queuedRunId: waiting.id, targetRunId: first.id });
        await until("all of it to end", () => W.view(id).runs.length > 1 && W.view(id).runs.every((run: any) => ["completed", "cancelled", "interrupted"].includes(run.status)));
        const { latestRunId } = await listed(id), newest = (await connection.t3.whole(id)).runs.at(-1)!.id;
        // T3 may wake the thread by itself a moment later, for a command the steering cut off from its turn. The app looks again as well.
        const was = await until("nothing to be open", async () => { const now = await gateFor(id).settle("mine", 1, 0).catch((error) => error.message); return now !== "open" && now; });
        check(`a waiting message was ${how}: the app settles the thread`, was === "settled" && (await listed(id)).settledOverride === "settled", `${was}, T3's list names ${latestRunId === newest ? "the newest run" : "an older run"}, ${JSON.stringify(W.view(id).runs.map((run: any) => run.status))}`);
      }
    },
  };
  for (const result of await Promise.allSettled(Object.values(parts).filter((part) => only === undefined || part.name === only).map((part) => part()))) if (result.status === "rejected") check("ran to the end", false, String(result.reason?.stack ?? result.reason));
  await connection.close();
};

/** Files that nobody committed, in a worktree T3 made room for. Once with T3's own settings, once with "remove when settled" on. */
const worktrees = async () => {
  const one = await server("trees", 3769), { t3 } = one;
  const project = await newProject(t3, "trees"), folder = join(t3.work, "trees");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", ...args], { cwd }).toString();
  git(folder, "init", "-q", "-b", "main");
  writeFileSync(join(folder, ".gitignore"), "ignored.txt\n");
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "First");
  const made: Record<string, string> = {};
  for (const name of ["clean", "dirty"]) {
    const path = (made[name] = join(t3.data, "worktrees", "trees", name));
    mkdirSync(join(path, ".."), { recursive: true });
    git(folder, "worktree", "add", "-q", "-b", name, path);
    writeFileSync(join(path, "work.txt"), "work");
    git(path, "add", ".");
    git(path, "commit", "-qm", "Work");
    writeFileSync(join(path, "ignored.txt"), "not in git");
    if (name === "dirty") writeFileSync(join(path, "new.txt"), "not committed");
    const id = await newThread(one.connection, project, name, { branch: name, worktreePath: path });
    await one.W.watch(id);
    await one.W.send(id, "Hello");
    await until("the turn to end", () => one.W.ended(id).length === 1 && !one.W.running(id));
    check(`a thread in a worktree is settled (${name})`, await said(one.W.command(id, { type: "thread.settle" })) === "taken");
  }
  const there = () => Object.entries(made).filter(([, path]) => existsSync(path)).map(([name]) => name).join();
  await one.connection.close();
  await sleep(62_000);
  await t3.stop();
  await t3.start();
  await sleep(6_000);
  check("with T3's own settings both worktrees stay", there() === "clean,dirty", there());
  await t3.stop();
  const file = join(t3.data, "userdata", "settings.json"), settings = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...settings, storageCleanup: { worktreeSettledAfterDays: 0 } }));
  await t3.start();
  await until("the cleanup", () => !existsSync(made.clean), 20_000).catch(() => {});
  await sleep(1_000);
  note(`with "settled for 0 days" on, these stay: ${there() || "none"}; branches: ${git(folder, "branch", "--format=%(refname:short)").trim().split("\n").join()}`);
  check("with that rule turned on, the clean one goes with its ignored files, its branch stays, and the one with uncommitted files stays", there() === "dirty" && git(folder, "branch").includes("clean"));
};

/** The app as a user runs it, without a phone. Its coordinator changes the tasks with coord. */
const withApp = async () => {
  const { t3, owner, W, start, stopApp, finish, coord, dir, keyless, stop } = await set(join(base, "app"), 3794, 4770, fake), line = await cable(t3.url), through = { COORDINATOR_T3_URL: line.url };
  try {
    const home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), coordinator = await newThread(owner, home, "Juniper (coordinator)");
    await W.watch(coordinator);
    const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", coordinator, "--project", work);
    if (added.code !== 0) throw new Error(added.text);
    const place = join(t3.work, "juniper-home"), store = new Store(dir), { id: juniper } = store.projects()[0];
    const did = async (...args: string[]) => { const { code, text } = await coord(place, ...args); if (code !== 0) throw new Error(text); };
    const names = ["old", "plain", "serving", "off", "lost", "linked", "checked", "program", "away", "tests", "broken", "launcher"], ids: Record<string, string> = {};
    for (const [at, name] of names.entries()) {
      const id = (ids[name] = await newThread(owner, work, name));
      await W.watch(id);
      store.board.addTask(juniper, { title: name, state: "working" });
      store.board.link(juniper, at + 1, id, "Work.");
    }
    const loose = (ids.loose = await newThread(owner, work, "not linked")), all = Object.values(ids);
    await W.watch(loose);
    // As an earlier version of the app left it.
    await did("change", "t1", "--state", "done");
    store.pages.run("DELETE FROM finished");
    await start(through);
    await Promise.all(all.map((id) => W.send(id, id === ids.serving ? "SERVE-stop" : ["program", "tests", "broken"].find((name) => id === ids[name]) ? `SERVE-${names.find((name) => id === ids[name])}` : "WORK-FOR-1")));
    await until("all turns to end", () => all.every((id) => W.ended(id).length === 1 && !W.running(id)), 60_000);
    const listed = async (id: string): Promise<any> => (await owner.t3.threads(true)).find((one) => one.id === id), override = async (name: string) => (await listed(ids[name])).settledOverride ?? null;
    const SETTLED = "settled", settles = (name: string, ms = 90_000) => until(`${name} to be settled`, async () => (await override(name)) === SETTLED, ms).then(() => true, () => false);
    await sleep(12_000);
    check("turns that ended settle nothing while their tasks are at work", (await Promise.all(names.map(override))).every((one) => one === null));

    await W.command(ids.plain, { type: "thread.snooze", snoozedUntil: new Date(Date.now() + 24 * 3600_000).toISOString() });
    const began = Date.now();
    await did("change", "t2", "--state", "done");
    await did("change", "t3", "--state", "done");
    check("coord says the task is done: its thread is settled, also out of a snooze of a day", await settles("plain", 20_000) && (await listed(ids.plain)).snoozedUntil == null, `${((Date.now() - began) / 1000).toFixed(1)}s`);
    const serving = await listed(ids.serving);
    check("the thread with a dev server stays, and the server runs on", serving.settledOverride == null && serving.pendingBackgroundTasks.length === 1, JSON.stringify(serving.pendingBackgroundTasks));
    await W.send(ids.plain, "One more thing");
    await until("the answer", () => W.ended(ids.plain).length === 2 && !W.running(ids.plain));
    check("a new message brings the thread back and is answered", (await override("plain")) === null && W.replies(ids.plain).includes("Fine."));

    // Work that's checked, while its task waits for the user.
    for (const name of ["checked", "program"]) await did("checked", ids[name]);
    check("coord says a thread's work is checked: it's settled, and its task is still at work", await settles("checked", 20_000) && store.board.tasks(juniper)[6].state === "working");
    check("a checked thread whose program still runs stays", (await override("program")) === null);
    writeFileSync(beat("program"), "");
    check("and once the program has ended and T3 has woken the thread for it, it's settled", await settles("program") && W.ended(ids.program).length === 2, `${W.ended(ids.program).length} turns`);
    const wakes = (await owner.t3.whole(ids.program)).messages.filter(({ role }) => role === "user").map(({ createdBy, creationSource }) => `${createdBy}/${creationSource}`);
    check("T3 marks what woke it as its own", wakes.join() === "user/web,agent/provider", wakes.join());

    // What T3 wakes a thread for after its check, and then it may work on.
    const checkedNow = async (name: string) => (await coord(place)).text.includes(`Thread ${ids[name]}: Work.\n      Checked `), marks = async (name: string) => (await owner.t3.whole(ids[name])).messages.filter(({ role }) => role === "user").at(-1)!;
    const said = async (name: string) => { const { createdBy, creationSource, notification } = await marks(name); return `${createdBy}/${creationSource} ${notification?.source.kind} ${notification?.outcome}`; };
    await W.send(ids.launcher, "LAUNCH-ONE");
    await until("the launch", () => W.ended(ids.launcher).length === 2 && !W.running(ids.launcher));
    for (const name of ["tests", "broken", "launcher"]) await did("checked", ids[name]);
    check("a thread that launched another one is settled while that runs", await settles("launcher", 20_000), String(await checkedNow("launcher")));
    check("all of them count as checked", (await Promise.all(["tests", "broken", "launcher"].map(checkedNow))).every(Boolean));
    for (const name of ["tests", "broken"]) writeFileSync(beat(name), "");
    await until("T3 to wake them", () => ["tests", "broken"].every((name) => W.view(ids[name]).runs.length === 2 && !W.running(ids[name])) && W.view(ids.launcher).runs.length === 3 && !W.running(ids.launcher));
    await sleep(2_500);
    check("what woke them", await said("tests") === "agent/provider background_command failed" && await said("broken") === "agent/provider background_command completed" && await said("launcher") === "agent/server system completed", JSON.stringify(await Promise.all(["tests", "broken", "launcher"].map(said))));
    check("its turn failed", (await listed(ids.broken)).status === "failed", (await listed(ids.broken)).status);
    check("coord says of none of them any more that it's checked", !(await Promise.all(["tests", "broken", "launcher"].map(checkedNow))).some(Boolean));
    await sleep(65_000);
    check("tests that failed, a turn that failed, and a launched thread that ended: they stay in the list", (await Promise.all(["tests", "broken", "launcher"].map(override))).every((one) => one === null), JSON.stringify(await Promise.all(["tests", "broken", "launcher"].map(override))));
    for (const name of ["tests", "broken", "launcher"]) await did("checked", ids[name]);
    check("checked again, they're settled, also the one whose turn failed", (await Promise.all(["tests", "broken", "launcher"].map((name) => settles(name, 20_000)))).every(Boolean));

    await t3.t3("thread", "send", ids.checked, "FROM-THE-COORDINATOR WORK-FOR-1");
    await until("the new work", () => W.ended(ids.checked).length === 2 && !W.running(ids.checked));
    check("more work from the coordinator brings a checked thread back", (await override("checked")) === null);

    // T3 takes the command, and the app never hears of it.
    const sent = line.loseAnswerTo('"thread.settle"');
    await did("change", "t5", "--state", "done");
    await sent;
    check("T3 took the command whose answer is lost", await settles("lost", 10_000));
    await stopApp("SIGKILL");
    line.cut();
    await W.command(ids.lost, { type: "thread.unsettle", reason: "user" });
    await did("change", "t4", "--state", "done");
    await did("change", "t6", "--state", "done");
    await did("checked", ids.away);
    await sleep(1_000);
    check("with the app off, nothing is settled", (await override("off")) === null);
    line.mend();
    await start(through);
    check("started again, it settles what got done meanwhile", (await Promise.all([settles("off", 30_000), settles("linked", 30_000)])).every(Boolean));
    check("and what was checked meanwhile", await settles("away", 30_000));
    writeFileSync(beat("stop"), "");
    check("the thread is settled once its dev server has ended", await settles("serving"));
    await sleep(65_000);
    check("the one the user took out after the lost answer stays out", (await override("lost")) === "active");
    check("the one with the new message stays in the list", (await override("plain")) === null);
    check("the checked one with more work that nobody checked stays as well", (await override("checked")) === null);
    await did("checked", ids.checked);
    check("checked again, it's settled again", await settles("checked", 20_000));
    check("what was done before the update, what isn't linked, and the coordinator are left alone", (await override("old")) === null && (await override("loose")) === null && (await listed(coordinator)).settledOverride == null);
    check("the key is in nothing the app printed", keyless());
    store.close();
  } finally {
    await stop();
    line.close();
  }
};

for (const result of await Promise.allSettled([...(only === undefined || only === "app" ? [withApp()] : []), ...(only === "app" ? [] : [main()]), ...(only === undefined || only === "worktrees" ? [worktrees()] : [])])) if (result.status === "rejected") check("ran to the end", false, String(result.reason?.stack ?? result.reason));
for (const t3 of servers) await t3.stop();
fake.close();
end();
process.exit();
