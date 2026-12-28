// The runner itself: tests that leave a program behind don't pass, and it's gone afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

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

test("the parts of the fast tests that GitHub runs side by side are all of them, of the app and of the teams, also one that's added later", (t) => {
  const root = join(import.meta.dirname, ".."), workflow = readFileSync(join(root, ".github/workflows/test.yml"), "utf8"), dir = temp(t), { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const [, list, of] = /^ +part: \[(.+)\]\n[^]*? npm test -- --test-shard=\$\{\{ matrix\.part \}\}\/(\d+)$/m.exec(workflow)!, parts = list.split(", ").map(Number);
  assert.deepEqual(parts, Array.from({ length: Number(of) }, (_, i) => i + 1));
  // In place of npm, so only what `npm test` hands on is seen. Then the two runners get that, with a test in place of each file.
  writeFileSync(join(dir, "npm"), `#!/bin/sh\necho "$@" >> '${join(dir, "calls")}'\n`, { mode: 0o755 });
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")), team = JSON.parse(readFileSync(join(root, "team/package.json"), "utf8")).scripts;
  assert.deepEqual([/ test\/all\.ts$/.test(scripts.test), / test\/run\.ts 'test\/\*\.test\.ts'$/.test(scripts["test:app"]), / test\/run\.ts 'test\/\*\.test\.ts'$/.test(team.test)], [true, true, true]);
  for (const part of parts) {
    writeFileSync(join(dir, "calls"), "");
    spawnSync(process.execPath, [join(root, "test/all.ts"), `--test-shard=${part}/${of}`], { env: { ...env, PATH: `${dir}:${process.env.PATH}` } });
    assert.deepEqual(readFileSync(join(dir, "calls"), "utf8").trim().split("\n").sort(), [`--silent run test:app -- --test-shard=${part}/${of}`, "--silent run types --workspace team", `--silent test --workspace team -- --test-shard=${part}/${of}`]);
  }
  for (const [side, runner] of [["test", "test/run.ts"], ["team/test", "team/test/run.ts"]]) {
    const names = [...readdirSync(join(root, side)).filter((name) => name.endsWith(".test.ts")), "later.test.ts"].map((name) => name.replace(/ts$/, "mjs")), at = join(dir, side);
    mkdirSync(at, { recursive: true });
    for (const name of names) writeFileSync(join(at, name), `import { test } from "node:test"; test("ran ${name}", () => {});`);
    const ran = parts.flatMap((part) => [...spawnSync(process.execPath, [join(root, runner), join(at, "*.test.mjs"), `--test-shard=${part}/${of}`, "--test-reporter=tap"], { env, encoding: "utf8" }).stdout.matchAll(/^ok \d+ - ran (.+)$/gm)].map(([, name]) => name));
    assert.deepEqual(ran.sort(), names.sort(), side);
  }
});

test("the parts of the page's tests that GitHub runs side by side are all of them, also one that's added later", (t) => {
  const root = join(import.meta.dirname, ".."), read = (path: string) => readFileSync(join(root, path), "utf8"), dir = temp(t);
  const workflow = read(".github/workflows/test.yml"), parts = /^ +part: \[(.+)\]$/m.exec(workflow.slice(workflow.indexOf("\n  page:")))![1].split(", ").map(Number), of = Number(/npm run test:browser -- --test-shard=\$\{\{ matrix\.part \}\}\/(\d+)$/m.exec(workflow)![1]);
  assert.deepEqual(parts, Array.from({ length: of }, (_, i) => i + 1));
  const [, where] = / test\/run\.ts 'test\/(.+)'$/.exec(JSON.parse(read("package.json")).scripts["test:browser"])!;
  assert.equal(where, "browser*.ts");
  for (const name of readdirSync(join(root, "test")).filter((name) => name.endsWith(".ts"))) if (/^import .* from "\.\/page\.ts";$/m.test(read(`test/${name}`))) assert.match(name, /^(browser.*|page-teams)\.ts$/, "a test of the page has a name that npm run test:browser finds");

  const names = [...readdirSync(join(root, "test")).filter((name) => /^browser.*\.ts$/.test(name)), "browser-later.ts"].map((name) => name.replace(/ts$/, "mjs")), { NODE_TEST_CONTEXT: _, ...env } = process.env;
  for (const name of names) writeFileSync(join(dir, name), `import { test } from "node:test"; test("ran ${name}", () => {});`);
  const ran = parts.flatMap((part) => [...spawnSync(process.execPath, [join(root, "test/run.ts"), join(dir, "browser*.mjs"), `--test-shard=${part}/${of}`, "--test-reporter=tap"], { env, encoding: "utf8" }).stdout.matchAll(/^ok \d+ - ran (.+)$/gm)].map(([, name]) => name));
  assert.deepEqual(ran.sort(), names.sort());
});
