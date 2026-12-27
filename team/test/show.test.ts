import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Store } from "../src/core/store.ts";
import { git, project } from "../src/project.ts";
import { e1, lead, running } from "./helpers.ts";

const B = (title: string, f = {}) => ({ to: "engineer", title, body: "The words of it.", done: "it works", files: ["a.ts"], ...f });

/** A folder of teams, and the program that shows them. */
function shown(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-show-"))); process.env.AGENT_TEAM_HOME = home;
  const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/show.ts")], { env: { ...process.env, AGENT_TEAM_HOME: home }, stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise<number | null>((ok) => child.once("exit", ok)), open = new Map<number, (v: any) => void>(); let n = 0;
  createInterface({ input: child.stdout }).on("line", (l) => { const { id, ...rest } = JSON.parse(l); if (rest.now) return; open.get(id)!(rest); open.delete(id); });
  const ask = (q: object) => new Promise<any>((ok) => { open.set(++n, ok); child.stdin.write(JSON.stringify({ id: n, ...q }) + "\n"); });
  t.after(async () => { child.stdin.end(); await ended; rmSync(home, { recursive: true, force: true }); delete process.env.AGENT_TEAM_HOME; });
  /** Keeps what this store has as the team of a place. */
  const keep = (place: string, store: Store) => { const dir = join(home, "projects", place); mkdirSync(dir, { recursive: true }); store.run("vacuum into ?", join(dir, "team.db")); new Store(join(dir, "team.db")).close(); return dir; };
  return { home, child, ended, ask, team: (place: string) => ask({ ask: "team", place }), keep };
}
/** Something that answers on a port, or takes a call and says nothing. */
async function answers(t: TestContext, code: number | null, body = "") {
  const s = createServer((_q, r) => { if (code !== null) { r.writeHead(code); r.end(body); } }); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  return String((s.address() as AddressInfo).port);
}
const OURS = JSON.stringify({ error: "not allowed" });

test("it shows a team as the office does, with what a brief says and the plan as it was made", async (t) => {
  const x = await running(), s = shown(t); x.t.brief(lead, B("one", { verify: true })); await x.runner.tick();
  await x.t.plan(lead, { roles: [{ name: "critic", text: "You look for holes." }], briefs: [{ key: "a", role: "critic", title: "Read it", done: "holes are listed", files: [] }, { key: "b", role: "engineer", title: "Fix it", done: "no holes", files: ["a.ts"], needs: ["a"], reviewer: "you" }] } as any);
  s.keep("demo-0123abcd", x.store); const { team, run, stamp } = await s.team("demo-0123abcd");
  assert.equal(run, "stopped"); assert.deepEqual(await s.ask({ ask: "team", place: "demo-0123abcd", since: stamp }), { same: true, run: "stopped" }); assert.equal(team.goal, "ship it"); assert.deepEqual(team.agents.map((a: any) => a.name), ["coordinator", "engineer-1", "engineer-2"]);
  assert.deepEqual(team.briefs.map((b: any) => [b.id, b.title, b.state, b.holder, b.body]), [[1, "one", "working", "engineer-1", "The words of it.\n\nDone when: it works"]]);
  assert.deepEqual(team.plan.briefs.map((b: any) => [b.key, b.role, b.needs ?? [], b.reviewer ?? null]), [["a", "critic", [], null], ["b", "engineer", ["a"], "you"]]); assert.equal(team.plan.roles[0].text, "You look for holes.");
  assert.deepEqual(team.asks.map((a: any) => [a.kind, a.about]), [["plan", "plan"]]); assert.ok(!("posts" in team)); assert.equal(team.topics, 0);
  await x.t.ask(e1, "tabs or spaces?"); await x.runner.tick(); s.keep("more-0123abcd", x.store); assert.equal((await s.team("more-0123abcd")).team.topics, 2);
});
test("it says how the team's program is", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), run = async () => (await s.team("demo-0123abcd")).run, port = (p: string) => writeFileSync(join(dir, "port"), p), starting = (pid: number) => writeFileSync(join(dir, "starting"), String(pid));
  assert.equal(await run(), "stopped");
  starting(process.pid); assert.equal(await run(), "starting");
  starting(2 ** 30); assert.equal(await run(), "stopped", "the one that was starting is gone");
  port(await answers(t, 403, OURS)); assert.equal(await run(), "up");
  port(await answers(t, 200, "another program")); assert.equal(await run(), "crashed", "its port went to someone else");
  port(await answers(t, null)); assert.equal(await run(), "quiet", "busy is not gone");
  port("nonsense"); assert.equal(await run(), "crashed"); starting(process.pid); assert.equal(await run(), "starting", "it comes up again, and its old port is still there");
});
test("a team that can't be read says why, and the others are still shown", async (t) => {
  const x = await running(), s = shown(t); s.keep("fine-0123abcd", x.store); const at = (p: string) => { const d = join(s.home, "projects", p); mkdirSync(d); return d; };
  writeFileSync(join(at("broken-0123abcd"), "team.db"), "not a database ".repeat(999)); at("empty-0123abcd");
  const old = s.keep("old-0123abcd", x.store), db = new Store(join(old, "team.db")); db.db.exec("pragma user_version=3"); db.close();
  const long = s.keep("long-0123abcd", x.store), l = new Store(join(long, "team.db")); l.set("goal", "g".repeat(5 << 20)); l.close();
  const why = await Promise.all(["broken", "empty", "old", "long", "fine"].map(async (n) => (await s.team(n + "-0123abcd")).problem));
  assert.deepEqual(why, ["unreadable", "gone", "version", "long", undefined]);
});
test("it opens nothing outside the teams' folder, changes nothing, and never has a key", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store); writeFileSync(join(dir, "person.key"), "the-key-of-the-person"); const before = readdirSync(dir).filter((f) => !/-(wal|shm)$/.test(f)).sort();
  for (const place of ["../projects/demo-0123abcd", "demo-0123abcd/../demo-0123abcd", "/etc", "", null, "demo"]) assert.equal((await s.team(place as string)).problem, "gone", String(place));
  assert.doesNotMatch(JSON.stringify(await s.team("demo-0123abcd")), /the-key-of|key_hash/); assert.deepEqual(readdirSync(dir).filter((f) => !/-(wal|shm)$/.test(f)).sort(), before);
  s.child.stdin.write("not json\n[]\nnull\n"); assert.equal((await s.ask({ ask: "anything" })).problem, "unknown"); assert.ok((await s.team("demo-0123abcd")).team);
});
test("it finds the team of a folder, also from inside it", async (t) => {
  const x = await running(), s = shown(t), repo = join(s.home, "My Repo"); mkdirSync(join(repo, "sub"), { recursive: true }); git(repo, "init", "-qb", "main");
  const { dir } = project(repo), place = dir.split("/").at(-1)!; assert.deepEqual(await s.ask({ ask: "which", folder: repo }), { repo, name: "my-repo", place, there: false });
  s.keep(place, x.store); assert.deepEqual(await s.ask({ ask: "which", folder: join(repo, "sub") }), { repo, name: "my-repo", place, there: true });
  assert.equal((await s.ask({ ask: "which", folder: s.home })).problem, "no-repo"); assert.equal((await s.ask({ ask: "which", folder: join(s.home, "nowhere") })).problem, "no-repo");
});
test("it ends when whoever started it is gone", async (t) => { const s = shown(t); s.child.stdin.end(); assert.equal(await s.ended, 0); });
test("the reader sees what a team changes while it runs", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), live = new Store(join(dir, "team.db")); t.after(() => live.close()); const { stamp } = await s.team("demo-0123abcd");
  assert.equal((await s.team("demo-0123abcd")).team.paused, false); live.set("paused", "you"); assert.equal((await s.ask({ ask: "team", place: "demo-0123abcd", since: stamp })).team.paused, true);
  live.db.exec("begin immediate"); live.set("paused", null); assert.equal((await s.team("demo-0123abcd")).team.paused, true, "a change that is not done is not there"); live.db.exec("commit"); assert.equal((await s.team("demo-0123abcd")).team.paused, false);
});
