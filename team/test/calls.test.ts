import { test } from "node:test";
import assert from "node:assert/strict";
import { command } from "../src/core/commands.ts";
import { boxes, e1, lead, running, wakes, you } from "./helpers.ts";

// What another program on this computer needs when it passes on what the person taps and writes.
const noo = (f: () => unknown, why: RegExp) => assert.rejects(async () => f(), why);
const PLAN = { briefs: [{ key: "a", role: "engineer", title: "one", done: "d", files: ["a.ts"] }] };
const REVIEW = { to: "engineer", title: "the tests", done: "d", files: ["t.ts"], reviewer: "you" };
type X = Awaited<ReturnType<typeof running>>;
const call = (x: X, cmd: string, args: object) => command(x.t, you, cmd, args), open = (x: X) => x.t.openAsks()[0];
/** A piece of work that waits for the person. */
async function handedIn() { const x = await running(); x.t.brief(lead, REVIEW); await x.runner.tick(); x.repo.head = "abc1234"; x.repo.changed = ["t.ts"]; await x.t.done(e1, 1, "ran them"); return { x, ask: open(x).id as number }; }

test("words that are meant as changes never approve a plan, whatever they say", async () => {
  for (const text of ["yes", "ok", "Approve.", "go ahead"]) {
    const x = await running({}, []); await x.t.plan(lead, PLAN); await call(x, "answer", { id: open(x).id, text, yes: false });
    assert.equal(x.store.tasks().length, 0, text); assert.equal(x.store.get("plan"), null); assert.equal(x.t.openAsks().length, 0); assert.match(wakes(x, "coordinator").at(-1)!, new RegExp(`answering[\\s\\S]*\n${text}`));
  }
});
test("words that are meant as changes never pass a piece of work", async () => {
  const { x, ask } = await handedIn(); assert.match(await call(x, "answer", { id: ask, text: "ok", yes: false }), /goes back/); assert.equal(x.store.task(1)!.state, "ready"); assert.equal(x.store.task(1)!.note, "ok");
});
test("a yes needs no words, and approves exactly the plan that it names", async () => {
  const x = await running({}, []); await x.t.plan(lead, PLAN); const old = open(x).id; await x.t.plan(lead, { briefs: [{ ...PLAN.briefs[0], title: "two" }] });
  await noo(() => call(x, "answer", { id: old, yes: true }), /no open question/); assert.equal(x.store.tasks().length, 0);
  assert.match(await call(x, "answer", { id: open(x).id, yes: true }), /approved/); assert.deepEqual(x.store.tasks().map((t) => t.title), ["two"]);
  await noo(() => x.t.answer(lead, 1, "", true), /only your person/); await noo(() => x.t.answer(you, 1, ""), /empty/);
});
test("a yes to a piece of work brings it in", async () => { const { x, ask } = await handedIn(); assert.match(await call(x, "answer", { id: ask, yes: true }), /is done/); assert.equal(x.store.task(1)!.state, "done"); });
test("without that, a plain yes in words approves as it always did", async () => { const x = await running({}, []); await x.t.plan(lead, PLAN); await call(x, "answer", { id: open(x).id, text: "yes" }); assert.equal(x.store.tasks().length, 1); });
test("whoever calls can tell a question that is no longer open from everything else", async () => {
  const x = await running(); await assert.rejects(call(x, "answer", { id: 9, text: "x" }), (e: any) => e.gone === true); await assert.rejects(call(x, "tell", { agent: "nobody", text: "x" }), (e: any) => !e.gone);
});

test("a yes deals with whatever else the team asks: a failed session, its hours, a thread that rests, its limit", async () => {
  const x = await running(), ask = async (kind: string, thread?: string) => { await x.t.askPerson("runner", "?", kind, thread); return x.t.openAsks().at(-1)!.id; };
  x.store.run("update agents set state='failed' where name='engineer-1'"); assert.match(await call(x, "answer", { id: await ask("agent:engineer-1"), yes: true }), /started again/); assert.equal(x.store.agent("engineer-1")!.state, "new");
  x.store.set("paused", "hours"); await call(x, "answer", { id: await ask("hours"), yes: true }); assert.equal(x.store.get("paused"), null);
  const later = Date.now() + 3600_000, p = await x.t.say("engineer-1", "hello"); x.store.run("insert or replace into threads(id, rests_until) values(?,?)", p.thread, later); x.t.wake("engineer-2", "held back", "talk", later);
  await call(x, "answer", { id: await ask("loop", p.thread), yes: true }); assert.ok(x.t.waiting("engineer-2").some((w) => w.text === "held back"));
  const before = wakes(x, "coordinator").length; await call(x, "answer", { id: await ask("limit"), yes: true }); assert.equal(wakes(x, "coordinator").filter((w) => /answering/.test(w)).length, 0, "a limit that was seen needs nobody"); assert.ok(before <= wakes(x, "coordinator").length);
  assert.equal(x.t.openAsks().length, 0); const id = await ask("quiet"); await noo(() => call(x, "answer", { id, yes: true }), /in words/); assert.equal(x.t.openAsks().length, 1);
});

test("the same call counts once, also when its answer was lost", async () => {
  const x = await running(), told = () => x.store.one("select count(*) n from wakes where agent='engineer-1' and text like '%use tabs%'")!.n;
  const [a, b] = await Promise.all([call(x, "tell", { agent: "engineer-1", text: "use tabs", once: "k1" }), call(x, "tell", { agent: "engineer-1", text: "use tabs", once: "k1" })]);
  assert.equal(a, b); assert.equal(await call(x, "tell", { agent: "engineer-1", text: "use tabs", once: "k1" }), a); assert.equal(told(), 1);
  await call(x, "tell", { agent: "engineer-1", text: "use tabs", once: "k2" }); assert.equal(told(), 2);
  const first = await call(x, "goal", { text: "more", once: "g" }), branches = x.repo.branches.length; assert.equal(await call(x, "goal", { text: "more", once: "g" }), first); assert.equal(x.repo.branches.length, branches);
  await x.t.plan(lead, PLAN); const id = open(x).id; await call(x, "answer", { id, yes: true, once: "p" }); assert.match(await call(x, "answer", { id, yes: true, once: "p" }), /approved/); assert.equal(x.store.tasks().length, 1);
});
test("a call that was refused can be sent again", async () => {
  const x = await running({}, []); await noo(() => call(x, "tell", { agent: "engineer-1", text: "hi", once: "k" }), /no agent/); x.t.addAgent("engineer-1", "engineer"); assert.match(await call(x, "tell", { agent: "engineer-1", text: "hi", once: "k" }), /told/);
});
test("a program that ends right after a call was taken knows it when it is back", async () => {
  const x = await running(); x.store.run("insert into once(id, at) values('k', 1)"); assert.match(await call(x, "tell", { agent: "engineer-1", text: "hi", once: "k" }), /arrived/); assert.deepEqual(wakes(x, "engineer-1"), []);
});
test("a call that is not from the person is never remembered", async () => { const x = await running(); await command(x.t, e1, "post", { text: "hi", once: "k" }); await command(x.t, e1, "post", { text: "again", once: "k" }); assert.equal(x.board.posts.filter((p) => p.author === "engineer-1").length, 2); });
test("a message is there before the board knows, and a board that is out does not lose it", async () => {
  const x = await running(); x.board.post = async () => { throw new Error("out"); };
  assert.match(await call(x, "tell", { agent: "engineer-1", text: "use tabs", reads: true, once: "k" }), /told/); assert.equal(wakes(x, "engineer-1").length, 1);
});

test("an agent hears where its person reads the answer, and that is true for both ways to write", async () => {
  const x = await running(); await call(x, "tell", { agent: "engineer-1", text: "why tabs?" }); assert.match(wakes(x, "engineer-1")[0], /they do not see what you say there[\s\S]*team post/);
  await call(x, "tell", { agent: "engineer-2", text: "why tabs?", reads: true }); const [w] = wakes(x, "engineer-2"); assert.match(w, /^From your person:\nwhy tabs\?\n\n\(They read this session/); assert.doesNotMatch(w, /team post|do not see/);
  assert.equal(x.board.posts.at(-1)!.text, "your person told engineer-2: why tabs?", "the others still know");
});
test("a yes in a message approves nothing, and the coordinator is told so", async () => {
  const x = await running({}, []); await x.t.plan(lead, PLAN); await call(x, "tell", { agent: "coordinator", text: "yes", reads: true });
  assert.equal(x.store.tasks().length, 0); assert.equal(x.t.openAsks().length, 1); assert.match(wakes(x, "coordinator").at(-1)!, /does not approve your plan/);
});
test("a goal is set only on top of the one that was seen", async () => {
  const x = await running({}, []), last = x.store.one("select max(id) id from log where kind='goal'")!.id; await noo(() => call(x, "goal", { text: "two", after: last - 1 }), /another goal/); assert.equal(x.store.get("goal"), "ship it");
  await call(x, "goal", { text: "two", after: last }); assert.equal(x.store.get("goal"), "two"); await noo(() => call(x, "goal", { text: "three", after: last }), /another goal/);
});

test("the coordinator can send two to four short answers along with a question", async () => {
  const x = await running(), ask = (answers: unknown, text = "Which one?") => command(x.t, lead, "ask", { text, answers });
  await ask(["The first", "Both"]); const q = open(x); assert.equal(q.text, "Which one?"); assert.deepEqual(JSON.parse(q.answers), ["The first", "Both"]);
  assert.match(x.board.posts.at(-1)!.text, /Which one\? \(The first \/ Both\)/); assert.match(await command(x.t, you, "status"), /Which one\? \(The first \/ Both\)/);
  for (const [bad, why] of [[["one"], /two to four/], [["a", "b", "c", "d", "e"], /two to four/], [["a", "a"], /different/], [["a", " "], /empty/], [["a", "x".repeat(61)], /60/], ["a", /two to four/]] as const) await noo(() => ask(bad), why);
  assert.equal(x.t.openAsks().length, 1); await ask(undefined, "And why?"); await ask([], "And when?"); assert.deepEqual(x.t.openAsks().slice(1).map((o) => o.answers), ["", ""]);
  await call(x, "answer", { id: q.id, text: "Both" }); await x.runner.tick(); assert.match(boxes(x, "coordinator").at(-1)!, /answering "Which one\?"[\s\S]*Both/);
});
test("answers from anyone else go along to whoever they ask", async () => { const x = await running(); await command(x.t, e1, "ask", { text: "Tabs?", answers: ["Tabs", "Spaces"] }); assert.match(x.board.posts.at(-1)!.text, /Tabs\? \(Tabs \/ Spaces\)/); });
