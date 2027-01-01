import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { PLAN } from "./made-teams.ts";
import { StandTeams } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

/** How long a tap waits for Undo. Far longer than a test takes, so that only `pass` makes it go by. */
const HOLD = 3_600_000;

// What the page sends to a team, and what it gets of the conversations.
async function setup(t: TestContext) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", new Thread().ask("One").says("First.").end()));
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }] }), id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  standin.folders = [{ id: "t3-trail", workspaceRoot: made.repo }];
  const thread = (name: string) => { const one = new Thread().ask("[team runner] SECRET OF THE RUNNER", { from: "note" }).says(`${name} is ready.`).end(); one.projectId = "t3-trail"; standin.threads.set(`session-${name}`, one); return one; };
  const lead = thread("coordinator"), engineer = thread("engineer-1");
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", teamHome: stand.home, act: stand.act, t3Home: stand.t3Home, teamEvery: 20, every: 5, talkEvery: 5, hold: HOLD, noteWait: 3_600_000, delay: () => pause(5) });
  const base = await app.web.listen();
  app.start();
  t.after(async () => { await app.stop(); await stand.close(); store.close(); });
  const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token };
  const post = async (action: string, body: object, team = id) => { const response = await fetch(`${base}/api/teams/${team}/${action}`, { method: "POST", headers, body: JSON.stringify(body) }); return [response.status, response.status === 204 ? "" : (await response.json() as { error: string }).error]; };
  const stop = new AbortController(), lines: string[] = [], teams = new Map<string, any>(), talks = new Map<string, any>();
  t.after(() => stop.abort());
  const live = await fetch(`${base}/api/live`, { headers, signal: stop.signal });
  (async () => {
    let rest = "";
    for await (const chunk of live.body!) {
      const all = (rest + Buffer.from(chunk).toString()).split("\n");
      rest = all.pop()!;
      for (const line of all.filter(Boolean)) {
        lines.push(line);
        const now = JSON.parse(line);
        for (const team of now.teams) teams.set(team.id, team);
        for (const { items, order, ...about } of now.talks) {
          const talk = talks.get(about.id) ?? { items: new Map(), order: [] };
          talks.set(about.id, Object.assign(talk, about));
          for (const item of items) talk.items.set(item.id, item);
          if (order) talk.order = order;
        }
      }
    }
  })().catch(() => {});
  /** The time for Undo goes by, for every tap until now. */
  const pass = () => store.pages.run("UPDATE teamTaps SET due = due - ?", HOLD);
  const says = (name: string) => { const talk = talks.get(`${id}/${name}`); return talk ? talk.order.map((one: string) => { const { text, html, waiting } = talk.items.get(one); return `${text ?? html.replace(/<[^>]+>|\n/g, "")}${waiting ? " (unread)" : ""}`; }) : []; };
  await until("the team and its coordinator are there", () => teams.get(id)?.goal && says("coordinator").includes("coordinator is ready."));
  return { stand, standin, store, made, id, lead, engineer, base, headers, post, teams, talks, says, lines, app, pass };
}
const say = (text: string, more: object = {}) => ({ id: "a-message-of-mine", agent: "coordinator", text, about: null, ...more });

test("a message goes to the agent once, waits until it's read, and the answer comes live from T3", async (t) => {
  const { post, says, made, lead, standin, stand, store, id } = await setup(t);
  assert.deepEqual(await post("say", say("How far are you?")), [204, ""]);
  assert.deepEqual(await post("say", say("How far are you?")), [204, ""], "the same one again");
  await until("it waits", () => says("coordinator").at(-1) === "How far are you? (unread)");
  assert.equal(made.hears("coordinator").length, 1);
  assert.deepEqual(await post("say", say("And now?", { id: "another-of-mine", saw: 1000 })), [204, ""]);
  assert.equal(store.board.wroteWhen(id, { id: "another-of-mine", at: Date.now() }), 1000, "by the last news the page had");
  lead.now = Date.now();
  lead.ask("[team runner] From your person: How far are you?", { from: "note" }).says("Half of it.").end();
  standin.push("session-coordinator");
  await until("it's answered", () => says("coordinator").includes("Half of it."));
  assert.deepEqual([standin.taken, standin.notes, stand.calls.length], [[], [], 3]);
});

test("only the button approves a plan, whatever is typed", async (t) => {
  const { post, made, teams, id, pass } = await setup(t), first = made.plan(PLAN), tasks = () => made.keeps.all("select 1 from tasks").length;
  await until("the plan", () => teams.get(id).asks[0]?.id === made.card(first));
  for (const [i, text] of ["yes", "ok", "approve"].entries()) assert.equal((await post("say", say(text, { id: `a-message-${i}` })))[0], 204);
  assert.equal(tasks(), 0);
  assert.equal(teams.get(id).asks.length, 1, "it still waits");
  assert.equal((await post("say", say("yes", { id: "some-changes", about: made.card(first) })))[0], 204);
  assert.equal(tasks(), 0);
  const second = made.plan(PLAN);
  await until("the next plan", () => teams.get(id).asks[0]?.id === made.card(second));
  assert.deepEqual(await post("answer", { card: made.card(first), pick: 0 }), [410, "not there any more"]);
  assert.deepEqual(await post("answer", { card: made.card(second), pick: 0 }), [204, ""]);
  assert.deepEqual(await post("answer", { card: made.card(second), pick: 0 }), [204, ""]);
  await until("it's held", () => teams.get(id).settled[0]?.undo === true && teams.get(id).asks.length === 0);
  assert.equal(tasks(), 0);
  pass();
  await until("it's approved", () => tasks() === 3 && teams.get(id).settled.length === 0);
});

test("approving works while T3 is away", async (t) => {
  const { post, made, standin, teams, id, says, pass } = await setup(t), ask = made.plan(PLAN);
  await until("the plan", () => teams.get(id).asks.length === 1);
  standin.problem = new Error("cut");
  standin.drop();
  assert.equal((await post("answer", { card: made.card(ask), pick: 0 }))[0], 204);
  pass();
  assert.equal((await post("say", say("Also use tabs.")))[0], 204);
  await until("both are there", () => made.keeps.all("select 1 from tasks").length === 3 && says("coordinator").includes("Also use tabs. (unread)"));
  assert.ok(says("coordinator").includes("coordinator is ready."), "what was known stays");
});

test("Start sets the goal that the card showed and sends the work out, once, and words never do", async (t) => {
  const { post, teams, id, made, pass, stand } = await setup(t), goals = () => made.keeps.all("select 1 from log where kind='goal'").length, tasks = () => made.keeps.tasks().length;
  made.keeps.set("goal_state", "finished");
  const ask = made.plan({ ...PLAN, goal: "Show it offline." }), card = made.card(ask);
  await until("the card", () => teams.get(id).asks[0]?.plan?.goal === "Show it offline.");
  for (const text of ["ok", "Start", "yes"]) assert.equal((await post("say", say(text, { id: `words-${text}` })))[0], 204);
  assert.deepEqual([made.keeps.get("goal"), made.keeps.get("goal_state"), tasks(), teams.get(id).asks.length], ["Work without signal.", "finished", 0, 1]);
  const { says } = teams.get(id).asks[0], tap = () => post("answer", { card, pick: 0, says });
  assert.deepEqual(await Promise.all([tap(), tap()]), [[204, ""], [204, ""]]);
  assert.equal(goals(), 0, "it waits for Undo");
  pass();
  await until("it's set", () => made.keeps.get("goal") === "Show it offline.");
  await until("the page has it", () => teams.get(id).goal === "Show it offline." && teams.get(id).asks.length === 0);
  assert.deepEqual([made.keeps.get("goal_state"), goals(), tasks(), stand.calls.filter(({ cmd }) => cmd === "answer").length], ["active", 1, PLAN.briefs.length, 1]);
});
test("a tap counts only for what the card said about where the work begins", async (t) => {
  const { post, teams, id, made, pass } = await setup(t);
  made.keeps.set("goal_state", "finished"); made.merge(false);
  const ask = made.plan({ ...PLAN, goal: "Show it offline." }), card = made.card(ask), shown = () => teams.get(id).asks[0];
  await until("the card", () => /isn’t merged/.test(shown()?.plan?.start));
  const old = shown().says;
  made.merge(true);
  await until("it says something else", () => shown().plan.start === null);
  assert.equal(shown().id, card, "it's the same card");
  for (const says of [old, null, "x"]) assert.deepEqual(await post("answer", { card, pick: 0, says }), [410, "not there any more"]);
  assert.equal((await post("answer", { card, pick: 0, says: shown().says }))[0], 204);
  // It changes back while the tap waits for Undo. The team says no, and the card is there again with why.
  made.merge(false); pass();
  await until("it says why", () => /last result is not merged, so this starts without it/.test(shown()?.note));
  assert.deepEqual([made.keeps.get("goal_state"), made.keeps.tasks().length], ["finished", 0]);
  const now = shown(); assert.match(now.plan.start, /isn’t merged/);
});
test("a card that was replaced while a tap waits starts nothing", async (t) => {
  const { post, teams, id, made, pass } = await setup(t), card = (goal: string) => until(goal, () => teams.get(id).asks.find((ask: any) => ask.plan?.goal === goal)).then(() => teams.get(id).asks[0]);
  made.keeps.set("goal_state", "finished"); made.plan({ ...PLAN, goal: "One." }); const one = await card("One.");
  assert.equal((await post("answer", { card: one.id, pick: 0, says: one.says }))[0], 204);
  made.plan({ ...PLAN, goal: "Two." }); await card("Two."); pass();
  // While that tap is still on its way, the same one again is only the same.
  await until("the tap is over", async () => (await post("answer", { card: one.id, pick: 0, says: one.says }))[0] === 410);
  assert.deepEqual([made.keeps.get("goal_state"), made.keeps.get("goal"), made.keeps.tasks().length, teams.get(id).asks.length], ["finished", "Work without signal.", 0, 1]);
});
test("a program that takes no goal with a plan gets no yes to one", async (t) => {
  const { post, teams, id, made, pass, stand, app } = await setup(t); made.keeps.set("goal_state", "finished"); made.plan({ ...PLAN, goal: "One." });
  await until("the card", () => teams.get(id).asks.length === 1); stand.forgets = "goal"; await until("the app knows", () => app.teams.of(id).brings === false);
  const { id: card, says } = teams.get(id).asks[0]; assert.deepEqual(await post("answer", { card, pick: 0, says }), [409, "old"]);
  pass(); assert.deepEqual(stand.calls.filter(({ cmd }) => cmd === "answer"), []); assert.equal(made.keeps.get("goal_state"), "finished");
});
test("words for a goal are a wish where a plan can bring one, and set nothing", async (t) => {
  const { post, teams, id, made, stand } = await setup(t), goal = made.keeps.get("goal");
  assert.equal((await post("say", say("ok", { about: `goal:${teams.get(id).goalId}` })))[0], 204, "from a page that still offers it");
  assert.deepEqual([stand.calls.map(({ cmd }) => cmd), made.keeps.get("goal")], [["tell"], goal]);
});
test("where the program takes no goal with a plan, a goal follows the one on the screen, and no other", async (t) => {
  const { post, teams, id, made, stand, app } = await setup(t);
  stand.forgets = "goal";
  await until("the app knows", () => app.teams.of(id).brings === false);
  const about = `goal:${teams.get(id).goalId}`;
  assert.equal(about, `goal:0-${made.self}`);
  assert.equal((await post("say", say("Show it offline.", { about })))[0], 204);
  await until("it's there", () => teams.get(id).goal === "Show it offline." && teams.get(id).goalId !== about.slice(5));
  assert.deepEqual(await post("say", say("Another one.", { id: "another-goal", about })), [410, "dealt with elsewhere"]);
  assert.equal(made.keeps.get("goal"), "Show it offline.");
});

test("what can't be sent says why and leaves nothing behind", async (t) => {
  const { post, made, stand, teams, id } = await setup(t), ask = made.ask("Which size?");
  assert.equal((await post("say", say("x", { agent: "nobody" })))[0], 409);
  for (const body of [say(" "), say("x", { id: "short" }), say("x", { about: "t1" }), say("x", { about: "a1" }), say("x", { about: "goal:0" }), say("x", { about: "goal:0-" }), say("x", { about: 5 }), { ...say("x"), text: 5 }, { ...say("x"), agent: 5 }]) assert.equal((await post("say", body))[0], 400);
  assert.equal((await post("say", say("x".repeat(100_001))))[0], 413);
  assert.equal((await post("say", say("x"), "nothing"))[0], 404);
  assert.equal((await post("say", say("x"), "mine"))[0], 404, "a project isn't a team");
  assert.equal((await post("send", say("x")))[0], 404);
  assert.equal((await post("constructor", {}))[0], 404);
  await until("the question", () => teams.get(id).asks.length === 1);
  made.answered(ask);
  assert.deepEqual(await post("say", say("Small", { about: made.card(ask) })), [410, "dealt with elsewhere"]);
  stand.cut = ["before"];
  assert.equal((await post("say", say("x")))[0], 502);
  made.stop();
  assert.deepEqual(await post("say", say("x")), [409, "stopped"]);
  assert.deepEqual(made.hears("coordinator"), []);
});

test("an agent's conversation comes once someone opens it, and only a real one can be opened", async (t) => {
  const { post, talks, says, id } = await setup(t);
  assert.equal(talks.has(`${id}/engineer-1`), false);
  assert.equal((await post("open", { agent: "nobody" }))[0], 404);
  assert.equal((await post("open", { agent: "engineer-1" }))[0], 204);
  await until("it's there", () => says("engineer-1").includes("engineer-1 is ready."));
  assert.equal(talks.get(`${id}/engineer-1`).t3, "t3code://threads/env-1/session-engineer-1");
  assert.equal((await post("older", { agent: "engineer-1" }))[0], 204);
  assert.equal((await post("older", { agent: "nobody" }))[0], 404);
});

test("the page never gets the key, what the program told an agent, or a thread's ID outside a link to T3", async (t) => {
  const { post, lines, says, made } = await setup(t);
  await post("open", { agent: "engineer-1" });
  await post("say", say("Hello"));
  await until("all of it is there", () => says("engineer-1").length > 0 && says("coordinator").includes("Hello (unread)"));
  const all = lines.join("\n").replace(/t3code:\/\/threads\/env-1\/session-[\w-]+/g, "");
  for (const word of ["THE-KEY", "SECRET OF THE RUNNER", "session-", made.repo, made.place]) assert.equal(all.includes(word), false, word);
});

test("a threads page of a project still can't be written to through a team", async (t) => {
  const { post, base, headers, id } = await setup(t);
  assert.equal((await fetch(`${base}/api/projects/${id}/send`, { method: "POST", headers, body: JSON.stringify({ id: "a-message-of-mine", text: "x" }) })).status, 404);
  assert.equal((await fetch(`${base}/api/teams/${id}/say`, { method: "POST", body: JSON.stringify(say("x")) })).status, 401);
  assert.equal((await fetch(`${base}/api/teams/${id}/say`, { headers })).status, 404);
  assert.equal((await post("undo", { id: "nothing-here" }))[0], 410);
});

test("words for a card or a goal count once, also if the answer to them was lost", async (t) => {
  const { post, made, teams, id, stand } = await setup(t), ask = made.ask("Which size?");
  await until("the question", () => teams.get(id).asks.length === 1);
  for (const [about, text, key] of [[made.card(ask), "Small", "words-for-a-card"], [`goal:0-${made.self}`, "Show it offline.", "words-for-a-goal"]]) {
    stand.cut = ["after"];
    assert.equal((await post("say", say(text, { id: key, about })))[0], 502);
    assert.deepEqual(await post("say", say(text, { id: key, about })), [204, ""], "the same words again");
  }
  assert.equal(made.hears("coordinator").length, 2);
});

test("each call says which team it's for, and that the user reads the session it lands in", async (t) => {
  const { post, made, teams, id, stand } = await setup(t), ask = made.ask("Which size?"), of = made.self, reads = true;
  await until("the question", () => teams.get(id).asks.length === 1);
  await post("say", say("Hello", { id: "message-1" }));
  await post("say", say("Small", { id: "message-2", about: made.card(ask) }));
  await post("say", say("More.", { id: "message-3", about: `goal:0-${of}` }));
  const at = made.keeps.one("select at from asks where id=?", ask)!.at;
  assert.deepEqual(stand.calls.map(({ cmd, args }) => [cmd, args]), [
    ["tell", { agent: "coordinator", text: "Hello", of, reads, once: "message-1" }],
    ["answer", { id: ask, at, text: "Small", yes: false, of, reads, once: "message-2" }],
    ["tell", { agent: "coordinator", text: "More.", of, reads, once: "message-3" }]]);
  for (const text of made.hears("coordinator")) assert.match(text, /They read this session/);
});

test("words for a card that has a tap on its way are not taken", async (t) => {
  const { post, made, teams, id, stand } = await setup(t), ask = made.plan(PLAN);
  await until("the plan", () => teams.get(id).asks.length === 1);
  assert.equal((await post("answer", { card: made.card(ask), pick: 0 }))[0], 204);
  assert.deepEqual(await post("say", say("Make it smaller", { about: made.card(ask) })), [410, "dealt with elsewhere"]);
  assert.deepEqual(stand.calls, []);
});

test("a team that's started over gets none of the words that were for the one before", async (t) => {
  const { post, made, teams, id } = await setup(t), ask = made.ask("Which size?"), card = made.card(ask), goal = `goal:0-${made.self}`, before = made.self;
  await until("the question", () => teams.get(id).asks.length === 1);
  made.startOver();
  made.ask("Which colour?");
  await until("it's read", () => teams.get(id).goalId !== `0-${before}`);
  assert.deepEqual(await post("say", say("Small", { about: card })), [410, "dealt with elsewhere"]);
  assert.deepEqual(await post("say", say("More.", { about: goal })), [410, "dealt with elsewhere"]);
  assert.deepEqual(made.hears("coordinator"), []);
});

test("a team whose program is from an earlier version gets no words and no taps", async (t) => {
  const { post, made, teams, id, stand } = await setup(t), ask = made.plan(PLAN);
  await until("the plan", () => teams.get(id).asks.length === 1);
  stand.old = true;
  await until("the page knows", () => teams.get(id).old);
  assert.deepEqual(await post("answer", { card: made.card(ask), pick: 0 }), [409, "old"]);
  for (const about of [null, made.card(ask), `goal:0-${made.self}`]) assert.deepEqual(await post("say", say("ok", { about })), [409, "old"]);
  assert.deepEqual(stand.calls, []);
});

test("what the team can't do is not sent, and says so", async (t) => {
  const { post, made } = await setup(t);
  t.mock.method(console, "error", () => {});
  made.keeps.tx = () => { throw new Error("the disk is full"); };
  assert.equal((await post("say", say("Hello")))[0], 502);
});
