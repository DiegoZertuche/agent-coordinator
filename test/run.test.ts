// The runner itself: tests that leave a program behind don't pass, and it's gone afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";
import { program } from "../team/test/program.ts";

test("tests that leave a program running fail, and it's stopped", async (t) => {
  const dir = temp(t), says = (stops: boolean) => {
    const file = join(dir, `${stops}.test.mjs`);
    // The program has a path in the run's own folder, as a team's board does.
    writeFileSync(file, `import { test } from "node:test"; import { spawn } from "node:child_process";
      test("starts one", () => { const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", process.env.TMPDIR], { detached: true, stdio: "ignore" }); child.unref(); console.log("pid", child.pid); ${stops ? "child.kill();" : ""} });`);
    const { NODE_TEST_CONTEXT: _, ...env } = process.env, { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "run.ts"), file], { env, encoding: "utf8" });
    return { status, stderr, pid: Number(/pid (\d+)/.exec(stdout)![1]) };
  };
  const left = says(false), fine = says(true);
  assert.deepEqual([left.status, /left programs running/.test(left.stderr)], [1, true]);
  await until("it's gone", () => { try { process.kill(left.pid, 0); return false; } catch { return true; } });
  assert.deepEqual([fine.status, /left programs/.test(fine.stderr)], [0, false]);
});

const ROOT = join(import.meta.dirname, ".."), read = (path: string) => readFileSync(join(ROOT, path), "utf8"), { NODE_TEST_CONTEXT: _context, ...ENV } = process.env;
/** The parts that GitHub runs side by side, and of how many each says it is one. */
function onGitHub(command: string) {
  const workflow = read(".github/workflows/all-tests.yml"), [, name, count] = new RegExp(`${command} -- --test-shard=\\$\\{\\{ matrix\\.(\\w+) \\}\\}/(\\d+)$`, "m").exec(workflow)!, of = Number(count);
  const parts = [...workflow.matchAll(/^ +- \{ (.+) \}$/gm)].map(([, one]) => Number(new RegExp(`\\b${name}: (\\d+)`).exec(one)![1]));
  assert.deepEqual(parts.toSorted(), Array.from({ length: of }, (_, i) => i + 1));
  return { parts, of };
}
/** The files that all parts together run, with a test in place of each file. */
function runs(dir: string, runner: string, names: string[], pattern: string, { parts, of }: ReturnType<typeof onGitHub>) {
  mkdirSync(dir, { recursive: true });
  for (const name of names) writeFileSync(join(dir, name), `import { test } from "node:test"; test("ran ${name}", () => {});`);
  return parts.flatMap((part) => [...spawnSync(process.execPath, [join(ROOT, runner), join(dir, pattern), `--test-shard=${part}/${of}`, "--test-reporter=tap"], { env: ENV, encoding: "utf8" }).stdout.matchAll(/^ok \d+ - ran (.+)$/gm)].map(([, name]) => name)).sort();
}

test("the parts of the fast tests that GitHub runs side by side are all of them, of the app and of the teams, also one that's added later", (t) => {
  const dir = temp(t), all = onGitHub("npm test"), { parts, of } = all;
  // In place of npm, so only what `npm test` hands on is seen. Then the two runners get that, with a test in place of each file.
  program(join(dir, "npm"), `#!/bin/sh\necho "$@" >> '${join(dir, "calls")}'\n`);
  const teams: number[] = [];
  const { scripts } = JSON.parse(read("package.json")), team = JSON.parse(read("team/package.json")).scripts;
  assert.deepEqual([/ test\/all\.ts$/.test(scripts.test), / test\/run\.ts 'test\/\*\.test\.ts'$/.test(scripts["test:app"]), / test\/run\.ts 'test\/\*\.test\.ts'$/.test(team.test)], [true, true, true]);
  for (const part of parts) {
    writeFileSync(join(dir, "calls"), "");
    spawnSync(process.execPath, [join(ROOT, "test/all.ts"), `--test-shard=${part}/${of}`], { env: { ...ENV, PATH: `${dir}:${process.env.PATH}` } });
    const [app, types, team] = readFileSync(join(dir, "calls"), "utf8").trim().split("\n").sort(), [, theirs] = new RegExp(`^--silent test --workspace team -- --test-shard=(\\d+)/${of}$`).exec(team)!;
    assert.deepEqual([app, types], [`--silent run test:app -- --test-shard=${part}/${of}`, "--silent run types --workspace team"]);
    teams.push(Number(theirs));
  }
  assert.deepEqual(teams.toSorted(), parts.toSorted(), "each part of the teams' tests is in one of these");
  for (const [side, runner] of [["test", "test/run.ts"], ["team/test", "team/test/run.ts"]]) {
    const names = [...readdirSync(join(ROOT, side)).filter((name) => name.endsWith(".test.ts")), "later.test.ts"].map((name) => name.replace(/ts$/, "mjs"));
    assert.deepEqual(runs(join(dir, side), runner, names, "*.test.mjs", all), names.sort(), side);
  }
});

test("the parts of the page's tests that GitHub runs side by side are all of them, also one that's added later", (t) => {
  const all = onGitHub("npm run test:browser");
  const [, where] = / test\/run\.ts 'test\/(.+)'$/.exec(JSON.parse(read("package.json")).scripts["test:browser"])!;
  assert.equal(where, "browser*.ts");
  const files = readdirSync(join(ROOT, "test")).filter((name) => name.endsWith(".ts"));
  for (const name of files) if (/^import .* from "\.\/page\.ts";$/m.test(read(`test/${name}`))) assert.match(name, /^(browser.*|page-teams)\.ts$/, "a test of the page has a name that npm run test:browser finds");
  const names = [...files.filter((name) => /^browser.*\.ts$/.test(name)), "browser-later.ts"].map((name) => name.replace(/ts$/, "mjs"));
  assert.deepEqual(runs(temp(t), "test/run.ts", names, "browser*.mjs", all), names.sort());
});

test("GitHub runs all of it for each change with the version of Node that the app names first, and once a day with the other one", () => {
  const first = /^>=(\d+\.\d+) <\d+ \|\| >=(\d+)\./.exec(JSON.parse(read("package.json")).engines.node)!, nodes = (file: string) => {
    const workflow = read(`.github/workflows/${file}`);
    assert.match(workflow, /^    uses: \.\/\.github\/workflows\/all-tests\.yml$/m);
    return [workflow.match(/^on:\n(?: .*\n)+/m)![0].match(/^  \w+/gm)!.map((name) => name.trim()), /^      node: "(.+)"$/m.exec(workflow)![1]];
  };
  assert.deepEqual([nodes("test.yml"), nodes("daily.yml")], [[["push", "pull_request"], first[1]], [["schedule", "workflow_dispatch"], first[2]]]);
});
