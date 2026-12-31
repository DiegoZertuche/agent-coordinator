import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMIT, pause } from "./until.ts";

const src = join(import.meta.dirname, "../src"), CLI = [process.execPath, "--no-warnings", join(src, "cli.ts")], ACT = [process.execPath, "--no-warnings", join(src, "act.ts")], quoted = (all: string[]) => all.map((w) => `'${w}'`).join(" ");
/** A repo with a team, in a home folder of its own. What the command says to the team's program is kept. */
async function place(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-input-"))), at = join(home, "demo"), heard: { path: string; body: any }[] = []; mkdirSync(join(at, ".team"), { recursive: true });
  writeFileSync(join(at, ".team/config.json"), JSON.stringify({ engine: { use: join(import.meta.dirname, "scripted-engine.ts") } }));
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  const { CLAUDECODE, TEAM_DIR, ...env } = process.env, own = { ...env, HOME: home, TEAM_KEY: "a key" };
  const server = createServer(async (q, a) => { let s = ""; for await (const part of q) s += part; heard.push({ path: q.url!, body: s && JSON.parse(s) }); a.end(JSON.stringify({ text: "heard" })); }); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.close(); rmSync(home, { recursive: true, force: true }); });
  const team = (...a: string[]) => execFileSync(CLI[0], [...CLI.slice(1), ...a], { cwd: at, env: own, encoding: "utf8" });
  /** Runs it, and gives it the input once it has long begun to read. With `sh`, the pipe is a shell's. Otherwise it's a Node program's, as with the app and Claude Code. */
  const late = async (cmd: string[], input: string, sh = false) => {
    const child = sh ? spawn("sh", ["-c", `(sleep 1; cat) | ${quoted(cmd)}`], { cwd: at, env: own }) : spawn(cmd[0], cmd.slice(1), { cwd: at, env: own }); let said = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said += d)); child.stdin.on("error", () => {});
    const ended = new Promise((ok) => child.once("close", ok)); if (!sh) await pause(1000); child.stdin.end(input); await ended; return said.trim();
  };
  return { at, heard, late, reads: () => { team("setup"); const dir = team("where").trim(); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "port"), String((server.address() as AddressInfo).port)); } };
}
const HOOK = { hook_event_name: "SessionStart", cwd: "", session_id: "s1", transcript_path: "/t/s1", source: "startup" };

for (const sh of [false, true]) test(`what a program writes to the command late is read as well${sh ? ", also from a shell" : ""}`, { timeout: 5 * LIMIT }, async (t) => {
  const c = await place(t); c.reads();
  assert.match(await c.late([...CLI, "hook"], JSON.stringify({ ...HOOK, cwd: c.at }), sh), /"additionalContext":"heard"/); assert.deepEqual(c.heard.map((h) => [h.path, h.body.event]), [["/hook", "SessionStart"]], "the hook gets to the team");
  assert.equal(await c.late([...CLI, "post", "-"], "a long\nmessage", sh), "heard"); assert.equal(c.heard.at(-1)!.body.args.text, "a long\nmessage");
  assert.equal(await c.late([...CLI, "brief", "engineer", "A title", "--body", "-", "--done", "it works"], "all about it", sh), "heard"); assert.equal(c.heard.at(-1)!.body.args.body, "all about it");
  assert.equal(JSON.parse(await c.late(ACT, JSON.stringify({ do: "look", folder: c.at }), sh)).ok, true);
});
test("the command asks for a remote only if a person sits at the keyboard", { timeout: 5 * LIMIT }, async (t) => {
  // `script` gives a program a terminal. There are two of them, which take their words in another order.
  const said = async (cmd: string) => { const c = await place(t); writeFileSync(join(c.at, "../run"), cmd.replace("TEAM", quoted([...CLI, "setup"]))); return c.late(["sh", "-c", "if script --version > /dev/null 2>&1; then exec script -qec \"sh ../run\" /dev/null; else exec script -q /dev/null sh ../run; fi"], "\n", true); };
  const asks = /Should this repo track one that is online/;
  assert.match(await said("TEAM"), asks);
  for (const none of ["TEAM < /dev/null", ": | TEAM", "TEAM | cat"]) { const s = await said(none); assert.doesNotMatch(s, asks, none); assert.match(s, /git repository/, none); }
});
