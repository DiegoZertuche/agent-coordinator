import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COPY, FOLDER, OFFICE } from "../src/copy.ts";
import { withGuardrails } from "../src/guardrails/claude-code.ts";
import { program } from "./program.ts";

const ROOT = join(import.meta.dirname, ".."), REAL = "#!/bin/sh\necho the real one\n", skip = COPY === "" && "this is the real one";

/** A computer where the real agent-team runs too, with a folder to work in and a `t3` that writes down each call. */
function computer(t: { after(f: () => void): void }) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-copy-"))), at = join(home, "code/course"), real = join(home, ".agent-team/bin/team"); t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (f: string, body: string | object, mode = 0o644) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body), { mode }); };
  mkdirSync(at, { recursive: true }); put(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n"); put(real, REAL, 0o755); program(join(home, "bin/t3"), `#!/bin/sh\necho "$T3CODE_HOME $@" >> "${home}/t3-calls"\n`);
  const { AGENT_TEAM_HOME: _a, AGENT_TEAM_T3_HOME: _b, TEAM_DIR: _c, TEAM_KEY: _d, ...rest } = process.env, env = { ...rest, HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}`, TEAM_NODE: process.execPath, TEAM_AS_PERSON: "1" };
  const team = (more: object, ...a: string[]) => { const r = spawnSync(join(ROOT, "bin/team"), a, { cwd: at, encoding: "utf8", env: { ...env, ...more } }); return { code: r.status, said: r.stdout + r.stderr }; };
  const hook = () => JSON.parse(readFileSync(join(at, ".claude/settings.json"), "utf8")).hooks.SessionStart.map((h: any) => h.hooks[0].command) as string[];
  return { home, at, put, team, env, hook, t3: join(home, "t3-data"), real: () => readFileSync(real, "utf8"), calls: () => (existsSync(join(home, "t3-calls")) ? readFileSync(join(home, "t3-calls"), "utf8") : "") };
}

test("a team's setup puts its command in the folder of this copy, and never touches the one that the real teams use", { skip }, (t) => {
  const c = computer(t), r = c.team({ AGENT_TEAM_T3_HOME: c.t3 }, "setup"); assert.equal(r.code, 0, r.said);
  assert.equal(c.real(), REAL); assert.deepEqual(readdirSync(join(c.home, ".agent-team")), ["bin"]); assert.ok(existsSync(join(c.home, FOLDER, "bin/team")));
  assert.deepEqual(c.hook(), [`[ -x "$HOME/${FOLDER}/bin/team" ] && "$HOME/${FOLDER}/bin/team" hook || true`]);
});
test("AGENT_TEAM_HOME moves the command and the hooks along with everything else", (t) => {
  const c = computer(t), state = join(c.home, `it's "$HERE"`), r = c.team({ AGENT_TEAM_T3_HOME: c.t3, AGENT_TEAM_HOME: state }, "setup"); assert.equal(r.code, 0, r.said);
  assert.equal(c.real(), REAL); assert.ok(existsSync(join(state, "bin/team"))); if (COPY) assert.equal(existsSync(join(c.home, FOLDER)), false);
  // The hooks run in sessions that know nothing of that variable. The command still finds its own teams.
  const [hook] = c.hook(), dir = c.team({ AGENT_TEAM_HOME: state }, "where").said; assert.ok(dir.startsWith(state));
  assert.equal(execFileSync("sh", ["-c", hook.replace(/ hook \|\| true$/, " where")], { cwd: c.at, env: c.env, encoding: "utf8" }), dir);
  assert.match(c.team({ AGENT_TEAM_T3_HOME: c.t3, AGENT_TEAM_HOME: state }, "setup").said, /already set up/);
});
test("agents may not look into the folder of this copy, nor into that of the real teams", () => {
  const { deny } = withGuardrails({}, []).permissions; for (const f of [".agent-team", FOLDER]) for (const what of ["Read", "Edit"]) assert.ok(deny.includes(`${what}(~/${f}/**)`), `${what} ${f}`);
});
test("a repo that belongs to another agent-team is left alone", (t) => {
  const c = computer(t), theirs = `[ -x "$HOME/.other-team/bin/team" ] && "$HOME/.other-team/bin/team" hook || true`, git = (...a: string[]) => execFileSync("git", a, { cwd: c.at, env: c.env, encoding: "utf8" });
  c.put(join(c.at, ".claude/settings.json"), { hooks: { SessionStart: [{ hooks: [{ type: "command", command: theirs }] }] } }); c.put(join(c.at, ".team/config.json"), { engine: { use: "t3" } }); git("init", "-q"); git("add", "."); git("commit", "-qm", "theirs");
  for (const a of [["setup"], ["up"], ["limits", "max_working", "3"], ["prs", "on"]]) { const r = c.team({ AGENT_TEAM_T3_HOME: c.t3 }, ...a); assert.equal(r.code, 1, a[0]); assert.match(r.said, /belongs to another agent-team[^]*\.other-team/, a[0]); }
  assert.equal(git("status", "--porcelain"), ""); assert.equal(git("rev-list", "--count", "HEAD").trim(), "1"); assert.equal(c.calls(), "");
});
test("without a T3 that someone named, nothing starts and nothing changes", { skip }, (t) => {
  const c = computer(t);
  // T3 gives its own folder to every agent it runs, so that one says nothing about what is wanted here.
  for (const a of ["setup", "up"]) { const r = c.team({ T3CODE_HOME: join(c.home, ".t3") }, a); assert.equal(r.code, 1); assert.match(r.said, /^team: .*AGENT_TEAM_T3_HOME=\S+ .*\n$/); }
  assert.deepEqual(readdirSync(c.at), []); assert.equal(c.calls(), ""); assert.equal(existsSync(join(c.home, FOLDER)), false);
});
test("a folder of the teams or of T3 has to be given in full, because a team works in several places", (t) => {
  const c = computer(t);
  for (const more of [{ AGENT_TEAM_HOME: "state" }, { AGENT_TEAM_T3_HOME: "../t3" }]) for (const a of ["setup", "up"]) {
    const r = c.team({ AGENT_TEAM_T3_HOME: c.t3, ...more }, a); assert.equal(r.code, 1, r.said); assert.match(r.said, new RegExp(`^team: ${Object.keys(more)[0]} has to be a full path[^\\n]*\\n$`));
  }
  assert.match(c.team({ AGENT_TEAM_HOME: "state" }, "office").said, /^team: AGENT_TEAM_HOME has to be a full path/);
  assert.deepEqual(readdirSync(c.at), []); assert.equal(c.calls(), ""); assert.equal(c.real(), REAL); assert.equal(existsSync(join(c.home, FOLDER, "projects")), false);
});
test("the office of this copy opens at a port of its own", (t) => {
  const c = computer(t), told = `data:text/javascript,${encodeURIComponent('import { Server } from "node:net"; Server.prototype.listen = function (port) { console.log(port); process.exit(); };')}`; // it says the port instead of taking it
  assert.equal(execFileSync(process.execPath, ["--no-warnings", "--import", told, join(ROOT, "src/office/main.ts")], { env: { ...c.env, AGENT_TEAM_HOME: join(c.home, "state") }, encoding: "utf8" }), `${OFFICE}\n`);
});
test("T3's command goes to the T3 that was named", (t) => {
  const c = computer(t); c.team({ AGENT_TEAM_T3_HOME: c.t3, T3CODE_HOME: join(c.home, ".t3") }, "setup"); assert.equal(c.calls(), `${c.t3} project add ${c.at}\n`);
});
test("what a team's agent runs does not reach that team without the agent's key", (t) => {
  const c = computer(t), theirs = join(c.home, ".agent-team/projects/real-00000000"); c.put(join(theirs, "person.key"), "k"); execFileSync("git", ["init", "-q"], { cwd: c.at, env: c.env });
  assert.doesNotMatch(c.team({ TEAM_DIR: theirs }, "where").said, /real-0/); assert.match(c.team({ TEAM_DIR: theirs, TEAM_KEY: "a" }, "where").said, /real-0/);
  assert.match(c.team({ TEAM_DIR: theirs }, "goal", "x").said, /not running here/);
});
test("installing this copy does not take the place of the real `team` command", () => {
  const own = COPY && `-${COPY}`, { name, bin } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.deepEqual([name, bin], [`agent-team${own}`, { [`team${own}`]: "bin/team" }]);
  if (COPY) { assert.notEqual(FOLDER, ".agent-team"); assert.notEqual(OFFICE, 4870); }
});
