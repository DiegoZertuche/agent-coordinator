// Asking for help, or a word the app doesn't know, never does anything. Each command runs for real, but everything it could reach is a stand-in.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";
import { few } from "../team/test/few.ts";
import { program } from "../team/test/program.ts";

const ROOT = join(import.meta.dirname, "..");
const COMMANDS = ["start", "add", "remove", "instructions", "phone", "autostart", "pair"];

/** A data folder in which an app seems to run. It counts who asks that app, and which other programs were called. */
async function setup(t: TestContext) {
  const base = temp(t), dir = join(base, "data"), stub = join(base, "stub"), called = join(base, "called");
  mkdirSync(dir);
  program(stub, `#!/bin/sh\necho "$@" >> '${called}'\nexit 1\n`);
  let asked = 0;
  const app = createServer((client) => { asked++; client.on("error", () => {}).end("http://127.0.0.1:9/#made-up\n{}\n"); });
  await new Promise<void>((resolve) => app.listen(join(dir, "app.sock"), resolve));
  t.after(() => app.close());
  const env = { PATH: "/usr/bin:/bin", HOME: base, COORDINATOR_DIR: dir, COORDINATOR_HOMES: join(base, "homes"), COORDINATOR_PORT: "1", COORDINATOR_PHONE_PORT: "2", COORDINATOR_T3_URL: "http://127.0.0.1:9", COORDINATOR_T3_HOME: join(base, "t3-home"), COORDINATOR_T3_COMMAND: stub,
    COORDINATOR_TAILSCALE: stub, COORDINATOR_LAUNCHCTL: stub, COORDINATOR_LAUNCH_AGENTS: join(base, "agents"), COORDINATOR_NO_BROWSER: "1", COORDINATOR_PUSHES: "off" };
  const run = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "src", "main.ts"), ...args], { env, timeout: LIMIT }, (error, out, err) => resolve({ code: error ? Number(error.code ?? -1) : 0, out, err })).stdin!.end();
  });
  const touched = () => ({ asked, called: existsSync(called) ? readFileSync(called, "utf8") : "", files: [readdirSync(base).sort(), readdirSync(dir)] });
  return { run, touched, untouched: { asked: 0, called: "", files: [["data", "stub", "stub.sh"], ["app.sock"]] } };
}

test("help lists the npm commands, ends with 0 and does nothing", async (t) => {
  const { run, touched, untouched } = await setup(t), all = [["--help"], ["-h"], ["help"], ...COMMANDS.flatMap((name) => [[name, "--help"], [name, "-h"], [name, "help"]]), ["add", "--name", "One", "--help"], ["autostart", "on", "--help"]];
  const answers = await few(all, async (args) => [args.join(" "), await run(args)] as const);
  for (const [args, { code, out, err }] of answers) assert.deepEqual([args, code, out, err], [args, 0, answers[0][1].out, ""]);
  assert.deepEqual(touched(), untouched);
  const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  for (const name of Object.keys(scripts)) if (!["preinstall", "test", "test:app", "test:browser", "test:mac", "test:slow"].includes(name)) assert.match(answers[0][1].out, new RegExp(`^ *npm ${name === "start" ? "" : "run "}${name}\\b`, "m"), name);
});

test("a word or option a command doesn't know gets a few lines too, doesn't end with 0, and does nothing", async (t) => {
  const { run, touched, untouched } = await setup(t), all = [["frob"], ["--frob"], ["--background"], [""], ["Start"], ["start", "now"], ["start", "--frob"], ["start", "--background", "--frob"], ["pair", "now"], ["pair", "--frob"],
    ["add", "--frob"], ["remove", "--name", "One", "now"], ["instructions", "--frob"], ["phone", "off", "--frob"], ["autostart", "--frob"], ["autostart", "on", "now"], ["autostart", "off", "--frob"]];
  for (const [args, { code, out, err }] of await few(all, async (args) => [args.join(" "), await run(args)] as const)) {
    assert.deepEqual([args, code, err], [args, 1, ""]);
    assert.match(out, /npm (start|run)/, args);
    assert.doesNotMatch(out, /made-up$/m, args);
  }
  assert.deepEqual(touched(), untouched);
});

test("npm start without anything asks the running app for a link, as before", async (t) => {
  const { run, touched } = await setup(t), { code, out } = await run(["start"]);
  assert.deepEqual([code, touched().asked], [0, 1]);
  assert.match(out, /Open this link to sign in[^]*#made-up/);
});
