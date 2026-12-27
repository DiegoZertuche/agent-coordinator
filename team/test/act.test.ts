import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const TEAM = [".claude/settings.json", ".team/config.json"];
/** A computer of its own, with stand-ins for the programs that a team needs, and the program that acts for the person. */
function computer(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-act-"))), bin = join(home, "bin"), at = join(home, "code/course"), state = join(home, "state"); mkdirSync(at, { recursive: true });
  const put = (f: string, body: string | object, mode = 0o644) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body), { mode }); return f; };
  put(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  for (const name of ["openboard", "t3"]) put(join(bin, name), `#!/bin/sh\necho "${name} $@" >> "${home}/calls"\n`, 0o755);
  const { TEAM_KEY: _k, TEAM_DIR: _d, CLAUDECODE: _c, TEAM_AS_PERSON: _p, AGENT_TEAM_HOME: _h, AGENT_TEAM_T3_HOME: _t, ...rest } = process.env;
  const env: NodeJS.ProcessEnv = { ...rest, HOME: home, AGENT_TEAM_HOME: state, AGENT_TEAM_T3_HOME: join(home, "t3-data"), PATH: `${bin}:/usr/bin:/bin` };
  const act = (q: object, more: NodeJS.ProcessEnv = {}) => new Promise<any>((ok, bad) => { const c = execFile(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/act.ts")], { env: { ...env, ...more } }, (e, o, r) => (e ? bad(new Error(r)) : ok(JSON.parse(o)))); c.stdin!.end(JSON.stringify(q)); });
  const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const repo = (dir = at) => { mkdirSync(dir, { recursive: true }); git(dir, "init", "-q"); put(join(dir, "a.txt"), "1"); git(dir, "add", "."); git(dir, "commit", "-qm", "mine"); return dir; };
  /** A board and agents that only record. */
  const recorded = (dir = at, more: object = {}) => {
    const fake = (kind: string, name: string) => ({ use: put(join(home, `${kind}.ts`), `import { ${name} } from ${JSON.stringify(join(import.meta.dirname, `../src/connectors/${kind}/fake.ts`))};\nexport default () => Object.assign(new ${name}(), { models: async () => [{ name: "big-2", label: "Big", aka: ["big"], efforts: ["low", "high"] }, { name: "small-2", label: "Small", aka: ["small"], efforts: [] }] });\n`) });
    put(join(dir, ".team/config.json"), { messages: fake("messages", "FakeMessages"), engine: fake("engine", "FakeEngine"), alerts: false, tick_ms: 50, ...more }); return dir;
  };
  /** What the program that only reads says about the team of a repo. */
  const shown = (q: object) => new Promise<any>((ok) => { const c = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/show.ts")], { env, stdio: ["pipe", "pipe", "inherit"] }); createInterface({ input: c.stdout }).on("line", (l) => { const a = JSON.parse(l); if (a.now) return; c.stdin.end(); ok(a); }); c.stdin.write(JSON.stringify({ id: 1, ...q }) + "\n"); });
  const pids = (dir = at) => new Promise<string[]>((ok) => execFile("pgrep", ["-f", `daemon.ts ${dir}$`], (_e, o) => ok(o.trim().split("\n").filter(Boolean))));
  t.after(async () => { for (const pid of await pids(home + ".*")) process.kill(Number(pid), "SIGKILL"); rmSync(home, { recursive: true, force: true }); });
  return { home, at, put, env, act, git, repo, recorded, shown, pids, bin, calls: () => (existsSync(join(home, "calls")) ? readFileSync(join(home, "calls"), "utf8") : "") };
}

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
  c.put(join(c.bin, "openboard"), "#!/bin/sh\n", 0o755); assert.equal((await set({ AGENT_TEAM_T3_HOME: "" })).no, "no-t3"); assert.equal(existsSync(join(c.at, ".git")), false);
});
test("a team is started, goes on by itself, and a second start changes nothing", { timeout: 60_000 }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at });
  assert.equal((await c.shown({ ask: "where", place })).problem, "gone"); assert.deepEqual(await c.act({ do: "start", repo: c.at }), { ok: true, already: false });
  assert.equal((await c.shown({ ask: "where", place })).run, "up"); const [pid] = await c.pids(); assert.deepEqual(await c.act({ do: "start", repo: c.at }), { ok: true, already: true }); assert.deepEqual(await c.pids(), [pid]);
  const seen = await c.act({ do: "look", folder: c.at }); assert.deepEqual([seen.run, seen.team], ["up", { goal: null, goal_id: 0, state: "none" }]);
});
test("what was meant for a team that was started over in the same folder does nothing", { timeout: 60_000 }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place), file = join(c.at, ".team/config.json"), was = readFileSync(file, "utf8");
  const all = (of: unknown) => [{ do: "start" }, { do: "stop" }, { do: "limit", name: "max_working", value: 9 }, { do: "prs", on: true }, { do: "may", models: null }, { do: "model", role: "engineer" }].map((q) => ({ ...q, repo: c.at, of }));
  assert.equal((await c.act({ do: "start", repo: c.at, of: "" })).ok, true, "one that never ran has no name yet"); const { team: { self } } = await c.shown({ ask: "team", place }), [pid] = await c.pids();
  for (const q of [...all("0123456789abcdef"), ...all(""), ...all(5)]) assert.equal((await c.act(q)).no, "over", q.do);
  assert.deepEqual([await c.pids(), readFileSync(file, "utf8")], [[pid], was]); assert.equal((await c.act({ do: "limit", repo: c.at, name: "max_working", value: 9, of: self })).ok, true); assert.ok(existsSync(dir));
});
test("a program from before it said which team it is is stopped without getting a key", { timeout: 60_000 }, async (t) => {
  const c = computer(t); c.repo(); c.recorded(); const { place } = await c.act({ do: "setup", folder: c.at }), dir = join(c.home, "state/projects", place); await c.act({ do: "start", repo: c.at }); await c.act({ do: "stop", repo: c.at });
  assert.deepEqual([await c.pids(), (await c.shown({ ask: "where", place })).run], [[], "stopped"], "one from now can be stopped like this too"); assert.equal((await c.act({ do: "stop", repo: c.at })).ok, true, "there is nothing to stop");
  // It keeps the team's own file open, answers as it always did, and writes down whatever it gets.
  const old = (name: string, db: string) => { const file = c.put(join(c.home, `${name}.ts`), `import { createServer } from "node:http"; import { DatabaseSync } from "node:sqlite"; import { appendFileSync, writeFileSync, rmSync } from "node:fs";
const db = globalThis.db = new DatabaseSync(${JSON.stringify(db)}); db.exec("create table if not exists x(a)"); process.on("SIGTERM", () => { rmSync(${JSON.stringify(join(dir, "port"))}, { force: true }); setTimeout(() => process.exit(0), 300); });
createServer((q, r) => { let s = ""; q.on("data", (d) => (s += d)).on("end", () => { appendFileSync(${JSON.stringify(join(c.home, "got"))}, s); r.writeHead(403).end('{"error":"not allowed"}'); }); }).listen(0, "127.0.0.1", function () { writeFileSync(${JSON.stringify(join(dir, "port"))}, String(this.address().port)); });`); const p = spawn(process.execPath, ["--no-warnings", file], { stdio: "ignore" }); t.after(() => p.kill("SIGKILL")); return p; };
  const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 400; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`never: ${what}`); }, isUp = () => until("it is up", async () => (await c.shown({ ask: "where", place })).run === "up");
  const mine = old("mine", join(dir, "team.db")); await isUp(); assert.equal((await c.act({ do: "stop", repo: c.at }, { CLAUDECODE: "1" })).no, "session"); assert.equal(mine.exitCode, null);
  assert.deepEqual(await c.act({ do: "stop", repo: c.at }), { ok: true, already: false }); assert.notEqual(mine.exitCode ?? (await new Promise((ok) => mine.once("exit", (code) => ok(code)))), null); assert.equal((await c.shown({ ask: "where", place })).run, "stopped");
  // Another program got the port that this team had.
  const other = old("other", join(c.home, "other.db")); await isUp(); const r = await c.act({ do: "stop", repo: c.at }); assert.deepEqual([r.no, other.exitCode], ["failed", null], JSON.stringify(r)); assert.equal(existsSync(join(c.home, "got")) ? readFileSync(join(c.home, "got"), "utf8") : "", "");
});
test("a start that cannot work says why", { timeout: 60_000 }, async (t) => {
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
test("limits, models and pull requests are changed where the team reads them, and show with who chose what", { timeout: 60_000 }, async (t) => {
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
