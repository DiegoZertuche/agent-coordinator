import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Store } from "../src/core/store.ts";
import { git, project } from "../src/project.ts";
import { command, TAKES } from "../src/core/commands.ts";
import { asking, greeting } from "../src/greeting.ts";
import { as, e1, lead, running, you } from "./helpers.ts";
import { silent } from "./silent.ts";

const B = (title: string, f = {}) => ({ to: "engineer", title, body: "The words of it.", done: "it works", files: ["a.ts"], ...f });

/** A folder of teams, and the program that shows them. */
function shown(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "team-show-"))); process.env.AGENT_TEAM_HOME = home;
  const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/show.ts")], { env: { ...process.env, AGENT_TEAM_HOME: home }, stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise<number | null>((ok) => child.once("exit", ok)), open = new Map<number, { ok(v: any): void; bad(e: Error): void }>(); let n = 0;
  createInterface({ input: child.stdout }).on("line", (l) => { const { id, ...rest } = JSON.parse(l); if (rest.now) return; open.get(id)!.ok(rest); open.delete(id); });
  child.once("close", (code, signal) => { for (const { bad } of open.values()) bad(new Error(`it ended with ${code ?? signal} before it answered`)); });
  const ask = (q: object) => new Promise<any>((ok, bad) => { open.set(++n, { ok, bad }); child.stdin.write(JSON.stringify({ id: n, ...q }) + "\n"); });
  t.after(async () => { child.stdin.end(); await ended; rmSync(home, { recursive: true, force: true }); delete process.env.AGENT_TEAM_HOME; });
  /** Keeps what this store has as the team of a place. */
  const keep = (place: string, store: Store) => { const dir = join(home, "projects", place); mkdirSync(dir, { recursive: true }); store.run("vacuum into ?", join(dir, "team.db")); new Store(join(dir, "team.db")).close(); return dir; };
  return { home, child, ended, ask, team: (place: string) => ask({ ask: "team", place }), keep };
}
/** Something that answers on a port, or takes a call and says nothing. */
async function answers(t: TestContext, code: number | null, body: string | ((url?: string) => string) = "") {
  const s = createServer((q, r) => { if (code !== null) { r.writeHead(code); r.end(typeof body === "string" ? body : body(q.url)); } }); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const { port } = s.address() as AddressInfo; silent(port, code === null); t.after(() => silent(port, false)); return String(port);
}
/** What the program of the team in this folder says, and what one from before it said that much. */
const ours = (dir: string) => (url?: string) => JSON.stringify(greeting(url, asking(dir))), OLD = JSON.stringify({ error: "not allowed" });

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
test("it shows a goal that waits with its plan, every brief that would go out, and that a plan is being written", async (t) => {
  const x = await running(), s = shown(t); await x.t.report(lead, "It works."); await command(x.t, lead, "plan", { begin: true }); s.keep("one-0123abcd", x.store); assert.ok(Math.abs((await s.team("one-0123abcd")).team.planning - Date.now()) < 60_000);
  const clash = { is: "clash", last: ["team/result"], with: "yours", files: ["a.ts"] }; await x.t.plan(lead, { goal: "Ship it twice.", briefs: [{ key: "a", role: "engineer", title: "Again", done: "twice", files: [] }] });
  x.store.set("plan", JSON.stringify({ ...JSON.parse(x.store.get("plan")!), start: clash })); s.keep("two-0123abcd", x.store); const { team } = await s.team("two-0123abcd");
  assert.equal(team.planning, null); assert.equal(team.plan.goal, "Ship it twice."); assert.deepEqual(team.plan.start, clash); assert.deepEqual(team.plan.briefs.map((b: any) => [b.title, (b.needs ?? []).length]), [["Put together the last result and your own newest version", 0], ["Again", 1]]); assert.equal(team.goal, "ship it");
  x.store.set("plan", JSON.stringify({ ...JSON.parse(x.store.get("plan")!), start: { is: "yours", last: [] } })); await command(x.t, you, "approve").catch(() => {}); await command(x.t, you, "approve"); s.keep("three-0123abcd", x.store); const after = (await s.team("three-0123abcd")).team;
  assert.deepEqual(after.said.map((m: any) => m.kind), ["goal", "approved"], "the goal is the coordinator's words, and not something they wrote"); assert.equal(after.goal, "Ship it twice."); assert.equal(after.goal_id, x.store.one("select max(id) id from log where kind='goal'")!.id);
});
test("it shows what the person has to hear of, and who told them", async (t) => {
  const x = await running(), s = shown(t); await x.t.ask(lead, "one?"); await command(x.t, you, "told", { for: 180 }); await x.t.ask(lead, "two?"); await x.t.ask(lead, "three?"); await command(x.t, you, "told", { for: 180, ids: [2] }); x.t.notice("nothing you have to do");
  s.keep("demo-0123abcd", x.store); const all = (await s.team("demo-0123abcd")).team.alerts, rows = x.store.all("select at, due, told from alerts order by id");
  assert.deepEqual(all, [{ id: 1, about: "ask:1", told: "off" }, { id: 2, about: "ask:2", told: "there" }, { id: 3, about: "ask:3", told: null }, { id: 4, about: "notice", told: null, text: x.store.one("select text from alerts where id=4")!.text }].map((a, i) => ({ ...a, at: rows[i].at, due: rows[i].due, when: rows[i].told })), "with until when the team waits for the other program, and the words of a notice, which nothing else has");
  await x.t.answer(you, 1, "yes"); await x.t.report(lead, "It works."); s.keep("more-0123abcd", x.store); const { alerts, reports } = (await s.team("more-0123abcd")).team; assert.deepEqual(alerts.map((a: any) => a.about), ["ask:2", "ask:3", "notice", `report:${reports.at(-1).id}`]);
  const old = new Store(join(s.keep("old-0123abcd", x.store), "team.db")); old.run("drop table alerts"); old.close(); assert.deepEqual((await s.team("old-0123abcd")).team.alerts, []);
});
test("it says how the team's program is", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), run = async () => (await s.team("demo-0123abcd")).run, port = (p: string) => writeFileSync(join(dir, "port"), p), starting = (pid: number) => writeFileSync(join(dir, "starting"), String(pid));
  assert.equal(await run(), "stopped");
  starting(process.pid); assert.equal(await run(), "starting");
  starting(2 ** 30); assert.equal(await run(), "stopped", "the one that was starting is gone");
  port(await answers(t, 403, ours(dir))); assert.equal(await run(), "up"); port(await answers(t, 403, OLD)); assert.equal(await run(), "up", "it is there, and from an earlier version");
  port(await answers(t, 403, ours(s.keep("other-0123abcd", x.store)))); assert.equal(await run(), "crashed", "its port went to another team");
  port(await answers(t, 200, "another program")); assert.equal(await run(), "crashed", "its port went to someone else");
  port(await answers(t, null)); const own = new Store(join(dir, "team.db")); assert.equal(await run(), "quiet", "busy is not gone: it has the team's own file open"); own.close();
  port("nonsense"); assert.equal(await run(), "crashed"); assert.ok(Math.abs((await s.team("demo-0123abcd")).since - Date.now()) < 60_000, "one end can be told from the next"); starting(process.pid); assert.equal(await run(), "starting", "it comes up again, and its old port is still there");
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
test("a change that is being written while someone looks shows at the next look", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), live = new Store(join(dir, "team.db")); t.after(() => live.close()); live.set("paused", null);
  // SQLite first writes a change into its log, and then says in the first bytes of another file that it counts. Those are put back here to what they were, so this looks in between.
  const shm = openSync(join(dir, "team.db-shm"), "r+"), head = () => { const b = Buffer.alloc(96); readSync(shm, b, 0, 96, 0); return b; }; t.after(() => closeSync(shm));
  const before = head(); live.set("paused", "you"); const after = head(); assert.notDeepEqual(after, before);
  writeSync(shm, before, 0, 96, 0); const { team, stamp } = await s.team("demo-0123abcd"); assert.equal(team.paused, false, "it does not count yet");
  writeSync(shm, after, 0, 96, 0); const next = await s.ask({ ask: "team", place: "demo-0123abcd", since: stamp }); assert.equal(next.team?.paused, true); assert.equal((await s.ask({ ask: "team", place: "demo-0123abcd", since: next.stamp })).same, true);
});
test("the reader sees what a team changes while it runs", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), live = new Store(join(dir, "team.db")); t.after(() => live.close()); const { stamp } = await s.team("demo-0123abcd");
  assert.equal((await s.team("demo-0123abcd")).team.paused, false); live.set("paused", "you"); assert.equal((await s.ask({ ask: "team", place: "demo-0123abcd", since: stamp })).team.paused, true);
  live.db.exec("begin immediate"); live.set("paused", null); assert.equal((await s.team("demo-0123abcd")).team.paused, true, "a change that is not done is not there"); live.db.exec("commit"); assert.equal((await s.team("demo-0123abcd")).team.paused, false);
});
test("it says what the person told the team, whether it was read, and which call it came from", async (t) => {
  const x = await running(), s = shown(t), said = async (p: string) => { s.keep(p, x.store); return (await s.team(p)).team.said as any[]; }, call = (cmd: string, args: object) => command(x.t, you, cmd, args);
  x.engine.of("engineer-1").status.state = "busy"; await call("tell", { agent: "engineer-1", text: "use tabs", reads: true, once: "k1" });
  let l = await said("one-0123abcd"); assert.deepEqual(l.map((m) => [m.kind, m.to, m.text, m.read, m.once]), [["goal", "coordinator", "ship it", l[0].read, null], ["tell", "engineer-1", "use tabs", null, "k1"]]); assert.ok(l[0].read >= l[0].at); assert.ok(l[1].at >= l[0].at && l[1].id > l[0].id);
  await x.runner.hook({ event: "PostToolUse", cwd: "/w/engineer-1" }); await x.t.ask(lead, "Which one?"); await call("answer", { id: x.t.openAsks()[0].id, text: "Both", once: "k2" });
  await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "one", done: "d", files: ["a.ts"], reviewer: "you" }] }); await call("answer", { id: x.t.openAsks()[0].id, text: "ok", yes: false });
  await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "one", done: "d", files: ["a.ts"], reviewer: "you" }] }); await call("answer", { id: x.t.openAsks()[0].id, yes: true, once: "k3" });
  l = await said("two-0123abcd"); assert.deepEqual(l.slice(1).map((m) => [m.kind, m.to, m.text, m.about, m.once]), [["tell", "engineer-1", "use tabs", null, "k1"], ["answer", "coordinator", "Both", "Which one?", "k2"], ["changes", "coordinator", "ok", null, null], ["approved", "coordinator", "", null, "k3"]]); assert.ok(l[1].read >= l[1].at);
});
test("when the person last wrote in the coordinator's own session is said too, and that answers nothing", async (t) => {
  const x = await running(), s = shown(t), seen = async (p: string) => { s.keep(p, x.store); return (await s.team(p)).team; };
  await x.t.ask(lead, "Which one?"); x.store.log("you", "direct", { to: "engineer-1", text: "x" }); assert.equal((await seen("one-0123abcd")).typed, null);
  x.store.log("you", "direct", { to: "coordinator", text: "Both" }); const at = x.store.one("select max(at) at from log where kind='direct'")!.at, team = await seen("two-0123abcd"); assert.deepEqual([team.typed, team.asks.length], [at, 1]);
});
test("a piece of work that the person looked at is part of what they said", async (t) => {
  const x = await running(), s = shown(t); for (const title of ["one", "two"]) x.t.brief(lead, B(title, { files: [title], reviewer: "you" })); await x.runner.tick(); x.repo.changed = [];
  await x.t.done(as("engineer-1"), 1, "did it"); await x.t.done(as("engineer-2"), 2, "did it"); const [a, b] = x.t.openAsks(); await x.t.answer(you, a.id, "", true); await x.t.answer(you, b.id, "bigger", false);
  s.keep("demo-0123abcd", x.store); assert.deepEqual((await s.team("demo-0123abcd")).team.said.slice(1).map((m: any) => [m.kind, m.to, m.text, m.about]), [["passed", "coordinator", "", "one"], ["sent-back", "coordinator", "bigger", "two"]]);
});
test("it says which session an agent talks in and since when, which goal is set, and what can be tapped", async (t) => {
  const x = await running(), s = shown(t); await x.t.ask(lead, "Which one?", ["A", "B"]); x.store.run("update agents set state='failed' where name='engineer-2'"); s.keep("demo-0123abcd", x.store); const { team } = await s.team("demo-0123abcd");
  assert.equal(team.talks.coordinator.session, x.store.agent("coordinator")!.session); assert.ok(team.talks.coordinator.since > 0); assert.deepEqual(Object.keys(team.talks), ["coordinator", "engineer-1", "engineer-2"]);
  assert.equal(team.goal_id, x.store.one("select max(id) id from log where kind='goal'")!.id); assert.deepEqual([team.asks[0].text, team.asks[0].answers], ["Which one?", ["A", "B"]]); assert.equal(team.agents.find((a: any) => a.name === "engineer-2").state, "failed");
});
test("a stopped team from before all this can still be shown", async (t) => {
  const x = await running(), s = shown(t); await x.t.ask(lead, "Which one?"); const dir = s.keep("demo-0123abcd", x.store), old = new Store(join(dir, "team.db")); old.db.exec("alter table asks drop column answers; drop table once"); old.close();
  const { team } = await s.team("demo-0123abcd"); assert.deepEqual(team.asks[0].answers, []); assert.equal(team.said[0].text, "ship it");
});
test("it says where a team is and which port answers, and only while that is really the team's", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), where = (place = "demo-0123abcd") => s.ask({ ask: "where", place });
  assert.deepEqual(await where(), { run: "stopped", dir, port: null }); const port = await answers(t, 403, ours(dir)); writeFileSync(join(dir, "port"), port); assert.deepEqual(await where(), { run: "up", dir, port: Number(port), takes: TAKES });
  for (const other of [await answers(t, 200, "another program"), await answers(t, 403, ours(s.keep("other-0123abcd", x.store)))]) { writeFileSync(join(dir, "port"), other); assert.deepEqual(await where(), { run: "crashed", dir, port: null }); } assert.equal((await where("../projects/demo-0123abcd")).problem, "gone");
});
test("what was reported stays, also after the next goal", async (t) => {
  const x = await running(), s = shown(t); x.store.log("coordinator", "report", { text: "All done." }); x.t.setGoal(you, "more"); s.keep("demo-0123abcd", x.store); const { team } = await s.team("demo-0123abcd");
  assert.deepEqual(team.reports.map((r: any) => r.text), ["All done."]); assert.equal(team.report, "");
});
test("it says what a running team understands, and which team it is", async (t) => {
  const x = await running(), s = shown(t), dir = s.keep("demo-0123abcd", x.store), port = async (body: Parameters<typeof answers>[2]) => writeFileSync(join(dir, "port"), await answers(t, 403, body));
  await port(ours(dir)); const { team, stamp, takes } = await s.team("demo-0123abcd"); assert.deepEqual(takes, TAKES); assert.equal(team.self, x.store.get("self"));
  await port(OLD); assert.deepEqual(await s.ask({ ask: "team", place: "demo-0123abcd", since: stamp }), { same: true, run: "up", takes: [] }, "one from before this says nothing of it"); assert.deepEqual((await s.ask({ ask: "where", place: "demo-0123abcd" })).takes, []);
});
test("it says whether a team has a call with this ID, also one that leaves no words and one from before calls had one", async (t) => {
  const x = await running(), s = shown(t); await x.t.askPerson("runner", "Enough.", "limit"); await command(x.t, you, "answer", { id: x.t.openAsks()[0].id, yes: true, once: "seen" }); s.keep("demo-0123abcd", x.store);
  const has = async (once?: unknown) => (await s.ask({ ask: "where", place: "demo-0123abcd", once })).has; assert.deepEqual([await has("seen"), await has("never"), await has(), await has(5)], [true, false, undefined, undefined]);
  x.store.run("drop table once"); const dir = s.keep("old-0123abcd", x.store), db = new Store(join(dir, "team.db")); db.run("drop table once"); db.close(); assert.equal((await s.ask({ ask: "where", place: "old-0123abcd", once: "seen" })).has, false);
  writeFileSync(join(dir, "team.db"), "rubbish"); assert.equal((await s.ask({ ask: "where", place: "old-0123abcd", once: "seen" })).problem, "unreadable");
});

// ---- the board ----

test("it shows the board: every thread with how it begins and how much was said, the newest first", async (t) => {
  const x = await running(), s = shown(t); const one = await x.t.messages.post("engineer-1", `The old files use two formats\n\n${"x".repeat(5000)}`), two = await x.t.messages.post("runner", "your person told engineer-1: use tabs");
  await x.t.messages.post("engineer-2", "I found a third", one.thread); await x.runner.tick(); await command(x.t, you, "write", { once: "my-1", text: "Use one" }); await command(x.t, you, "write", { once: "my-2", text: "Which third?", thread: one.thread });
  const dir = s.keep("demo-0123abcd", x.store), mine = x.board.posts.find((p) => p.text === "Use one")!;
  const { board, run } = await s.ask({ ask: "board", place: "demo-0123abcd" }); assert.equal(run, "stopped", "also while the team is stopped"); assert.ok(dir);
  assert.deepEqual(board.threads.map((p: any) => [p.id, p.by, p.more, p.once]), [[mine.id, "you", 0, "my-1"], [two.id, "runner", 0, null], [one.id, "engineer-1", 2, null]]);
  assert.ok(board.threads[2].text.startsWith("The old files use two formats\n") && board.threads[2].text.length < 2000, "only how it begins"); assert.equal(typeof board.threads[0].at, "number"); assert.equal(board.of, 3);
  assert.equal((await s.team("demo-0123abcd")).team.board, 5); // whoever shows it reads it again when this changes
});
test("it shows one thread, the latest of it when it's long, and the one that something the person wrote is in", async (t) => {
  const x = await running(), s = shown(t); const one = await x.t.messages.post("engineer-1", "a"); await x.runner.tick(); await command(x.t, you, "write", { once: "my-1", text: "b", thread: one.thread }); await command(x.t, you, "write", { once: "my-2", text: "c" });
  s.keep("demo-0123abcd", x.store); const ask = (q: object) => s.ask({ ask: "board", place: "demo-0123abcd", ...q });
  const { thread } = await ask({ thread: one.thread }); assert.deepEqual([thread.id, thread.older, thread.posts.map((p: any) => [p.by, p.text, p.once])], [one.thread, 0, [["engineer-1", "a", null], ["you", "b", "my-1"]]]);
  assert.deepEqual((await ask({ once: "my-1" })).thread.id, one.thread); assert.deepEqual((await ask({ once: "my-2" })).thread.posts.map((p: any) => p.text), ["c"]);
  for (const q of [{ thread: "nowhere" }, { once: "nothing" }, { thread: 7 }]) assert.deepEqual((await ask(q)).problem, "gone", JSON.stringify(q));
  assert.equal((await s.ask({ ask: "board", place: "../../etc" })).problem, "gone"); assert.equal((await s.ask({ ask: "board", place: "none-0123abcd" })).problem, "gone");
});
test("a board with hundreds of posts comes in parts", async (t) => {
  const x = await running(), s = shown(t), put = x.store.db.prepare("insert into posts values(?,?,?,?,?)"); for (let i = 1; i <= 600; i++) put.run(`t${i}`, `t${i}`, "engineer-1", `thread ${i}`, i);
  for (let i = 1; i <= 700; i++) put.run(`p${i}`, "t1", "engineer-2", `${i} ${"y".repeat(9000)}`, 1000 + i);
  s.keep("demo-0123abcd", x.store); const ask = (q = {}) => s.ask({ ask: "board", place: "demo-0123abcd", ...q });
  const { board } = await ask(); assert.equal(board.of, 600); assert.equal(board.threads.length, 50); assert.equal(board.threads[0].id, "t600"); assert.equal((await ask({ most: 100 })).board.threads.length, 100);
  const { thread } = await ask({ thread: "t1" }); assert.equal(thread.posts.length, 50); assert.equal(thread.older, 651); assert.ok(thread.posts[49].text.startsWith("700 ")); assert.equal(thread.first.text, "thread 1");
  assert.equal((await ask({ thread: "t1", most: 100 })).thread.posts.length, 100); assert.equal((await ask({ thread: "t1", most: 1e9 })).thread.posts.length < 300, true, "never more than fit in one answer");
});
