// A copy with names of its own can run beside the real app and the real teams on the same Mac. Nothing it does by itself may reach them.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { LABEL } from "../src/autostart.ts";
import { config } from "../src/config.ts";
import { COPY, names } from "../src/copy.ts";
import { COPY as TEAMS, FOLDER } from "../team/src/copy.ts";
import { program } from "../team/test/program.ts";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";

const skip = COPY === "" && "this is the real one";

test("without a name of its own it's the real app, with everything where it always was", () => {
  const { dir, homes, port, phonePort, t3Url } = config({}, "");
  assert.deepEqual([dir, homes, port, phonePort, t3Url], [join(homedir(), ".coordinator"), join(homedir(), "Coordinators"), 4747, 4748, "http://127.0.0.1:3773"]);
  const { label, httpsPort, inT3, app, teams } = names("");
  assert.deepEqual([label, httpsPort, inT3, app, teams], ["app.coordinator-ui", 8444, "Coordinator", "Coordinators", ".agent-team"]);
});

test("a copy has nothing in common with the real app", () => {
  const real = { ...names(""), ...config({}, "") }, copy = { ...names("next"), ...config({}, "next") };
  for (const what of ["dir", "homes", "port", "phonePort", "t3Url", "label", "inT3", "app", "teams"] as const) assert.notEqual(copy[what], real[what], what);
  // A phone shows only about the first 10 letters below an icon.
  assert.notEqual(copy.app.slice(0, 8), real.app.slice(0, 8));
  // The app takes the first free one of 17, and the office of the real teams starts at 4870.
  assert.ok(Math.abs(copy.httpsPort - real.httpsPort) >= 17);
  assert.equal(new Set([real.port, real.phonePort, 3773, 4870, copy.port, copy.phonePort]).size, 6);
  // Neither is inside the other.
  for (const [one, other] of [[copy.dir, real.dir], [copy.homes, real.homes]]) assert.equal(`${one}/`.startsWith(`${other}/`), false);
});

test("the app and the teams in this repo are the same copy, and start with the Mac under that name", () => {
  assert.equal(TEAMS, COPY);
  assert.equal(names().teams, FOLDER, "where the app says a team’s log is");
  assert.equal(LABEL, names().label);
  // The page tells the user to run this, so it has to be this copy's command.
  const { bin } = JSON.parse(readFileSync(new URL("../team/package.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(bin), [names().team]);
});

test("a T3 is named by its data folder, and its address is where that T3 says it listens", (t) => {
  const base = temp(t);
  assert.equal(config({ COORDINATOR_T3_HOME: base }, "next").t3Url, null, "it doesn't run");
  mkdirSync(join(base, "userdata"));
  writeFileSync(join(base, "userdata", "server-runtime.json"), JSON.stringify({ origin: "http://127.0.0.1:9" }));
  for (const copy of ["", "next"]) assert.equal(config({ COORDINATOR_T3_HOME: base }, copy).t3Url, "http://127.0.0.1:9");
  // An address alone would leave T3's own command with the real one.
  assert.equal(config({ COORDINATOR_T3_URL: "http://127.0.0.1:9" }, "next").t3Url, null);
  assert.equal(config({ COORDINATOR_T3_URL: "http://127.0.0.1:8", COORDINATOR_T3_HOME: base }, "next").t3Url, "http://127.0.0.1:8");
});

test("a folder that isn't given in full is one place from then on, wherever the app goes", () => {
  const { dir, homes, t3Home } = config({ COORDINATOR_DIR: "data", COORDINATOR_HOMES: "homes", COORDINATOR_T3_HOME: "t3" }, "next");
  assert.deepEqual([dir, homes, t3Home], ["data", "homes", "t3"].map((name) => resolve(name)));
  const empty = config({ COORDINATOR_DIR: "", COORDINATOR_HOMES: "", COORDINATOR_T3_HOME: "" }, "next"), usual = config({}, "next");
  assert.deepEqual([empty.dir, empty.homes, empty.t3Home], [usual.dir, usual.homes, null], "nothing isn't the folder it runs in");
});

/** Runs a command of the app on a Mac where nothing is set. */
function mac(t: TestContext) {
  const home = temp(t), stub = join(home, "stub"), t3 = join(home, "t3"), called = join(home, "called");
  program(stub, "#!/bin/sh\nexit 1\n");
  program(t3, `#!/bin/sh\necho "$T3CODE_HOME $*" >> '${called}'\nexit 1\n`);
  const env = { PATH: "/usr/bin:/bin", HOME: home, T3CODE_HOME: join(home, ".t3"), COORDINATOR_T3_COMMAND: t3, COORDINATOR_TAILSCALE: stub, COORDINATOR_LAUNCHCTL: stub, COORDINATOR_NO_BROWSER: "1", COORDINATOR_PUSHES: "off" };
  const run = (args: string[], more = {}) => new Promise<{ code: number; out: string }>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "../src/main.ts"), ...args], { env: { ...env, ...more }, timeout: LIMIT }, (error, out, err) => resolve({ code: error ? Number(error.code ?? -1) : 0, out: out + err })).stdin!.end("yes\n");
  });
  return { home, run, called: () => (existsSync(called) ? readFileSync(called, "utf8") : ""), left: () => readdirSync(home).filter((name) => ![".coordinator-next", "stub", "t3", "called"].includes(name)) };
}

test("without a T3 that someone named, nothing connects, and one line says how to name one", { skip }, async (t) => {
  const { run, called, left } = mac(t);
  for (const args of [["start"], ["pair"], ["add", "--name", "One", "--thread", "thread-1"], ["autostart", "on"]]) {
    const { out } = await run(args);
    assert.match(out, /^[^\n]*COORDINATOR_T3_HOME=<[^\n]*\n$/, args[0]);
  }
  assert.deepEqual([called(), left()], ["", []]);
});

test("T3's own command goes to the T3 that was named", async (t) => {
  const { home, run, called } = mac(t);
  await run(["pair"], { COORDINATOR_T3_URL: "http://127.0.0.1:9", COORDINATOR_T3_HOME: join(home, "other") });
  assert.match(called(), new RegExp(`^${join(home, "other")} auth pairing create [^\\n]*\\n$`));
});
