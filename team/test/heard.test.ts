import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heard, whatFailed } from "./heard.ts";

/** A program that does this, and what is heard of it. */
const runs = (t: TestContext, code: string) => { const p = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "pipe"] }); t.after(() => { p.kill("SIGKILL"); }); return p; }, says = (t: TestContext, code: string) => heard(runs(t, code));

test("what a program says is waited for, in both of its outputs and in parts", async (t) => {
  const p = says(t, 'process.stdout.write("one "); setTimeout(() => { process.stdout.write("two"); console.error("and three"); }, 50); setInterval(() => {}, 1000)');
  await p.says("one two"); await p.says(/three\n/); await p.until("both are there", () => p.said().length > 15); assert.match(p.said(), /^one two/);
});

test("a letter that comes in two parts is one letter", async (t) => {
  const p = says(t, 'const b = Buffer.from("▀"); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 100)');
  await p.says("▀"); assert.equal(p.said(), "▀");
});

test("a program that has ended without saying it fails at once, with how it ended and all it said", async (t) => {
  const p = says(t, 'console.log("the port is taken"); console.error("so I end"); process.exitCode = 3');
  await assert.rejects(p.says("ready"), (e: Error) => /^It ended with 3, without this: it says ready\nAll it said:\n/.test(e.message) && /the port is taken/.test(e.message) && /so I end/.test(e.message));
  await p.says("taken"); await assert.rejects(p.says(/\d{4}/), /without this: it says \/\\d\{4\}\//); assert.equal(await p.ended(), 3);
  await assert.rejects(says(t, 'process.kill(process.pid, "SIGKILL")').says("ready"), /^Error: It ended with SIGKILL, without this: it says ready\nIt said nothing\.$/);
  await assert.rejects(heard(spawn("/nowhere/program")).says("ready"), /ENOENT/);
});

test("one that goes on without saying it, or without ending, fails after the limit with all it said", async (t) => {
  const one = runs(t, 'console.log("Press Enter to try again"); setInterval(() => {}, 1000)'), p = heard(one, 100); await heard(one).says("Enter");
  await assert.rejects(p.says("ready"), /^Error: It still runs, and 0\.1 s have passed, without this: it says ready\nAll it said:\nPress Enter to try again\n$/);
  await assert.rejects(p.ended(), /^Error: It still runs, and 0\.1 s have passed, without this: it has ended/);
});

test("what a team's program wrote is shown only for a test that failed", (t) => {
  const home = mkdtempSync(join(tmpdir(), "team-heard-")), dir = join(home, "projects/demo"), said: string[] = [], look = (passed: boolean) => { whatFailed({ passed }, home, (s) => said.push(s)); return said.splice(0); }; t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.deepEqual(look(false), ["The team's program never wrote anything."]); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "daemon.log"), "it broke\n");
  assert.deepEqual([look(true), look(false)], [[], ["What the team's program said:\nit broke\n"]]);
});
