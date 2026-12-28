import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";

/* A person's own T3, app and teams can run on this computer while someone runs the tests. */
test("a test has a home folder of its own, and nothing says where the person's things are", () => {
  assert.notEqual(homedir(), userInfo().homedir); for (const name of ["T3CODE_HOME", "CLAUDECODE", "TEAM_KEY", "TEAM_DIR"]) assert.equal(process.env[name], undefined, name);
});
test("a test that tries to reach what is real gets nowhere, and the run fails and says so", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-apart-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (body: string) => { const file = join(dir, "a.test.mjs"); writeFileSync(file, `import { test } from "node:test"; import { execFileSync } from "node:child_process"; import net from "node:net"; import { writeFileSync } from "node:fs"; test("a", async () => { ${body} });`);
    const { NODE_TEST_CONTEXT: _, ...env } = process.env, r = spawnSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "run.ts"), file], { env, encoding: "utf8" }); return { code: r.status, said: r.stderr }; };
  assert.deepEqual(run(""), { code: 0, said: "" });
  for (const [body, says] of [
    ["await fetch('http://127.0.0.1:3773/').catch(() => {});", /reach port 3773/], ["await new Promise((ok) => net.connect({ port: 4747 }).on('error', ok));", /reach port 4747/], ["try { execFileSync('t3', ['project', 'list'], { stdio: 'ignore' }); } catch {}", /reach t3 project list/],
    ["execFileSync('sh', ['-c', 'mkdir ~/.agent-team']);", /put something at ~\/\.agent-team/],
  ] as const) { const r = run(body); assert.equal(r.code, 1, body); assert.match(r.said, says); }
});
test("the ports of the real ones are taken for a test, whether they run or not", async () => {
  const { createServer } = await import("node:net"), code = (port: number) => new Promise<string>((ok) => { const s = createServer().once("error", (e: NodeJS.ErrnoException) => ok(e.code!)); s.listen(port, "127.0.0.1", () => s.close(() => ok("free"))); });
  for (const port of [3773, 4747, 4748, 4870]) assert.equal(await code(port), "EADDRINUSE", String(port));
});
test("a test that stands still for seconds, as on a busy computer, still gets through to a server it asked before", async (t) => {
  const { createServer } = await import("node:http"), server = createServer((_, res) => res.end("here")); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => server.close());
  const ask = async () => (await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { method: "POST" })).text();
  // Node ends a connection that has had nothing to do for 5 seconds, and one more for a request on its way.
  assert.equal(await ask(), "here"); await new Promise((ok) => setTimeout(ok, 50)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7000); assert.equal(await ask(), "here");
});
