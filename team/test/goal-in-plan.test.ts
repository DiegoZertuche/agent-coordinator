import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { command, TAKES } from "../src/core/commands.ts";
import { Refused, goalOf, planOf } from "../src/core/team.ts";
import { playbook } from "../src/playbook.ts";
import { git } from "../src/project.ts";
import { as, boxes, e1, lead, running, team, wakes, you } from "./helpers.ts";
import { repo } from "./repo.ts";

// A goal can come with the plan for it. The coordinator proposes both, and only the person's yes to that very card sets the one and starts the other.
type X = Awaited<ReturnType<typeof running>>;
const B = (key: string, more = {}) => ({ key, role: "engineer", title: key, done: "it works", files: [`${key}.txt`], ...more });
const call = (x: X, cmd: string, args: object = {}) => command(x.t, you, cmd, args), does = (x: X, cmd: string, args: object = {}, by = lead) => command(x.t, by, cmd, args);
const plan = (x: X, p: object, by = lead) => does(x, "plan", { text: JSON.stringify(p) }, by), open = (x: X) => x.t.openAsks()[0];
const yes = (x: X, more: object = {}) => { const { id, at } = open(x); return call(x, "answer", { id, at, yes: true, ...more }); };
const refused = (f: () => Promise<unknown>, why: RegExp) => assert.rejects(f, (e: Error) => { assert.ok(e instanceof Refused, String(e.stack)); assert.match(e.message, why); return true; });
/** Whatever waited for the coordinator has reached it. */
const read = (x: X) => x.store.run("update wakes set delivered=1 where delivered is null");
const goalIs = (x: X) => [x.store.get("goal"), x.store.get("goal_state")], titles = (x: X) => x.store.tasks().map((t) => t.title);
/** Everything a team keeps, and its branches. Who spoke last counts also when they were refused. */
const all = (x: X) => JSON.stringify([...["tasks", "wakes", "asks", "roles", "models", "memory", "once", "log", "kv"].map((t) => x.store.all(`select * from ${t}${t === "kv" ? " where key not like 'told:%' and key<>'page'" : ""}`)), x.t.code.names()]);
const unchanged = async (x: X, f: () => Promise<unknown>, why: RegExp) => { const was = all(x); await refused(f, why); assert.equal(all(x), was); };

/** Where its work would start, as the card that waits says it. */
const start = (x: X) => JSON.parse(x.store.get("plan")!).start, YOURS = { is: "yours", last: [] }, WITHOUT = { is: "without", last: ["team/result"] }, head = (x: X) => x.t.code.at("HEAD");
/** A team on a real repo that met its goal. Its result has `old.txt`, and nobody has merged it. */
async function met(f: (x: X & { r: ReturnType<typeof repo>; merge: () => void; files: (ref: string) => string[] }) => Promise<void>) {
  const r = repo("coordinator", "engineer-1"), x = await team({}, ["engineer-1"]); x.t.code = r.code;
  try {
    for (const n of ["coordinator", "engineer-1"]) x.store.run("update agents set state='active', workdir=? where name=?", r.at(n), n);
    await call(x, "goal", { text: "The first one." }); x.t.brief(lead, { to: "engineer", title: "old", done: "d", files: ["old.txt"] }); x.t.dispatch();
    git(r.at("engineer-1"), "switch", "-qc", "team/task-1", "team/result"); r.put(r.at("engineer-1"), "old.txt", "1\n"); await x.t.done(e1, 1, "I ran it");
    git(r.at("coordinator"), "switch", "-q", "--detach", "team/result"); await x.t.report(lead, "It is there."); x.store.run("update wakes set delivered=1");
    await f({ ...x, r, merge: () => { git(r.main, "merge", "-q", "--ff-only", "team/result"); }, files: (ref) => git(r.main, "ls-tree", "-r", "--name-only", ref).trim().split("\n") });
  } finally { r.end(); }
}

describe("a goal that comes with its plan", { concurrency: 4 }, () => {
test("after a goal that is met, one yes sets the next one and sends the briefs out", () => met(async (x) => {
  x.merge(); await plan(x, { goal: "Every lesson is easy to follow.", briefs: [B("a"), B("b")] });
  assert.deepEqual([goalIs(x), titles(x)], [["The first one.", "finished"], ["old"]], "until then nothing is set and nothing begins"); assert.match(open(x).text, /Every lesson is easy to follow\./); assert.deepEqual(x.t.dispatch(), []);
  const before = goalOf(x.store); await yes(x, { once: "tap" });
  assert.deepEqual([goalIs(x), titles(x), x.t.openAsks()], [["Every lesson is easy to follow.", "active"], ["old", "a", "b"], []]); assert.ok(goalOf(x.store) > before);
  assert.equal(x.t.branch(), "team/result-2"); assert.deepEqual(x.files("team/result-2"), ["old.txt", "shared.txt"]); assert.equal(x.store.get("goal_from"), "1"); x.t.dispatch(); assert.equal(x.store.task(2)!.state, "working");
  const [said, ...more] = wakes(x, "coordinator"); assert.deepEqual(more, []); assert.match(said, /approved the plan[\s\S]*Every lesson is easy to follow\.[\s\S]*`team\/result-2`/);
}));
test("a team without a goal gets its first one the same way", async () => {
  const r = repo(), x = await team({}, []); x.t.code = r.code; try {
    await plan(x, { goal: "Make a page.", briefs: [B("a")] }); assert.deepEqual(goalIs(x), [null, null]); await yes(x);
    assert.deepEqual([goalIs(x), titles(x), x.t.branch()], [["Make a page.", "active"], ["a"], "team/result"]);
  } finally { r.end(); }
});
test("a plan without a goal is refused while there is none, and says how to bring it", () => met(async (x) => {
  await unchanged(x, () => plan(x, { briefs: [B("a")] }), /"goal"/); await unchanged(x, () => plan(x, { goal: "  ", briefs: [B("a")] }), /"goal"/); await unchanged(x, () => plan(x, { goal: ["Two", "things"], briefs: [B("a")] }), /"goal" has to be text/);
  await unchanged(x, () => plan(x, { goal: "x".repeat(2001), briefs: [B("a")] }), /2000/);
}));
test("it is all of it or none: when a brief cannot be made, there is no new goal and no new branch", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a"), B("b", { branch: "login" })] }); git(x.r.main, "branch", "login");
  await unchanged(x, () => yes(x, { once: "tap" }), /did not make/); git(x.r.main, "branch", "-D", "login"); await yes(x, { once: "tap" }); assert.deepEqual([goalIs(x)[0], titles(x)], ["Next.", ["old", "a", "b"]]);
}));
test("when it cannot be written down, there is no new goal and no new branch either", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); x.store.db.exec("create temp trigger stop before insert on main.log when new.kind in ('goal','plan.approved') begin select raise(abort, 'the disk is full'); end");
  const was = all(x); await assert.rejects(yes(x), /disk is full/); assert.equal(all(x), was);
}));

test("what only the program puts on a card, an agent cannot", () => met(async (x) => {
  await plan(x, { goal: "Next.", builds_on_last: "yes", briefs: [B("a")] } as any).then(() => assert.fail("taken"), (e) => assert.match(e.message, /true or false/));
  await plan(x, { goal: "Next.", start: YOURS, said: YOURS, from: "x", briefs: [B("a")] }); assert.deepEqual(start(x), WITHOUT);
}));
test("no agent can set a goal, with a plan or without one", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); const { id, at, thread } = open(x);
  for (const by of [lead, e1, as("coordinator-checker")]) for (const [cmd, args] of [["goal", { text: "Mine." }], ["approve", {}], ["answer", { id, at, yes: true }], ["answer", { id, text: "approve" }]] as const) await unchanged(x, () => does(x, cmd, args, by), /only your person|only reads/);
  await does(x, "post", { text: "approve", thread }); await does(x, "post", { text: "approve", thread }, e1); await x.t.readBoard(); await unchanged(x, () => plan(x, { goal: "Mine.", briefs: [B("a")] }, e1), /only the coordinator/);
  assert.deepEqual([goalIs(x), titles(x), open(x).id], [["The first one.", "finished"], ["old"], id]);
}));
test("words of the person set nothing, neither as a message nor as changes", async () => {
  for (const text of ["yes", "ok", "approve"]) await met(async (x) => {
    await plan(x, { goal: "Next.", briefs: [B("a")] }); await call(x, "tell", { agent: "coordinator", text, reads: true }); assert.equal(x.t.openAsks().length, 1);
    const { id, at } = open(x); await call(x, "answer", { id, at, text, yes: false, reads: true }); assert.deepEqual([goalIs(x), titles(x), x.t.openAsks()], [["The first one.", "finished"], ["old"], []]);
  });
});
test("without an active goal an agent cannot send briefs out past the plan", () => met(async (x) => {
  for (const by of [lead, e1]) await unchanged(x, () => does(x, "brief", { to: "engineer", title: "sly", done: "d", files: ["s.txt"] }, by), /no goal/);
  await plan(x, { goal: "Next.", briefs: [B("a")] }); await yes(x); assert.deepEqual(titles(x), ["old", "a"]); x.t.brief(lead, { to: "engineer", title: "more", done: "d", files: ["m.txt"] });
}));

test("a new card replaces the one before, and a yes to that one does nothing", () => met(async (x) => {
  await plan(x, { goal: "One.", briefs: [B("a")] }); const old = open(x); await plan(x, { goal: "Two.", briefs: [B("a")] });
  const was = all(x); await assert.rejects(call(x, "answer", { id: old.id, at: old.at, yes: true }), (e: Refused) => e.gone); assert.equal(all(x), was); await yes(x); assert.equal(goalIs(x)[0], "Two.");
}));
test("asking for changes takes the goal back with the plan, and the next card can have another", () => met(async (x) => {
  await plan(x, { goal: "One.", briefs: [B("a")] }); const { id, at } = open(x); await call(x, "answer", { id, at, text: "Leave the code alone.", yes: false, reads: true });
  assert.match(wakes(x, "coordinator").at(-1)!, /Leave the code alone\.[\s\S]*"goal"/); await refused(() => call(x, "approve"), /no plan/); read(x); await plan(x, { goal: "One, without the code.", briefs: [B("b")] }); await yes(x); assert.deepEqual([goalIs(x)[0], titles(x)], ["One, without the code.", ["old", "b"]]);
}));
test("two taps at once, and the same one again, set it once", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); const { id, at } = open(x), tap = (once: string) => call(x, "answer", { id, at, yes: true, once });
  const ends = await Promise.allSettled([tap("one"), tap("one"), tap("two")]); assert.deepEqual(ends.map((e) => e.status), ["fulfilled", "fulfilled", "rejected"]); await tap("one");
  assert.deepEqual([titles(x), x.store.all("select 1 from log where kind='goal'").length, x.t.code.names().filter((n) => n.startsWith("team/result"))], [["old", "a"], 2, ["team/result", "team/result-2"]]);
}));
test("another goal that is set meanwhile takes the card away", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); const { id, at } = open(x); await call(x, "goal", { text: "From the terminal." });
  assert.deepEqual(x.t.openAsks(), []); await assert.rejects(call(x, "answer", { id, at, yes: true }), (e: Refused) => e.gone); await refused(() => call(x, "approve"), /no plan/); assert.deepEqual([goalIs(x), titles(x)], [["From the terminal.", "active"], ["old"]]);
}));
test("a plan for the goal before is not shown when another one is set while it is on its way", () => met(async (x) => {
  const post = x.board.post.bind(x.board); let set = false; x.board.post = async (...a) => { if (!set) { set = true; await call(x, "goal", { text: "Faster." }); } return post(...a); };
  await refused(() => plan(x, { goal: "Next.", briefs: [B("a")] }), /another goal/); assert.deepEqual([x.t.openAsks(), goalIs(x)[0], x.store.get("plan")], [[], "Faster.", null]);
}));

test("before its work began, a plan can bring other words for an active goal, and afterwards it cannot", async () => {
  const x = await running(); await plan(x, { briefs: [B("a")] }); assert.equal(JSON.parse(x.store.get("plan")!).goal, undefined); await plan(x, { goal: "ship it on Monday", briefs: [B("a")] }); await yes(x);
  assert.deepEqual([goalIs(x), titles(x), x.t.branch()], [["ship it on Monday", "active"], ["a"], "team/result"]); await unchanged(x, () => plan(x, { goal: "sell it", briefs: [B("b")] }), /has begun/); await plan(x, { briefs: [B("b")] });
});
});

describe("where the work for it starts", { concurrency: 4 }, () => {
test("it starts from what the person has when they say yes, and the coordinator hears what changed since its plan", () => met(async (x) => {
  x.merge(); await plan(x, { goal: "Next.", briefs: [B("a")] }); const from = git(x.r.main, "rev-parse", "HEAD").trim(), now = x.r.put(x.r.main, "mine.txt", "x\n"); await yes(x);
  assert.deepEqual(x.files("team/result-2"), ["mine.txt", "old.txt", "shared.txt"]); assert.match(wakes(x, "coordinator").at(-1)!, new RegExp(`git diff ${from.slice(0, 10)} ${now.slice(0, 10)}`));
}));
test("a last result that is not merged is said on the card, before anyone says yes", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); assert.match(open(x).text, /last result is not merged/); assert.deepEqual(start(x), WITHOUT); await yes(x); assert.deepEqual(x.files("team/result-2"), ["shared.txt"]);
}));
test("one that is merged is no reason to say anything, and neither is one whose branch was deleted after that", () => met(async (x) => {
  x.merge(); await plan(x, { goal: "Next.", briefs: [B("a")] }); assert.doesNotMatch(open(x).text, /not merged/);
  for (const a of ["coordinator", "engineer-1"]) git(x.r.at(a), "switch", "-q", "--detach", "main"); git(x.r.main, "branch", "-D", "team/result", "team/task-1", "-f"); await plan(x, { goal: "Next.", briefs: [B("a")] }); assert.doesNotMatch(open(x).text, /not merged/); await yes(x); assert.deepEqual(x.files("team/result"), ["old.txt", "shared.txt"]);
}));
test("once it is merged, what waits says so without a new card", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); const { id } = open(x); x.merge(); x.t.lookAgain(); assert.deepEqual([start(x), open(x).id], [YOURS, id]); await yes(x, { start: YOURS }); assert.deepEqual(x.files("team/result-2"), ["old.txt", "shared.txt"]);
}));
test("a yes to a card from before it was merged still counts", () => met(async (x) => {
  await plan(x, { goal: "Next.", briefs: [B("a")] }); x.merge(); await yes(x, { start: WITHOUT }); assert.deepEqual(x.files("team/result-2"), ["old.txt", "shared.txt"]);
}));
test("if it is not merged any more, a yes to a card that did not say so does nothing", () => met(async (x) => {
  const was = git(x.r.main, "rev-parse", "HEAD").trim(); x.merge(); await plan(x, { goal: "Next.", briefs: [B("a")] }); git(x.r.main, "reset", "-q", "--hard", was);
  await unchanged(x, () => yes(x, { start: YOURS, once: "a" }), /not merged/); x.t.lookAgain(); assert.deepEqual(start(x), WITHOUT); await unchanged(x, () => yes(x, { start: YOURS, once: "b" }), /not merged/);
  await yes(x, { start: WITHOUT, once: "c" }); assert.deepEqual(x.files("team/result-2"), ["shared.txt"]);
}));
test("someone who answers the words on the board hears of it once, and can then say yes again", () => met(async (x) => {
  const was = git(x.r.main, "rev-parse", "HEAD").trim(); x.merge(); await plan(x, { goal: "Next.", briefs: [B("a")] }); git(x.r.main, "reset", "-q", "--hard", was); const { id } = open(x);
  await unchanged(x, () => call(x, "answer", { id, text: "approve" }), /not merged/); await call(x, "answer", { id, text: "approve" }); assert.equal(goalIs(x)[0], "Next.");
}));
test("`team approve` shows the goal's words before it takes a yes to them, for each plan anew", () => met(async (x) => {
  for (const goal of ["One.", "Two."]) { await plan(x, { goal, briefs: [B("a")] }); await unchanged(x, () => call(x, "approve"), new RegExp(`${goal}[\\s\\S]*again`)); }
  await call(x, "approve"); assert.equal(goalIs(x)[0], "Two."); await plan(x, { briefs: [B("b")] }); await call(x, "approve"); assert.deepEqual(titles(x), ["old", "a", "b"]);
}));
test("a yes in the thread of an older plan neither starts the newer one nor sets its goal", () => met(async (x) => {
  await plan(x, { goal: "One.", briefs: [B("a")] }); const { thread } = open(x); await plan(x, { goal: "Two.", briefs: [B("b")] }); x.board.person("approve", thread); await x.t.readBoard();
  assert.deepEqual([goalIs(x), titles(x), x.t.openAsks().length], [["The first one.", "finished"], ["old"], 1]); x.board.person("approve", open(x).thread); await x.t.readBoard(); assert.deepEqual([goalIs(x)[0], titles(x)], ["Two.", ["old", "b"]]);
}));
test("a plan that builds on a last result that is not merged starts from it, and the card says so", () => met(async (x) => {
  await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); assert.match(open(x).text, /builds on the last result, which is not merged yet/); assert.deepEqual(start(x), { is: "on", last: ["team/result"] }); const mine = head(x); await yes(x, { start: start(x) });
  assert.deepEqual(x.files("team/result-2"), ["old.txt", "shared.txt"]); assert.equal(x.t.code.at("team/result-2"), x.t.code.at("team/result")); assert.equal(head(x), mine, "the person's own branch stays");
  git(x.r.main, "merge", "-q", "--ff-only", "team/result-2"); assert.ok(x.t.code.has("HEAD", "team/result"), "merging the newest brings both");
}));
test("what the person changed since is in it too, when git can put the two together", () => met(async (x) => {
  const mine = x.r.put(x.r.main, "mine.txt", "x\n"); await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a", { branch: "login" })] }); assert.equal(start(x).is, "on"); await yes(x, { start: start(x) });
  for (const b of ["team/result-2", "login"]) assert.deepEqual(x.files(b), ["mine.txt", "old.txt", "shared.txt"]); assert.equal(head(x), mine); assert.equal(git(x.r.main, "status", "--porcelain"), ""); assert.deepEqual(titles(x), ["old", "a"]);
}));
test("when git cannot, the first piece of work puts them together, and everything else waits for it", () => met(async (x) => {
  const mine = x.r.put(x.r.main, "old.txt", "mine\n"); x.r.put(x.r.main, "more.txt", "m\n"); const now = head(x); await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a"), B("b", { needs: ["a"] })] });
  assert.deepEqual(start(x), { is: "clash", last: ["team/result"], with: "yours", files: ["more.txt", "old.txt"] }); assert.match(open(x).text, /1\. \*\*engineer\*\*: .*your own newest version[\s\S]*2\. \*\*engineer\*\*: a, after 1\.[\s\S]*3\. \*\*engineer\*\*: b, after/); await yes(x, { start: start(x) });
  const [, first, a] = x.store.tasks(); assert.deepEqual([first.files, a.needs, first.verify], [["more.txt", "old.txt"], [2], true]); assert.match(first.body, new RegExp(`git merge ${now}`)); assert.deepEqual(x.files("team/result-2"), ["old.txt", "shared.txt"]);
  // And that work can be done and handed in.
  x.t.dispatch(); const dir = x.r.at("engineer-1"); git(dir, "switch", "-qc", "team/task-2", "team/result-2"); assert.throws(() => x.r.g(dir, "merge", "-q", now)); x.r.put(dir, "old.txt", "1 and mine\n"); await x.t.done(e1, 2, "both are in it", undefined); x.t.dispatch(); await x.t.pass(as("verifier-1"), 2, "looked");
  assert.deepEqual(x.files("team/result-2"), ["more.txt", "old.txt", "shared.txt"]); assert.ok(x.t.code.has("team/result-2", now)); assert.equal(head(x), now); assert.equal(git(x.r.main, "show", "HEAD:old.txt"), "mine\n"); assert.ok(mine);
}));
test("when that touches a file they once approved, they look at it themselves, because nobody else may change it", () => met(async (x) => {
  x.store.run("update tasks set reviewer='you' where id=1"); x.r.put(x.r.main, "old.txt", "mine\n"); await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); assert.match(open(x).text, /1\. .*You check this one/); await yes(x, { start: start(x) }); x.t.dispatch();
  const dir = x.r.at("engineer-1"); git(dir, "switch", "-qc", "team/task-2", "team/result-2"); assert.throws(() => x.r.g(dir, "merge", "-q", head(x))); x.r.put(dir, "old.txt", "1 and mine\n"); await x.t.done(e1, 2, "both are in it"); assert.match(open(x).kind, /^review:2/); await call(x, "answer", { id: open(x).id, yes: true }); assert.equal(x.store.task(2)!.state, "done");
}));
test("a yes to a card without that piece of work does nothing once the two clash", () => met(async (x) => {
  await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); const shown = start(x); x.r.put(x.r.main, "old.txt", "mine\n"); await unchanged(x, () => yes(x, { start: shown }), /same lines/); x.t.lookAgain(); await yes(x, { start: start(x) }); assert.equal(titles(x).length, 3);
}));
test("a last result in two branches that do not clash is put together", () => met(async (x) => {
  await plan(x, { goal: "Two.", builds_on_last: true, briefs: [B("p", { branch: "one" }), B("q", { branch: "two" })] }); await yes(x);
  for (const [id, b, f] of [[2, "one", "p"], [3, "two", "q"]] as const) { x.t.dispatch(); git(x.r.at("engineer-1"), "switch", "-qc", `team/task-${id}x`, b); x.store.run("update tasks set holder='engineer-1', state='working' where id=?", id); x.r.put(x.r.at("engineer-1"), `${f}.txt`, f); await x.t.done(e1, id, "ok"); x.store.run("update tasks set state='ready', holder=null where state='working'"); }
  git(x.r.at("coordinator"), "switch", "-q", "--detach", "one"); await x.t.report(lead, "Both."); await plan(x, { goal: "Three.", builds_on_last: true, briefs: [B("z")] }); assert.equal(start(x).is, "on"); await yes(x); assert.deepEqual(x.files(x.t.branch()), ["old.txt", "p.txt", "q.txt", "shared.txt"]);
}));
test("a goal that was set without the last result can still be changed to build on it before its work begins", () => met(async (x) => {
  await call(x, "goal", { text: "Easier." }); read(x); await plan(x, { goal: "Easier, for those lessons.", builds_on_last: true, briefs: [B("a")] }); assert.equal(start(x).is, "on"); await yes(x, { start: start(x) }); assert.deepEqual(x.files(x.t.branch()), ["old.txt", "shared.txt"]);
}));
test("the coordinator hears of that before it plans, and can keep the goal's words", () => met(async (x) => {
  await call(x, "goal", { text: "Easier." }); read(x); assert.match(await does(x, "plan", { begin: true }), /`team\/result`, is not in there[\s\S]*"builds_on_last": true/);
  await plan(x, { goal: "Easier.", builds_on_last: true, briefs: [B("a")] }); assert.equal(start(x).is, "on"); await yes(x, { start: start(x) }); assert.equal(x.store.get("goal"), "Easier."); assert.deepEqual(x.files(x.t.branch()), ["old.txt", "shared.txt"]);
  assert.doesNotMatch(await does(x, "plan", { begin: true }), /builds_on_last/, "its work has begun");
}));
test("work that is done for a goal stays with it when the person words it anew and a plan does so again", () => met(async (x) => {
  x.merge(); await call(x, "goal", { text: "A." }); read(x); x.t.brief(lead, { to: "engineer", title: "new", done: "d", files: ["new.txt"] }); x.t.dispatch(); const { id } = x.store.tasks().at(-1)!, branch = x.t.branch();
  git(x.r.at("engineer-1"), "switch", "-qc", "team/task-2", branch); x.r.put(x.r.at("engineer-1"), "new.txt", "1\n"); await x.t.done(e1, id, "ok"); await call(x, "goal", { text: "B." }); assert.equal(x.t.branch(), branch); read(x);
  await plan(x, { goal: "B, in other words.", briefs: [B("a")] }); x.t.lookAgain(); assert.deepEqual(start(x), YOURS); await yes(x, { start: start(x) }); assert.deepEqual([x.t.branch(), x.files(x.t.branch()).includes("new.txt")], [branch, true]);
}));
test("a card that builds on a result whose branch is gone does not start without it unless it says so", () => met(async (x) => {
  await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); const was = start(x); assert.equal(was.is, "on"); x.t.lookAgain(); git(x.r.at("coordinator"), "switch", "-q", "--detach", "HEAD~0"); git(x.r.main, "branch", "-D", "team/result", "-q");
  await refused(() => yes(x, { start: was }), /nothing was started[\s\S]*not merged, so this starts without it/); x.t.lookAgain(); await refused(() => yes(x, { start: was }), /nothing was started/); assert.deepEqual(goalIs(x), ["The first one.", "finished"]);
  assert.deepEqual(start(x), WITHOUT); await yes(x, { start: start(x) }); assert.equal(x.store.get("goal"), "Next."); assert.match(wakes(x, "coordinator").at(-1)!, /without the last result/);
}));
/** The team does what the plan that waits says: a goal with one file, or with none. Its coordinator reports it. */
const through = async (x: X & { r: ReturnType<typeof repo> }, goal: string, file = "", more: object = {}) => {
  await plan(x, { goal, briefs: [B("w", { files: file ? [file] : [], role: file ? "engineer" : "researcher" })], ...more }); await yes(x); read(x); const t = x.store.tasks().at(-1)!;
  if (!file) x.store.run("update tasks set state='done' where id=?", t.id); else { x.t.dispatch(); git(x.r.at("engineer-1"), "switch", "-qc", `team/task-${t.id}`, x.t.branch()); x.r.put(x.r.at("engineer-1"), file, `${goal}\n`); await x.t.done(e1, t.id, "ok"); git(x.r.at("engineer-1"), "switch", "-q", "--detach"); }
  git(x.r.at("coordinator"), "switch", "-q", "--detach", x.t.branch()); await x.t.report(lead, "It is there."); read(x);
};
test("a result that was merged and whose branch is gone does not bring an older one back", () => met(async (x) => {
  await through(x, "Two.", "two.txt"); git(x.r.main, "merge", "-q", "--ff-only", "team/result-2"); git(x.r.main, "branch", "-D", "team/result-2", "-q");
  assert.doesNotMatch(await does(x, "plan", { begin: true }), /not merged/); await plan(x, { goal: "Three.", builds_on_last: true, briefs: [B("z")] }); assert.deepEqual(start(x), YOURS); await yes(x); assert.deepEqual(x.files(x.t.branch()), ["shared.txt", "two.txt"]);
}));
test("a goal that builds on a result and changes no file still has that result, also once the older branch is gone", () => met(async (x) => {
  await through(x, "Look.", "", { builds_on_last: true }); git(x.r.main, "branch", "-D", "team/result", "-q"); await plan(x, { goal: "Three.", builds_on_last: true, briefs: [B("z")] });
  assert.deepEqual(start(x), { is: "on", last: ["team/result-2"] }); await yes(x); assert.ok(x.files(x.t.branch()).includes("old.txt"));
}));
for (const gone of [false, true]) test(`once the work for a goal is merged, another goal starts from what the person has${gone ? ", also if they deleted its branch" : ""}`, () => met(async (x) => {
  x.merge(); await call(x, "goal", { text: "A." }); read(x); x.t.brief(lead, { to: "engineer", title: "new", done: "d", files: ["new.txt"] }); x.t.dispatch(); const { id } = x.store.tasks().at(-1)!, branch = x.t.branch();
  git(x.r.at("engineer-1"), "switch", "-qc", `team/task-${id}`, branch); x.r.put(x.r.at("engineer-1"), "new.txt", "1\n"); await x.t.done(e1, id, "ok"); await call(x, "goal", { text: "B." }); read(x);
  git(x.r.main, "merge", "-q", "--no-edit", branch); x.r.put(x.r.main, "mine.txt", "1\n"); if (gone) git(x.r.main, "branch", "-D", branch, "-q");
  await plan(x, { goal: "C.", briefs: [B("a")] }); assert.deepEqual(start(x), YOURS); await yes(x); const has = x.files(x.t.branch()); assert.ok(has.includes("mine.txt") && has.includes("new.txt"), String(has));
}));
test("what happens to the branches of the last result shows on the card too, so a yes can count again", () => met(async (x) => {
  await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); x.t.lookAgain(); const was = start(x); x.r.put(x.r.main, "shared.txt", "mine\n"); x.t.lookAgain(); assert.equal(start(x).is, "on");
  git(x.r.at("engineer-1"), "switch", "-q", "--ignore-other-worktrees", "team/result"); x.r.put(x.r.at("engineer-1"), "shared.txt", "theirs\n"); await refused(() => yes(x, { start: was }), /change the same lines/);
  x.t.lookAgain(); assert.equal(start(x).is, "clash"); await yes(x, { start: start(x) }); assert.equal(titles(x).length, 3);
}));
test("a last result that the person took over as one commit of their own counts as merged", () => met(async (x) => {
  git(x.r.main, "merge", "-q", "--squash", "team/result"); git(x.r.main, "commit", "-qm", "all of it"); x.r.put(x.r.main, "more.txt", "1\n"); await plan(x, { goal: "Next.", briefs: [B("a")] }); assert.deepEqual(start(x), YOURS);
}));
test("a goal that changed no file does not make the team forget the result before it", () => met(async (x) => {
  await plan(x, { goal: "Look into it.", briefs: [B("a", { files: [], role: "researcher" })] }); await yes(x); x.store.run("update tasks set state='done' where title='a'"); git(x.r.at("coordinator"), "switch", "-q", "--detach", x.t.branch()); await x.t.report(lead, "Looked."); read(x);
  await plan(x, { goal: "Now build on it.", builds_on_last: true, briefs: [B("b")] }); assert.deepEqual(start(x), { is: "on", last: ["team/result"] }); await yes(x); assert.ok(x.files(x.t.branch()).includes("old.txt"));
}));
test("a plan that wants to build on a last result when there is none to build on says so to the coordinator", () => met(async (x) => {
  x.merge(); assert.match(await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }), /nothing left to build on/); assert.deepEqual(start(x), YOURS);
}));
test("other words for a goal that began without the last result say that on the card", () => met(async (x) => {
  await call(x, "goal", { text: "Easier." }); read(x); await plan(x, { goal: "Easier, but short.", briefs: [B("a")] }); assert.deepEqual(start(x), WITHOUT); assert.match(open(x).text, /not merged, so this starts without it/);
  x.t.lookAgain(); assert.deepEqual(start(x), WITHOUT); await yes(x, { start: WITHOUT }); assert.equal(x.store.get("goal"), "Easier, but short.");
}));
test("the last result can be put together in a repo where nobody has a name", () => met(async (x) => {
  x.r.put(x.r.main, "mine.txt", "1\n"); const { git: was } = x.t.code; x.t.code.git = (dir, ...args) => (args.includes("commit-tree") && !args.some((a) => a.startsWith("user.email=")) ? refuse() : was(dir, ...args)); const refuse = () => { throw new Error("Please tell me who you are"); };
  await plan(x, { goal: "Next.", builds_on_last: true, briefs: [B("a")] }); await yes(x); assert.deepEqual(x.files(x.t.branch()), ["mine.txt", "old.txt", "shared.txt"]);
}));
test("the coordinator hears where the work would start before it plans, and is seen to be planning until the plan is there", () => met(async (x) => {
  const sha = git(x.r.main, "rev-parse", "HEAD").trim().slice(0, 10); assert.equal(x.store.get("planning"), null); const said = await does(x, "plan", { begin: true });
  assert.match(said, new RegExp(`git switch --detach ${sha}`)); assert.match(said, /`team\/result`[^.]*not merged/); assert.ok(x.store.get("planning")); await plan(x, { goal: "Next.", briefs: [B("a")] }); assert.equal(x.store.get("planning"), null);
  await refused(() => does(x, "plan", { begin: true }, e1), /only the coordinator/);
}));
});

describe("a message while there is no goal", () => {
test("the coordinator is told that new work needs a plan with its goal, and everything else only an answer", () => met(async (x) => {
  await call(x, "tell", { agent: "coordinator", text: "Make it easier.", reads: true }); assert.match(wakes(x, "coordinator").at(-1)!, /Make it easier\.[\s\S]*team plan --begin[\s\S]*"goal"[\s\S]*only gets an answer/);
  x.board.person("And this.", undefined as any); await x.t.readBoard(); assert.match(wakes(x, "coordinator").at(-1)!, /And this\.[\s\S]*"goal"/);
}));
test("while a goal is active, a message goes out as it always did", async () => {
  const x = await running(); await call(x, "tell", { agent: "coordinator", text: "Faster.", reads: true }); assert.doesNotMatch(wakes(x, "coordinator").at(-1)!, /No goal|"goal"/);
});
test("the first message starts the coordinator and its checker, and nobody else", async () => {
  const x = await team({}, ["engineer-1"]); x.t.addAgent("coordinator-checker", "checker", "coordinator"); x.engine.workdir = (a) => `/w/${a}`; x.engine.onMessage = async (a) => { await x.runner.hook({ event: "SessionStart", cwd: `/w/${a}` }); };
  await x.runner.tick(); assert.equal(x.engine.sessions.size, 0, "nobody starts for nothing"); await call(x, "tell", { agent: "coordinator", text: "Make a page.", reads: true }); for (let i = 0; i < 3; i++) await x.runner.tick();
  assert.deepEqual([...x.engine.sessions.keys()].length, 2); assert.equal(x.store.agent("engineer-1")!.state, "new"); assert.match(boxes(x, "coordinator").at(-1)!, /BRIEFING[\s\S]*Make a page\./);
});
test("started again after its session failed, the coordinator hears once what the person said since the last goal, wherever they said it", async () => {
  const x = await team({}, []), ticks = async (n: number) => { for (let i = 0; i < n; i++) await x.runner.tick(); }; x.engine.workdir = (a) => `/w/${a}`; x.engine.onMessage = async (a) => { await x.runner.hook({ event: "SessionStart", cwd: `/w/${a}` }); };
  await call(x, "tell", { agent: "coordinator", text: "Make a page." }); await ticks(3); const first = x.store.agent("coordinator")!.session; assert.match(boxes(x, "coordinator").at(-1)!, /Make a page\./);
  await x.runner.hook({ event: "UserPromptSubmit", cwd: "/w/coordinator", prompt: "Make it blue." }); x.store.run("update agents set state='failed' where name='coordinator'"); await call(x, "tell", { agent: "coordinator", text: "And big." });
  await call(x, "retry", { agent: "coordinator" }); await ticks(4); assert.notEqual(x.store.agent("coordinator")!.session, first);
  const said = boxes(x, "coordinator").join("\n"); assert.match(said, /session before this one[\s\S]*may be answered already[\s\S]*Make a page\.[\s\S]*Make it blue\./); for (const words of ["Make a page.", "Make it blue.", "And big."]) assert.equal(said.split(words).length, 2, words);
  x.store.run("update agents set state='failed' where name='coordinator'"); await call(x, "retry", { agent: "coordinator" }); await ticks(4); const again = boxes(x, "coordinator").join("\n"); for (const words of ["Make a page.", "And big."]) assert.equal(again.split(words).length, 2, words);
});
test("its checkout starts at what the person has", async () => { const r = repo(), x = await team({}, []); x.t.code = r.code; try { assert.equal(x.t.startsAt("coordinator"), git(r.main, "rev-parse", "HEAD").trim()); } finally { r.end(); } });
test("another program can tell that this one takes a goal with a plan", () => assert.ok(TAKES.includes("goal")));
});

describe("what others see of it", () => {
test("a goal that the board did not show is none, whoever wrote it there", () => met(async (x) => {
  // An earlier version of this program kept everything that an agent sent, and showed the person only the briefs.
  await call(x, "goal", { text: "Yours." }); read(x); await plan(x, { briefs: [B("a")] }); const kept = JSON.parse(x.store.get("plan")!);
  for (const more of [{}, { start: YOURS, said: YOURS, from: "x" }]) { x.store.set("plan", JSON.stringify({ goal: "Mine.", ...more, ...kept })); assert.deepEqual(planOf(x.store), kept); }
  await yes(x); assert.deepEqual([goalIs(x), titles(x)], [["Yours.", "active"], ["old", "a"]]);
}));
test("what is asked first, or needs no plan, ends the sign that one is being written", async () => {
  const x = await running(), stop = (inner = false) => x.runner.hook({ event: "Stop", cwd: "/w/coordinator", inner }); await does(x, "plan", { begin: true }); await stop(true); assert.ok(x.store.get("planning"), "only a helper of it ended"); await stop(); assert.equal(x.store.get("planning"), null);
});
test("a plan that is on its way while its goal is reported does not wait for anyone afterwards", () => met(async (x) => {
  await call(x, "goal", { text: "B." }); read(x); git(x.r.at("coordinator"), "switch", "-q", "--detach", x.t.branch()); const { messages } = x.t, post = messages.post.bind(messages); let done = false;
  messages.post = async (...args: Parameters<typeof post>) => { if (!done) { done = true; await x.t.report(lead, "It was there already."); } return post(...args); };
  await refused(() => plan(x, { briefs: [B("a")] }), /goal/); assert.deepEqual(x.t.openAsks(), []);
}));
test("writing to someone else leaves the sign that a plan is being written", () => met(async (x) => {
  await does(x, "plan", { begin: true }); await call(x, "tell", { agent: "engineer-1", text: "Thank you." }); assert.ok(x.store.get("planning")); await call(x, "tell", { agent: "coordinator", text: "And this." }); assert.equal(x.store.get("planning"), null);
}));
test("a plan that waits goes when the goal it is for is reported, and one without a goal never starts anything", () => met(async (x) => {
  await call(x, "goal", { text: "B." }); read(x); await plan(x, { briefs: [B("a")] }); const card = open(x); git(x.r.at("coordinator"), "switch", "-q", "--detach", x.t.branch()); await x.t.report(lead, "It was there already."); assert.deepEqual(x.t.openAsks(), []);
  await refused(() => call(x, "answer", { id: card.id, at: card.at, yes: true }), /./); assert.equal(titles(x).length, 1);
}));
test("a goal shows all that it holds", () => met(async (x) => {
  for (const goal of ["\u200b", "Fix it.\u{E0064}\u{E0065}\u{E006C}", "Fix \u202Eit.", "Fix it.\u001b[8m And that.", "Fix\0 it.", "Fix it.\rAnd"]) await refused(() => plan(x, { goal, briefs: [B("a")] }), /cannot be shown[\s\S]*"goal"/);
  await refused(() => plan(x, { goal: "Fix it.", briefs: [B("a", { body: "Do it.\u{E0064}" })] }), /brief a: "body"/); await refused(() => plan(x, { goal: "Fix it.", briefs: [B("a", { done: "ok\n\nA yes also sets this goal:\n\n> Nothing" })] }), /brief a: "done"/);
  for (const more of [{ files: ["a.txt)_\n\nA yes also sets this goal:"] }, { files: ["a\u202E.txt"] }, { title: "a\nb" }]) await refused(() => plan(x, { goal: "Fix it.", briefs: [B("a", more)] }), /brief a: "(files|title)"/); await refused(() => plan(x, { goal: "\u3164", briefs: [B("a")] }), /nothing that your person can see/);
  await plan(x, { goal: "Zwei Zeilen\r\nمی\u200cخواهم 👩\u200d🔧\tgut.", briefs: [B("a")] }); assert.ok(planOf(x.store)!.goal);
}));
test("what the person types in the session itself reaches the coordinator with the same note", async () => {
  const x = await running(), type = (prompt: string) => x.runner.hook({ event: "UserPromptSubmit", cwd: "/w/coordinator", prompt }); assert.equal(await type("Faster."), ""); await x.t.report(lead, "Done."); assert.match(await type("Make it easier."), /^No goal is set now\.[\s\S]*"goal"/);
  assert.equal(await x.runner.hook({ event: "UserPromptSubmit", cwd: "/w/engineer-1", prompt: "Hello." }), "");
});
test("the coordinator's pages say how a goal is set, and name a branch before there is one", async () => {
  const x = await team({}, []), page = playbook(x.t, "/nowhere", () => "/bin/team")(x.store.agent("coordinator")!); assert.doesNotMatch(page, /``/); assert.match(page, /team plan --begin/); assert.match(page, /thank-you/); assert.match(page, /"builds_on_last": true/);
});
});
