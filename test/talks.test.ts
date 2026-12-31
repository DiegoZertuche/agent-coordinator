import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { NotAllowed } from "../src/gate.ts";
import { Link } from "../src/link.ts";
import { Store } from "../src/store.ts";
import { Talks, memberOf } from "../src/talks.ts";
import { Teams } from "../src/teams.ts";
import { Standin } from "./standin.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

// How the app reads what the agents of a team say in T3.
async function setup(t: TestContext, { grace = 0, wait = 10 } = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), standin = new Standin(), store = new Store(join(dir, "data"));
  const made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }, { name: "engineer-1" }] });
  const id = store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place }).id;
  standin.folders = [{ id: "t3-trail", workspaceRoot: made.repo }, { id: "t3-other", workspaceRoot: dir }];
  /** An agent's own thread, in the T3 project of the team's folder. */
  const talks = (name: string, thread: Thread, projectId = "t3-trail") => { thread.projectId = projectId; standin.threads.set(`session-${name}`, thread); return thread; };
  const teams = new Teams({ store, session: false, home: stand.home, every: 20 }), link = new Link({ connect: standin.connect, projects: () => store.projects(), delay: () => pause(5), member: memberOf(store, teams) });
  const all = new Talks({ store, teams, link, every: 5, wait: () => wait, grace });
  const leave = teams.watch();
  link.start();
  all.start();
  t.after(async () => { all.stop(); leave(); await link.stop(); await teams.stop(); await stand.close(); store.close(); });
  const says = (name: string) => all.of(id, name)?.items.map(({ text }) => text) ?? null, followed = () => standin.calls.filter(([what]) => what === "follow").map(([, thread]) => thread);
  await until("the team is read and T3 is there", () => teams.of(id).team !== null && link.status === "connected");
  return { stand, standin, store, made, id, talks, teams, link, all, says, followed };
}
const brief = () => new Thread().ask("[team runner]", { from: "note" });

test("the coordinator's conversation is followed by itself, an agent's once someone opens it", async (t) => {
  const { talks, says, followed, all, id, standin } = await setup(t), lead = talks("coordinator", brief().says("Here’s a plan.").end());
  talks("engineer-1", brief().says("Handed in.").end());
  await until("the coordinator's", () => says("coordinator")?.includes("Here’s a plan."));
  assert.deepEqual([...new Set(followed())], ["session-coordinator"]);
  all.open(id, "engineer-1");
  await until("the agent's", () => says("engineer-1")?.includes("Handed in."));
  const before = followed().length;
  lead.ask("From the board", { from: "agent" }).says("Going on.").end();
  standin.push("session-coordinator");
  await until("what's new", () => says("coordinator")?.includes("Going on."));
  assert.equal(followed().length, before, "over the same stream");
});

test("only agents of a team on the list can be opened", async (t) => {
  const { all, id, store, link, talks, says, standin } = await setup(t), thread = talks("coordinator", brief().says("One.").end());
  for (const [team, name] of [[id, "nobody"], ["nothing", "coordinator"], [id, "__proto__"], [id, "session-coordinator"]] as const) assert.throws(() => all.open(team, name), NotAllowed);
  await assert.rejects(link.gate.followAgent(id, "nobody", () => {}), NotAllowed);
  await assert.rejects(link.gate.agentHistory(id, "engineer-1", "1"), NotAllowed, "nobody has checked that one");
  await until("it's there", () => says("coordinator")?.includes("One."));
  store.removeTeam("Trail Map");
  thread.ask("x", { from: "note" }).says("SECRET").end();
  standin.push("session-coordinator");
  await pause(60);
  assert.throws(() => all.of(id, "coordinator"), NotAllowed);
  await assert.rejects(link.gate.agentHistory(id, "coordinator", "1"), NotAllowed);
});

test("a thread that sits in another T3 project is never shown, also if it moves there", async (t) => {
  const { talks, says, all, id, standin } = await setup(t), lead = talks("coordinator", brief().says("SECRET").end(), "t3-other");
  await until("it was refused", () => all.of(id, "coordinator")?.lost);
  assert.equal(all.of(id, "coordinator")!.loaded, false);
  lead.projectId = "t3-trail";
  await until("it's back", () => says("coordinator")?.includes("SECRET"));
  assert.equal(all.of(id, "coordinator")!.lost, false);
  lead.projectId = "t3-other";
  standin.push("session-coordinator");
  await until("it's gone again", () => all.of(id, "coordinator")?.loaded === false);
});

test("a conversation that's only being made isn't called lost, and one that can't be shown after a while is", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // the while passes only when the test says so
  const { talks, says, all, id, standin } = await setup(t, { grace: 400, wait: 0 }), lead = talks("coordinator", brief().says("Hello.").end(), "t3-other"), tries = (name = "coordinator") => standin.calls.filter(([what, thread]) => what === "follow" && thread === `session-${name}`).length;
  const lost: boolean[] = [], look = () => { lost.push(all.of(id, "coordinator")!.lost); };
  all.on("change", look);
  await until("T3 has refused it some times", () => tries() > 3);
  lead.projectId = "t3-trail";
  await until("it's there", () => says("coordinator")?.includes("Hello."));
  assert.deepEqual([...new Set(lost)], [false]);
  const engineer = talks("engineer-1", brief().says("SECRET").end(), "t3-other");
  all.open(id, "engineer-1");
  await until("T3 has refused that one too", () => tries("engineer-1") > 1);
  assert.equal(all.of(id, "engineer-1")!.lost, false);
  t.mock.timers.tick(400);
  await until("it's called lost", () => all.of(id, "engineer-1")!.lost);
  engineer.projectId = "t3-trail";
  await until("and no more once it's there", () => all.of(id, "engineer-1")!.loaded && !all.of(id, "engineer-1")!.lost);
});

test("a new session of the same agent takes the place of the old one", async (t) => {
  const { talks, says, made, standin } = await setup(t);
  talks("coordinator", brief().says("The old one.").end());
  await until("the old one", () => says("coordinator")?.includes("The old one."));
  const next = brief().says("The new one.").end();
  next.projectId = "t3-trail";
  standin.threads.set("session-again", next);
  made.keeps.run("update agents set session='session-again' where name='coordinator'");
  made.step("coordinator", "x");
  await until("the new one", () => says("coordinator")?.includes("The new one."));
  assert.equal(says("coordinator")!.includes("The old one."), false);
});

test("after a lost connection the conversation stays, and goes on where it was", async (t) => {
  const { talks, says, standin, link } = await setup(t), lead = talks("coordinator", brief().says("Before.").end());
  await until("it's there", () => says("coordinator")?.includes("Before."));
  standin.problem = new Error("cut");
  standin.drop();
  await until("it's lost", () => link.status !== "connected");
  assert.deepEqual(says("coordinator"), ["Before."]);
  lead.ask("x", { from: "note" }).says("Meanwhile.").end();
  standin.problem = null;
  await until("it's back", () => says("coordinator")?.includes("Meanwhile."));
});

test("earlier parts load on request, and stay after a lost connection", async (t) => {
  const { talks, says, all, id, standin } = await setup(t), lead = talks("coordinator", new Thread());
  for (let i = 0; i < 60; i++) lead.ask("x", { from: "note" }).says(`Turn ${i}.`).end();
  lead.from = 100;
  await until("the end is there", () => says("coordinator")?.includes("Turn 59."));
  assert.equal(says("coordinator")!.includes("Turn 0."), false);
  for (let i = 0; i < 10 && all.of(id, "coordinator")!.hasOlder; i++) await all.older(id, "coordinator");
  assert.equal(says("coordinator")!.length, 60);
  standin.drop();
  lead.ask("x", { from: "note" }).says("New.").end();
  await until("it goes on", () => says("coordinator")?.includes("New."));
  await until("the whole of it is there", () => says("coordinator")?.length === 61);
});

test("nothing of a team's threads is ever changed in T3", async (t) => {
  const { talks, says, standin, stand, teams, id } = await setup(t), lead = talks("coordinator", brief().says("One.").end());
  await until("it's there", () => says("coordinator")?.includes("One."));
  await teams.call(id, "tell", { agent: "coordinator", text: "Hello", reads: true, once: "a-message" });
  assert.equal(stand.calls.length, 1);
  assert.deepEqual([standin.taken, standin.notes, lead.seen], [[], [], null]);
});

test("a thread that can't be an agent's is never shown, whatever the team's data says", async (t) => {
  const { talks, all, id, made, link, store, teams, stand, standin } = await setup(t), session = (thread: string, name = "coordinator") => made.keeps.run("update agents set session=? where name=?", thread, name);
  talks("coordinator", brief().says("Its own.").end());
  /** All of these sit in the T3 project of the team's folder. */
  const other = (thread: string) => { const one = new Thread().ask("Hi.").says("SECRET").end(); one.projectId = "t3-trail"; standin.threads.set(thread, one); return thread; };
  const shown = () => { throw new Error("it was shown"); };
  const mine = other("a-coordinator"), linked = other("a-linked-thread"), two = other("one-of-two"), across = other("of-two-teams");
  store.addProject({ id: "mine", name: "Mine", threadId: mine, t3ProjectId: "t3-trail", threadProjectId: "t3-trail" });
  store.board.addTask("mine", { title: "Checkout", state: "working" });
  store.board.link("mine", 1, linked, "Do it.");
  session(two, "engineer-1");
  const second = stand.make("second", { goal: "Another.", agents: [{ name: "coordinator" }] });
  second.keeps.run("update agents set session=? where name='coordinator'", across);
  const next = store.addTeam({ name: "Second", repo: second.repo, place: second.place }).id;
  await until("the app has read whose thread the second team's is", () => teams.of(next).team?.talks.coordinator.session === across);
  for (const thread of [mine, linked, two, across]) {
    session("session-coordinator");
    await until("its own thread is there", () => all.of(id, "coordinator")?.loaded === true);
    session(thread);
    await until(`the team names ${thread}`, () => teams.of(id).team?.talks.coordinator.session === thread);
    await assert.rejects(link.gate.followAgent(id, "coordinator", shown), NotAllowed, thread);
    await until("nothing is shown", () => all.of(id, "coordinator")?.lost === true);
    assert.equal(all.of(id, "coordinator")!.items.some(({ text }) => text === "SECRET"), false, thread);
  }
  store.removeProject("Mine");
  session(mine);
  await until("the team names it", () => teams.of(id).team?.talks.coordinator.session === mine);
  await assert.rejects(link.gate.followAgent(id, "coordinator", shown), NotAllowed, "one that was a coordinator's");
});

test("with every item it's checked again whose thread it is", async (t) => {
  const { talks, id, made, link, teams, standin } = await setup(t), thread = talks("engineer-1", brief().says("Handed in.").end()), got: unknown[] = [];
  let shows = true;
  const ended = assert.rejects(link.gate.followAgent(id, "engineer-1", (item) => { if (!shows) throw new Error("it was shown"); got.push(item); }), /another thread now/);
  await until("it's there", () => got.length > 0);
  made.keeps.run("update agents set session='session-new' where name='engineer-1'");
  await until("the team says so", () => teams.of(id).team!.talks["engineer-1"].session === "session-new");
  shows = false;
  thread.ask("x", { from: "note" }).says("SECRET").end();
  standin.push("session-engineer-1");
  await ended;
});

test("only a team on the list has agents, whoever else is known", () => {
  const team = { talks: { coordinator: { session: "a-thread", since: 0 } } }, member = (list: object[]) => memberOf({ teams: () => list, isTaken: () => false } as never, { of: () => ({ team }) } as never)("team-1", "coordinator");
  assert.deepEqual(member([{ id: "team-1", repo: "/r" }]), { repo: "/r", threadId: "a-thread" });
  assert.equal(member([]), null);
  assert.equal(member([{ id: "team-2", repo: "/r" }]), null);
});

test("a thread that was deleted is gone from the page too", async (t) => {
  const { talks, says, all, id, standin } = await setup(t);
  talks("coordinator", brief().says("One.").end());
  await until("it's there", () => says("coordinator")?.includes("One."));
  standin.remove("session-coordinator");
  await until("it's gone", () => all.of(id, "coordinator")?.loaded === false && all.of(id, "coordinator")!.lost);
});

for (const how of ["is linked to a task", "is named by a second team", "is linked to a task while T3 is away"]) test(`a conversation that's on the screen already goes when its thread ${how}`, async (t) => {
  const { talks, says, all, id, store, stand, teams, standin, link } = await setup(t);
  talks("coordinator", brief().says("SECRET").end());
  await until("it's shown", () => says("coordinator")?.includes("SECRET"));
  if (how.includes("away")) {
    standin.problem = new Error("cut");
    standin.drop();
    await until("T3 is away", () => link.status !== "connected");
    assert.ok(says("coordinator")!.includes("SECRET"), "that alone changes nothing");
  }
  let heard = false;
  all.on("change", () => { heard ||= !says("coordinator")!.includes("SECRET"); });
  if (how.includes("linked")) {
    store.addProject({ id: "mine", name: "Mine", threadId: "another", t3ProjectId: "t3-trail", threadProjectId: "t3-trail" });
    store.board.addTask("mine", { title: "Checkout", state: "working" });
    store.board.link("mine", 1, "session-coordinator", "Do it.");
  } else {
    const second = stand.make("second", { goal: "Another.", agents: [{ name: "coordinator" }] }), two = store.addTeam({ name: "Second", repo: second.repo, place: second.place }).id;
    await until("the second team is read", () => teams.of(two).team !== null);
  }
  await until("it's gone, although nothing new was said, and the page hears of it", () => heard);
  assert.equal(says("coordinator")!.includes("SECRET"), false);
  if (!how.includes("away")) await until("it's called lost", () => all.of(id, "coordinator")!.lost);
});

test("a team that can't be made sense of holds no other team's conversations up, and loses none of its own", async (t) => {
  const { stand, standin, store, id, talks, all, says } = await setup(t), other = stand.make("other", { goal: "Another.", sessions: "other", agents: [{ name: "coordinator" }] });
  talks("coordinator", brief().says("One.").end());
  await until("the first one's", () => says("coordinator")?.includes("One."));
  const shown = all.shown.bind(all), mock = t.mock.method(all, "shown", (team: string) => { if (team === id) throw new TypeError("odd"); return shown(team); });
  standin.folders.push({ id: "t3-second", workspaceRoot: other.repo });
  const thread = brief().says("Two.").end();
  thread.projectId = "t3-second";
  standin.threads.set("other-coordinator", thread);
  store.addTeam({ name: "Other", repo: other.repo, place: other.place });
  await until("the other one's is followed", () => standin.calls.some(([what, which]) => what === "follow" && which === "other-coordinator"));
  mock.mock.restore();
  assert.ok(says("coordinator")?.includes("One."));
});
