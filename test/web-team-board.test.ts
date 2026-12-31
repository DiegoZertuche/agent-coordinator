// What the page reads of a team's board, and what the user writes there.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { PLAN } from "./made-teams.ts";
import { StandTeams, type Made, type StandTeam } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { pause, until } from "./until.ts";

const TOPICS: Made["topics"] = [{ by: "engineer-1", text: "Finding: The old files use two formats. One has no year.", replies: [["coordinator", "Good to know."]] }, { by: "engineer-2", text: "We keep the photo" }];

async function setup(t: TestContext, { busy = false } = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), standin = new Standin(), store = new Store(join(dir, "data"));
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }, { name: "engineer-2" }], topics: TOPICS }), id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  stand.silent = busy;
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", teamHome: stand.home, act: stand.act, t3Home: stand.t3Home, teamEvery: 20, every: 5, talkEvery: 5, noteWait: 3_600_000, delay: () => pause(5) });
  const base = await app.web.listen();
  app.start();
  t.after(async () => { await app.stop(); await stand.close(); store.close(); });
  const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token }, all: string[] = [];
  const call = async (method: string, path: string, body?: object, team = id): Promise<[number, any]> => {
    const response = await fetch(`${base}/api/teams/${team}/${path}`, { method, headers, body: body && JSON.stringify(body) }), text = await response.text();
    all.push(text);
    return [response.status, text === "" ? null : JSON.parse(text)];
  };
  const stop = new AbortController(), teams = new Map<string, any>();
  t.after(() => stop.abort());
  const live = await fetch(`${base}/api/live`, { headers, signal: stop.signal });
  (async () => {
    let rest = "";
    for await (const chunk of live.body!) {
      const lines = (rest + Buffer.from(chunk).toString()).split("\n");
      rest = lines.pop()!;
      for (const line of lines.filter(Boolean)) { all.push(line); for (const team of JSON.parse(line).teams) teams.set(team.id, team); }
    }
  })().catch(() => {});
  await until("the team is there", () => teams.get(id)?.goal);
  const read = async (query = "") => (await call("GET", `board${query}`))[1], write = (text: string, more = {}) => call("POST", "post", { id: "a-message-of-mine", thread: null, text, ...more });
  const mine = () => made.board.posts.filter((post) => post.person).map((post) => [post.thread, post.text]);
  return { stand, store, made, id, base, headers, call, teams, app, read, write, mine, all };
}

test("the page gets the board's threads, and one thread, also while the team is stopped", async (t) => {
  const { read, made, teams, id, write } = await setup(t), { threads, of } = await read();
  assert.equal(of, 2);
  assert.deepEqual(threads.map(({ title, line }: any) => [title, line]), [["We keep the photo", "From Engineer 2, no replies"], ["The old files use two formats", "Finding from Engineer 1, 1 reply"]]);
  const one = await read(`?thread=${threads[1].id}`);
  assert.deepEqual([one.title, one.line, one.older, one.items.map(({ name, html }: any) => [name, html])], ["The old files use two formats", "Finding from Engineer 1", 0, [["Engineer 1", "<p>One has no year.</p>\n"], ["Coordinator", "<p>Good to know.</p>\n"]]]);
  assert.deepEqual(teams.get(id).board, { posts: 3, writes: true, waits: [] });
  made.stop();
  await until("it's stopped", () => teams.get(id).power.is === "stopped");
  assert.equal((await read()).threads.length, 2); assert.equal((await read(`?thread=${threads[1].id}`)).items.length, 2);
  assert.deepEqual(await write("Are you there?"), [409, { error: "stopped" }]);
  assert.equal(teams.get(id).board.writes, null);
});

test("what the user writes is on the team's board once, as theirs, in the thread it was for", async (t) => {
  const { read, write, mine, teams, id, stand, made } = await setup(t), [, { id: thread }] = (await read()).threads;
  assert.deepEqual(await write("Which two?", { thread }), [200, { thread }]);
  assert.deepEqual(await Promise.all([write("Which two?", { thread }), write("Which two?", { thread })]), [[200, { thread }], [200, { thread }]], "the same one again");
  assert.deepEqual(mine(), [[thread, "Which two?"]]);
  assert.deepEqual((await read(`?thread=${thread}`)).items.at(-1), { ...(await read(`?thread=${thread}`)).items.at(-1), id: "m4/a-message-of-mine", who: "me", text: "Which two?" });
  const [status, { thread: own }] = await write("A thought of my own. And more.", { id: "another-message" });
  assert.deepEqual([status, mine().at(-1)], [200, [own, "A thought of my own. And more."]]);
  assert.deepEqual((await read()).threads[0], { id: own, title: "A thought of my own", line: "From you, no replies", once: "another-message" });
  await until("the page hears that there's more", () => teams.get(id).board.posts === 5);
  const { args } = stand.calls.at(-1)!;
  assert.deepEqual([args.once, args.of], ["another-message", made.self]);
});
test("it's there once, also when the answer to it got lost", async (t) => {
  const { write: tap, mine, stand, made } = await setup(t);
  /** The app gives a team 1 second to say how it is, and doesn't ask it if that takes longer. Only then this taps again, until the team was reached. */
  const write = async (...given: Parameters<typeof tap>) => {
    for (let tries = 0; ; tries++) {
      const calls = stand.calls.length, cuts = stand.cut.length, from = performance.now(), answer = await tap(...given);
      if (stand.calls.length > calls || stand.cut.length < cuts || tries === 20) return answer;
      assert.ok(answer[0] === 502 && performance.now() - from >= 1_000, `${answer[0]}, and the team wasn't asked`);
    }
  };
  stand.cut = ["after"];
  assert.equal((await write("hello"))[0], 502);
  const [status, { thread }] = await write("hello");
  assert.deepEqual([status, mine()], [200, [[thread, "hello"]]]);
  stand.cut = ["before"];
  assert.equal((await write("again", { id: "another-message" }))[0], 502); assert.equal(mine().length, 1);
  assert.equal((await write("again", { id: "another-message" }))[0], 200); assert.equal(mine().length, 2);
  made.board.loses = true;
  assert.equal((await write("a third", { id: "a-third-message" }))[0], 502);
  made.board.loses = false;
  assert.equal((await write("a third", { id: "a-third-message" }))[0], 200); assert.equal(mine().length, 3);
});

for (const text of ["approve", "yes", "ok"]) test(`"${text}" on the board approves nothing`, async (t) => {
  const { write, made, teams, id, call, mine } = await setup(t), thread = made.post("coordinator", "here is the plan"), ask = made.plan(PLAN), open = () => made.keeps.all("select id from asks where answer is null").map((one) => one.id);
  made.keeps.run("update asks set thread=? where id=?", thread, ask);
  for (const kind of ["review:1", "hours", "limit", "loop", "agent:engineer-1", "question"]) made.ask("Something else?", kind, "runner", [], thread);
  const all = open();
  await until("the page knows where they wait", () => teams.get(id).board.waits.includes(thread));
  assert.equal((await write(text, { thread }))[0], 200); assert.equal((await write(text, { id: "another-message" }))[0], 200);
  await made.team.readBoard();
  assert.deepEqual([open(), made.keeps.all("select 1 from tasks").length, mine().length], [all, 0, 2]);
  assert.equal(teams.get(id).asks[0].kind, "plan");
  assert.equal((await call("POST", "answer", { card: made.card(ask), pick: 0 }))[0], 204, "and the button is still there for it");
  // On the board's own page it goes as it always did.
  await made.signedIn(text, thread);
  assert.equal(made.keeps.one("select answer is not null done from asks where id=?", ask)!.done, 1);
});

test("a team whose program can't take that yet gets nothing, and everything else still works", async (t) => {
  const { write, read, stand, teams, id, mine, call } = await setup(t);
  stand.forgets = "board";
  await until("the page knows", () => teams.get(id).board.writes === false);
  assert.deepEqual(await write("approve"), [409, { error: "old" }]);
  assert.deepEqual([mine(), stand.calls], [[], []]); assert.equal((await read()).threads.length, 2); assert.equal(teams.get(id).old, false);
  assert.equal((await call("POST", "say", { id: "one-of-the-others", agent: "coordinator", text: "hello", about: null }))[0], 204);
});
test("a team that's only too busy when the app first looks isn't taken for one from an earlier version", async (t) => {
  const { teams, id, write, mine, stand, app, made } = await setup(t, { busy: true });
  await until("it was read all the same", () => teams.get(id)?.goal);
  assert.equal(teams.get(id).board.writes, null, "nobody can tell yet");
  assert.deepEqual(await write("Anyone there?"), [502, { error: "the team didn't take it" }]); assert.deepEqual(mine(), []);
  stand.silent = false;
  await until("then it says so", () => teams.get(id).board.writes === true);
  made.stop(); await until("nor about one that doesn't run", () => app.teams.of(id).run === "stopped" && teams.get(id).board.writes === null);
});
test("only a signed-in page gets there, only for a team on the list, and only with what belongs there", async (t) => {
  const { base, id, call, write, store, mine, stand, read, app, headers } = await setup(t);
  for (const [method, path] of [["GET", "board"], ["POST", "post"]]) assert.equal((await fetch(`${base}/api/teams/${id}/${path}`, { method, body: method === "POST" ? JSON.stringify({ id: "a-message-of-mine", text: "hi" }) : undefined })).status, 401);
  assert.equal((await call("GET", "board", undefined, "another"))[0], 404); assert.equal((await call("POST", "post", { id: "a-message-of-mine", text: "hi" }, "another"))[0], 404);
  assert.equal((await call("POST", "board", {}))[0], 404); assert.equal((await call("GET", "post"))[0], 404);
  for (const bad of [{ id: "x" }, { text: "  " }, { text: 7 }, { thread: 7 }, { thread: "x".repeat(101) }]) assert.equal((await write("hi", bad))[0], 400, JSON.stringify(bad));
  assert.equal((await write("x".repeat(100_001)))[0], 413);
  assert.equal((await call("GET", "board?thread=nowhere"))[0], 410); assert.deepEqual(await write("hi", { thread: "nowhere" }), [410, { error: "dealt with elsewhere" }]);
  assert.deepEqual([mine(), stand.calls.length], [[], 1]);
  assert.equal((await read("?most=junk")).threads.length, 2);
  store.removeTeam("Trail Map");
  assert.equal((await call("GET", "board"))[0], 404); assert.equal((await write("hi"))[0], 404);
  void app; void headers;
});
test("its key and the calls' own words never reach the page, and agents' text comes as safe HTML", async (t) => {
  const { made, read, write, all, teams, id } = await setup(t);
  made.post("engineer-1", "<script>alert(1)</script> [x](javascript:alert(1)) ![p](https://example.com/p.png)\nmore");
  await until("the page hears of it", () => teams.get(id).board.posts === 4);
  const [{ id: thread }] = (await read()).threads, { items } = await read(`?thread=${thread}`);
  assert.doesNotMatch(items[0].html, /<script|<img|href="javascript/);
  await write("hello", { thread }); made.board.down = true; await write("hello again", { id: "another-message" });
  for (const said of all) assert.ok(!said.includes(made.key) && !said.includes("THE-KEY"));
});
test("nothing of the board is read until a page asks for it", async (t) => {
  const { made, teams, id, all } = await setup(t);
  made.post("engineer-1", "WORDS THAT ONLY THE BOARD HAS");
  await until("the page hears that there's more", () => teams.get(id).board.posts === 4);
  assert.ok(all.every((said) => !said.includes("WORDS THAT ONLY")));
});

const ALL = "?most=50", BLOB = new Uint8Array([1, 2]);
/** `where`: what of the board can't be read because of it. Everything else has to be there as before. */
const ODD: [string, "all" | "thread", (made: StandTeam, first: string) => void][] = [
  ["a first post whose text isn't text", "all", ({ keeps }, first) => keeps.run("update posts set text=? where id=?", BLOB, first)],
  ["an author that isn't a name", "all", ({ keeps }, first) => keeps.run("update posts set author=? where id=?", BLOB, first)],
  ["a time that isn't one", "all", ({ keeps }, first) => keeps.run("update posts set at='yesterday' where id=?", first)],
  ["a thread whose ID isn't text", "all", ({ keeps }, first) => keeps.run("update posts set thread=? where id=?", BLOB, first)],
  ["a note about the user's words that isn't JSON", "all", ({ keeps }) => keeps.run("insert into log(at,actor,kind,data) values(1,'you','post','{rubbish')")],
  ["no posts at all where they should be", "all", ({ keeps }) => keeps.run("alter table posts rename to gone")],
  ["a reply whose text isn't text", "thread", ({ keeps }, first) => keeps.run("update posts set text=? where thread=? and id<>?", BLOB, first, first)],
  ["a reply from a time that no clock has", "thread", ({ keeps }, first) => keeps.run("update posts set at=9e15 where thread=? and id<>?", first, first)],
  ["a reply without an author", "thread", ({ keeps }, first) => keeps.run("update posts set author='' where thread=? and id<>?", first, first)],
];
for (const [what, where, spoil] of ODD) test(`${what} costs only the board of that team`, async (t) => {
  const { stand, store, made, read, call, teams, id } = await setup(t), good = stand.make("good", { goal: "Forecasts.", agents: [{ name: "coordinator" }, { name: "engineer-1" }], topics: TOPICS }), other = store.addTeam({ name: "Weather Desk", repo: good.repo, place: good.place }).id;
  await until("both are there", () => teams.get(other)?.goal);
  const { threads } = await read(ALL), first = threads.find(({ title }: { title: string }) => title === "The old files use two formats").id, before = teams.get(id).state;
  spoil(made, first);
  assert.deepEqual([(await call("GET", `board${ALL}`))[0], (await call("GET", `board?thread=${first}`))[0]], where === "all" ? [502, (await call("GET", `board?thread=${first}`))[0]] : [200, 502]);
  made.step("engineer-1", "Went on");
  good.step("engineer-1", "Went on too");
  for (const [team, step] of [[id, "Went on"], [other, "Went on too"]]) await until("each team goes on", () => teams.get(team).agents?.some((agent: any) => agent.steps.at(-1) === step));
  assert.equal(teams.get(id).state, before, "the team itself can be read");
  assert.equal((await call("GET", `board${ALL}`, undefined, other))[1].threads.length, 2);
});
test("a board is back once it can be read", async (t) => {
  const { made, call, read } = await setup(t), { threads: [{ id: first }] } = await read(ALL), { text } = made.keeps.one("select text from posts where id=?", first)!;
  made.keeps.run("update posts set text=? where id=?", BLOB, first);
  assert.equal((await call("GET", `board${ALL}`))[0], 502);
  made.keeps.run("update posts set text=? where id=?", text, first);
  assert.equal((await read(ALL)).threads.length, 2);
});
