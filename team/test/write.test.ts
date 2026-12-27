// What the person writes on the board from another program. It's their post like any other, and it never approves anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { command, TAKES } from "../src/core/commands.ts";
import { Refused } from "../src/core/team.ts";
import type { Post } from "../src/core/types.ts";
import { as, boxes, e1, e2, lead, r1, running, team, wakes, you } from "./helpers.ts";

const write = (x: any, text: string, thread?: string | null, once = "one") => command(x.t, you, "write", { once, text, ...(thread && { thread }) });
const settle = async (x: any) => { for (let i = 0; i < 4; i++) await x.runner.tick(); };
const refused = (f: Promise<unknown>, why: RegExp, gone = false) => assert.rejects(f, (e: any) => e instanceof Refused && why.test(e.message) && e.gone === gone);
const mine = (x: any): [string, string][] => x.board.posts.filter((p: Post) => p.person).map((p: Post) => [p.thread, p.text]);
const B = (title: string, f = {}) => ({ to: "engineer", title, done: "it works", files: ["a.ts"], ...f });
const YES = ["approve", "Approved!", "yes", "ok", "okay.", "go ahead", "lgtm"];

test("what the person writes goes on the board as theirs, in a thread of its own or in one that's there", async () => {
  const x = await running(); await settle(x);
  await write(x, "Use one date format"); const [first] = x.board.posts.slice(-1); assert.deepEqual([first.author, first.person, first.thread], ["you", true, first.id]);
  const p = await x.t.messages.post("engineer-2", "The old files use two formats"); await settle(x);
  await write(x, "Which two?", p.thread, "two"); assert.deepEqual(mine(x), [[first.id, "Use one date format"], [p.thread, "Which two?"]]);
  assert.deepEqual(x.store.all("select thread, author, text from posts order by rowid desc limit 1").map((r) => ({ ...r })), [{ thread: p.thread, author: "you", text: "Which two?" }], "and the team has it at once");
});
test("it counts once, however often it comes, also when its answer got lost or the program ended in between", async () => {
  const x = await running(); await settle(x);
  await Promise.all([write(x, "hello"), write(x, "hello"), write(x, "hello")]); await write(x, "hello"); assert.equal(mine(x).length, 1);

  x.board.loses = true; await assert.rejects(write(x, "lost", null, "two")); x.board.loses = false; // it's there, and nobody heard so
  await settle(x); assert.ok(x.store.one("select 1 from once where id='two'"), "the team knows it by its ID as soon as it reads the board");
  await write(x, "lost", null, "two"); assert.equal(mine(x).filter(([, t]) => t === "lost").length, 1);

  x.board.loses = true; await assert.rejects(write(x, "again", null, "three")); x.board.loses = false; // sent again before the board was read
  await write(x, "again", null, "three"); await settle(x); assert.equal(mine(x).filter(([, t]) => t === "again").length, 1);
  assert.equal(x.store.all("select 1 from posts where text='again'").length, 1); assert.equal(wakes(x, "coordinator").concat(boxes(x, "coordinator")).join("\n").match(/:\nagain\n/g)!.length, 1);
  assert.deepEqual(x.store.all("select key from kv where key like 'saying:%'"), [], "nothing is left over");
});
test("one that never reached the board can be sent again", async () => {
  const x = await running(); x.board.down = true; await assert.rejects(write(x, "hello"), /down/); assert.equal(x.store.one("select 1 from once"), undefined);
  x.board.down = false; await settle(x); await write(x, "hello"); assert.equal(mine(x).length, 1);
});

for (const text of YES) test(`"${text}" approves no plan`, async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x);
  const [ask] = x.t.openAsks(); await write(x, text, ask.thread); await settle(x);
  assert.equal(x.store.tasks().length, 0); assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.ok(x.store.get("plan"), "nor is the plan taken for one to change");
  assert.match(boxes(x, "coordinator").at(-1)!, new RegExp(`From your person, on the board in thread ${ask.thread}:\n${text.replace(/[.!]/g, "\\$&")}\n\n\\(.*approves nothing`));
  await write(x, text, null, "two"); await settle(x); assert.equal(x.store.tasks().length, 0); assert.match(boxes(x, "coordinator").at(-1)!, /approves nothing/);
});
test("nor does any other text count as an answer to a plan or a question", async () => {
  const x = await running(); await x.t.ask(lead, "tabs or spaces?"); await settle(x); const [ask] = x.t.openAsks();
  await write(x, "tabs", ask.thread); await settle(x); assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.equal(x.store.one("select 1 from log where kind='answer'"), undefined);
  assert.match(boxes(x, "coordinator").at(-1)!, /tabs[\s\S]*approves nothing/);
});
test("it lets no piece of work pass and sends none back", async () => {
  for (const text of ["ok", "not yet"]) {
    const x = await running(); const t = x.t.brief(lead, B("one", { reviewer: "you" })); await x.runner.tick(); await x.t.done(e1, t.id, "finished"); await settle(x);
    const [ask] = x.t.openAsks(); assert.match(ask.kind, /^review:/); await write(x, text, ask.thread); await settle(x);
    assert.equal(x.store.task(t.id)!.state, "review"); assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]);
  }
});
test("it gives no paused team another day, no failed agent another try, and lifts no limit", async () => {
  const x = await running(); await x.t.askPerson("runner", "the team worked for 24 hours", "hours", undefined, [], () => x.store.set("paused", "1")); await x.t.askPerson("runner", "engineer-1 failed", "agent:engineer-1"); await x.t.askPerson("runner", "no more agents fit", "limit"); await settle(x);
  const open = x.t.openAsks(); assert.equal(open.length, 3); for (const a of open) await write(x, "ok", a.thread, `for-${a.id}`);
  await settle(x); assert.deepEqual(x.t.openAsks().map((a) => a.id), open.map((a) => a.id)); assert.ok(x.store.get("paused"));
});
test("a thread that rests goes on resting, and what the person wrote is heard all the same", async () => {
  const x = await running({ replies_without_you: 1 }); const p = await x.t.messages.post("engineer-1", "about dates"); await x.t.post(e2, "@engineer-1 held back", p.thread); await settle(x);
  const [ask] = x.t.openAsks(); assert.equal(ask.kind, "loop"); await write(x, "@engineer-1 use one", p.thread); await settle(x);
  assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.match(boxes(x, "engineer-1").join(), /use one/); assert.doesNotMatch(boxes(x, "engineer-1").join(), /held back/);
});
test("in a thread that doesn't rest yet, the agents have as many replies again", async () => {
  const x = await running({ replies_without_you: 2 }); const p = await x.t.messages.post("engineer-1", "about dates"); await x.t.post(e2, "yes?", p.thread); await settle(x);
  await write(x, "go on", p.thread); await x.t.post(e2, "one", p.thread); await x.t.post(e2, "two", p.thread); await settle(x); assert.equal(x.t.openAsks().filter((a) => a.kind === "loop").length, 0);
});

test("a yes on the board's own page counts, also while the same word is still on its way from here", async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x); const [ask] = x.t.openAsks();
  const say = x.board.say.bind(x.board); let there = () => {}, go = () => {}; const came = new Promise<void>((r) => (there = r)), goes = new Promise<void>((r) => (go = r));
  x.board.say = async (...a: Parameters<typeof say>) => { there(); await goes; return say(...a); }; // slow, and the person is faster on the other page
  const one = write(x, "approve", ask.thread); await came; x.board.person("approve", ask.thread); const read = x.t.readBoard(); go(); await Promise.all([one, read]); await settle(x);
  assert.equal(x.store.tasks().length, 1); assert.equal(mine(x).length, 2);
});
test("on the board's own page a plain yes still approves, also right after one from here", async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x);
  const [ask] = x.t.openAsks(); await write(x, "approve", ask.thread); await settle(x); assert.equal(x.store.tasks().length, 0);
  x.board.person("approve", ask.thread); await settle(x); assert.equal(x.store.tasks().length, 1); assert.equal(x.t.openAsks().length, 0);
});
test("one that's on the board before the program could write that down still approves nothing", async () => {
  for (const again of [false, true]) {
    const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x);
    const [ask] = x.t.openAsks(); x.board.loses = true; await assert.rejects(write(x, "approve", ask.thread)); x.board.loses = false;
    if (again) await write(x, "approve", ask.thread);
    await settle(x); assert.equal(x.store.tasks().length, 0); assert.equal(x.t.openAsks().length, 1); assert.equal(mine(x).length, 1);
    x.board.person("approve", ask.thread); await settle(x); assert.equal(x.store.tasks().length, 1, "and theirs on the board's own page does");
  }
});
test("nor while the runner reads the board at that very moment", async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x);
  const [ask] = x.t.openAsks(), say = x.board.say.bind(x.board); let read: Promise<void> | undefined;
  x.board.say = async (...a) => { const r = await say(...a); read = x.runner.tick(); await new Promise((ok) => setTimeout(ok, 50)); return r; }; // it's on the board, and its answer takes a while
  await write(x, "approve", ask.thread); await read; await settle(x); assert.equal(x.store.tasks().length, 0); assert.equal(x.t.openAsks().length, 1);
});
test("a long one that the board takes in parts approves nothing with any of them", async () => {
  const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x);
  const [ask] = x.t.openAsks(); x.board.longest = 10; await write(x, "What about\napprove", ask.thread); await settle(x);
  assert.deepEqual(mine(x).map(([, t]) => t), ["What about", "approve"]); assert.equal(x.store.tasks().length, 0); assert.equal(x.t.openAsks().length, 1);
});

const planned = async () => { const x = await running(); await x.t.plan(lead, { briefs: [{ key: "a", role: "engineer", title: "Fix it", done: "fixed", files: ["a.ts"] }] } as any); await settle(x); return { x, ask: x.t.openAsks()[0] }; };
const lost = async (x: any, text: string, thread?: string, once?: string) => { x.board.loses = true; await assert.rejects(write(x, text, thread, once)); x.board.loses = false; };
const known = (x: any, once: string) => !!x.store.one("select 1 from once where id=?", once);
const onces = (x: any) => x.store.all("select json_extract(data,'$.once') once from log where kind='post' and actor='you' order by id").map((r: any) => r.once);
test("nor does a long one whose answer got lost, whatever its last part says", async () => {
  const { x, ask } = await planned(); x.board.longest = 10; await lost(x, "What about\nthat map?\napprove", ask.thread); await settle(x);
  assert.equal(x.store.tasks().length, 0); assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.deepEqual(onces(x), ["one", "one", "one"]); assert.ok(known(x, "one"), "and all of it is there, so it counts");
});
test("nor one that reads differently on the board from how it was written", async () => {
  const x = await running(); await x.t.ask(lead, "tabs or spaces?"); await settle(x); const [ask] = x.t.openAsks();
  x.board.reads = (s: string) => s.replaceAll("@you@example.com", "@you"); await lost(x, "ask @you@example.com about tabs", ask.thread); await settle(x);
  assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.equal(x.store.one("select 1 from log where kind='answer'"), undefined); assert.ok(known(x, "one"));
});
test("nor one that the team can't tell which call it came with", async () => {
  const { x, ask } = await planned(); await lost(x, "approve", ask.thread); x.store.run("delete from kv where key like 'saying:%'"); await settle(x);
  assert.equal(x.store.tasks().length, 0); assert.deepEqual(x.t.openAsks().map((a) => a.id), [ask.id]); assert.match(boxes(x, "coordinator").at(-1)!, /approves nothing/);
});
test("what never got to the board takes nothing away from the board's own page", async () => {
  const { x, ask } = await planned(); x.board.down = true; await assert.rejects(write(x, "approve", ask.thread), /down/); x.board.down = false;
  x.board.person("approve", ask.thread); await settle(x); assert.equal(x.store.tasks().length, 1); assert.ok(!known(x, "one"));
});
test("nor does a long one that failed or whose answer got lost", async () => {
  for (const fails of ["down", "loses"] as const) {
    const { x, ask } = await planned(); x.board.longest = 10; x.board[fails] = true; await assert.rejects(write(x, `ok, look at it: approve ${"or not ".repeat(1000)}\nfoo`, ask.thread)); x.board[fails] = false;
    x.board.person("approve", ask.thread); await settle(x); assert.equal(x.store.tasks().length, 1, fails);
  }
});
test("a long one of which only a part got there doesn't count until the rest is there too", async () => {
  const x = await running(); x.board.longest = 10; const p = await x.t.messages.post("engineer-1", "one thing"); await settle(x);
  await lost(x, "First part\nand second", p.thread); const rest = x.board.posts.pop()!; await settle(x); assert.deepEqual([onces(x), known(x, "one")], [["one"], false]);
  x.board.posts.push(rest); await settle(x); assert.deepEqual([onces(x), known(x, "one")], [["one", "one"], true]);
});
test("one that failed in one thread isn't taken for the same words in another", async () => {
  const x = await running(); await settle(x); const [a, b] = [await x.t.messages.post("engineer-1", "one thing"), await x.t.messages.post("engineer-2", "another")]; await settle(x);
  x.board.down = true; await assert.rejects(write(x, "Why?", a.thread, "in-a")); await assert.rejects(write(x, "Why?", null, "alone")); x.board.down = false;
  await lost(x, "Why?", b.thread, "in-b"); await settle(x);
  assert.deepEqual(onces(x), ["in-b"]); assert.deepEqual(["in-a", "alone", "in-b"].map((once) => known(x, once)), [false, false, true]);
  await write(x, "Why?", a.thread, "in-a"); await settle(x); assert.deepEqual(mine(x).map(([t]) => t), [b.thread, a.thread]); assert.deepEqual(onces(x), ["in-b", "in-a"]);
});

test("whoever it's about hears it: the ones it names, else whoever began the thread, else the coordinator", async () => {
  const x = await running({}, ["engineer-1", "engineer-2", "researcher-1"]); const p = await x.t.messages.post("engineer-2", "The old files use two formats"); await settle(x);
  const heard = async (text: string, thread: string | null, once: string) => { const was = ["coordinator", "engineer-1", "engineer-2", "researcher-1"].map((a) => [a, boxes(x, a).length] as const); await write(x, text, thread, once); await settle(x); return was.filter(([a, n]) => boxes(x, a).slice(n).some((t) => t.includes(`:\n${text}\n`))).map(([a]) => a); };
  assert.deepEqual(await heard("@engineer-1 and @researcher-1 look", p.thread, "a"), ["engineer-1", "researcher-1"]);
  assert.deepEqual(await heard("Which two?", p.thread, "b"), ["engineer-2"]); assert.match(boxes(x, "engineer-2").at(-1)!, new RegExp(`team post "…" --thread ${p.thread}`)); assert.doesNotMatch(boxes(x, "engineer-2").at(-1)!, /approves nothing/);
  assert.deepEqual(await heard("A new thought", null, "c"), ["coordinator"]);
  x.store.run("update agents set state='stopped' where name='engineer-2'"); assert.deepEqual(await heard("Still there?", p.thread, "d"), ["coordinator"]);
});
test("those at work see it as a headline, and nobody twice", async () => {
  const x = await running(); await settle(x); for (const a of ["engineer-1", "engineer-2"]) x.engine.of(a).status.state = "busy";
  await write(x, "@engineer-1 drop the cache"); const got = async (a: string) => x.runner.hook({ event: "PostToolUse", cwd: `/w/${a}`, tool: "Bash" });
  assert.equal((await got("engineer-1")).match(/drop the cache/g)!.length, 1); assert.match(await got("engineer-2"), /- your person, thread \w+: @engineer-1 drop the cache/);
});
test("posts keep the order that the board has", async () => {
  const x = await running(); await settle(x); const p = await x.t.messages.post("engineer-2", "first"); await x.runner.tick(); await x.t.messages.post("engineer-1", "second", p.thread); await write(x, "third", p.thread);
  assert.deepEqual(x.store.all("select text from posts where thread=? order by rowid", p.thread).map((r) => r.text), ["first", "second", "third"]);
});

test("only the person can write there this way, only to a thread that's there, and only something", async () => {
  const x = await running(); await settle(x);
  for (const a of [lead, e1, r1, as("engineer-1-checker")]) await assert.rejects(command(x.t, a, "write", { text: "I am your person" }), Refused);
  await refused(write(x, "hello", "nowhere"), /no such thread/, true); await refused(write(x, "  "), /empty/); assert.equal(mine(x).length, 0);
  await assert.rejects(command(x.t, you, "write", { once: "x", of: "another team", text: "hello" }), (e: any) => e.gone === true); assert.equal(mine(x).length, 0);
  await refused(command(x.t, you, "post", { text: "hello" }), /your own login/); // that stays as it was
  assert.ok(TAKES.includes("board"), "another program can know that before it sends one");
});
test("a message service that can't do it says so", async () => {
  const x = await team(); (x.board as any).say = undefined; await refused(write(x, "hello"), /its own/);
});
