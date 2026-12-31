import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { request } from "node:http";
import { names } from "../src/copy.ts";
import { add, pair, phone, remove, start } from "../src/main.ts";
import { writeStarter } from "../src/starter.ts";
import { Store } from "../src/store.ts";
import { Unreachable } from "../src/t3.ts";
import { SignedOut } from "../src/device.ts";
import { heard } from "../team/test/heard.ts";
import { ownPort } from "../team/test/port.ts";
import { program } from "../team/test/program.ts";
import { FakeT3 } from "./fake-signin.ts";
import { OTHERS, standTailscale } from "./stand-tailscale.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { LIMIT, pause, until } from "./until.ts";

/** A fake `t3` command that notes how it was called, and a T3 that accepts its code. */
async function setup(t: TestContext) {
  const base = temp(t), t3 = new FakeT3();
  await new Promise<void>((resolve) => t3.server.listen(0, "127.0.0.1", resolve));
  t3.url = `http://127.0.0.1:${(t3.server.address() as { port: number }).port}`;
  t.after(() => { t3.server.closeAllConnections(); t3.server.close(); });
  const t3Command = join(base, "t3");
  program(t3Command, `#!/bin/sh\necho "$@" >> "${base}/called"\necho '{"credential":"SECRET-CODE"}'\n`);
  const printed: string[] = [], opened: string[] = [], asked: string[] = [];
  let answer = "yes";
  const io = { print: (text: string) => { printed.push(text); }, open: (url: string) => { opened.push(url); }, ask: async (question: string) => { asked.push(question); return answer; } };
  const config = { dir: join(base, "data"), port: 0, t3Url: t3.url, t3Command, t3Home: join(base, "t3-home") };
  const called = () => (existsSync(join(base, "called")) ? readFileSync(join(base, "called"), "utf8") : "");
  return { t3, config, io, printed, opened, asked, called, say: (text: string) => { answer = text; } };
}

test("pair asks T3 for the two permissions, says so, and never prints the code", async (t) => {
  const { config, io, printed, called } = await setup(t);
  assert.equal(await pair(config, io), true);
  assert.equal(called(), `auth pairing create --json --ttl 5m --label ${names().inT3} --scope orchestration:read --scope orchestration:operate\n`);
  assert.match(printed.join("\n"), /Paired/);
  assert.doesNotMatch(printed.join("\n"), /SECRET/);
  assert.equal(statSync(join(config.dir, "t3-device.json")).mode & 0o777, 0o600);
});

test("pair explains itself when T3 isn't running or its command is missing", async (t) => {
  const { t3, config, io, printed } = await setup(t);
  assert.equal(await pair({ ...config, t3Command: "/nowhere/t3" }, io), false);
  assert.match(printed.at(-1)!, /t3 command/);
  t3.server.closeAllConnections();
  await new Promise((resolve) => t3.server.close(resolve));
  assert.equal(await pair(config, io), false);
  assert.match(printed.at(-1)!, /T3 isn't running/);
  assert.doesNotMatch(printed.join("\n"), /SECRET/);
});

test("the first start asks before it pairs, and does nothing on no", async (t) => {
  const { config, io, asked, opened, called, say } = await setup(t);
  for (const answer of ["no", "", "nope"]) {
    say(answer);
    assert.equal(await start(config, io), null);
  }
  assert.equal(asked.length, 3);
  assert.equal(called(), "");
  assert.equal(opened.length, 0);
  assert.equal(existsSync(join(config.dir, "t3-device.json")), false);
});

test("yes pairs and opens a sign-in link, and later starts don't ask", async (t) => {
  const { config, io, asked, opened, printed } = await setup(t);
  const app = await start(config, io);
  assert.equal(asked.length, 1);
  assert.match(opened[0], /^http:\/\/127\.0\.0\.1:\d+\/#[\w-]{40,}$/);
  assert.ok(printed.some((line) => line.includes(opened[0])));
  await app!.stop();
  const again = await start(config, io);
  assert.equal(asked.length, 1);
  await again!.stop();
});

test("a second start opens a new link in the running app", async (t) => {
  const { config, io, opened } = await setup(t);
  const app = await start(config, io);
  t.after(() => app!.stop());
  assert.equal(await start(config, io), null);
  assert.equal(opened.length, 2);
  assert.notEqual(opened[0], opened[1]);
  assert.equal(new URL(opened[0]).origin, new URL(opened[1]).origin);
  for (const url of opened) {
    const { origin, hash } = new URL(url);
    assert.equal((await fetch(`${origin}/api/signin`, { method: "POST", body: JSON.stringify({ code: hash.slice(1) }) })).status, 200);
  }
  assert.equal(statSync(join(config.dir, "app.sock")).mode & 0o777, 0o600);
});

test("a socket left behind by a crash doesn't stop the next start", async (t) => {
  const { config, io } = await setup(t);
  const { execFileSync } = await import("node:child_process");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(config.dir, { recursive: true });
  const crash = `require("net").createServer().listen(${JSON.stringify(join(config.dir, "app.sock"))}, () => process.kill(process.pid, "SIGKILL"))`;
  assert.throws(() => execFileSync(process.execPath, ["-e", crash], { stdio: "ignore" }));
  assert.equal(existsSync(join(config.dir, "app.sock")), true);
  const app = await start(config, io);
  assert.notEqual(app, null);
  await app!.stop();
});

test("a port in use is explained", async (t) => {
  const { t3, config, io, printed } = await setup(t);
  assert.equal(await start({ ...config, port: Number(new URL(t3.url).port) }, io), null);
  assert.match(printed.at(-1)!, /is in use/);
});

/** A T3 with two projects and a coordinator's thread in the first. */
async function setupAdd(t: TestContext) {
  const all = await setup(t), standin = new Standin();
  standin.folders = [{ id: "p-home", workspaceRoot: "/work/home" }, { id: "p-builders", workspaceRoot: "/work/app" }];
  standin.worktrees = [{ id: "t-coordinator", projectId: "p-home", worktreePath: null, title: "", status: "idle" }];
  const projects = () => { const store = new Store(all.config.dir); try { return store.projects(); } finally { store.close(); } };
  const run = (...args: string[]) => add(all.config, args, all.io, standin.connect);
  return { ...all, standin, run, projects };
}

test("add finds the thread's own T3 project, and twice changes nothing", async (t) => {
  const { config, run, projects, printed, asked } = await setupAdd(t);
  const args = ["--name", "My app", "--thread", "t-coordinator", "--project", "p-builders"];
  assert.equal(await run(...args), true);
  const [{ id, ...rest }] = projects();
  assert.deepEqual(rest, { name: "My app", t3ProjectId: "p-builders", threadId: "t-coordinator", threadProjectId: "p-home" });
  assert.equal(printed.at(-1), `Added My app. Start the app with npm start, if it isn't running.\nIts coordinator keeps the list with this command. Tell it to run it once, and it explains itself:\n${join(config.dir, "coord")}`);
  assert.equal(await run(...args), true);
  assert.deepEqual(projects(), [{ id, ...rest }]);
  assert.match(printed.at(-1)!, /already on the list/);
  assert.equal(asked.length, 1, "it asks to connect to T3 only the first time");
});

test("add takes every kind of T3 link, and uses the thread's project when none is given", async (t) => {
  const { run, projects } = await setupAdd(t);
  for (const link of ["t3-thread://v2/env-1/t-coordinator", "t3-thread://v1/t-coordinator", "t3code://threads/env-1/t-coordinator", "t3code://threads/env-1/t-coordinator?tab=chat"]) assert.equal(await run("--name", "My app", "--thread", link), true, link);
  assert.deepEqual(projects().map((project) => project.t3ProjectId), ["p-home"]);
});

test("add again with another name or project corrects the entry", async (t) => {
  const { run, projects } = await setupAdd(t);
  await run("--name", "My ap", "--thread", "t-coordinator");
  const [{ id }] = projects();
  await run("--name", "My app", "--thread", "t-coordinator", "--project", "p-builders");
  assert.deepEqual(projects(), [{ id, name: "My app", t3ProjectId: "p-builders", threadId: "t-coordinator", threadProjectId: "p-home" }]);
});

test("add refuses what T3 doesn't know, in one line", async (t) => {
  const { standin, run, projects, printed } = await setupAdd(t);
  for (const [args, line] of [
    [["--name", "A", "--thread", "t-nowhere"], "T3 has no thread with that ID."],
    [["--name", "A", "--thread", "t3-thread://v2/env-2/t-coordinator"], "That thread is in the T3 of another computer."],
    [["--name", "A", "--thread", "t-coordinator", "--project", "p-nowhere"], "T3 has no project with that ID."],
    [["--name", "A", "--thread", "https://example.com/t-coordinator"], "That isn't a thread ID or a link to a thread in T3."],
    [["--thread", "t-coordinator"], "Use it like this: npm run add -- --name <name> --thread <the coordinator's thread ID or link> [--project <the T3 project ID its builders use>]\nFor a team that you started: npm run add -- --name <name> --team <its folder>"],
    [["--name", " ", "--thread", "t-coordinator"], /^Use it like this/],
    [["--nam", "A"], /^Use it like this/],
  ] as [string[], string | RegExp][]) {
    assert.equal(await run(...args), false, args.join(" "));
    typeof line === "string" ? assert.equal(printed.at(-1), line) : assert.match(printed.at(-1)!, line);
  }
  standin.problem = new Unreachable("off");
  assert.equal(await run("--name", "A", "--thread", "t-coordinator"), false);
  assert.equal(printed.at(-1), "T3 isn't running. Open T3 Code, then run this again.");
  standin.problem = new SignedOut("revoked");
  assert.equal(await run("--name", "A", "--thread", "t-coordinator"), false);
  assert.equal(printed.at(-1), "T3 signed this app out. Run npm run pair, then run this again.");
  assert.deepEqual(projects(), []);
});

test("names are unique, and remove takes a project off the list by its name", async (t) => {
  const { standin, config, io, run, projects, printed } = await setupAdd(t);
  standin.worktrees.push({ id: "t-second", projectId: "p-home", worktreePath: null, title: "", status: "idle" });
  await run("--name", "My app", "--thread", "t-coordinator");
  assert.equal(await run("--name", "My app", "--thread", "t-second"), false);
  assert.equal(printed.at(-1), "There is already a project called My app.");
  const store = new Store(config.dir);
  store.archive(projects()[0].id);
  assert.equal(await run("--name", "My app", "--thread", "t-second"), false);
  assert.equal(printed.at(-1), "There is already an archived project called My app.");
  assert.equal(await run("--name", "My app", "--thread", "t-coordinator"), true);
  assert.equal(printed.at(-1), "My app is already on the list. It's archived, and you can bring it back in the app.");
  assert.equal(store.isArchived(projects()[0].id), true);
  store.close();
  assert.equal(remove(config, ["--name", "Other"], io), false);
  assert.equal(printed.at(-1), "There is no project called Other.");
  assert.equal(remove(config, [], io), false);
  assert.equal(printed.at(-1), "Use it like this: npm run remove -- --name <name>");
  assert.equal(remove(config, ["--name", "My app"], io), true);
  assert.equal(printed.at(-1), "Removed My app from this app's list. Its thread in T3 stays as it is.");
  assert.deepEqual(projects(), []);
});

test("without projects, start says how to make or add one", async (t) => {
  const { config, io, printed } = await setup(t);
  const app = await start(config, io);
  t.after(() => app!.stop());
  assert.ok(printed.includes("There are no projects yet. Make one with New project on the page. For a coordinator that T3 already has: npm run add -- --name <name> --thread <its thread ID or link>. For a team that you started: npm run add -- --name <name> --team <its folder>"), printed.join("\n"));
});

test("add takes the ID of a thread that an agent started, notes the folders for coord, and writes coord", async (t) => {
  const { config, standin, run, projects } = await setupAdd(t);
  standin.worktrees.push({ id: "mcp:launch:8d", projectId: "p-home", worktreePath: null, title: "", status: "idle" });
  assert.equal(await run("--name", "My app", "--thread", "mcp:launch:8d", "--project", "p-builders"), true);
  const [{ id, threadId }] = projects();
  assert.equal(threadId, "mcp:launch:8d");
  const store = new Store(config.dir);
  assert.deepEqual(store.folders(id), { folder: "/work/app", home: "/work/home" });
  store.close();
  assert.equal(statSync(join(config.dir, "coord")).mode & 0o777, 0o700);
});

test("a project that comes back has its tasks again", async (t) => {
  const { config, io, run, projects } = await setupAdd(t);
  await run("--name", "My app", "--thread", "t-coordinator");
  const [{ id }] = projects(), store = new Store(config.dir);
  store.board.addTask(id, { title: "Still here" });
  remove(config, ["--name", "My app"], io);
  await run("--name", "New name", "--thread", "t-coordinator");
  assert.deepEqual(projects().map((project) => [project.id, project.name]), [[id, "New name"]]);
  assert.equal(store.board.tasks(id)[0].title, "Still here");
  store.close();
});

test("each start writes coord again", async (t) => {
  const { config, io } = await setup(t);
  await pair(config, io);
  rmSync(join(config.dir, "coord"), { force: true });
  const app = await start(config, io);
  t.after(() => app!.stop());
  assert.equal(existsSync(join(config.dir, "coord")), true);
});

/** A phone that is signed in, and the app's entry for it in a stand-in for Tailscale. */
async function withPhone(t: TestContext) {
  const all = await setup(t), dir = temp(t), stand = standTailscale(dir), store = new Store(all.config.dir), port = await ownPort();
  store.devices.add("phone", "phone", "iPhone", Date.now());
  store.devices.add("mac", "mac", "", Date.now());
  store.set("httpsPort", "8444");
  store.close();
  stand.change(({ config }) => { config.TCP[8444] = { HTTPS: true }; config.Web["my-mac.example.ts.net:8444"] = { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } }; });
  return { ...all, stand, config: { ...all.config, phonePort: port, tailscale: stand.command } };
}

test("phone off signs out the phones and takes the address away, and says so", async (t) => {
  const { config, io, printed, stand } = await withPhone(t);
  assert.equal(await phone(config, ["off"], io), true);
  assert.deepEqual(printed, ["Signed out 1 phone. The app's address is gone from Tailscale."]);
  assert.deepEqual(stand.config(), OTHERS);
  const store = new Store(config.dir);
  assert.deepEqual(store.devices.list().map(({ door }) => door), ["mac"]);
  store.close();
  assert.equal(await phone(config, ["off"], io), true);
  assert.equal(printed.at(-1), "No phone is signed in, and Tailscale has no address of this app.");
});

test("phone off without Tailscale still signs out, and says what's left to do", async (t) => {
  const { config, io, printed, stand } = await withPhone(t);
  stand.change((state) => { state.backend = "Stopped"; });
  assert.equal(await phone(config, ["off"], io), false);
  assert.match(printed[0], /^Signed out 1 phone\. The app's address couldn't be removed, because Tailscale is off\. Turn it on and run this again, or run: tailscale serve --yes --https=8444 --set-path=\/ off$/);
  assert.equal(await phone(config, [], io), false);
  assert.match(printed.at(-1)!, /npm run phone -- off/);
});

test("the app brings its address back with the start, and a phone signed out by the command is out", async (t) => {
  const { config, io, stand } = await withPhone(t), app = await start(config, io);
  t.after(() => app!.stop());
  const ask = () => new Promise<number>((resolve, reject) => { request({ host: "127.0.0.1", port: config.phonePort, path: "/", headers: { host: "my-mac.example.ts.net:8444" } }, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end(); });
  await until("the port answers", async () => (await ask().catch(() => 0)) === 200);
  assert.deepEqual(stand.changes(), []);
});

for (const later of [false, true]) test(later ? "Ctrl+C a moment after the first one ends the app at once" : "one Ctrl+C that arrives twice, as with npm start, ends the app cleanly", async (t) => {
  const { t3, config } = await setup(t), base = join(config.dir, ".."), asked = join(base, "asked"), go = join(base, "go");
  // Stopping waits for a command that runs, and this one runs until the test says so.
  const tailscale = join(base, "tailscale");
  program(tailscale, `#!/bin/sh\ntouch '${asked}'\nwhile [ -e '${asked}' ] && [ ! -e '${go}' ]; do sleep 0.05; done\nexit 1\n`);
  const store = new Store(config.dir);
  store.set("httpsPort", "8444");
  store.devices.add("one", "phone", "iPhone", Date.now());
  store.close();
  const env = { PATH: "/usr/bin:/bin", HOME: base, COORDINATOR_T3_HOME: join(base, "t3-home"), COORDINATOR_DIR: config.dir, COORDINATOR_HOMES: join(base, "homes"), COORDINATOR_PORT: "0", COORDINATOR_PHONE_PORT: "0", COORDINATOR_T3_URL: t3.url, COORDINATOR_T3_COMMAND: config.t3Command,
    COORDINATOR_TAILSCALE: tailscale, COORDINATOR_LAUNCHCTL: "/usr/bin/false", COORDINATOR_LAUNCH_AGENTS: join(base, "agents"), COORDINATOR_NO_BROWSER: "1", COORDINATOR_PUSHES: "off" };
  // However slow this computer is, for the app only 100 ms go by between the two that are one press.
  const clock = later ? [] : ["--import", 'data:text/javascript,let at = 0; performance.now = () => at; process.on("SIGINT", () => { at += 100; });'];
  const app = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ...clock, join(import.meta.dirname, "../src/main.ts"), "start"], { env, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => { writeFileSync(go, ""); app.kill("SIGKILL"); });
  const ended = new Promise<number | null>((resolve) => app.once("exit", resolve));
  const it = heard(app);
  app.stdin.end("yes\n");
  await it.until("it runs, and so does the command", () => it.said().includes("Press Ctrl+C") && existsSync(asked));
  app.kill("SIGINT");
  if (later) {
    await until("it's stopping", () => !existsSync(join(config.dir, "app.sock")));
    await pause(600);
  } else await pause(5); // or macOS makes one of them
  app.kill("SIGINT");
  if (!later) writeFileSync(go, "");
  assert.equal(await ended, later ? 1 : 0);
});

test("an agent's session can't get at the data of the app in another folder, and everyone else goes on as before", async (t) => {
  const home = temp(t), dir = join(home, names().data), main = join(import.meta.dirname, "../src/main.ts"), coord = writeStarter((new Store(dir).close(), dir)), own = readFileSync(coord, "utf8");
  const all = () => JSON.stringify(readdirSync(dir).sort().map((name) => [name, statSync(join(dir, name)).mtimeMs, readFileSync(join(dir, name), "latin1")]));
  const call = (args: string[], more: Record<string, string> = {}) => new Promise<string>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", main, ...args], { env: { ...process.env, HOME: home, COORDINATOR_NO_BROWSER: "1", ...more }, timeout: LIMIT }, (_error, out, err) => resolve(out + err)).stdin!.end();
  });
  const NOBODY = ["remove", "--name", "Nobody"], theirs = /belongs to the app in \/somewhere\/else/;
  writeFileSync(coord, own.replace(/^app=.*$/m, "app='/somewhere/else/src/coord.ts'"));
  const before = all();
  await Promise.all([{ CLAUDECODE: "1" }, { T3CODE_THREAD_ID: "thread" }, { TEAM_KEY: "k" }].map(async (session) => { for (const args of [[], ["start"], ["pair"], ["add", "--name", "x", "--thread", "y"], NOBODY, ["phone", "off"], ["autostart", "off"], ["instructions"]]) {
    assert.match(await call(args, session as any), theirs, args.join(" "));
    assert.equal(all(), before);
  } }));
  assert.deepEqual(readdirSync(home), [names().data]);
  assert.match(await call(["help"], { CLAUDECODE: "1" }), /npm start/);
  assert.doesNotMatch(await call(NOBODY), theirs, "the user in their own Terminal, also after the app has moved");
  assert.doesNotMatch(await call(NOBODY, { CLAUDECODE: "1", COORDINATOR_DIR: join(home, "mine") }), theirs, "data that was named");
  writeFileSync(coord, own);
  assert.doesNotMatch(await call(NOBODY, { CLAUDECODE: "1" }), theirs, "the app's own folder");
  rmSync(coord);
  assert.match(await call(NOBODY, { CLAUDECODE: "1" }), /belongs to/, "data that doesn't say whose it is");
});
