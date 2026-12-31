// The runner itself: tests that leave a program behind don't pass, and it's gone afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";
import { MARK } from "../team/test/on-a-mac.ts";
import { program } from "../team/test/program.ts";
import { SIDES, marked, notRun } from "./mac.ts";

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

test("each test runs on Linux, or on a Mac if its name says that it needs one", (t) => {
  // The same samples go through both runners, once as on Linux and once as `npm run test:mac` does.
  const sample = `import { describe, test } from "node:test"; const ran = (name) => () => console.log("ran", name);
    test("one", ran("one")); test("${MARK}two", ran("two")); test("not ${MARK.toLowerCase()}three", ran("three")); test("four", { skip: false }, async (t) => { await t.test("in four", ran("in four")); });
    describe("five", () => { test("in five", ran("in five")); test("${MARK}also in five", ran("also in five")); }); describe("${MARK}six", () => { test("in six", ran("in six")); });`;
  for (const [folder, runner] of SIDES) {
    const dir = join(temp(t), folder), file = join(dir, "a.test.mjs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, sample);
    const ran = (system: string, ...args: string[]) => [...spawnSync(process.execPath, [join(ROOT, runner), file, ...args, "--test-reporter=tap"], { env: { ...ENV, TEST_SYSTEM: system }, encoding: "utf8" }).stdout.matchAll(/^# ran (.+)$/gm)].map(([, name]) => name);
    assert.deepEqual(ran("linux"), ["one", "three", "in four", "in five"], runner);
    assert.deepEqual(ran("darwin", `--test-name-pattern=${MARK}`), ["two", "also in five", "in six"], runner);
    // One within a test that was left out would run nowhere. `npm run test:mac` fails then.
    writeFileSync(file, `import { test } from "node:test"; test("${MARK}eight's \\#1", () => {}); test("nine", async () => { await test("${MARK}in nine", () => {}); }); test("${MARK}ten", { skip: true }, () => {});`);
    const { stdout } = spawnSync(process.execPath, [join(ROOT, runner), file, `--test-name-pattern=${MARK}`, "--test-reporter=tap"], { env: { ...ENV, TEST_SYSTEM: "darwin" }, encoding: "utf8" });
    assert.deepEqual(notRun(["eight's #1", "in nine", "ten"].map((name) => MARK + name), stdout), [`${MARK}in nine`, `${MARK}ten`], runner);
    writeFileSync(file, sample);
    assert.equal(ran("darwin").length, 7, "on a Mac at home all of them run");
  }
});

test("a test that needs a Mac is found by `npm run test:mac`, and none is left out in another way", () => {
  const found = marked().map(({ files }) => files);
  assert.ok(found.every((files) => files.length > 0));
  for (const [i, [folder, , tests]] of SIDES.entries()) for (const name of readdirSync(join(ROOT, folder)).filter((name) => name.endsWith(".ts"))) {
    if (["on-a-mac.ts", "mac.ts"].includes(name)) continue;
    const text = read(`${folder}/${name}`), all = text.split(MARK).length - 1, named = [...text.matchAll(new RegExp(`(?<![.\\w]|await )(?:test|describe)\\(["\`]${MARK}`, "g"))].length;
    // A test within a test runs only if that one does, so its name can't say it.
    assert.equal(all, named, `${folder}/${name}: "${MARK}" stands at the beginning of a name, of a test or a group that's not within a test`);
    assert.equal(found[i].includes(`${folder}/${name}`), named > 0, name);
    if (!tests.test(name) || name === "run.test.ts") continue; // this one has samples of all that
    // On GitHub nobody would see that a test was skipped. So only a copy of the app may leave some out, and `needs` fails there.
    for (const [, why] of text.matchAll(/\bskip: ([^,}]+?) *[,}]/g)) assert.match(why, /^(missing|noChrome|COPY === "" && "this is the real one")$/, `${folder}/${name}: skipped for ${why}`);
    assert.doesNotMatch(text, /\.(skip|todo|only)\(|\btodo: /, `${folder}/${name} leaves out a test`);
    assert.doesNotMatch(text, /process\.platform|\bplatform\(\)/, `${folder}/${name}: whether a test needs a Mac is said in its name`);
  }
});

test("GitHub runs the tests that don't need a Mac on Linux, and those that do only when someone starts them, so a run can't fail for want of a Mac", () => {
  const { scripts } = JSON.parse(read("package.json")), files = readdirSync(join(ROOT, ".github/workflows")).map((name) => [name, read(`.github/workflows/${name}`)] as const), all = files.find(([name]) => name === "all-tests.yml")![1];
  assert.equal(scripts["test:mac"].split(" && exec ")[1], "node --disable-warning=ExperimentalWarning test/mac.ts");
  assert.match(all, /npm test -- .*\n[^]*npm run test:browser -- /);
  assert.deepEqual([...all.matchAll(/runs-on: (.+)$/gm)].map(([, on]) => /^ubuntu-\d+\.\d+$/.test(on)), [true]);
  // Nothing leaves out a part, a step, or what fails in one.
  assert.deepEqual([...all.matchAll(/^ *(?:- )?if: (.*?)(?: #.*)?$/gm)].map(([, when]) => when), ["${{ !cancelled() }}", "${{ matrix.part == 1 }}"]);
  assert.match(all, /if: \$\{\{ !cancelled\(\) \}\}.*\n +run: npm run test:browser/);
  assert.match(all, /The tests that need a Mac run before each push, not here\./);
  assert.deepEqual(files.filter(([, text]) => /macos|test:mac/.test(text)).map(([name]) => name), ["mac.yml"]);
  const mac = files.find(([name]) => name === "mac.yml")![1];
  assert.deepEqual([mac.match(/^on:\n(?: .*\n)+/m)![0].match(/^  \w+/gm)!.map((name) => name.trim()), /^      - run: npm run test:mac$/m.test(mac)], [["workflow_dispatch"], true]);
  // No second try of a test and nothing that hides a failure: a run that failed means that something is broken, and one that passed that nothing is.
  for (const [name, text] of files) assert.doesNotMatch(text, /continue-on-error|\|\||rerun|retry-action/, name);
  // Each starts them once, with nothing around it.
  assert.deepEqual(files.flatMap(([, text]) => text.split("\n")).filter((line) => /^[^#]*\bnpm (?!ci$)/.test(line)).map((line) => line.trim().replace(/^- /, "")).sort(), ["run: npm run test:browser -- --test-shard=${{ matrix.page }}/8", "run: npm run test:mac", "run: npm test -- --test-shard=${{ matrix.part }}/8"]);
});

test("GitHub runs all of it for each change with the version of Node that the app names first, and once a day with the other one", () => {
  const first = /^>=(\d+\.\d+) <\d+ \|\| >=(\d+)\./.exec(JSON.parse(read("package.json")).engines.node)!, nodes = (file: string) => {
    const workflow = read(`.github/workflows/${file}`);
    assert.match(workflow, /^    uses: \.\/\.github\/workflows\/all-tests\.yml$/m);
    return [workflow.match(/^on:\n(?: .*\n)+/m)![0].match(/^  \w+/gm)!.map((name) => name.trim()), /^      node: "(.+)"$/m.exec(workflow)![1]];
  };
  assert.deepEqual([nodes("test.yml"), nodes("daily.yml")], [[["push", "pull_request"], first[1]], [["schedule", "workflow_dispatch"], first[2]]]);
});
