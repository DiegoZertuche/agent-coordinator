import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GIT, program, SHORT_PATH } from "./program.ts";

/** What setting up a team does to someone's folder, when that folder is odd or something breaks off. */
const SETTINGS = ".claude/settings.json", CONFIG = ".team/config.json", TEAM = [SETTINGS, CONFIG];
function computer(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-careful-"))), bin = join(home, "bin"), at = join(home, "code/course"); mkdirSync(at, { recursive: true });
  const put = (f: string, body: string | object, mode = 0o644) => { mkdirSync(dirname(f), { recursive: true }); if (dirname(f) === bin) return program(f, String(body)); writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body), { mode }); return f; };
  put(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n[protocol \"file\"]\nallow=always\n");
  for (const name of ["openboard", "t3"]) put(join(bin, name), "#!/bin/sh\n", 0o755);
  const { TEAM_KEY: _k, TEAM_DIR: _d, CLAUDECODE: _c, TEAM_AS_PERSON: _p, ...rest } = process.env;
  const env: NodeJS.ProcessEnv = { ...rest, HOME: home, AGENT_TEAM_HOME: join(home, "state"), AGENT_TEAM_T3_HOME: join(home, "t3-data"), PATH: `${bin}:${SHORT_PATH}` };
  const act = (q: object, more: NodeJS.ProcessEnv = {}) => new Promise<any>((ok) => { const c = execFile(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/act.ts")], { env: { ...env, ...more } }, (e, o) => ok(o ? JSON.parse(o) : { died: e?.signal })); c.stdin!.end(JSON.stringify(q)); });
  const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const repo = (dir = at, files: Record<string, string | object> = {}) => { mkdirSync(dir, { recursive: true }); git(dir, "init", "-q"); put(join(dir, "a.txt"), "1"); for (const [f, b] of Object.entries(files)) put(join(dir, f), b); git(dir, "add", "."); git(dir, "commit", "-qm", "mine"); return dir; };
  /** A git that does something else around one of its commands, once. */
  const trick = (cmd: string, before: string, after = "") => put(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "${cmd}" ] && [ -f "${home}/trick" ] && { rm "${home}/trick"; ${before || ":"}; '${GIT}' "$@" || exit 1; ${after || ":"}; exit 0; }; done\nexec '${GIT}' "$@"\n`, 0o755) && put(join(home, "trick"), "");
  const look = (folder = at) => act({ do: "look", folder }), setup = (folder = at, more: object = {}) => act({ do: "setup", folder, ...more });
  /** Everything that git and the folder hold, to see that nothing changed. */
  const all = (dir = at) => execFileSync("sh", ["-c", 'cd "$0"; find . -type f -not -name index | sort | xargs shasum; find . -type l; git ls-files -s 2>/dev/null || true', dir], { env, encoding: "utf8" });
  /** It's refused with that word, by the look and by the set-up, and nothing changes. */
  const refused = async (why: string, folder = at, whole = folder) => { const was = all(whole), l = await look(folder), s = await setup(folder); assert.deepEqual([l.no?.why, s.no, s.why?.why], [why, "in-the-way", why], JSON.stringify([l, s])); assert.equal(all(whole), was); return s.why.what as string[] | undefined; };
  /** It's set up, in one commit with the team's two files. */
  const done = async (folder = at, commits = 1) => { const r = await setup(folder); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(git(folder, "show", "--format=", "--name-only", "HEAD").trim().split("\n"), TEAM); assert.equal(git(folder, "rev-list", "--count", "HEAD").trim(), String(commits)); assert.equal(git(folder, "status", "--porcelain", "--", ...TEAM), ""); };
  /** The set-up as `team up` does it. What it says when it can't. */
  const direct = (folder: string, wish: object = {}, more: NodeJS.ProcessEnv = {}) => new Promise<string>((ok) => execFile(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { setup } from ${JSON.stringify(join(import.meta.dirname, "../src/setup.ts"))}; setup(process.argv[1], JSON.parse(process.argv[2])).then(() => console.log("done"), (e) => console.log(e.message));`, folder, JSON.stringify(wish)], { env: { ...env, ...more } }, (_e, o) => ok(o)));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { direct, home, bin, at, put, env, act, git, repo, trick, look, setup, refused, done, all };
}

describe("making a team in someone's folder", { concurrency: 4 }, () => {
test("wherever a set-up is killed, the next one takes over what it left, and nothing is there twice", { timeout: 240_000 }, async (t) => {
  // Kills the program right before the n-th thing that changes something, or in the middle if that is a file, for every n there is.
  const c = computer(t), die = c.put(join(c.home, "die.mjs"), `import fs from "node:fs"; import child from "node:child_process"; import { syncBuiltinESMExports } from "node:module"; let n = Number(process.env.DIE_AT);
const wrap = (o, name, counts = () => true) => { const was = o[name]; o[name] = (...a) => { if (counts(...a) && n-- === 0) { if (name === "writeFileSync") was(a[0], a[1].slice(0, a[1].length / 2)); process.kill(process.pid, "SIGKILL"); } return was(...a); }; };
for (const name of ["mkdirSync", "writeFileSync", "renameSync"]) wrap(fs, name); wrap(child, "execFileSync", (bin, a) => bin === "git" && ["init", "add", "commit"].some((w) => a.includes(w))); syncBuiltinESMExports();`);
  await Promise.all(["new", "existing"].map(async (kind) => {
    /** Whether there was still an n-th one. */
    const killed = async (n: number) => {
      const at = join(c.home, "code", `${kind}-${n}`); kind === "new" ? mkdirSync(at) : c.repo(at, { [SETTINGS]: { model: "opus" } });
      const first = await c.act({ do: "setup", folder: at }, { NODE_OPTIONS: `--import=${die}`, DIE_AT: String(n) }); if (first.ok) return false;
      assert.deepEqual(first, { died: "SIGKILL" }); const { no, open } = await c.look(at); assert.deepEqual([no, open], [null, 0], `${kind}, killed before step ${n}`); await c.done(at, kind === "new" ? 1 : 2);
      assert.deepEqual(readdirSync(join(at, ".git")).filter((f) => f.endsWith(".lock")), []); return true;
    };
    let steps = 0; for (let more = true; more; ) { const all = await Promise.all([0, 1, 2, 3].map((i) => killed(steps + i))); steps += all.filter(Boolean).length; more = all.every(Boolean); }
    assert.ok(steps >= 7, `${steps} steps`);
  }));
});
test("a git that fails or is killed in the middle leaves nothing that blames the person", async (t) => {
  const c = computer(t); let n = 0;
  for (const cmd of ["add", "commit"]) for (const how of ["exit 1", "kill -9 $$"]) { const at = c.repo(join(c.home, `code/r${n++}`)); c.trick(cmd, how); assert.equal((await c.setup(at)).no, "failed"); assert.equal((await c.look(at)).no, null, `${cmd}: ${how}`); await c.done(at, 2); }
  // The commit is there, but nobody heard of it.
  const at = c.repo(join(c.home, "code/late")); c.trick("commit", "", "kill -9 $PPID"); assert.deepEqual(await c.setup(at), { died: "SIGKILL" }); await c.done(at, 2);
});
test("a lock that git left, or still holds, is named as one", async (t) => {
  const c = computer(t); c.repo(); const lock = c.put(join(c.at, ".git/index.lock"), ""); assert.deepEqual(await c.refused("lock"), [lock]); rmSync(lock); await c.done(c.at, 2);
});
test("the person's own work in the team's two files is neither committed nor lost", async (t) => {
  const c = computer(t); let n = 0; const fresh = (files: Record<string, string | object> = {}) => c.repo(join(c.home, `code/r${n++}`), files), named = async (at: string, f: string) => assert.deepEqual(await c.refused("changed", at), [f]);
  let at = fresh(); c.put(join(at, CONFIG), { check: "echo private" }); await named(at, CONFIG);
  at = fresh({ [CONFIG]: { check: "" } }); c.put(join(at, CONFIG), { check: "mine" }); await named(at, CONFIG); c.git(at, "add", "."); await named(at, CONFIG); c.put(join(at, CONFIG), { check: "" }); await named(at, CONFIG);
  at = fresh({ [SETTINGS]: { a: 1 } }); c.put(join(at, SETTINGS), { a: 2 }); c.git(at, "add", "."); c.put(join(at, SETTINGS), { a: 1 }); await named(at, SETTINGS); assert.match(c.git(at, "show", `:${SETTINGS}`), /"a":2/);
  at = fresh({ [SETTINGS]: { a: 1 } }); c.git(at, "rm", "-q", "--cached", SETTINGS); await named(at, SETTINGS);
  at = fresh({ [SETTINGS]: { a: 1 } }); rmSync(join(at, SETTINGS)); await named(at, SETTINGS);
  for (const flag of ["--skip-worktree", "--assume-unchanged"]) { at = fresh({ [SETTINGS]: { a: 1 } }); c.git(at, "update-index", flag, SETTINGS); assert.deepEqual(await c.refused("unseen", at), [SETTINGS]); c.put(join(at, SETTINGS), { a: "only here" }); assert.deepEqual(await c.refused("unseen", at), [SETTINGS]); c.git(at, "update-index", flag.replace("--", "--no-"), SETTINGS); await named(at, SETTINGS); }
  at = join(c.home, "code/plain"); c.put(join(at, CONFIG), { check: "mine" }); assert.deepEqual(await c.refused("there", at), [CONFIG], "without git nothing in it is \"not committed\""); assert.equal(existsSync(join(at, ".git")), false);
  // Nor by the command itself, which takes a settings file that the person wrote, but never drops one that's staged.
  at = fresh({ [CONFIG]: { check: "" } }); c.put(join(at, CONFIG), { check: "staged" }); c.git(at, "add", "."); c.put(join(at, CONFIG), { check: "later" }); assert.match(await c.direct(at), /config\.json[\s\S]*staged/); assert.match(c.git(at, "show", `:${CONFIG}`), /staged/);
});
test("a settings file with nothing in it is no work of the person's", async (t) => {
  const c = computer(t), plain = join(c.home, "code/plain"); for (const f of TEAM) c.put(join(plain, f), "{}\n"); assert.equal((await c.look(plain)).no, null); await c.done(plain); assert.match(c.git(plain, "show", `HEAD:${CONFIG}`), /openboard/, "what's in it is what a new one has");
  c.repo(); for (const f of TEAM) c.put(join(c.at, f), "{}"); c.git(c.at, "add", "."); await c.done(c.at, 2);
  // A try that broke off between the two halves of that.
  const at = c.repo(join(c.home, "code/half")); for (const f of TEAM) c.put(join(at, f), "{}"); c.git(at, "add", "."); c.trick("add", "kill -9 $PPID; exit 1"); assert.deepEqual(await c.setup(at), { died: "SIGKILL" }); await c.done(at, 2);
  // Emptied by the person, it is one of their changes.
  const mine = c.repo(join(c.home, "code/mine"), { [SETTINGS]: { model: "x" } }); c.put(join(mine, SETTINGS), "{}"); assert.deepEqual(await c.refused("changed", mine), [SETTINGS]);
});
test("a file that git ignores is named as that, also when it's there already", async (t) => {
  const c = computer(t); c.repo(c.at, { ".gitignore": ".claude/\n" }); c.put(join(c.at, SETTINGS), { model: "x" }); assert.deepEqual(await c.refused("ignored"), [SETTINGS]);
});
test("files that git keeps with other line ends than the folder has are not changed ones", async (t) => {
  const c = computer(t), body = '{\n  "model": "x"\n}\n', at = c.repo(c.at, { [SETTINGS]: body, ".gitattributes": "*.json text eol=crlf\n" }); rmSync(join(at, SETTINGS)); c.git(at, "checkout", "--", SETTINGS);
  assert.equal(readFileSync(join(at, SETTINGS), "utf8"), body.replaceAll("\n", "\r\n")); assert.equal(c.git(at, "show", `HEAD:${SETTINGS}`), body); assert.equal((await c.look(at)).no, null); await c.done(at, 2); assert.match(c.git(at, "show", `HEAD:${SETTINGS}`), /"model": "x"/);
});
test("a file keeps who may read and run it", async (t) => {
  const c = computer(t); c.repo(c.at, { [SETTINGS]: { model: "x" } }); chmodSync(join(c.at, SETTINGS), 0o600); await c.done(c.at, 2); assert.equal(lstatSync(join(c.at, SETTINGS)).mode & 0o777, 0o600);
});
test("a bare repo is no folder for a team, wherever it is", async (t) => {
  const c = computer(t), bare = join(c.home, "code/x.git"); c.git(c.home, "init", "-q", "--bare", bare); await c.refused("bare", bare); await c.refused("bare", join(bare, "refs"), bare);
  assert.equal((await c.look(join(bare, "new"))).inside, bare); assert.deepEqual(await c.refused("repos", join(c.home, "code")), ["x.git"]);
  assert.match(await c.direct(bare), /bare/); assert.equal(existsSync(join(bare, ".git")), false);
  const inner = join(c.repo(), "vendor/y.git"); c.git(c.at, "init", "-q", "--bare", inner); await c.refused("bare", inner, c.at);
  // A place to work of a bare repo, inside another repo that has nothing to do with it.
  c.git(c.at, "push", "-q", bare, "main"); const outer = c.repo(join(c.home, "outer")); c.git(outer, "clone", "-q", "--bare", bare, join(outer, "z.git")); c.git(join(outer, "z.git"), "worktree", "add", "-q", join(outer, "w")); await c.refused("apart", join(outer, "w"), outer);
});
test("a submodule, and a repo whose history is somewhere else, are refused by name", async (t) => {
  const c = computer(t), sub = c.repo(join(c.home, "sub")); c.repo(); c.git(c.at, "submodule", "add", "-q", sub, "part"); c.git(c.at, "commit", "-qm", "with a part"); assert.deepEqual(await c.refused("submodule", join(c.at, "part"), c.at), [c.at]); assert.equal((await c.look()).no, null, "the repo around it is fine");
  const far = join(c.home, "far"); mkdirSync(far); mkdirSync(join(c.home, "elsewhere")); c.git(far, "init", "-q", "--separate-git-dir", join(c.home, "elsewhere/history")); await c.refused("apart", far);
});
test("a repo of its own inside another one is fine, also after the outer one took note of it", async (t) => {
  const c = computer(t), inner = c.repo(join(c.repo(), "part")); c.git(c.at, "add", "."); assert.match(c.git(c.at, "ls-files", "-s", "part"), /^160000/); const was = [c.git(c.at, "ls-files", "-s"), c.git(c.at, "rev-parse", "HEAD")];
  const l = await c.look(inner); assert.deepEqual([l.no, l.repo, l.branch], [null, inner, "main"]); await c.done(inner, 2); assert.deepEqual([c.git(c.at, "ls-files", "-s"), c.git(c.at, "rev-parse", "HEAD")], was);
  // The same with its name in the outer one's list: there, `git submodule update` would take the branch away from the team.
  const listed = c.repo(join(c.home, "listed")), sub = c.repo(join(listed, "a part")); c.git(listed, "submodule", "--quiet", "add", sub, "a part"); assert.ok(lstatSync(join(sub, ".git")).isDirectory()); assert.deepEqual(await c.refused("submodule", sub, listed), [listed]);
});
test("nothing is written through a link", async (t) => {
  const c = computer(t), mine = c.put(join(c.home, ".claude/settings.json"), {}), out = join(c.home, "out"); mkdirSync(out); let n = 0;
  const links = [[".claude", join(c.home, ".claude")], [".claude", out], [".team", out], [SETTINGS, mine], [CONFIG, join(out, "none.json")]] as const;
  await Promise.all(links.flatMap(([link, to]) => [false, true].map(async (kept) => {
    const at = c.repo(join(c.home, `code/r${n++}`)); mkdirSync(dirname(join(at, link)), { recursive: true }); symlinkSync(to, join(at, link)); if (kept) { c.git(at, "add", "."); c.git(at, "commit", "-qm", "a link"); }
    assert.deepEqual(await c.refused("link", at), [link]); assert.ok(lstatSync(join(at, link)).isSymbolicLink());
  })));
  const at = join(c.home, "code/plain"); mkdirSync(at); symlinkSync(join(c.home, ".claude"), join(at, ".claude")); await c.refused("link", at); assert.equal(existsSync(join(at, ".git")), false);
  assert.match(await c.direct(at), /link/); assert.deepEqual([readFileSync(mine, "utf8"), readdirSync(out), existsSync(join(at, ".git"))], ["{}", [], false]);
});
test("the commit goes where it was said to go, or nowhere", async (t) => {
  const c = computer(t); c.repo(); c.git(c.at, "branch", "other"); const set = (more: object, folder = c.at) => c.setup(folder, more), why = async (r: Promise<any>) => { const { no, why } = await r; return [no, why?.why, why?.what]; };
  assert.deepEqual(await why(set({ repo: c.at, branch: "other" })), ["in-the-way", "branch", ["other", "main"]]); assert.deepEqual(await why(set({ repo: join(c.home, "code"), branch: "main" })), ["in-the-way", "moved", undefined]); assert.deepEqual(await why(set({ repo: c.at, branch: null })), ["in-the-way", "moved", undefined], "there was no git here"); assert.equal(c.git(c.at, "status", "--porcelain"), "", "nothing was written either");
  // The person switches in the very moment.
  c.trick("add", "", `'${GIT}' -C "${c.at}" symbolic-ref HEAD refs/heads/other`); assert.deepEqual(await why(set({ repo: c.at, branch: "main" })), ["in-the-way", "branch", ["main", "other", ...TEAM]], "and that they are there"); for (const b of ["main", "other"]) assert.equal(c.git(c.at, "rev-list", "--count", b).trim(), "1");
  c.git(c.at, "symbolic-ref", "HEAD", "refs/heads/main"); assert.equal((await set({ repo: c.at, branch: "main" })).ok, true); assert.deepEqual(["main", "other"].map((b) => c.git(c.at, "rev-list", "--count", b).trim()), ["2", "1"]);
  assert.equal((await set({ repo: c.at, branch: "other" })).ok, true, "there is nothing left to commit"); const d = join(c.home, "code/new"); mkdirSync(d); assert.equal((await set({ repo: d, branch: null }, d)).ok, true);
});
test("when a try broke off and the person switched since, it's said that the team's files are there", async (t) => {
  const c = computer(t); c.repo(); c.git(c.at, "branch", "other"); c.trick("commit", "exit 1"); const set = async () => { const { no, why } = await c.setup(c.at, { repo: c.at, branch: "main" }); return [no, why?.why, why?.what]; };
  assert.equal((await set())[0], "failed"); c.git(c.at, "checkout", "-q", "other"); assert.deepEqual(await set(), ["in-the-way", "branch", ["main", "other", ...TEAM]]); assert.equal(c.git(c.at, "rev-list", "--count", "other").trim(), "1");
  c.git(c.at, "rm", "-q", "--cached", CONFIG); assert.deepEqual((await set())[2], ["main", "other", ...TEAM], "also one that isn't staged"); c.put(join(c.at, CONFIG), { check: "mine" }); assert.equal((await set())[1], "changed", "the person's own are not the team's");
  rmSync(join(c.at, CONFIG)); c.git(c.at, "checkout", "-q", "main"); assert.deepEqual(await set(), [undefined, undefined, undefined]); assert.equal(c.git(c.at, "rev-list", "--count", "main").trim(), "2");
});
test("names in the environment lead git to no other repo", async (t) => {
  const c = computer(t), other = c.repo(join(c.home, "code/other")), was = c.all(other); c.repo();
  const env = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, ".git/index"), GIT_COMMON_DIR: join(other, ".git"), GIT_OBJECT_DIRECTORY: join(other, ".git/objects"), GIT_NAMESPACE: "x", GIT_PREFIX: "sub/" };
  const r = await c.act({ do: "setup", folder: c.at }, env); assert.deepEqual([r.ok, r.repo], [true, c.at], JSON.stringify(r)); assert.equal(c.all(other), was); await c.done(c.at, 2);
  const d = join(c.home, "code/new"); mkdirSync(d); assert.equal((await c.act({ do: "setup", folder: d }, env)).repo, d); assert.equal(c.all(other), was); await c.done(d);
  // What git gets from a remote, too.
  const far = c.repo(join(c.home, "far"), { "far.txt": "far" }), e = join(c.home, "code/from-far"); mkdirSync(e); assert.equal(await c.direct(e, { remote: far }, env), "done\n"); assert.equal(c.all(other), was); assert.equal(readFileSync(join(e, "far.txt"), "utf8"), "far"); assert.equal(c.git(e, "rev-parse", "origin/main"), c.git(far, "rev-parse", "main"));
});
test("whatever git is in the middle of comes first", async (t) => {
  const c = computer(t); let n = 0;
  /** Two branches that changed the same line, and one that changed something else twice. */
  const two = () => { const at = c.repo(join(c.home, `code/r${n++}`)), save = (f: string, b: string, m: string) => { c.put(join(at, f), b); c.git(at, "add", "."); c.git(at, "commit", "-qm", m); }; c.git(at, "checkout", "-qb", "theirs"); save("b.txt", "1", "fine"); save("a.txt", "theirs", "clash"); save("c.txt", "1", "last"); c.git(at, "checkout", "-q", "main"); save("a.txt", "mine", "mine too"); return at; };
  const stops = (at: string, ...a: string[]) => { try { c.git(at, "-c", "core.editor=true", ...a); } catch { return at; } throw new Error(`it did not stop: ${a}`); };
  await Promise.all([["merge", "theirs"], ["cherry-pick", "theirs~1"], ["revert", "--no-edit", "HEAD~1"], ["rebase", "theirs"]].map((a) => c.refused("midway", stops(two(), ...a))));
  // Between two picks of a cherry-pick, nothing but its list of what comes is left.
  const at = stops(two(), "cherry-pick", "main..theirs"); c.put(join(at, "a.txt"), "both"); c.git(at, "add", "."); c.git(at, "commit", "-qm", "picked"); assert.equal(existsSync(join(at, ".git/CHERRY_PICK_HEAD")), false); await c.refused("midway", at);
  const squash = two(); c.git(squash, "merge", "-q", "--squash", "theirs~2"); await c.refused("midway", squash); assert.ok(existsSync(join(squash, ".git/SQUASH_MSG")));
  // Dropped again, only its message is left, and that's nothing to finish. Not even when a try of this program broke off after it.
  const drop = (at: string) => c.git(at, "restore", "--source=HEAD", "--staged", "--worktree", "."); drop(squash); c.put(join(squash, "new.txt"), "1"); assert.ok(existsSync(join(squash, ".git/SQUASH_MSG"))); assert.equal((await c.look(squash)).no, null); c.trick("commit", "exit 1"); assert.equal((await c.setup(squash)).no, "failed"); await c.done(squash, 3);
  const changed = two(); c.git(changed, "merge", "-q", "--squash", "theirs~2"); drop(changed); c.put(join(changed, "a.txt"), "changed"); await c.refused("midway", changed);
  const kept = two(); c.put(join(kept, "a.txt"), "kept"); c.git(kept, "stash"); c.put(join(kept, "a.txt"), "again"); c.git(kept, "commit", "-qam", "again"); stops(kept, "stash", "pop"); await c.refused("midway", kept);
  // git leaves no branch during these, so they are looked at on their own too.
  await Promise.all(["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge/x", "rebase-apply/x", "sequencer/todo"].map((f) => { const at = c.repo(join(c.home, `code/r${n++}`)); c.put(join(at, ".git", f), "x"); return c.refused("midway", at); }));
});
test("a repo that shows only a part of its files is refused by name", async (t) => {
  const c = computer(t); c.repo(c.at, { "b/b.txt": "b" }); c.git(c.at, "sparse-checkout", "set", "b"); await c.refused("sparse"); c.git(c.at, "sparse-checkout", "disable"); await c.done(c.at, 2);
});
test("none of the repo's own hooks run, also those for the index, and a look runs none either", async (t) => {
  const c = computer(t); c.repo(); for (const h of ["pre-commit", "commit-msg", "post-commit", "post-index-change", "reference-transaction", "prepare-commit-msg"]) { c.put(join(c.at, ".git/hooks", h), `#!/bin/sh\necho ${h} >> "${c.home}/ran"\n`, 0o755); chmodSync(join(c.at, ".git/hooks", h), 0o755); }
  c.put(join(c.at, "a.txt"), "1"); await c.look(); assert.equal((await c.setup()).ok, true); assert.equal(existsSync(join(c.home, "ran")) ? readFileSync(join(c.home, "ran"), "utf8") : "", "");
});
});
