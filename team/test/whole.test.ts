import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { command } from "../src/core/commands.ts";
import { Refused } from "../src/core/team.ts";
import { e1, lead, running, wakes, you } from "./helpers.ts";
import { repo } from "./repo.ts";

// A call that fails has changed nothing, whatever it was and wherever it failed. One that went through is there whole, with its ID.
type X = Awaited<ReturnType<typeof running>>;
const call = (x: X, cmd: string, args: object) => command(x.t, you, cmd, args), open = (x: X) => x.t.openAsks()[0];
/** Everything a team keeps, except who has seen a post on the board: that belongs to the post, which is there already. */
const all = (x: X) => JSON.stringify(["tasks", "wakes", "asks", "roles", "models", "memory", "once", "log", "kv", "threads"].map((t) => x.store.all(`select * from ${t}${t === "kv" ? " where key not like 'told:%'" : ""}`)));
const same = async (x: X, f: () => unknown, why: RegExp) => { const was = all(x); await assert.rejects(async () => f(), why); assert.equal(all(x), was); };
const brief = (k: string, more = {}) => ({ key: k, role: "engineer", title: k, done: "d", files: [`${k}.ts`], ...more });
const THREE = { roles: [{ name: "analyst", text: "Looks at numbers." }], briefs: [brief("one"), brief("two", { branch: "feature/map" }), brief("three", { branch: "feature/login" })] };
const REVIEW = { to: "engineer", title: "the tests", done: "d", files: ["t.ts"], reviewer: "you" };
/** A team in a real repo, with a plan of three that waits for a yes. */
async function planned(f: (x: X, r: ReturnType<typeof repo>, ask: number) => Promise<void>) {
  const r = repo();
  try { const x = await running({}, []); x.t.code = r.code; x.store.set("branch", r.code.begin()); x.store.set("start", r.code.at("HEAD")); await x.t.plan(lead, THREE); await f(x, r, open(x).id); } finally { r.end(); }
}
/** A piece of work that waits for the person. */
async function handedIn() { const x = await running(); x.t.brief(lead, REVIEW); await x.runner.tick(); x.repo.head = "abc1234"; x.repo.changed = ["t.ts"]; await x.t.done(e1, 1, "ran them"); return { x, ask: open(x).id as number }; }

for (const once of [undefined, "tap"]) test(`a plan that cannot be approved whole starts nothing${once ? ", with an ID too" : ""}`, () => planned(async (x, r, ask) => {
  r.g(r.main, "branch", "feature/login"); const names = r.code.names();
  await same(x, () => call(x, "answer", { id: ask, yes: true, once }), /did not make/); assert.deepEqual(r.code.names(), names, "a branch it made on the way is gone again"); assert.deepEqual(x.t.dispatch(), []);
  r.g(r.main, "branch", "-D", "feature/login"); await call(x, "answer", { id: ask, yes: true, once }); assert.deepEqual(x.store.tasks().map((t) => t.title), ["one", "two", "three"]);
}));
test("when git itself fails halfway, the same call again and again adds nothing, and counts once it can", () => planned(async (x, r, ask) => {
  const lock = join(r.main, ".git/refs/heads/feature/login.lock"); mkdirSync(join(lock, ".."), { recursive: true }); writeFileSync(lock, "");
  for (let i = 0; i < 5; i++) await same(x, async () => { try { await call(x, "answer", { id: ask, yes: true, once: "tap" }); } catch (e) { assert.ok(!(e instanceof Refused)); throw e; } }, /lock/i);
  rmSync(lock); await call(x, "answer", { id: ask, yes: true, once: "tap" }); assert.equal(x.store.tasks().length, 3);
}));
test("a piece of work whose branch is gone still waits for the person", async () => {
  const { x, ask } = await handedIn(), was = x.repo.branches.splice(0); await same(x, () => call(x, "answer", { id: ask, yes: true, once: "a" }), /not here any more/); assert.equal(open(x).id, ask);
  x.repo.branches.push(...was); assert.match(await call(x, "answer", { id: ask, yes: true, once: "b" }), /is done/);
});
test("whatever cannot be written down leaves nothing behind", async () => {
  // The last thing each of them writes is what goes wrong.
  const stop = (x: X, table: string, when = "1") => x.store.db.exec(`create temp trigger stop before insert on main.${table} when ${when} begin select raise(abort, 'the disk is full'); end`), full = /disk is full/;
  const { x, ask } = await handedIn(); stop(x, "log");
  for (const [cmd, args] of [["tell", { agent: "coordinator", text: "hi", reads: true }], ["tell", { agent: "coordinator", text: "hi" }], ["answer", { id: ask, yes: true }], ["answer", { id: ask, text: "no", yes: false }], ["goal", { text: "more" }], ["pause", {}], ["resume", {}], ["cancel", { id: 1 }], ["edit", { id: 1, add: "more" }], ["brief", { ...REVIEW, branch: "feature/x" }], ["role", { name: "analyst", text: "x" }], ["remember", { text: "a fact" }]] as const) {
    await same(x, () => call(x, cmd, args), cmd === "edit" ? /handed in/ : full); await same(x, () => call(x, cmd, { ...args, once: cmd }), cmd === "edit" ? /handed in/ : full);
  }
  assert.deepEqual(x.repo.branches, ["team/result"]);
});
test("the ID of a call is written down in one step with what it changes", async () => {
  const x = await running(); x.store.db.exec("create temp trigger stop before insert on main.once begin select raise(abort, 'the disk is full'); end");
  for (const [cmd, args] of [["tell", { agent: "engineer-1", text: "use tabs", reads: true }], ["tell", { agent: "engineer-1", text: "use tabs" }], ["goal", { text: "more" }]] as const) await same(x, () => call(x, cmd, { ...args, once: "k" }), /disk is full/);
  x.store.db.exec("drop trigger stop"); let seen: unknown; const post = x.board.post.bind(x.board); x.board.post = async (...a) => { seen = x.store.one("select 1 from once where id='k'"); return post(...a); };
  await call(x, "tell", { agent: "engineer-1", text: "use tabs", reads: true, once: "k" }); assert.ok(seen, "before it waits for the board");
});

test("a board that is out leaves nothing half done", async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [brief("a")] }); const out = (on: boolean) => { x.board.down = on; };
  out(true);
  await same(x, () => command(x.t, lead, "plan", { text: JSON.stringify({ briefs: [brief("b")] }) }), /board is down/); await same(x, () => command(x.t, lead, "ask", { text: "Which?" }), /board is down/);
  await same(x, () => call(x, "tell", { agent: "coordinator", text: "hi", once: "k" }), /board is down/);
  out(false); await call(x, "answer", { id: open(x).id, text: "no", yes: false }); x.t.brief(lead, REVIEW); await x.runner.tick(); x.repo.head = "abc1234"; x.repo.changed = ["t.ts"];
  out(true); await same(x, () => command(x.t, e1, "done", { id: 1, text: "ran them" }), /board is down/); assert.equal(x.store.task(1)!.state, "working");
  out(false); await command(x.t, e1, "done", { id: 1, text: "ran them" }); assert.equal(open(x).kind, "review:1");
});
test("what others hear of a call comes after it, and does not fail it", async () => {
  const x = await running({}, []); await x.t.plan(lead, { roles: THREE.roles, briefs: [brief("a")] });
  let told = false; x.board.post = async () => { told = wakes(x, "coordinator").some((w) => /approved the plan/.test(w)); throw new Error("out"); };
  assert.match(await call(x, "answer", { id: open(x).id, yes: true, once: "p" }), /approved/); assert.ok(told, "the coordinator knows before the board does"); assert.equal(x.store.tasks().length, 1);
  assert.match(await call(x, "answer", { id: 1, yes: true, once: "p" }), /approved/);
});
test("whoever asked knows that work came back before the board does", async () => {
  const x = await running({ review_attempts: 1 }); x.t.brief(lead, REVIEW); await x.runner.tick(); x.repo.head = "abc1234"; x.repo.changed = ["t.ts"]; await x.t.done(e1, 1, "ran them");
  let told = false; x.board.post = async () => { told = wakes(x, "coordinator").some((w) => /did not pass/.test(w)); throw new Error("out"); };
  await call(x, "answer", { id: open(x).id, text: "no", yes: false }); assert.ok(told);
});

test("a call for another team, or for a question of another time, does nothing", async () => {
  const x = await running({}, []), self = x.store.get("self")!, other = await running({}, []); assert.match(self, /^[0-9a-f]{16}$/); assert.notEqual(other.store.get("self"), self);
  await x.t.plan(lead, { briefs: [brief("a")] }); const { id, at } = open(x), gone = async (cmd: string, args: object) => { const was = all(x); await assert.rejects(call(x, cmd, args), (e: any) => e.gone === true); assert.equal(all(x), was); };
  for (const wrong of ["", "0123456789abcdef", null]) for (const [cmd, args] of [["answer", { id, at, yes: true }], ["goal", { text: "x" }], ["tell", { agent: "coordinator", text: "x" }], ["retry", { agent: "coordinator" }]] as const) await gone(cmd, { ...args, of: wrong, once: "k" });
  await gone("answer", { id, at: at + 1, yes: true, of: self }); await gone("answer", { id, at: null, yes: true, of: self });
  assert.match(await call(x, "answer", { id, at, yes: true, of: self }), /approved/);
});

test("every message from the person says where they read the answer, for both ways to send it", async () => {
  const HERE = /They read this session/, BOARD = /they do not see what you say there[\s\S]*team post/, last = (x: X, a: string) => wakes(x, a).filter((w) => /^From your person|^New goal/.test(w)).at(-1)!;
  for (const reads of [true, false]) {
    const x = await running(), where = (a: string) => { const w = last(x, a); assert.match(w, reads ? HERE : BOARD); assert.doesNotMatch(w, reads ? BOARD : HERE); };
    await x.t.ask(lead, "Which?"); await call(x, "answer", { id: open(x).id, text: "Why?", yes: false, reads }); where("coordinator");
    await call(x, "goal", { text: "faster", reads }); where("coordinator"); await call(x, "tell", { agent: "coordinator", text: "Why?", reads }); where("coordinator");
    x.t.brief(lead, { to: "engineer", title: "t", done: "d", files: [] }); await x.runner.tick(); await call(x, "edit", { id: 1, add: "more", reads }); where("engineer-1"); await call(x, "branch", { id: 1, name: "feature/x", reads }); where("engineer-1");
  }
  const x = await running(); await x.t.ask(lead, "Which?"); x.board.person("Why?", open(x).thread); await x.runner.tick(); assert.match([...x.engine.of("coordinator").inbox, ...wakes(x, "coordinator")].join(), BOARD);
});
test("a long message that is repeated after a summary still says it", async () => {
  const x = await running(); await call(x, "tell", { agent: "coordinator", text: "y".repeat(5000), reads: true }); x.store.run("update wakes set delivered=? where agent='coordinator'", Date.now());
  const again = x.t.again(x.store.agent("coordinator")!, "I"); assert.match(again, /y{1000}…\n\n\(They read this session/); assert.doesNotMatch(again, /y{1600}/);
});

/** Work that is ready to be handed in, and a board that takes a moment: `f` happens before the next post is there. */
async function ready() { const x = await running(); x.t.brief(lead, REVIEW); await x.runner.tick(); x.repo.head = "abc1234"; x.repo.changed = ["t.ts"]; return x; }
function meanwhile(x: X, f: () => unknown) { const { post } = x.board; x.board.post = async (...a) => { x.board.post = post; await f(); return x.board.post(...a); }; }
const hands = (x: X) => command(x.t, e1, "done", { id: 1, text: "ran them" });

test("work whose brief changes while it is being handed in does not count, and neither does work that was taken away", async () => {
  for (const [cmd, args, state] of [["edit", { id: 1, add: "Also delete the old table." }, "working"], ["branch", { id: 1, name: "feature/other" }, "working"], ["cancel", { id: 1 }, "canceled"]] as const) {
    const x = await ready(); meanwhile(x, () => command(x.t, lead, cmd, args)); await assert.rejects(hands(x), /task 1 has changed[\s\S]*team show 1/, cmd); assert.deepEqual([x.store.task(1)!.state, x.t.openAsks()], [state, []], cmd);
    if (state === "working") { await assert.rejects(hands(x), cmd === "edit" ? /old table/ : /feature\/other/, "it hears what is new first"); await hands(x); assert.equal(open(x).kind, "review:1"); }
  }
});
test("a question on the board that came to nothing says so in its thread", async () => {
  const x = await ready(); meanwhile(x, () => command(x.t, you, "cancel", { id: 1 })); await assert.rejects(hands(x)); const asked = x.board.posts.find((p) => /please look at task/.test(p.text))!;
  assert.deepEqual(x.board.posts.filter((p) => p.thread === asked.thread && p !== asked).map((p) => [p.author, /needs no answer/.test(p.text)]), [["runner", true]]);
  const two = await ready(); let n = 0; const { post } = two.board; two.board.post = async (...a) => { if (n++ < 2) await new Promise((r) => setTimeout(r, 5)); return post.apply(two.board, a); }; const both = await Promise.allSettled([hands(two), hands(two)]);
  assert.deepEqual(both.map((b) => b.status).sort(), ["fulfilled", "rejected"]); assert.equal(two.t.openAsks().length, 1); assert.equal(two.board.posts.filter((p) => /needs no answer/.test(p.text)).length, 1);
  // The board can be gone by then. What went wrong first is still what they hear.
  const y = await ready(); meanwhile(y, () => { y.t.cancel(you, 1); const { post } = y.board; y.board.post = async (...a) => { const p = await post.apply(y.board, a); y.board.down = true; return p; }; }); await assert.rejects(hands(y), /task 1 has changed/);
});
test("a plan cannot be approved while the next one is on its way, and can when that one does not arrive", async () => {
  const next = { text: JSON.stringify({ briefs: [brief("old"), brief("new")] }) }, before = async () => { const x = await running({}, []); await x.t.plan(lead, { briefs: [brief("old")] }); return x; };
  let x = await before(); const { id, at } = open(x), yes = { id, at, yes: true }; meanwhile(x, () => assert.rejects(call(x, "answer", yes), /new plan is on its way/)); await command(x.t, lead, "plan", next);
  assert.deepEqual([x.store.tasks(), x.t.openAsks().length], [[], 1]); await call(x, "answer", { id: open(x).id, yes: true }); assert.deepEqual(x.store.tasks().map((t) => t.title), ["old", "new"]);
  x = await before(); x.t.models = async () => { await assert.rejects(call(x, "approve", {}), /new plan is on its way/); return [{ name: "big", label: "Big", aka: [], efforts: [] }]; }; // it is looked at for a while before it goes out
  await command(x.t, lead, "plan", { text: JSON.stringify({ models: { engineer: "big" }, briefs: [brief("old")] }) }); assert.deepEqual(x.store.tasks(), []);
  x = await before(); x.board.down = true; await assert.rejects(command(x.t, lead, "plan", next), /board is down/); await assert.rejects(command(x.t, lead, "plan", { text: "{}" }), /no briefs/); x.board.down = false; await call(x, "answer", { id: open(x).id, yes: true }); assert.equal(x.store.tasks().length, 1);
});
test("a yes on the board that does not go through is answered there", () => planned(async (x, r) => {
  r.g(r.main, "branch", "feature/login"); const { thread } = open(x); x.board.person("approve", thread); await x.runner.tick(); await x.runner.tick();
  const said = x.board.posts.filter((p) => p.thread === thread && p.author === "runner"); assert.equal(said.length, 1); assert.match(said[0].text, /^@you .*still waits for you: there is a branch "feature\/login"/); assert.deepEqual([x.store.tasks(), x.t.openAsks().length], [[], 1]);
  r.g(r.main, "branch", "-D", "feature/login"); x.board.person("approve", thread); await x.runner.tick(); assert.equal(x.store.tasks().length > 0, true);
}));
test("a model that could not be written down is not in the settings either", async () => {
  const x = await running(), set: unknown[] = []; x.t.models = async () => [{ name: "big", label: "Big", aka: [], efforts: [] }, { name: "small", label: "Small", aka: [], efforts: [] }]; x.t.wishes = { roles: { engineer: { model: "small" } } };
  x.t.onWish = (role, on) => { set.push([role, on]); x.t.wishes = { roles: on ? { [role]: on } : {} }; }; x.store.db.exec("create temp trigger stop before insert on main.log begin select raise(abort, 'the disk is full'); end");
  await assert.rejects(call(x, "model", { name: "engineer", model: "big" }), /disk is full/); assert.deepEqual(set, [["engineer", { model: "big" }], ["engineer", { model: "small" }]]); await assert.rejects(call(x, "model", { name: "checker", model: "big" }), /disk is full/); assert.deepEqual(set.at(-1), ["checker", undefined]);
});
test("a call that fails after what it changed was written down still counts, once", async (t) => {
  t.mock.method(console, "error", () => {}); const x = await running(), big = [{ name: "big", label: "Big", aka: [], efforts: [] }]; let n = 0; x.t.models = async () => { if (n++) throw new Error("the engine is gone"); return big; };
  const args = { name: "engineer", model: "big", once: "k" }; assert.match(await call(x, "model", args), /arrived/); assert.match(await call(x, "model", args), /arrived/); assert.equal(x.store.all("select 1 from log where kind='model'").length, 1);
});
