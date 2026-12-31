import { after, describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { COPY } from "../src/copy.ts";
import { whatFailed } from "./heard.ts";
import { program, SHORT_PATH } from "./program.ts";
import { pidsOf } from "./pids.ts";
import { until } from "./until.ts";
import { silent } from "./silent.ts";

const TEAM = [".claude/settings.json", ".team/config.json"];
/** Everything this computer brings, but none of the programs that a team works with, so each of them is missing until a test puts it there. GitHub's computers have a `gh`, for one. */
const PLAIN = mkdtempSync(join(tmpdir(), "team-plain-")), OURS = ["openboard", "t3", "gh", "claude", "codex", "tailscale", "jq"];
for (const [name, dir] of new Map(SHORT_PATH.split(":").reverse().flatMap((dir) => readdirSync(dir).map((name) => [name, dir] as const)))) if (!OURS.includes(name)) symlinkSync(join(dir, name), join(PLAIN, name));
after(() => rmSync(PLAIN, { recursive: true, force: true }));
/** A computer of its own, with stand-ins for the programs that a team needs, and the program that acts for the person. */
function computer(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-act-"))), bin = join(home, "bin"), at = join(home, "code/course"), state = join(home, "state"); mkdirSync(at, { recursive: true });
  const put = (f: string, body: string | object, mode = 0o644) => { mkdirSync(dirname(f), { recursive: true }); if (dirname(f) === bin) return program(f, String(body)); writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body), { mode }); return f; };
  put(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  for (const name of ["openboard", "t3"]) put(join(bin, name), `#!/bin/sh\necho "${name} $@" >> "${home}/calls"\n`, 0o755);
  const { TEAM_KEY: _k, TEAM_DIR: _d, CLAUDECODE: _c, TEAM_AS_PERSON: _p, AGENT_TEAM_HOME: _h, AGENT_TEAM_T3_HOME: _t, ...rest } = process.env;
  const env: NodeJS.ProcessEnv = { ...rest, HOME: home, AGENT_TEAM_HOME: state, AGENT_TEAM_T3_HOME: join(home, "t3-data"), PATH: `${bin}:${PLAIN}` };
  const act = (q: object, more: NodeJS.ProcessEnv = {}) => new Promise<any>((ok, bad) => { const c = execFile(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/act.ts")], { env: { ...env, ...more } }, (e, o, r) => (e ? bad(new Error(r)) : ok(JSON.parse(o)))); c.stdin!.end(JSON.stringify(q)); });
  const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const repo = (dir = at) => { mkdirSync(dir, { recursive: true }); git(dir, "init", "-q"); put(join(dir, "a.txt"), "1"); git(dir, "add", "."); git(dir, "commit", "-qm", "mine"); return dir; };
  /** A board and agents that only record. */
  const recorded = (dir = at, more: object = {}) => {
    const fake = (kind: string, name: string) => ({ use: put(join(home, `${kind}.ts`), `import { ${name} } from ${JSON.stringify(join(import.meta.dirname, `../src/connectors/${kind}/fake.ts`))};\nexport default () => Object.assign(new ${name}(), { models: async () => [{ name: "big-2", label: "Big", aka: ["big"], efforts: ["low", "high"] }, { name: "small-2", label: "Small", aka: ["small"], efforts: [] }] });\n`) });
    put(join(dir, ".team/config.json"), { messages: fake("messages", "FakeMessages"), engine: fake("engine", "FakeEngine"), alerts: false, tick_ms: 50, ...more }); if (existsSync(join(dir, ".git"))) { git(dir, "add", "--", ".team"); git(dir, "commit", "-qm", "recorded", "--allow-empty", "--", ".team"); } return dir; // a settings file of the person's own has to be committed before a team is made
  };
  /** What the program that only reads says about the team of a repo. */
  const shown = (q: object) => new Promise<any>((ok, bad) => { const c = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/show.ts")], { env, stdio: ["pipe", "pipe", "inherit"] }); createInterface({ input: c.stdout }).on("line", (l) => { const a = JSON.parse(l); if (a.now) return; c.stdin.end(); ok(a); }); c.once("close", (code, signal) => bad(new Error(`it ended with ${code ?? signal} before it answered`))); c.stdin.write(JSON.stringify({ id: 1, ...q }) + "\n"); });
  const pids = (dir = at) => pidsOf(`daemon.ts ${dir}$`);
  t.after(async () => { whatFailed(t, home); for (const pid of await pids(home + ".*")) process.kill(Number(pid), "SIGKILL"); await until("they are gone", async () => !(await pids(home + ".*")).length); rmSync(home, { recursive: true, force: true }); });
  return { home, at, put, env, act, git, repo, recorded, shown, pids, bin, calls: () => (existsSync(join(home, "calls")) ? readFileSync(join(home, "calls"), "utf8") : "") };
}

/** Only ends a test that hangs. Four at a time, and next to other tests, one that starts teams can take a minute. */
const LONG = 240_000;
describe("what the app does for the person", { concurrency: 4 }, () => {
test("it says what a team in a folder would mean, and changes nothing", async (t) => {
  const c = computer(t), look = (folder: string) => c.act({ do: "look", folder }), dirs = () => execFileSync("find", [join(c.home, "code"), "-not", "-path", "*/.git/*"], { encoding: "utf8" });
  assert.deepEqual(await look(join(c.home, "code/new")), { ok: true, there: false, name: true, inside: null, missing: [], t3: true });
  const empty = await look(c.at); assert.deepEqual([empty.git, empty.begun, empty.adds, empty.open, empty.no, empty.team], [false, false, TEAM, 0, null, null]);
  c.repo(); c.put(join(c.at, "a.txt"), "2"); c.put(join(c.at, "b.txt"), "new"); mkdirSync(join(c.at, "sub")); symlinkSync(c.at, join(c.home, "code/link")); const before = dirs();
  const it = await look(c.at); assert.deepEqual([it.repo, it.part, it.git, it.begun, it.branch, it.adds, it.open, it.no], [c.at, false, true, true, "main", TEAM, 2, null]);
  assert.deepEqual([(await look(join(c.at, "sub"))).repo, (await look(join(c.at, "sub"))).part], [c.at, true]); assert.equal((await look(join(c.home, "code/link"))).place, it.place); assert.equal((await look(join(c.at, "new/er"))).inside, c.at);
  assert.equal(dirs(), before); assert.equal(c.git(c.at, "status", "--porcelain"), " M a.txt\n?? b.txt\n");
});
test("what is in the way is named, and then nothing is set up", async (t) => {
  const c = computer(t), set = async (why: string, folder = c.at) => { const r = await c.act({ do: "setup", folder }); assert.deepEqual([r.no, r.why?.why], ["in-the-way", why], JSON.stringify(r)); return r.why.what; };
  await set("home", c.home); c.repo(join(c.home, "code/other")); assert.deepEqual(await set("repos", join(c.home, "code")), ["other"]);
  c.repo(); c.put(join(c.at, ".claude/settings.json"), { model: "x" }); assert.deepEqual(await set("changed"), [".claude/settings.json"]);
  c.put(join(c.at, ".claude/settings.json"), "{ oops"); await set("json"); rmSync(join(c.at, ".claude"), { recursive: true });
  c.put(join(c.at, ".gitignore"), ".team\n"); assert.deepEqual(await set("ignored"), [".team/config.json"]); rmSync(join(c.at, ".gitignore"));
  c.put(join(c.at, ".git/MERGE_HEAD"), c.git(c.at, "rev-parse", "HEAD")); await set("midway"); rmSync(join(c.at, ".git/MERGE_HEAD"));
  c.git(c.at, "checkout", "-q", "--detach"); await set("detached"); c.git(c.at, "checkout", "-q", "main");
  c.put(join(c.home, ".gitconfig"), "[user]\nuseConfigOnly=true\n"); await set("name"); c.put(join(c.home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n");
  c.put(join(c.at, ".claude/settings.json"), { hooks: { SessionStart: [{ hooks: [{ type: "command", command: `[ -x "$HOME/.other-team/bin/team" ] && "$HOME/.other-team/bin/team" hook || true` }] }] } }); assert.match(String(await set("other")), /other-team/);
  assert.equal(c.git(c.at, "rev-list", "--count", "HEAD").trim(), "1"); assert.equal(existsSync(join(c.at, ".team")), false); assert.equal(existsSync(join(c.home, "state")), false);
});
test("only the team's two files are committed, whatever the repo's own hooks would add", async (t) => {
  const c = computer(t); c.repo(); c.put(join(c.at, ".git/hooks/pre-commit"), "#!/bin/sh\ntouch ran; git add -A\n", 0o755); c.git(c.at, "config", "commit.gpgsign", "true"); c.git(c.at, "config", "user.signingkey", "nobody");
  c.put(join(c.at, "a.txt"), "2"); c.put(join(c.at, "b.txt"), "new"); c.git(c.at, "add", "b.txt"); mkdirSync(join(c.at, "sub"));
  const r = await c.act({ do: "setup", folder: join(c.at, "sub") }); assert.deepEqual([r.ok, r.repo], [true, c.at], JSON.stringify(r));
  assert.deepEqual(c.git(c.at, "show", "--format=", "--name-only", "HEAD").trim().split("\n"), TEAM); assert.equal(c.git(c.at, "status", "--porcelain"), " M a.txt\nA  b.txt\n"); assert.equal(existsSync(join(c.at, "ran")), false);
  await c.act({ do: "setup", folder: c.at }); assert.equal(c.git(c.at, "rev-list", "--count", "HEAD").trim(), "2"); assert.deepEqual((await c.act({ do: "look", folder: c.at })).adds, []);
  const d = join(c.home, "code/plain"); c.put(join(d, "notes.txt"), "mine"); assert.equal((await c.act({ do: "setup", folder: d })).ok, true); assert.equal(c.git(d, "status", "--porcelain"), "?? notes.txt\n");
});
test("what is missing on the computer is named before anything is changed", async (t) => {
  const c = computer(t), set = (more = {}) => c.act({ do: "setup", folder: c.at }, more);
  rmSync(join(c.bin, "openboard")); assert.deepEqual([(await set()).no, (await set()).what], ["missing", ["openboard"]]); assert.deepEqual((await c.act({ do: "look", folder: c.at })).missing, ["openboard"]);
  c.put(join(c.bin, "openboard"), "#!/bin/sh\n", 0o755); if (COPY) assert.equal((await set({ AGENT_TEAM_T3_HOME: "" })).no, "no-t3"); assert.equal(existsSync(join(c.at, ".git")), false);
});
test("a team is started, goes on by itself, and a second start changes nothing", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at });
  assert.equal((await c.shown({ ask: "where", place })).problem, "gone"); assert.deepEqual(await c.act({ do: "start", repo: c.at }), { ok: true, already: false });
  assert.equal((await c.shown({ ask: "where", place })).run, "up"); const [pid] = await c.pids(); assert.deepEqual(await c.act({ do: "start", repo: c.at }), { ok: true, already: true }); assert.deepEqual(await c.pids(), [pid]);
  const seen = await c.act({ do: "look", folder: c.at }); assert.deepEqual([seen.run, seen.team], ["up", { goal: null, goal_id: 0, state: "none" }]);
});
test("what was meant for a team that was started over in the same folder does nothing", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place), file = join(c.at, ".team/config.json"), was = readFileSync(file, "utf8");
  const all = (of: unknown) => [{ do: "start" }, { do: "stop" }, { do: "limit", name: "max_working", value: 9 }, { do: "prs", on: true }, { do: "may", models: null }, { do: "model", role: "engineer" }].map((q) => ({ ...q, repo: c.at, of }));
  assert.equal((await c.act({ do: "start", repo: c.at, of: "" })).ok, true, "one that never ran has no name yet"); const { team: { self } } = await c.shown({ ask: "team", place }), [pid] = await c.pids();
  for (const q of [...all("0123456789abcdef"), ...all(""), ...all(5)]) assert.equal((await c.act(q)).no, "over", q.do);
  assert.deepEqual([await c.pids(), readFileSync(file, "utf8")], [[pid], was]); assert.equal((await c.act({ do: "limit", repo: c.at, name: "max_working", value: 9, of: self })).ok, true); assert.ok(existsSync(dir));
});
test("On a Mac: a program from before it said which team it is is stopped without getting a key", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place); await c.act({ do: "start", repo: c.at }); await c.act({ do: "stop", repo: c.at });
  assert.deepEqual([await c.pids(), (await c.shown({ ask: "where", place })).run], [[], "stopped"], "one from now can be stopped like this too"); assert.equal((await c.act({ do: "stop", repo: c.at })).ok, true, "there is nothing to stop");
  // It keeps the team's own file open, answers as it always did, and writes down whatever it gets.
  const old = (name: string, db: string, at = join(dir, "port")) => { const file = c.put(join(c.home, `${name}.ts`), `import { createServer } from "node:http"; import { DatabaseSync } from "node:sqlite"; import { appendFileSync, writeFileSync, rmSync } from "node:fs";
const db = globalThis.db = new DatabaseSync(${JSON.stringify(db)}); db.exec("create table if not exists x(a)"); process.on("SIGTERM", () => { rmSync(${JSON.stringify(join(dir, "port"))}, { force: true }); setTimeout(() => process.exit(0), 300); });
createServer((q, r) => { let s = ""; q.on("data", (d) => (s += d)).on("end", () => { appendFileSync(${JSON.stringify(join(c.home, "got"))}, s); r.writeHead(403).end('{"error":"not allowed"}'); }); }).listen(0, "127.0.0.1", function () { writeFileSync(${JSON.stringify(at)}, String(this.address().port)); });`); const p = spawn(process.execPath, ["--no-warnings", file], { stdio: "ignore" }); t.after(() => p.kill("SIGKILL")); return p; };
  const isUp = () => until("it is up", async () => (await c.shown({ ask: "where", place })).run === "up");
  // Something else of the person's has the same file open and also listens, but not where the team does.
  const beside = old("beside", join(dir, "team.db"), join(c.home, "beside-port")); await until("the other one is up", () => existsSync(join(c.home, "beside-port")));
  const mine = old("mine", join(dir, "team.db")); await isUp(); assert.equal((await c.act({ do: "stop", repo: c.at }, { CLAUDECODE: "1" })).no, "session"); assert.equal(mine.exitCode, null);
  assert.deepEqual(await c.act({ do: "stop", repo: c.at }), { ok: true, already: false }); assert.deepEqual([beside.exitCode, beside.signalCode], [null, null]); assert.notEqual(mine.exitCode ?? (await new Promise((ok) => mine.once("exit", (code) => ok(code)))), null); assert.equal((await c.shown({ ask: "where", place })).run, "stopped");
  beside.kill("SIGKILL");
  // One that hangs takes calls and doesn't answer them. It never took the lock that newer ones hold, and it still runs the team.
  assert.ok(existsSync(join(dir, "running.db"))); const stuck = old("stuck", join(dir, "team.db")); await isUp(); const port = Number(readFileSync(join(dir, "port"), "utf8")); silent(port); stuck.kill("SIGSTOP"); assert.equal((await c.shown({ ask: "where", place })).run, "quiet"); assert.deepEqual(await c.act({ do: "start", repo: c.at }), { ok: true, already: true }); assert.deepEqual(await c.pids(), []);
  silent(port, false); stuck.kill("SIGCONT"); await isUp(); assert.deepEqual(await c.act({ do: "stop", repo: c.at }), { ok: true, already: false });
  // Another program got the port that this team had.
  const other = old("other", join(c.home, "other.db")); await isUp(); const r = await c.act({ do: "stop", repo: c.at }); assert.deepEqual([r.no, other.exitCode], ["failed", null], JSON.stringify(r)); assert.equal(existsSync(join(c.home, "got")) ? readFileSync(join(c.home, "got"), "utf8") : "", "");
});
test("a team starts also while someone looks whether it runs, and names in the environment don't reach what it starts", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const env = join(c.home, "env"), { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place);
  // The lock is taken just when the program asks for it the first time. The port is still there from one that crashed.
  const busy = c.put(join(c.home, "busy.mjs"), `import { writeFileSync } from "node:fs"; import { DatabaseSync } from "node:sqlite"; if (process.argv[1]?.endsWith("daemon.ts")) { writeFileSync(${JSON.stringify(env)}, JSON.stringify(process.env)); const was = DatabaseSync.prototype.exec; let n = 0; DatabaseSync.prototype.exec = function (sql) { if (sql === "begin exclusive" && !n++) throw new Error("database is locked"); return was.call(this, sql); }; }`);
  c.put(join(dir, "port"), "1"); const r = await c.act({ do: "start", repo: c.at }, { NODE_OPTIONS: `--import=${busy}`, GIT_DIR: join(c.home, "nowhere"), GIT_INDEX_FILE: join(c.home, "none") }); assert.deepEqual(r, { ok: true, already: false }); assert.equal((await c.pids()).length, 1);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(env, "utf8"))).filter((name) => ["GIT_DIR", "GIT_INDEX_FILE"].includes(name)), []);
});
test("a start that cannot work says why", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); assert.equal((await c.act({ do: "start", repo: c.at })).no, "not-set-up"); assert.equal((await c.act({ do: "start", repo: join(c.home, "nowhere") })).no, "gone");
  c.recorded(); await c.act({ do: "setup", folder: c.at }); c.put(join(c.home, "messages.ts"), "export default () => ({ setup: async () => { throw new Error('the board is broken'); }, close: async () => {} });\n");
  const r = await c.act({ do: "start", repo: c.at }); assert.equal(r.no, "failed"); assert.match(r.said, /the board is broken/); assert.deepEqual(await c.pids(), []);
  c.recorded(); c.put(join(c.at, ".team/config.json"), { ...JSON.parse(readFileSync(join(c.at, ".team/config.json"), "utf8")), engine: { use: "t3" } }); c.put(join(c.bin, "t3"), '#!/bin/sh\n[ "$1" = project ] && { echo "T3 is not running" >&2; exit 1; }\nexit 0\n', 0o755);
  const s = await c.act({ do: "start", repo: c.at }); assert.equal(s.no, "t3"); assert.match(s.said, /T3 is not running/); assert.deepEqual(await c.pids(), []);
});
test("inside an agent's session it only looks", async (t) => {
  const c = computer(t); c.repo(); c.recorded(); await c.act({ do: "setup", folder: c.at }); const file = readFileSync(join(c.at, ".team/config.json"), "utf8");
  for (const env of [{ CLAUDECODE: "1" }, { TEAM_KEY: "k" }]) for (const q of [{ do: "setup", folder: c.at }, { do: "start", repo: c.at }, { do: "stop", repo: c.at }, { do: "limit", repo: c.at, name: "max_working", value: 9 }, { do: "prs", repo: c.at, on: true }, { do: "model", repo: c.at, role: "engineer", model: "x" }, { do: "may", repo: c.at, models: [] }, { do: "connect" }, { do: "disconnect" }]) assert.equal((await c.act(q, env)).no, "session", q.do);
  assert.equal(readFileSync(join(c.at, ".team/config.json"), "utf8"), file); assert.deepEqual(await c.pids(), []); assert.equal((await c.act({ do: "look", folder: c.at }, { CLAUDECODE: "1" })).ok, true);
});
test("limits, models and pull requests are changed where the team reads them, and show with who chose what", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }); await c.act({ do: "start", repo: c.at });
  const set = async () => (await c.shown({ ask: "team", place, repo: c.at })).team.set, ok = async (q: object) => assert.equal((await c.act({ repo: c.at, ...q })).ok, true, JSON.stringify(q));
  let s = await set(); assert.deepEqual([s.limits.max_working, s.limits.max_agents, s.prs, s.models.may, s.problem], [20, 60, false, null, null]); assert.deepEqual(s.models.all.map((m: any) => m.name), ["big-2", "small-2"]); assert.deepEqual(s.models.roles[0], { role: "coordinator", by: null, on: null, else: null });
  await ok({ do: "limit", name: "max_working", value: 25 }); await ok({ do: "prs", on: true }); await ok({ do: "model", role: "engineer", model: "big", effort: "low" }); await ok({ do: "may", models: ["small"] });
  s = await set(); assert.deepEqual([s.limits.max_working, s.limits.max_agents, s.prs, s.models.may], [25, 75, true, ["small-2"]]); assert.deepEqual(s.models.roles.find((r: any) => r.role === "engineer"), { role: "engineer", by: "you", on: { model: "big-2", effort: "low" }, else: null });
  for (const q of [{ do: "limit", name: "max_working", value: 0 }, { do: "limit", name: "nothing", value: 3 }, { do: "model", role: "engineer", model: "huge" }, { do: "may", models: ["huge"] }]) assert.equal((await c.act({ repo: c.at, ...q })).no, "refused", JSON.stringify(q));
  await ok({ do: "model", role: "engineer" }); await ok({ do: "may", models: null }); await ok({ do: "prs", on: false }); s = await set(); assert.deepEqual([s.prs, s.models.may, s.models.roles.find((r: any) => r.role === "engineer").by], [false, null, null]);
  c.put(join(c.at, ".team/config.json"), "{ oops"); assert.match((await set()).problem, /JSON/);
  assert.equal((await c.shown({ ask: "team", place, repo: join(c.home, "code/other") })).team.set, null); // another repo's settings are none of this team's
});
test("whether pull requests can work is said without showing what GitHub's command knows", async (t) => {
  const c = computer(t); c.repo(); c.recorded(); await c.act({ do: "setup", folder: c.at }); const is = async () => { const { ok: _, ...r } = await c.act({ do: "github", repo: c.at }); return r; };
  assert.deepEqual(await is(), { remote: false, gh: "missing" }); c.put(join(c.bin, "gh"), '#!/bin/sh\n[ "$1" = auth ] && exit 1\nexit 0\n', 0o755); c.git(c.at, "remote", "add", "origin", "https://example.com/x.git"); assert.deepEqual(await is(), { remote: true, gh: "signed-out" });
  c.put(join(c.bin, "gh"), "#!/bin/sh\necho 'SECRET: no name'\n", 0o755); assert.deepEqual(await is(), { remote: true, gh: "ready", account: null });
});
test("the account that pull requests would come from is the active one, for the place this repo is at, and is asked for each time", async (t) => {
  const c = computer(t), is = async (): Promise<[string, string | null]> => { const r = await c.act({ do: "github", repo: c.at }); return [r.gh, r.account]; }; c.repo(); c.recorded(); await c.act({ do: "setup", folder: c.at });
  // Two accounts, as `gh auth switch` leaves them, and another one at a company's own address.
  c.put(join(c.bin, "gh"), `#!/bin/sh\nhost=github.com; for a in "$@"; do [ "$last" = --hostname ] && host=$a; last=$a; done\n[ "$1" = --version ] && exit 0\n[ -f "${c.home}/$host" ] || exit 1\n[ "$1 $2" = "auth token" ] && echo SECRET && exit 0\n[ "$1 $2" = "api user" ] && cat "${c.home}/$host"\n`, 0o755);
  c.put(join(c.bin, "ssh"), '#!/bin/sh\n[ "$1" = -G ] && echo "user git" && echo "hostname git.example.com"\n', 0o755);
  c.put(join(c.home, "github.com"), "first-one\n"); c.git(c.at, "remote", "add", "origin", "https://github.com/a/b.git"); assert.deepEqual(await is(), ["ready", "first-one"]);
  c.put(join(c.home, "github.com"), "second-one\n"); assert.deepEqual(await is(), ["ready", "second-one"]);
  c.git(c.at, "remote", "set-url", "origin", "https://git.example.com:8443/a/b.git"); assert.deepEqual(await is(), ["signed-out", undefined]); c.put(join(c.home, "git.example.com"), "at-work\n"); assert.deepEqual(await is(), ["ready", "at-work"]);
  c.git(c.at, "remote", "set-url", "origin", "git@work-alias:a/b.git"); assert.deepEqual(await is(), ["ready", "at-work"]);
  c.put(join(c.home, "git.example.com"), "<b>not a name</b>\n"); assert.deepEqual(await is(), ["ready", null]);
  assert.throws(() => execFileSync("grep", ["-rlE", "first-one|second-one|at-work", c.at, c.env.AGENT_TEAM_HOME!]), { status: 1 }, "it's written down nowhere");
});
/** The command itself, as a person or in an agent's session. */
const team = (c: ReturnType<typeof computer>, more: NodeJS.ProcessEnv, ...a: string[]) => { try { return execFileSync(join(import.meta.dirname, "../bin/team"), a, { cwd: c.at, env: { ...c.env, TEAM_NODE: process.execPath, ...more }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `no: ${(e as { stderr: string }).stderr}`; } };
const head = (c: ReturnType<typeof computer>, branch = "HEAD") => c.git(c.at, "rev-parse", branch).trim();
test("On a Mac: no agent starts a team that its person stopped, also not on a branch without the rules", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); c.git(c.at, "branch", "before"); await c.act({ do: "setup", folder: c.at }); await c.act({ do: "start", repo: c.at }); assert.equal((await c.pids()).length, 1); await c.act({ do: "stop", repo: c.at });
  c.git(c.at, "checkout", "-q", "before"); const was = head(c);
  for (const env of [{ CLAUDECODE: "1" }, { TEAM_KEY: "k" }]) for (const a of [[], ["--check", "true"]]) { assert.match(team(c, env, "up", ...a), /^no: [\s\S]*person/); assert.deepEqual([await c.pids(), head(c), c.git(c.at, "status", "--porcelain")], [[], was, ""]); }
  assert.match(team(c, {}, "up"), /running/); assert.equal((await c.pids()).length, 1, "its person can");
});
test("an agent that tries another copy of this program leaves the hooks of the person's teams with the one they call", { timeout: LONG }, async (t) => {
  const c = computer(t), hooks = join(c.home, "state/bin/team"), own = realpathSync(join(import.meta.dirname, "../bin/team")), other = join(c.home, "it's installed/bin/team"), now = () => readFileSync(hooks, "utf8");
  const calls = (program: string, more = "") => { c.put(hooks, `#!/bin/sh\n${more}TEAM_NODE='/a/node' exec '${program.replaceAll("'", `'\\''`)}' "$@"\n`, 0o755); return now(); }, mine = () => now().endsWith(`exec '${own}' "$@"\n`) && !now().includes("/a/node");
  c.put(other, "#!/bin/sh\n", 0o755); c.recorded();
  for (const env of [{ CLAUDECODE: "1" }, { T3CODE_THREAD_ID: "thread" }, { TEAM_KEY: "k" }]) for (const more of ["", "AGENT_TEAM_HOME='/a/state' "]) {
    const was = calls(other, more), said = team(c, env, "setup"); assert.equal(now(), was, JSON.stringify(env)); assert.ok(said.includes(join(c.home, "it's installed")), said);
  }
  const was = calls(other); assert.match(team(c, { CLAUDECODE: "1" }, "up"), /running/); assert.equal(now(), was, "also when it starts a first team"); assert.equal((await c.pids()).length, 1); await c.act({ do: "stop", repo: c.at });
  // An agent where the program is installed sets it right as before, and so does one that finds the other program gone or no command at all.
  calls(own); assert.doesNotMatch(team(c, { CLAUDECODE: "1" }, "setup"), /hooks/); assert.ok(mine());
  calls(join(c.home, "gone/bin/team")); team(c, { CLAUDECODE: "1" }, "setup"); assert.ok(mine());
  rmSync(hooks); team(c, { CLAUDECODE: "1" }, "setup"); assert.ok(mine());
  // The person moves it: in their own terminal, or with a tap in the app.
  calls(other); assert.doesNotMatch(team(c, {}, "setup"), /hooks/); assert.ok(mine());
  for (const env of [{}, { T3CODE_THREAD_ID: "thread" }]) { calls(other); assert.equal((await c.act({ do: "start", repo: c.at }, env)).ok, true); assert.ok(mine()); await c.act({ do: "stop", repo: c.at }); }
});
test("`team up` changes nothing while the team runs, whatever branch is checked out", { timeout: LONG }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); c.git(c.at, "branch", "before"); await c.act({ do: "setup", folder: c.at }); await c.act({ do: "start", repo: c.at }); const pids = await c.pids();
  c.git(c.at, "checkout", "-q", "before"); const was = head(c); assert.equal(team(c, {}, "up"), "already running\n"); assert.match(team(c, {}, "up", "--check", "true"), /already running[\s\S]*team down/);
  assert.deepEqual([head(c), c.git(c.at, "status", "--porcelain"), await c.pids()], [was, "", pids]);
});
/** A team whose program crashed, with a program that says nothing at its old port. `lsof` says for each call of the system's own command, one after the other, what comes of it: it hangs, breaks, finds none, or is the real one. The last of at most two goes on. */
async function crashed(t: TestContext) {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place), run = async () => (await c.shown({ ask: "where", place })).run, start = () => c.act({ do: "start", repo: c.at }); await start(); const [pid] = await c.pids();
  const mute = createServer((c) => { c.on("error", () => {}); }); await new Promise<void>((ok) => mute.listen(0, "127.0.0.1", ok)); const its = (mute.address() as { port: number }).port; silent(its); t.after(() => { mute.close(); silent(its, false); }); const port = join(dir, "port"), real = readFileSync(port, "utf8"), taken = () => writeFileSync(port, String((mute.address() as { port: number }).port));
  const next = join(c.home, "lsof-next"), lsof = (...how: ("hangs" | "breaks" | "none" | "real")[]) => writeFileSync(next, how.join("\n") + "\n");
  c.put(join(c.bin, "lsof"), `#!/bin/sh\n{ read -r how; read -r then; } < "${next}"; [ -n "$then" ] && echo "$then" > "${next}"\ncase "$how" in hangs) exec sleep 60;; breaks) kill -9 $$;; none) exit 1;; esac\nexec "$(PATH=/usr/sbin:/usr/bin:/bin command -v lsof)" "$@"\n`, 0o755);
  const crash = async () => { writeFileSync(port, real); process.kill(Number(pid), "SIGKILL"); await until("it is gone", async () => (await c.pids()).length === 0); taken(); };
  return { ...c, dir, place, run, start, taken, lsof, crash };
}
test("a team that crashed starts again, also when a program that says nothing has its old port", { timeout: LONG }, async (t) => {
  const c = await crashed(t);
  // While it still runs, a program that doesn't answer is a busy one, whatever the system says.
  c.lsof("breaks"); c.taken(); assert.equal(await c.run(), "quiet"); assert.deepEqual(await c.start(), { ok: true, already: true });
  await c.crash(); c.lsof("none"); await until("it is seen as crashed", async () => (await c.run()) === "crashed");
  // On a busy computer the system doesn't say in time whose port that is. A start asks for longer, and doesn't take that for a team that runs.
  c.lsof("hangs", "none"); assert.deepEqual(await c.start(), { ok: true, already: false }); assert.equal(await c.run(), "up"); assert.equal((await c.pids()).length, 1);
});
test("a team from before the lock that crashed starts again too", { timeout: LONG }, async (t) => {
  const c = await crashed(t); await c.crash(); rmSync(join(c.dir, "running.db")); c.lsof("none"); await until("it is seen as crashed", async () => (await c.run()) === "crashed"); assert.deepEqual(await c.start(), { ok: true, already: false }); assert.equal((await c.pids()).length, 1);
});
test("when nobody can tell whether a team runs, a start says so and starts nothing, and the next one can", { timeout: LONG }, async (t) => {
  const c = await crashed(t); await c.crash(); c.lsof("hangs", "breaks");
  assert.equal((await c.start()).no, "unsure"); assert.deepEqual(await c.pids(), []); assert.equal((await c.act({ do: "stop", repo: c.at })).no, "unsure"); assert.equal(await c.run(), "quiet");
  assert.match(team(c, {}, "up"), /^no: .*does not answer, so it may still be running/); assert.deepEqual(await c.pids(), []);
  c.lsof("none"); assert.deepEqual(await c.act({ do: "stop", repo: c.at }), { ok: true, already: true }); assert.equal(team(c, {}, "up").split("\n")[0], "running"); assert.equal((await c.pids()).length, 1);
});
test("GitHub's command is asked only about a place that it is signed in to, and a key in the environment goes to no other", async (t) => {
  const c = computer(t); c.repo(); c.recorded(); await c.act({ do: "setup", folder: c.at }); c.git(c.at, "remote", "add", "origin", "https://ghe.example.com/a/b.git"); const calls = join(c.home, "gh-calls");
  // As GitHub's own: a key in the environment counts as a sign-in for every place, and another one for those of ghe.com.
  c.put(join(c.bin, "gh"), `#!/bin/sh
case "$1 $2" in "auth token") case "$4" in *.ghe.com) [ -n "$GH_TOKEN" ] && exit 0;; *) [ -n "$GH_ENTERPRISE_TOKEN$GITHUB_ENTERPRISE_TOKEN" ] && exit 0;; esac; [ -f "${c.home}/signed-in" ] && exit 0; exit 1;; "api user") echo "$4 key:$GH_ENTERPRISE_TOKEN$GITHUB_ENTERPRISE_TOKEN" >> "${calls}"; echo made-up-name;; esac
`, 0o755);
  const is = async (more: NodeJS.ProcessEnv) => { const { ok: _, ...r } = await c.act({ do: "github", repo: c.at }, more); return r; }, asked = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
  for (const name of ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]) { assert.deepEqual(await is({ [name]: "SECRET" }), { remote: true, gh: "signed-out" }); assert.equal(asked(), ""); }
  c.git(c.at, "remote", "set-url", "origin", "https://any.ghe.com/a/b.git"); assert.equal((await is({ GH_TOKEN: "SECRET" })).gh, "signed-out"); c.git(c.at, "remote", "set-url", "origin", "https://ghe.example.com/a/b.git");
  // The person named that place themself. That's what the key is for.
  assert.deepEqual(await is({ GH_ENTERPRISE_TOKEN: "SECRET", GH_HOST: "ghe.example.com" }), { remote: true, gh: "ready", account: "made-up-name" }); assert.equal(asked(), "ghe.example.com key:SECRET\n"); rmSync(calls);
  c.put(join(c.home, "signed-in"), ""); assert.deepEqual(await is({}), { remote: true, gh: "ready", account: "made-up-name" }); assert.equal(asked(), "ghe.example.com key:\n"); rmSync(calls);
  // A pull request would come from the key's account, and asking whose that is would show the key.
  for (const name of ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]) assert.deepEqual(await is({ [name]: "SECRET", GH_HOST: "other.example.com" }), { remote: true, gh: "ready", account: null, key: { name, host: "ghe.example.com" } }); assert.equal(asked(), "");
  // The address is the repo's own text, and the page puts it into something to type.
  c.git(c.at, "remote", "set-url", "origin", "ssh://git@$(x)/a/b.git"); assert.equal((await is({ GH_ENTERPRISE_TOKEN: "SECRET" })).key.host, null); assert.equal(asked(), "");
});
});
