// Quiet T3, stuck work and alerts on a throwaway T3, with the app as a user runs it. Alerts go to a stand-in for the push services.
//   node test/live/quiet.ts [folder] free     a stand-in for the model, so it costs nothing: 9 minutes, because one turn takes 8
//   node test/live/quiet.ts [folder] short    the same, with turns of a few seconds: half a minute
//   node test/live/quiet.ts [folder] killed   the same, with the app killed during a turn: 6 minutes
//   node test/live/quiet.ts [folder] real     a real model, about 10 short turns: a scheduled task, and work that is and isn't worth an alert
// Without a word at the end, the first three run side by side.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tell } from "../../src/changes.ts";
import { Push } from "../../src/push.ts";
import { Store } from "../../src/store.ts";
import { FCM, standPush } from "../stand-push.ts";
import { ROOT, set } from "./app.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, until, words } from "./throwaway.ts";

const { note, check, end } = report();
const base = ownFolder(), SECOND = 1000, MINUTE = 60 * SECOND;
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");

const NEEDS_A_LOOK = "Some of your threads need a look:", T3_SAYS = "The thread you launched";
type App = Awaited<ReturnType<typeof set>>;

/** A stand-in for the push services. The app can reach nothing but this computer. */
async function pushes(app: App) {
  const service = standPush();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk)).on("end", async () => {
      const { status } = await service.post(`${FCM}${req.url!.slice(1)}`, { headers: { topic: req.headers.topic }, body: Buffer.concat(chunks) } as any);
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const file = join(app.home, "post.mjs"), port = (server.address() as AddressInfo).port;
  writeFileSync(file, `delete process.env.NODE_OPTIONS;
const real = globalThis.fetch;
globalThis.fetch = (to, init) => {
  const url = String(to);
  if (url.startsWith(${JSON.stringify(FCM)})) return real("http://127.0.0.1:${port}/" + url.slice(${FCM.length}), init);
  if (new URL(url).hostname !== "127.0.0.1") throw new Error("nothing leaves this computer");
  return real(to, init);
};
`);
  /** A phone that is signed in and gets alerts. */
  const phone = async (store: Store) => {
    const push = new Push({ store, post: service.post }), { id } = store.devices.add("a phone of this check", "phone", "iPhone", Date.now());
    push.subscribe(id, service.add("phone"), "https://my-mac.example.ts.net:8444");
    await push.send(id, { topic: "hello", title: "Hello", body: "Alerts are on.", open: "" });
    if (!push.reaches(id)) throw new Error("The stand-in for the phone doesn't get alerts.");
    service.shown.length = 0;
  };
  return { shown: service.shown, phone, env: { COORDINATOR_PUSHES: "on", NODE_OPTIONS: `--import=${file}` }, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Juniper with a coordinator, and its threads, which are on its list. */
async function juniper(app: App, more: object = {}) {
  const { t3, owner, W, finish, dir } = app, home = await newProject(t3, "juniper-home"), work = await newProject(t3, "juniper"), thread = await newThread(owner, home, "Juniper (coordinator)", more);
  await W.watch(thread);
  const { code, text } = await finish(ROOT, "add", "--name", "Juniper", "--thread", thread, "--project", work);
  if (code !== 0) throw new Error(text);
  const store = new Store(dir), { id } = store.projects()[0];
  const list = (threadId: string, asked: string) => { if (store.board.tasks(id).length === 0) store.board.addTask(id, { title: "Work", state: "working" }); store.board.link(id, 1, threadId, asked); };
  const worker = async (title: string) => { const one = await newThread(owner, work, title); await W.watch(one); list(one, title); return one; };
  /** Notes of the app, and what T3 says about threads it launched. */
  const told = (start: string) => W.view(thread).messages.filter((message: any) => message.role === "user" && message.text.startsWith(start)).map((message: any) => message.text as string);
  return { id, thread, home, work, store, list, worker, told, place: join(t3.work, "juniper-home"), folder: join(t3.work, "juniper") };
}

/** What each thread's snoozes looked like, and how its turn ended. */
function watching(app: App) {
  const seen = new Map<string, { at: number; until: number }[]>(), ends = new Map<string, { id: string; took: number; silent: boolean }>();
  const look = setInterval(() => {
    for (const [id, all] of seen) {
      const { snoozedAt, snoozedUntil } = app.W.view(id).thread, at = snoozedAt?.epochMilliseconds;
      const last = app.W.ended(id).at(-1);
      if (last?.status === "completed" && !ends.has(last.id)) ends.set(last.id, { id, took: last.completedAt.epochMilliseconds - last.startedAt?.epochMilliseconds, silent: app.W.silent(id) });
      if (at !== undefined && all.at(-1)?.at !== at) all.push({ at, until: snoozedUntil?.epochMilliseconds });
    }
  }, 20);
  return { add: (id: string) => { seen.set(id, []); return id; }, of: (id: string) => seen.get(id)!,
    /** Each turn that ended well, and whether T3 stays silent about it. */
    ends: () => [...ends.values()], stop: () => clearInterval(look) };
}

const flags = (app: App) => ({ path: (name: string) => join(app.home, `go-${name}`), go: (name: string) => writeFileSync(join(app.home, `go-${name}`), "") });
/** A thread works until its flag is there. A coordinator has nothing to say. */
const answers = (app: () => App) => ({ last }: { last: string }) => {
  const [, name] = /WORK-UNTIL-(\w+)/.exec(last) ?? [];
  if (last.includes("RESULT")) return last.includes("FAIL-NOW") ? { error: "made to fail" } : "Done.";
  if (name) return { tool: "Bash", input: { command: `while [ ! -e '${flags(app()).path(name)}' ]; do sleep 0.05; done${last.includes("AND-FAIL") ? "; echo FAIL-NOW" : ""}`, description: "Work", timeout: 600_000 } };
  return last.includes("FAIL-AT-ONCE") ? { error: "made to fail" } : "Nothing for you.";
};

async function free() {
  let app: App;
  const LAUNCH = "LAUNCH-ONE", fake = await model(join(base), (asked) => {
    if (!asked.last.includes(LAUNCH) || asked.last.includes("RESULT")) return answers(() => app)(asked);
    return { tool: "mcp__t3-code__t3_thread_launch", input: { projectId: work, title: "Launched", message: "FAIL-AT-ONCE", notifyOnCompletion: true, runtimeMode: "full-access" } };
  });
  let work = "";
  app = await set(join(base, "free"), 3788, 4761, fake);
  const { W, owner, start, stopApp, stop, said, keyless } = app, { go } = flags(app), alerts = await pushes(app), watch = watching(app);
  try {
    const mine = await juniper(app), ended = (id: string) => W.ended(id).at(-1)?.completedAt.epochMilliseconds as number;
    work = mine.work;
    await alerts.phone(mine.store);
    tell(mine.store, mine.id, { stuck: "1" });
    const long = watch.add(await mine.worker("Eight minutes")), steered = watch.add(await mine.worker("Steered")), failing = watch.add(await mine.worker("Fails later")), pace = watch.add(await mine.worker("Ends just before"));
    const edges = await Promise.all([1, 2, 3, 4, 5].map(async (n) => watch.add(await mine.worker(`Ends at a renewal ${n}`))));
    await start(alerts.env);
    const began = Date.now();
    await Promise.all([W.send(long, "WORK-UNTIL-long"), W.send(steered, "WORK-UNTIL-steered"), W.send(failing, "WORK-UNTIL-failing AND-FAIL"), W.send(pace, "WORK-UNTIL-pace"), ...edges.map((id, at) => W.send(id, `WORK-UNTIL-edge${at}`))]);
    const all = [long, steered, failing, pace, ...edges];
    await until("a snooze of each", () => all.every((id) => watch.of(id).length === 1), 40_000);
    check("each thread that works is snoozed for 5 minutes, within 10 seconds", all.every((id) => Math.abs(watch.of(id)[0].until - watch.of(id)[0].at - 5 * MINUTE) < 2 * SECOND), `${((Date.now() - began) / SECOND).toFixed(1)}s`);

    // One that the coordinator starts itself, so that T3 tells it how that ended.
    const launching = async () => {
      await W.send(mine.thread, LAUNCH);
      const launched = await until("the launched thread", async () => (await owner.t3.threads(true)).find((entry: any) => entry.title === "Launched"), 60_000);
      mine.list(launched.id, "Launched");
      await until("T3's own message", () => mine.told(T3_SAYS).length === 1, 60_000);
      return launched.id as string;
    };
    const messaging = async () => {
      // Before Claude has the first message, T3 would queue the next one, and refuse to snooze the thread.
      await until("the model to be asked", () => fake.asked.some(({ last }) => last.includes("WORK-UNTIL-steered")), 20 * SECOND);
      await W.send(steered, "SOMETHING ELSE TOO");
      const at = Date.now();
      await until("the snooze to end", () => W.view(steered).thread.snoozedUntil == null, 5 * SECOND);
      await until("the next snooze", () => watch.of(steered).length === 2 && W.view(steered).thread.snoozedUntil != null, 20 * SECOND);
      const again = (watch.of(steered)[1].at - at) / SECOND;
      go("steered");
      await until("the end", () => W.ended(steered).length > 0 && !W.running(steered), 60_000);
      check("a message in the middle ends the snooze, the app sets a new one, and the turn ends silent by T3's own rule", again <= 11 && W.silent(steered), `again after ${again.toFixed(1)}s`);
    };
    const failed = async () => {
      await sleep(20 * SECOND);
      go("failing");
      await until("the failure", () => W.ended(failing).length === 1, 60_000);
      check("a turn that fails is never silent, so T3's own alert comes", W.ended(failing)[0].status === "failed" && !W.silent(failing), W.ended(failing)[0].status);
      const text = await until("the note", () => mine.told(NEEDS_A_LOOK).find((one) => one.includes(failing)), 4 * MINUTE);
      return { text, after: (Date.now() - ended(failing)) / SECOND };
    };
    const [launched, , about] = await Promise.all([launching(), messaging(), failed()]);
    check("a thread that failed gives one note to its coordinator, 2 minutes later", about.text.includes(`- “Fails later” (${failing}) failed.`) && about.after >= 118 && about.after < 160, `after ${about.after.toFixed(0)}s: ${about.text.split("\n")[1]}`);
    check("the one that T3 told it about itself isn't in it", !about.text.includes(launched) && mine.told(T3_SAYS)[0].includes("failed"), mine.told(T3_SAYS)[0]);

    // From 2.5 minutes on they're renewed at the next look, which comes 300 ms after any change, such as the end of the first of these.
    const [first, second] = await until("a renewal", () => watch.of(long).length >= 2 && watch.of(long), 4 * MINUTE), renewal = second.at + 2.5 * MINUTE + 500;
    // How long a turn takes to end is measured close to it, because it takes longer while all of them start.
    await sleep(renewal - 15 * SECOND - Date.now());
    const flagged = Date.now();
    go("pace");
    await until("its end", () => W.ended(pace).length === 1, 10 * SECOND);
    const lag = ended(pace) - flagged;
    note(`renewed after ${((second.at - first.at) / SECOND).toFixed(1)}s; from the flag to the end of a turn: ${lag} ms`);
    await Promise.all(edges.map(async (_id, at) => { await sleep(renewal - lag + (at - 2) * 350 - Date.now()); go(`edge${at}`); }));
    await until("their ends", () => edges.every((id) => W.ended(id).length === 1), 60_000);
    await sleep(3 * SECOND);
    const apart = edges.map((id) => ended(id) - watch.of(long)[2].at);
    check("turns that end around a renewal end silent", edges.every((id) => W.silent(id)) && apart.some((ms) => ms < 0) && apart.some((ms) => ms > 0) && apart.every((ms) => Math.abs(ms) < 1500), edges.map((id, at) => `${apart[at]} ms: ${watch.of(id).length} snoozes, ${W.silent(id) ? "silent" : "NOT silent"}`).join("; "));

    await sleep(began + 8 * MINUTE - Date.now());
    go("long");
    await until("the long turn's end", () => W.ended(long).length === 1, 60_000);
    const times = watch.of(long);
    check("a turn of 8 minutes keeps its snooze all the time, and ends silent by T3's own rule", W.silent(long) && times.every(({ at }, i) => i === 0 || at < times[i - 1].until) && ended(long) - began >= 8 * MINUTE, `${times.length} snoozes, the shortest rest ${Math.min(...times.slice(1).map(({ at }, i) => times[i].until - at)) / SECOND}s`);
    const count = times.length;
    await sleep(15 * SECOND);
    check("nothing is snoozed after its end", times.length === count);
    await stopApp();
    await start(alerts.env);
    await sleep(15 * SECOND);
    const notes = mine.told(NEEDS_A_LOOK);
    check("each failure was told once, also after a restart", notes.filter((text) => text.includes(failing)).length === 1 && !notes.some((text) => text.includes(launched)), `${notes.length} note(s): ${notes.map((text) => text.split("\n").slice(1, -2).join(" ")).join(" | ")}`);
    check("the only alert is for the answer to the user, and none is about threads or notes", alerts.shown.length === 1 && alerts.shown[0].body === "Done.", JSON.stringify(alerts.shown));
    check("the key for T3 is in nothing the app printed", keyless());
    mine.store.close();
  } catch (error) {
    check("the part without a model ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    watch.stop();
    await stop();
    alerts.close();
    fake.close();
  }
}

/** Turns that are over soon, as after a note. */
async function short() {
  let app: App;
  const at = join(base, "short-model");
  mkdirSync(at, { recursive: true });
  const fake = await model(at, (asked) => answers(() => app)(asked));
  app = await set(join(base, "short"), 3785, 4765, fake);
  const { W, start, stop, said } = app, { go } = flags(app), alerts = await pushes(app), watch = watching(app);
  try {
    const mine = await juniper(app);
    await alerts.phone(mine.store);
    tell(mine.store, mine.id, { stuck: "1" });
    const threads = [watch.add(mine.thread), watch.add(await mine.worker("Short turns"))];
    await start(alerts.env);
    await Promise.all(threads.map(async (id, at) => {
      for (const [n, seconds] of [1, 2, 4, 1].entries()) {
        await W.send(id, `WORK-UNTIL-short${at}${n}`);
        await until("the turn to run", () => W.running(id), 20 * SECOND);
        await sleep(seconds * SECOND);
        go(`short${at}${n}`);
        await until("its end", () => W.ended(id).length === n + 1 && !W.running(id), 60_000);
        await sleep(SECOND);
      }
    }));
    const ends = watch.ends();
    check("turns of a few seconds end silent, the coordinator's and a thread's", ends.length === 8 && ends.every(({ silent }) => silent), ends.map(({ took, silent }) => `${(took / SECOND).toFixed(1)}s${silent ? "" : " NOT silent"}`).join(", "));
    mine.store.close();
  } catch (error) {
    check("the part with short turns ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    watch.stop();
    await stop();
    alerts.close();
    fake.close();
  }
}

async function killed() {
  let app: App;
  const at = join(base, "killed-model");
  mkdirSync(at, { recursive: true });
  const fake = await model(at, (asked) => answers(() => app)(asked));
  app = await set(join(base, "killed"), 3789, 4762, fake);
  const { W, start, stopApp, stop, said } = app, { go } = flags(app), alerts = await pushes(app), watch = watching(app);
  try {
    const mine = await juniper(app);
    await alerts.phone(mine.store);
    tell(mine.store, mine.id, { stuck: "1" });
    const [soon, late] = [watch.add(await mine.worker("Ends soon")), watch.add(await mine.worker("Ends late"))];
    await start(alerts.env);
    await Promise.all([W.send(soon, "WORK-UNTIL-soon"), W.send(late, "WORK-UNTIL-late")]);
    await until("the snoozes", () => [soon, late].every((id) => watch.of(id).length === 1), 40_000);
    await stopApp("SIGKILL");
    await sleep(20 * SECOND);
    go("soon");
    await until("the first end", () => W.ended(soon).length === 1, 60_000);
    check("the app was killed during a turn: one that ends within its snooze is still silent", W.silent(soon));
    await sleep(watch.of(late)[0].until + 5 * SECOND - Date.now());
    go("late");
    await until("the second end", () => W.ended(late).length === 1, 60_000);
    check("5 minutes later T3 has its voice back", !W.silent(late) && watch.of(late).length === 1);
    mine.store.close();
  } catch (error) {
    check("the part with the app killed ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    watch.stop();
    await stop();
    alerts.close();
    fake.close();
  }
}

async function real() {
  const app = await set(join(base, "real"), 3787, 4763), { t3, finish, start, W, stop, said } = app, alerts = await pushes(app);
  try {
    const mine = await juniper(app, { runtimeMode: "auto" }), { store, thread, id } = mine, { pages } = store;
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], { cwd: mine.folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "Start");
    const ways = pages.current("ways")!.body.replaceAll("`high` effort", "`low` effort");
    pages.addVersion({ page: "ways", projectId: null, name: null, body: `${ways.trimEnd()}\n\n## This project is a test\n- Threads work right in the project's folder, without a worktree and without a commit.\n`, by: "user", suggestedBy: null, label: "Test" });
    const given = await finish(ROOT, "instructions", "--name", "Juniper", "--for", "A small text file.");
    if (given.code !== 0) throw new Error(given.text);
    // As the stage before left it: it knows its files, but not that the app looks for stuck work.
    tell(store, id);
    pages.run("DELETE FROM told WHERE page = 'stuck'");
    pages.run("UPDATE told SET mark = 'older' WHERE page = 'fixed'");
    const turns = () => (W.view(thread).runs.length as number);
    const others = async () => ((await app.owner.t3.threads(true)) as any[]).filter((entry) => entry.projectId === mine.work);
    /** The coordinator and its threads rest, and nothing more comes. */
    const rest = async (what: string) => {
      for (let since = Date.now(), last = -1; Date.now() - since < 15 * SECOND; await sleep(300)) {
        if (turns() > 11) throw new Error("Too many turns.");
        const busy = (await others()).some((entry) => ["preparing", "queued", "starting", "running", "waiting"].includes(entry.status));
        if (busy || W.running(thread) || turns() !== last) { since = Date.now(); last = turns(); }
      }
      note(`${what}: ${turns()} turns of the coordinator so far`);
    };
    const tasks = () => { const db = new DatabaseSync(join(t3.data, "userdata", "statev2.sqlite"), { readOnly: true }); try { return db.prepare("SELECT * FROM scheduled_tasks").all() as any[]; } finally { db.close(); } };
    const last = () => W.replies(thread).trimEnd().split("\n").at(-1);

    await W.send(thread, "Set up one scheduled task in this thread that runs every 30 minutes and only looks for stuck, failed or waiting threads. Don't start anything else.");
    await until("the scheduled task", () => W.ended(thread).length === 1 && !W.running(thread), 3 * MINUTE);
    const [task] = tasks();
    note(`its scheduled task: ${JSON.stringify(task)?.slice(0, 300)}`);
    await start(alerts.env);
    await alerts.phone(store);
    await until("the note", () => mine.told("Your instructions changed.").length === 1, 60_000);
    await rest("after the note");
    const [after] = tasks();
    check("after the update it reads its instructions again and pauses the task that only looks for stuck work, from one note", task !== undefined && (after === undefined || after.enabled === 0) && mine.told("Your instructions changed.")[0].includes("pause it now") && W.ended(thread).length === 2, `${JSON.stringify(after)?.slice(0, 200)}; it said: ${last()}`);
    check("and nobody gets an alert about that", alerts.shown.length === 0, JSON.stringify(alerts.shown));

    const ask = async (text: string, what: string) => {
      const before = W.ended(thread).length, from = (await others()).length;
      await W.send(thread, text);
      await until("the thread", async () => (await others()).length > from, 3 * MINUTE);
      await until("the user's turn", () => W.ended(thread).length > before, 3 * MINUTE);
      await sleep(8 * SECOND);
      const answered = alerts.shown.length;
      await rest(what);
      return { answered, later: alerts.shown.slice(answered) };
    };
    const small = await ask("Have a thread run `sleep 45` and then write the word one into words.txt. I don't need to hear about it when it's done.", "nothing needed");
    check("a thread finishes and nothing is needed: no alert", small.later.length === 0 && W.running(thread) === undefined, `${JSON.stringify(small.later)}; it ended with: ${last()}`);
    const told = await ask("Have a thread run `sleep 45` and then add the word two to words.txt. Tell me when it's done.", "tell me when it's done");
    check("“Tell me when it's done”: exactly one alert", told.later.length === 1 && told.later[0].title.includes("Juniper"), `${JSON.stringify(told.later)}; it ended with: ${last()}`);
    const all = turns() + (await Promise.all((await others()).map(async (entry) => { await W.watch(entry.id); return W.view(entry.id).runs.length as number; }))).reduce((sum, n) => sum + n, 0);
    check("it took at most 15 turns", all <= 15, `${all}`);
    store.close();
  } catch (error) {
    check("the part with a model ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    await stop();
    alerts.close();
  }
}

const parts = { free, short, killed, real }, only = words[0] as keyof typeof parts | undefined;
await Promise.all((only ? [parts[only]] : [free, short, killed]).map((part) => part()));
end();
process.exit();
