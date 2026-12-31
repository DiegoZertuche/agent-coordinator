// Whole runs of several folders take turns on one Mac, so they don't slow each other down.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

/** Runs that take a turn and then wait for a word before they end. */
function runs(t: TestContext) {
  const base = temp(t), dir = join(base, "turns"), at = join(base, "test");
  mkdirSync(at);
  for (const name of ["run", "slow"]) writeFileSync(join(at, `${name}.ts`), `import { turn } from ${JSON.stringify(join(import.meta.dirname, "turn.ts"))};
    import { writeFileSync } from "node:fs"; const [root, dir, ...given] = process.argv.slice(2);
    if (process.env.HAD) writeFileSync(\`\${dir}/\${process.env.HAD}-\${process.pid}\`, "/before"); const still = await turn(given, { root, dir }); console.log("begins"); process.stdin.on("data", (word) => (String(word) === "still" ? still() : process.exit(0)));`);
  const { TEST_TURN: _, CI: _c, ...env } = process.env;
  const run = (root: string, given = ["test/*.test.ts"], more: NodeJS.ProcessEnv = {}, name = "run") => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(at, `${name}.ts`), root, dir, ...given], { env: { ...env, ...more }, stdio: "pipe" }), ended = new Promise((resolve) => child.once("exit", resolve));
    let said = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { said += part; });
    t.after(async () => { child.kill("SIGKILL"); await ended; });
    return { child, began: () => said.includes("begins"), begins: () => until(`${root} begins`, () => said.includes("begins")), waits: () => until(`${root} waits`, () => /waits/.test(said)), end: async (signal?: NodeJS.Signals) => { if (signal) child.kill(signal); else child.stdin.write("go"); await ended; } };
  };
  return { dir, run };
}

test("a whole run waits for those of other folders that came first, and one after the other gets its turn", async (t) => {
  const { dir, run } = runs(t), one = run("/one");
  await one.begins();
  const same = run("/one"); // npm test and npm run test:browser belong together
  await same.begins();
  const two = run("/two");
  await two.waits();
  const three = run("/three");
  await three.waits();
  const late = run("/one"); // it came after the other two, so they don't wait for ever
  await late.waits();
  await one.end();
  await until("only one is left", () => readdirSync(dir).length === 4);
  assert.equal(two.began(), false, "the other one of the first folder still runs");
  await same.end();
  await two.begins();
  assert.deepEqual([three.began(), late.began()], [false, false]);
  await two.end("SIGKILL"); // it can't say that it has ended
  await three.begins();
  assert.equal(late.began(), false);
  await three.end("SIGTERM");
  await late.begins();
  await late.end();
  assert.deepEqual(readdirSync(dir), []);
});

test("nobody waits for a run that isn't there any more, for another program with its process ID, or for one that hangs", async (t) => {
  const { dir, run } = runs(t);
  mkdirSync(dir);
  writeFileSync(join(dir, "0000000000001-999999"), "/gone");
  writeFileSync(join(dir, `0000000000002-${process.ppid}`), "/something-else"); // node --test, which is no run by itself
  const hangs = run("/hangs");
  await hangs.begins();
  const [ticket] = readdirSync(dir).filter((name) => name.endsWith(`-${hangs.child.pid}`)), long = Date.now() / 1000 - 3600;
  utimesSync(join(dir, ticket), long, long);
  await run("/one").begins();
  await run("/two", undefined, { HAD: "0000000000003" }).waits(); // for the first one, and not for itself
  await until("what was left with its own ID is gone", () => !readdirSync(dir).some((name) => name.startsWith("0000000000003")));
});

test("the slow run takes a turn too, and nobody takes it for one that hangs while it says that it goes on", async (t) => {
  const { dir, run } = runs(t), slow = run("/slow", ["*"], {}, "slow");
  await slow.begins();
  const [file] = readdirSync(dir).map((name) => join(dir, name)), long = Date.now() / 1000 - 3600;
  utimesSync(file, long, long);
  slow.child.stdin.write("still");
  await until("it goes on", () => statSync(file).mtimeMs / 1000 > long + 1800);
  const next = run("/one");
  await next.waits();
  await slow.end();
  await next.begins();
});

test("where nobody can say what another program is, as in a sandbox, a run still waits for one that's there", async (t) => {
  const { dir, run } = runs(t), one = run("/one");
  await one.begins();
  const two = run("/two", undefined, { PATH: "/nowhere" });
  await two.waits();
  assert.equal(readdirSync(dir).length, 2);
  await one.end();
  await two.begins();
});

test("a run of single files, one inside another run and one on GitHub take no turn", async (t) => {
  const { dir, run } = runs(t);
  await run("/one").begins();
  await run("/two", ["test/web.test.ts", "--test-name-pattern=.*"]).begins();
  await run("/three", undefined, { TEST_TURN: "1" }).begins();
  await run("/four", undefined, { CI: "true" }).begins();
  assert.equal(readdirSync(dir).length, 1);
});
