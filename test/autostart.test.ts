// Starting with the Mac. `launchctl` is a stand-in, and the file goes to a folder of the test.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:net";
import { dirname, join, relative } from "node:path";
import { LABEL, autostart } from "../src/autostart.ts";
import { build } from "../src/build.ts";
import { config as readConfig } from "../src/config.ts";
import { Log } from "../src/log.ts";
import { start } from "../src/main.ts";
import { askRunning } from "../src/running.ts";
import { ownPort } from "../team/test/port.ts";
import { program } from "../team/test/program.ts";
import { standLaunchctl } from "./stand-launchctl.ts";
import { temp } from "./temp.ts";
import { LIMIT, until } from "./until.ts";

const ME = `gui/${process.getuid!()}`, ROOT = join(import.meta.dirname, "..");
const DEVICE = JSON.stringify({ key: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }), token: "SECRET-TOKEN", expires: Date.now() + 3600_000 });

async function setup(t: TestContext, { paired = true, runs = false, name = "coordinator-" } = {}) {
  const base = realpathSync(temp(t, { name })), dir = join(base, "data"), stand = standLaunchctl(base, { runs });
  t.after(async () => { stand.end(); await until("it ended", async () => (await askRunning(join(dir, "app.sock"))) === null); });
  mkdirSync(dir);
  const bin = join(base, "bin");
  mkdirSync(bin);
  program(join(bin, "t3"), "#!/bin/sh\nexit 1\n");
  // Nothing answers there, so the app waits for T3, as it does before T3 is up.
  const env = { PATH: `${bin}:/usr/bin:/bin`, COORDINATOR_DIR: dir, COORDINATOR_HOMES: join(base, "homes"), COORDINATOR_PORT: String(await ownPort()), COORDINATOR_PHONE_PORT: String(await ownPort()), COORDINATOR_T3_URL: "http://127.0.0.1:9", COORDINATOR_T3_HOME: join(base, "t3-home"),
    COORDINATOR_TAILSCALE: "/nowhere/tailscale", COORDINATOR_PUSHES: "off", COORDINATOR_LAUNCHCTL: stand.command, COORDINATOR_LAUNCH_AGENTS: join(base, "LaunchAgents") };
  if (paired) writeFileSync(join(dir, "t3-device.json"), DEVICE, { mode: 0o600 });
  const printed: string[] = [], opened: string[] = [], io = { print: (text: string) => { printed.push(text); }, open: (url: string) => { opened.push(url); }, ask: async () => "no" };
  const config = readConfig(env), plist = join(env.COORDINATOR_LAUNCH_AGENTS, `${LABEL}.plist`), script = join(dir, "app");
  const log = () => (existsSync(join(dir, "app.log")) ? readFileSync(join(dir, "app.log"), "utf8") : "");
  /** Runs the script as launchd does. */
  const run = () => new Promise<number>((resolve) => { execFile(script, { env: { PATH: "/usr/bin:/bin" }, cwd: "/", timeout: LIMIT }, (error) => resolve(error ? Number(error.code ?? -1) : 0)); });
  return { base, dir, bin, env, config, io, printed, opened, plist, script, stand, log, run, turn: (what: string, more = {}) => autostart(config, [what], io, { env, patience: runs ? LIMIT : 300, ...more }), socket: join(dir, "app.sock") };
}

describe("On a Mac: starting with the Mac", { concurrency: 4 }, () => {
  test("on, on, off, off: each says what it did, and the second changes nothing", async (t) => {
    const { turn, printed, stand, plist, script, dir, socket } = await setup(t, { runs: true });
    assert.equal(await turn("on"), true);
    assert.deepEqual(stand.changes(), [`bootstrap ${ME} ${plist}`]);
    assert.equal(printed.at(-1), "The app now starts with the Mac, and it's running. Open it with npm start.");
    assert.equal(execFileSync("/usr/bin/plutil", ["-lint", plist], { encoding: "utf8" }).trim(), `${plist}: OK`);
    const file = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));
    assert.deepEqual(file, { Label: LABEL, ProgramArguments: [script], RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, ThrottleInterval: 30 });
    assert.deepEqual([statSync(script).mode & 0o777, statSync(plist).mode & 0o777], [0o700, 0o600]);
    const running = await askRunning(socket);
    assert.deepEqual([running!.background, running!.build], [true, build()]);
    assert.equal(await turn("on"), true);
    assert.equal(printed.at(-1), "The app already starts with the Mac.");
    assert.equal(stand.changes().length, 1);
    assert.equal(await turn("off"), true);
    assert.equal(printed.at(-1), "The app no longer starts with the Mac, and it has stopped. To run it: npm start");
    assert.deepEqual(stand.changes().slice(1), [`bootout ${ME}/${LABEL}`]);
    assert.deepEqual([existsSync(plist), existsSync(script), await askRunning(socket)], [false, false, null]);
    assert.equal(await turn("off"), true);
    assert.equal(printed.at(-1), "The app doesn't start with the Mac.");
    assert.equal(stand.changes().length, 2);
    assert.equal(readdirSync(dir).some((name) => name.includes(".tmp") || /^app\.\d/.test(name)), false);
  });

  test("in the background no link is made, printed or logged, and npm start gets one from it", async (t) => {
    const { turn, stand, log, config, io, opened, printed } = await setup(t, { runs: true });
    await turn("on");
    assert.deepEqual(opened, []);
    assert.doesNotMatch(log() + printed.join("\n"), /http|#/);
    assert.equal(await start(config, io), null);
    assert.match(opened[0], /^http:\/\/127\.0\.0\.1:\d+\/#[\w-]{40,}$/);
    assert.equal(stand.changes().length, 1);
    assert.doesNotMatch(log(), /http|#/);
  });

  test("npm start starts it in the background when it's on but stopped", async (t) => {
    const { turn, stand, config, io, opened, socket } = await setup(t, { runs: true });
    await turn("on");
    stand.end();
    await until("it stopped", async () => !stand.running() && (await askRunning(socket)) === null);
    assert.equal(await start(config, io, { patience: LIMIT }), null);
    assert.deepEqual(stand.changes().slice(1), [`kickstart ${ME}/${LABEL}`]);
    assert.equal(opened.length, 1);
    assert.equal((await askRunning(socket))!.background, true);
  });

  test("npm start after an update restarts the older one first, and then opens a link", async (t) => {
    const { base, turn, stand, config, env, io, opened, printed, socket } = await setup(t, { runs: true });
    const app = join(base, "app here");
    for (const part of ["src", "team/src", "page", "texts", "vendor", "package.json"]) cpSync(join(ROOT, part), join(app, part), { recursive: true });
    symlinkSync(join(ROOT, "node_modules"), join(app, "node_modules"));
    await turn("on", { root: app });
    const before = (await askRunning(socket))!.build;
    assert.equal(before, build());
    writeFileSync(join(app, "src", "new.ts"), "// new\n");
    assert.equal(await start(config, io, { root: app, patience: LIMIT }), null);
    assert.deepEqual(stand.changes().slice(1), [`kickstart -k ${ME}/${LABEL}`]);
    assert.ok(printed.includes("The app was updated, so it starts again."));
    assert.equal((await askRunning(socket))!.build, build(app));
    assert.equal(opened.length, 1);
    void env;
  });

  test("while it runs in a terminal, on changes nothing", async (t) => {
    const { turn, stand, config, io, printed, plist, script } = await setup(t), app = await start(config, io);
    assert.equal(await turn("on"), false);
    assert.equal(printed.at(-1), "The app is running in a terminal. Stop it there with Ctrl+C, then run this again.");
    assert.deepEqual([stand.changes(), existsSync(plist), existsSync(script)], [[], false, false]);
    await app!.stop();
  });

  test("not connected to T3 yet: on says so, and a start in the background logs one line and ends well", async (t) => {
    const { turn, printed, stand, dir, run, log } = await setup(t, { paired: false });
    assert.equal(await turn("on"), false);
    assert.equal(printed.at(-1), "Run npm start first. It connects the app to T3.");
    assert.deepEqual(stand.changes(), []);
    writeFileSync(join(dir, "t3-device.json"), DEVICE);
    await turn("on");
    rmSync(join(dir, "t3-device.json"));
    assert.equal(await run(), 0);
    assert.match(log(), /^\S+ The app isn't connected to T3\. Run npm start in .+\n$/);
  });

  test("with its T3 named by the folder alone, it still knows at login which one and where that listens", async (t) => {
    const { env: { COORDINATOR_T3_URL: address, ...env }, io, script } = await setup(t), home = env.COORDINATOR_T3_HOME;
    mkdirSync(join(home, "userdata"), { recursive: true });
    writeFileSync(join(home, "userdata", "server-runtime.json"), JSON.stringify({ origin: address }));
    const typed = { ...env, COORDINATOR_T3_HOME: relative(process.cwd(), home), COORDINATOR_HOMES: relative(process.cwd(), env.COORDINATOR_HOMES) };
    await autostart(readConfig(typed), ["on"], io, { env: typed, patience: 300 });
    const saved = Object.fromEntries(readFileSync(script, "utf8").split("\n").flatMap((line) => { const is = /^export (\w+)=(.*)$/.exec(line); return is ? [[is[1], is[2]]] : []; }));
    assert.deepEqual([saved.COORDINATOR_T3_HOME, saved.COORDINATOR_HOMES, saved.COORDINATOR_T3_URL], [home, env.COORDINATOR_HOMES, address]);
  });

  test("a start in the background without a T3 says what to do and ends well", async (t) => {
    const { config, io, printed } = await setup(t);
    assert.equal(await start({ ...config, t3Url: null, t3Home: null }, io, { background: true, root: ROOT }), null);
    assert.deepEqual(printed, [`The app isn't connected to T3. Run npm start in ${ROOT}.`]);
  });

  test("the script needs nothing of the terminal, finds another node, and ends well without one or without the app", async (t) => {
    const { base, turn, script, run, log, bin, dir } = await setup(t), node = join(base, "versions", "node");
    mkdirSync(dirname(node));
    symlinkSync(process.execPath, node);
    const app = join(base, "moved");
    mkdirSync(join(app, "src"), { recursive: true });
    writeFileSync(join(app, "src", "main.ts"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(base, "ran"))}, [process.argv.slice(2).join(" "), process.env.PATH, process.env.COORDINATOR_NO_BROWSER, process.env.COORDINATOR_PORT, process.env.COORDINATOR_DIR].join("\\n"));\n`);
    await turn("on", { root: app, node });
    assert.equal(await run(), 0);
    const [args, path, quiet, port, data] = readFileSync(join(base, "ran"), "utf8").split("\n");
    assert.deepEqual([args, quiet, data], ["start --background", "1", dir]);
    assert.match(port, /^\d+$/);
    for (const folder of [dirname(node), bin, "/usr/bin", "/bin"]) assert.ok(path.split(":").includes(folder), folder);
    // The version manager took this node away.
    rmSync(node);
    rmSync(join(base, "ran"));
    symlinkSync(process.execPath, join(bin, "node"));
    assert.equal(await run(), 0);
    assert.equal(existsSync(join(base, "ran")), true);
    rmSync(join(bin, "node"));
    writeFileSync(script, readFileSync(script, "utf8").replaceAll("/opt/homebrew/bin/node /usr/local/bin/node", "/nowhere/node"));
    assert.equal(await run(), 0);
    assert.match(log(), /^\S+ The app can't find Node\. Run npm run autostart -- on in .+moved\.\n$/);
    rmSync(app, { recursive: true });
    assert.equal(await run(), 0);
    assert.match(log().split("\n")[1], /^\S+ The app isn't in .+moved any more\. Run npm run autostart -- on in its new folder\.$/);
  });

  test("after a move npm start says what to do, and on in the new folder sets it right", async (t) => {
    const { base, turn, stand, config, io, printed, script } = await setup(t);
    await turn("on", { root: join(base, "old") });
    const app = await start(config, io);
    assert.ok(printed.includes("The app has moved, so it doesn't start with the Mac any more. To set it right, stop it and run: npm run autostart -- on"));
    await app!.stop();
    assert.equal(await turn("on"), true);
    assert.ok(readFileSync(script, "utf8").includes(join(ROOT, "src", "main.ts")));
    assert.deepEqual(stand.changes().map((line) => line.split(" ")[0]), ["bootstrap", "bootout", "bootstrap"]);
  });

  test("a second copy with its own data folder leaves the first one's alone", async (t) => {
    const first = await setup(t), second = await setup(t);
    await first.turn("on");
    const app = await start({ ...second.config, launchctl: first.config.launchctl, launchAgents: first.config.launchAgents }, second.io);
    assert.deepEqual(second.printed.filter((line) => /moved/.test(line)), []);
    assert.equal(first.stand.changes().length, 1);
    await app!.stop();
  });

  test("a crash counts, and after five in 10 minutes it stays off until something starts it anew", async (t) => {
    const { turn, run, log, dir, config } = await setup(t), other = createServer();
    await turn("on");
    await new Promise<void>((resolve) => other.listen(config.port, "127.0.0.1", resolve));
    t.after(() => other.close());
    for (let i = 0; i < 5; i++) assert.equal(await run(), 1, `start ${i + 1}`);
    assert.match(log(), new RegExp(`Port ${config.port} is in use by another program\\.`));
    assert.equal(await run(), 0, "launchd leaves it alone after this");
    assert.match(log().trim().split("\n").at(-1)!, /The app stopped unexpectedly 5 times in 10 minutes, so it stays off until the next login\. To start it now: npm start$/);
    assert.equal(await run(), 1, "the next login tries again");
    assert.equal(existsSync(join(dir, "app.starts")), true);
  });

  test("a folder that macOS protects is refused, and so is a service turned off in System Settings", async (t) => {
    const { base, turn, printed, stand, plist } = await setup(t);
    for (const name of ["Desktop", "Documents", "Downloads"]) {
      assert.equal(await turn("on", { root: join(base, name, "coordinator-ui"), home: base }), false);
      assert.equal(printed.at(-1), `macOS doesn't let an app in ${name} start by itself. Move this folder to another place, such as Developer, and run this again there.`);
    }
    stand.change((state) => { state.disabled = true; });
    assert.equal(await turn("on"), false);
    assert.equal(printed.at(-1), "macOS has this turned off. Turn it on in System Settings → General → Login Items & Extensions, then run this again.");
    assert.deepEqual([stand.changes(), existsSync(plist)], [[], false]);
  });

  test("if macOS refuses, nothing is left behind", async (t) => {
    const { turn, printed, stand, plist, script } = await setup(t);
    stand.change((state) => { state.refuse = true; });
    assert.equal(await turn("on"), false);
    assert.equal(printed.at(-1), "macOS didn't take it, so nothing has changed.");
    assert.deepEqual([existsSync(plist), existsSync(script)], [false, false]);
  });

  test("a folder with a space, a quote and an é works", async (t) => {
    const { turn, socket, plist } = await setup(t, { runs: true, name: "it's <é> & -" });
    assert.equal(await turn("on"), true);
    assert.equal((await askRunning(socket))!.background, true);
    assert.match(execFileSync("/usr/bin/plutil", ["-lint", plist], { encoding: "utf8" }), /OK/);
  });

  test("other words get the way to use it", async (t) => {
    const { config, io, printed, env } = await setup(t);
    for (const args of [[], ["yes"], ["on", "now"]]) assert.equal(await autostart(config, args, io, { env }), false);
    assert.equal(printed.at(-1), "Use it like this: npm run autostart -- on, or: npm run autostart -- off");
  });
});

test("the log stays under 2 MB, is only for this user, and a crash logs its kind and place, not its words", (t) => {
  const dir = temp(t), file = join(dir, "app.log"), log = new Log(file, 10_000);
  for (let i = 0; i < 1000; i++) log.line(`Line ${i} of many, long enough to fill it.`);
  assert.deepEqual(readdirSync(dir).sort(), ["app.log", "app.log.1"]);
  assert.ok(statSync(file).size + statSync(`${file}.1`).size <= 20_000);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.match(readFileSync(file, "utf8").trim().split("\n").at(-1)!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ Line 999 /);
  log.line("two\nlines");
  assert.match(readFileSync(file, "utf8"), / two lines\n$/);
  const error = Object.assign(new TypeError("SECRET-KEY and what someone wrote\n    at SECRET (/Users/someone/SECRET.ts:1:1)\nmore SECRET"), { code: "SECRET code" });
  error.stack = `${error.name}: ${error.message}\n    at Web.answer (file:///Users/someone/app/src/web.ts:12:34)\n    at node:internal/x:1:2`;
  log.crash(error);
  log.crash("SECRET");
  log.crash(Object.assign(new Error("SECRET"), { code: "EADDRINUSE" }));
  const [one, two, three] = readFileSync(file, "utf8").trim().split("\n").slice(-3);
  assert.match(one, /Z The app stopped unexpectedly: TypeError at src\/web\.ts:12:34$/);
  assert.match(two, /Z The app stopped unexpectedly: unknown$/);
  assert.match(three, /Z The app stopped unexpectedly: Error EADDRINUSE$/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /SECRET|someone/);
  // The place is found whatever the message is, also when it's empty or its letters come up again further down.
  for (const message of ["", "a", "1"]) {
    log.crash(Object.assign(new Error(message), { stack: `Error${message && `: ${message}`}\n    at Web.answer (file:///Users/someone/src/app/src/web.ts:12:31)\n    at node:internal/a:1:1` }));
    assert.match(readFileSync(file, "utf8"), /unexpectedly: Error at src\/web\.ts:12:31\n$/, message);
  }
});
