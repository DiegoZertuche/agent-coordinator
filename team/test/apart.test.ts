import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { GIT, program } from "./program.ts";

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
    ["execFileSync('sh', ['-c', 'mkdir ~/.agent-team']);", /put something at ~\/\.agent-team/], ["execFileSync('sh', ['-c', 'mkdir -p ~/.local/bin/team']);", /put something at ~\/\.local/],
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
test("On a Mac: a program that a test puts somewhere is one that the Mac knows already, and does what its text says", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-program-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = program(join(dir, "a"), `#!/bin/sh\necho "$0|$1|$#"; cat; exit 3\n`), b = program(join(dir, "b"), `#!${process.execPath}\nconsole.log(process.argv.slice(2).join()); process.exit(4);\n`);
  const run = (file: string, ...args: string[]) => { const r = spawnSync(file, args, { encoding: "utf8", input: "typed", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }); return [r.status, r.stdout, r.stderr]; };
  assert.deepEqual(run(a, "one two", ""), [3, `${a}|one two|2\ntyped`, ""]); assert.deepEqual(run("a"), [3, `${a}||0\ntyped`, ""], "also when it's found in the PATH"); assert.deepEqual(run(b, "x", "y z"), [4, "x,y z\n", ""]);
  const known = statSync(process.env.TEST_PROGRAM!).ino; assert.deepEqual([a, b].map((file) => statSync(file).ino), [known, known]);
  // Another text in the same place leaves all others alone.
  program(a, "#!/bin/sh\nexit 5\n"); assert.equal(run(a)[0], 5); assert.equal(run(b)[0], 4); assert.equal(readFileSync(process.env.TEST_PROGRAM!, "utf8"), '#!/bin/sh\n. "$0.sh"\n');
});
test("a program whose types were taken out before does and says just what Node makes of the text that's there now", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-types-")); t.after(() => rmSync(dir, { recursive: true, force: true })); const file = join(dir, "a b.ts"), js = join(dir, "js"), kept = () => readdirSync(js).length; mkdirSync(js);
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }'); const run = (TEST_JS = js) => { const r = spawnSync(process.execPath, ["--no-warnings", file], { encoding: "utf8", env: { ...process.env, TEST_JS } }); return [r.status, r.stdout, r.stderr]; };
  for (const [text, says] of [['const a: string = "one"; console.log(a);', "one\n"], ['const a: string = "two"; console.log(a);', "two\n"], ['type A = {\n  one: string;\n};\nconst a = (b: A) => { throw new Error("no"); }; a({ one: "" });', ""]]) {
    writeFileSync(file, text); const node = run(""), before = kept(); assert.equal(node[1], says); assert.deepEqual(run(), node); assert.equal(kept(), before + 1, "it was kept"); assert.deepEqual(run(), node); assert.equal(kept(), before + 1, "and used");
  }
  writeFileSync(file, "enum A { one }"); const before = kept(); for (const one of [run(""), run()]) { assert.equal(one[0], 1); assert.match(one[2] as string, /ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX/); } assert.equal(kept(), before);
  // Node takes no types out of what is in a package.
  mkdirSync(join(dir, "node_modules/p"), { recursive: true }); writeFileSync(join(dir, "node_modules/p/package.json"), '{ "type": "module", "exports": "./p.ts" }'); writeFileSync(join(dir, "node_modules/p/p.ts"), "const a: string = ''; console.log(a);"); writeFileSync(file, 'import "p";');
  for (const one of [run(""), run()]) { assert.equal(one[0], 1); assert.match(one[2] as string, /ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING/); }
});
test("On a Mac: git is the one that /usr/bin/git starts, only quicker", () => {
  const say = (bin: string, ...a: string[]) => { const r = spawnSync(bin, a, { encoding: "utf8" }); assert.equal(r.status, 0); return r.stdout; }; for (const a of ["--version", "--exec-path"]) assert.equal(say(GIT, a), say("/usr/bin/git", a));
});
