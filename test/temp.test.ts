// The tests clean up after themselves, and a run notices when one doesn't.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

const HERE = import.meta.dirname;
/** Runs a small test file the way `npm test` does, with a temp folder that only it uses. */
function run(t: TestContext, body: string, through = [join(HERE, "run.ts")]) {
  const base = realpathSync(temp(t)), at = realpathSync(temp(t)), file = join(at, "one.test.mjs"), { NODE_TEST_CONTEXT: _, ...env } = process.env;
  writeFileSync(file, `import { test } from "node:test";\nimport { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";\nimport { tmpdir } from "node:os";\nimport { join } from "node:path";\nimport { temp } from ${JSON.stringify(join(HERE, "temp.ts"))};\n${body}\n`);
  return new Promise<{ code: number; said: string; left: string[] }>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", ...through, file], { env: { ...env, TMPDIR: base } }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, said: out + err, left: readdirSync(base).map((name) => join(base, name)) }));
  });
}
const FILLED = `const dir = temp(t); mkdirSync(join(dir, "data")); writeFileSync(join(dir, "data", "file"), "x");`;

for (const [how, through] of [["npm test", undefined], ["the file alone", ["--test"]]] as const) {
  test(`what a test made is gone once it has passed: ${how}`, async (t) => {
    const { code, left } = await run(t, `test("a", (t) => { ${FILLED} });\ntest("b", () => { temp(); });`, through && [...through]);
    assert.deepEqual([code, left], [0, []]);
  });

  test(`after a failure only that test's folder stays, and the run says where: ${how}`, async (t) => {
    const { code, said } = await run(t, `test("good", (t) => { ${FILLED} console.log("GOOD " + dir); });\ntest("bad", (t) => { ${FILLED} console.log("BAD " + dir); t.after(() => { throw new Error("in the end"); }); });`, through && [...through]);
    const [good, bad] = ["GOOD", "BAD"].map((word) => new RegExp(`${word} (\\S+)`).exec(said)![1]);
    assert.deepEqual([code, existsSync(good), readFileSync(join(bad, "data", "file"), "utf8")], [1, false, "x"]);
    assert.match(said, new RegExp(`Kept after a failure: ${bad}`));
  });
}

test("a run fails if a test leaves something behind, and names it", async (t) => {
  const { code, said, left } = await run(t, `test("a", () => { mkdirSync(join(mkdtempSync(join(tmpdir(), "someone-")), "data")); });`);
  assert.equal(code, 1);
  assert.match(said, /left something behind[^]*someone-\w{6}/);
  assert.equal(left.length, 1);
});

test("so does one that makes a folder again after it was cleaned up", async (t) => {
  const { code, said } = await run(t, `test("a", (t) => { const dir = temp(t); process.on("exit", () => { mkdirSync(join(dir, "again"), { recursive: true }); }); });`);
  assert.equal(code, 1);
  assert.match(said, /left something behind/);
});

test("a run that's stopped takes its folder along", async (t) => {
  const base = temp(t), at = temp(t), file = join(at, "one.test.mjs"), { NODE_TEST_CONTEXT: _, ...env } = process.env;
  writeFileSync(file, `import { test } from "node:test";\nimport { temp } from ${JSON.stringify(join(HERE, "temp.ts"))};\ntest("a", async (t) => { temp(t); await new Promise((resolve) => setTimeout(resolve, 60_000)); });\n`);
  const child = execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(HERE, "run.ts"), file], { env: { ...env, TMPDIR: base } }), ended = new Promise((resolve) => child.once("exit", resolve));
  // Only what's in the run's own folder is from the test. The one with the stand-ins is there earlier, before the run listens for a signal.
  await until("the test runs", () => readdirSync(base).some((name) => name.startsWith("coord-") && readdirSync(join(base, name)).length > 0));
  child.kill("SIGINT");
  await ended;
  assert.deepEqual([readdirSync(base), child.exitCode], [[], 130]);
});

test("Ctrl+C on the demo takes its folder along, also when the signal comes more than once", async (t) => {
  // In a terminal it reaches the app and npm, which passes it on.
  const base = temp(t), child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(HERE, "demo.ts")], { env: { ...process.env, TMPDIR: base }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => { child.kill("SIGKILL"); });
  let said = "";
  child.stdout.on("data", (part) => { said += part; });
  await until("it runs", () => said.includes("Ctrl+C stops it."));
  assert.equal(readdirSync(base).length, 1);
  // Two sent at once can arrive as one, so they go on until it has ended.
  await until("it has ended", () => child.exitCode !== null || child.signalCode !== null || !child.kill("SIGINT"));
  assert.deepEqual(readdirSync(base), []);
});

test("every test and check makes its folders with `temp`", () => {
  const files = readdirSync(HERE, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".ts")).map((entry) => relative(HERE, join(entry.parentPath, entry.name)));
  assert.ok(files.includes("live/app.ts") && files.includes("page.ts"));
  // What turn.ts keeps there is for the runs of all folders, so it can't be in the one of a run. What slow.ts keeps is what a failed run said.
  assert.deepEqual(files.filter((file) => !["temp.ts", "temp.test.ts", "run.ts", "slow.ts", "turn.ts"].includes(file) && /mkdtemp|tmpdir\(/.test(readFileSync(join(HERE, file), "utf8"))), []);
});
