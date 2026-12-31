// A Node that's too old is named in plain words, before anything of the app runs.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appStarter, writeStarter } from "../src/starter.ts";
import tooOld from "../src/node-version.cjs";
import { Store } from "../src/store.ts";
import { program } from "../team/test/program.ts";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";

const ROOT = join(import.meta.dirname, ".."), CHECK = join(ROOT, "src", "node-version.cjs");
const { scripts, engines } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string>; engines: { node: string } };
const NEEDS = "This app needs Node 22 from 22.20 on, or Node 24.7 or newer.";

const run = (file: string, args: string[], env: Record<string, string> = {}, cwd = ROOT) => new Promise<{ code: number; out: string; err: string }>((resolve) =>
  execFile(file, args, { env: { PATH: "/usr/bin:/bin", ...env }, cwd, timeout: LIMIT }, (error, out, err) => resolve({ code: error ? Number(error.code ?? -1) : 0, out, err })));

/** A `node` that says it's this version. It runs only the check, and names anything else it's asked to run instead of starting it. */
function nodeOf(t: TestContext, version: string): string {
  const folder = realpathSync(temp(t)), node = join(folder, "node");
  writeFileSync(join(folder, "version.cjs"), `Object.defineProperty(process.versions, "node", { value: ${JSON.stringify(version)} });\n`);
  program(node, `#!/bin/sh\ncase $1 in\n  *node-version.cjs) exec '${process.execPath}' -r '${folder}/version.cjs' "$@" ;;\n  *) echo "started: $*"; exit 9 ;;\nesac\n`);
  return node;
}

test("each version gets the right answer, and the one place for it is package.json", async (t) => {
  assert.equal(engines.node, ">=22.20 <23 || >=24.7");
  for (const version of ["22.20.0", "22.24.0", "24.7.0", "24.24.0", "25.0.0", "26.1.0", "100.0.0"]) assert.equal(tooOld(version), null, version);
  const said = (version: string) => `${NEEDS} You have Node ${version}.\nInstall a newer one from https://nodejs.org, then run this again.`;
  for (const version of ["16.20.2", "18.20.8", "20.19.5", "22.3.0", "22.18.0", "22.19.9", "23.0.0", "23.11.1", "24.0.0", "24.6.0"]) assert.equal(tooOld(version), said(version));
  assert.deepEqual(await run(nodeOf(t, "18.20.8"), [CHECK]), { code: 1, out: `${said("18.20.8")}\n`, err: "" });
  assert.deepEqual(await run(nodeOf(t, "24.7.0"), [CHECK]), { code: 0, out: "", err: "" });
});

test("npm install leaves the lock file as it is, so a later git pull isn't blocked", () => {
  assert.equal(JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).packages[""].hasInstallScript, true);
});

test("On a Mac: each npm script, and npm install, stops there with an old Node, and goes on with a good one", async (t) => {
  const bad = dirname(nodeOf(t, "20.19.5")), good = dirname(nodeOf(t, "24.7.0"));
  assert.ok(scripts.preinstall);
  for (const [name, script] of Object.entries(scripts)) {
    const old = await run("/bin/sh", ["-c", script], { PATH: `${bad}:/usr/bin:/bin` });
    assert.deepEqual([name, old.code, old.out.split("\n")[0], old.err], [name, 1, `${NEEDS} You have Node 20.19.5.`, ""]);
    assert.doesNotMatch(old.out, /started/);
    const { code, out } = await run("/bin/sh", ["-c", script], { PATH: `${good}:/usr/bin:/bin` });
    if (name === "preinstall") assert.deepEqual([code, out], [0, ""]);
    else assert.match(out, /^started: --disable-warning=ExperimentalWarning (src|test)\/\S+\.ts/, name);
  }
});

test("what an npm script starts takes the shell's place, so a signal to npm still reaches it", () => {
  for (const [name, script] of Object.entries(scripts)) if (name !== "preinstall") assert.match(script, /&& exec node /, name);
});

test("On a Mac: coord: with an old Node it says so in one line, and takes a good one if there is one", async (t) => {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir), coord = writeStarter(dir), bad = nodeOf(t, "22.18.0");
  store.close();
  writeFileSync(coord, readFileSync(coord, "utf8").replaceAll(process.execPath, bad));
  const said = { code: 1, out: "", err: `${NEEDS} You have Node 22.18.0. Ask the user to install a newer one from https://nodejs.org, and to run npm start in ${ROOT}, which sets it right.\n` };
  assert.deepEqual(await run(coord, ["help"]), said);
  // Another old one doesn't help, and the first one is named.
  assert.deepEqual(await run(coord, ["help"], { PATH: `${dirname(nodeOf(t, "20.9.0"))}:/usr/bin:/bin` }), said);
  mkdirSync(join(base, "bin"));
  symlinkSync(process.execPath, join(base, "bin", "node"));
  assert.equal((await run(coord, ["help"], { PATH: `${join(base, "bin")}:/usr/bin:/bin` })).code, 0);
});

test("On a Mac: started with it, an old Node is one line in the log, and macOS doesn't try again and again", async (t) => {
  const dir = realpathSync(temp(t)), script = join(dir, "app"), main = join(ROOT, "src", "main.ts");
  // This Mac may have a good one in the usual places.
  writeFileSync(script, appStarter({ main, node: nodeOf(t, "20.19.5"), env: {} }).replaceAll("/opt/homebrew/bin/node /usr/local/bin/node", "/nowhere/node"), { mode: 0o700 });
  assert.deepEqual(await run(script, []), { code: 0, out: "", err: "" });
  const log = readFileSync(join(dir, "app.log"), "utf8");
  assert.equal(log.replace(/^\S+Z /, ""), `${NEEDS} You have Node 20.19.5. Install a newer one from https://nodejs.org, then run npm run autostart -- on in ${ROOT}.\n`);
});

test("On a Mac: started with it, a start script from before the check gets the same line from the app itself", async (t) => {
  const dir = realpathSync(temp(t)), as = join(dirname(nodeOf(t, "22.18.0")), "version.cjs");
  const env = { COORDINATOR_DIR: dir, COORDINATOR_HOMES: join(dir, "homes"), COORDINATOR_T3_URL: "http://127.0.0.1:9", COORDINATOR_T3_HOME: join(dir, "t3-home"), COORDINATOR_LAUNCH_AGENTS: join(dir, "agents"), COORDINATOR_NO_BROWSER: "1" };
  assert.deepEqual(await run(process.execPath, ["-r", as, "--disable-warning=ExperimentalWarning", join(ROOT, "src", "main.ts"), "start", "--background"], env), { code: 0, out: "", err: "" });
  assert.equal(readFileSync(join(dir, "app.log"), "utf8").replace(/^\S+Z /, ""), `${NEEDS} You have Node 22.18.0. Install a newer one from https://nodejs.org, then run npm run autostart -- on in ${ROOT}.\n`);
});

test("On a Mac: a start script goes on with an older version of the app, which has no check, and passes over a node that can't run it", async (t) => {
  const base = realpathSync(temp(t)), script = join(base, "app"), main = join(base, "older", "src", "main.ts"), old = join(base, "node");
  mkdirSync(dirname(main), { recursive: true });
  writeFileSync(main, `console.log("runs");\n`);
  program(old, `#!/bin/sh\ncase $1 in -e) exit 1 ;; esac\necho "a stack trace"; exit 1\n`);
  for (const node of [process.execPath, old]) {
    writeFileSync(script, appStarter({ main, node, env: {} }).replaceAll("/opt/homebrew/bin/node /usr/local/bin/node", process.execPath), { mode: 0o700 });
    assert.deepEqual(await run(script, []), { code: 0, out: "runs\n", err: "" });
  }
});

test("the front page and Using it name the same versions", () => {
  const words = NEEDS.slice("This app needs ".length, -1);
  for (const file of ["README.md", "docs/using-it.md"]) assert.ok(readFileSync(join(ROOT, file), "utf8").includes(words), file);
});
