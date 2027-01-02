// What a team needs the user for, as alerts, and who speaks when: this app or agent-team itself. Pushes go to a stand-in, and the teams follow agent-team's own rules.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Alerts } from "../src/alerts.ts";
import { names } from "../src/copy.ts";
import { Instructions } from "../src/instructions.ts";
import { Link } from "../src/link.ts";
import { Push } from "../src/push.ts";
import { Store } from "../src/store.ts";
import { TeamAlerts } from "../src/team-alerts.ts";
import { NOT_NEEDED, TeamAnswers, cardOf } from "../src/team-answers.ts";
import { TeamCare } from "../src/team-care.ts";
import { TeamView } from "../src/team-view.ts";
import { Teams } from "../src/teams.ts";
import { View } from "../src/view.ts";
import { Standin } from "./standin.ts";
import { StandTeams, type Made, type StandTeam } from "./stand-teams.ts";
import { standPush } from "./stand-push.ts";
import { temp } from "./temp.ts";
import { Refused } from "../team/src/core/team.ts";
import { pause, until } from "./until.ts";
import { heard } from "../team/test/heard.ts";
import { silent } from "../team/test/silent.ts";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR, WAIT = 5 * SECOND;
/** Today, because what reads the teams is a program of its own, with the computer's clock. For that one an access that began on a fixed day would be over some day. */
const START = Date.now();
const PHONE = "https://my-mac.example.ts.net:8444", PLAN = { briefs: [{ key: "a", role: "engineer", title: "Draw it", done: "it's drawn", files: [] }] };
const YOU = { name: "you", role: "person" }, LEAD = { name: "coordinator", role: "coordinator" }, CREW = [{ name: "coordinator" }, { name: "engineer-1" }, { name: "engineer-2" }];

/** One team called Trail Map, a phone that has just turned alerts on, and time that only goes by when a test says so. T3 isn't there at all. */
async function setup(t: TestContext, { on = ["phone"], look = true, made: how = {} as Made } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const dir = temp(t), stand = await new StandTeams(dir).listen(), service = standPush(), devices: Record<string, string> = {}, said: string[] = [];
  let store = new Store(join(dir, "data"));
  const made = stand.make("trail", { goal: "Work without signal.", agents: CREW, ...how });
  /** Its own notifications. Undefined is what `"alerts": false` makes of them. */
  const speaks = (team: StandTeam) => { team.team.alert = (text) => said.push(text); };
  speaks(made);
  const add = (team: StandTeam, name: string) => store.addTeam({ name, repo: team.repo, place: team.place }).id, id = add(made, "Trail Map");
  const make = () => {
    const link = new Link({ connect: new Standin().connect, projects: () => [], links: () => [], active: () => new Set(), tendEvery: 5 } as any), push = new Push({ store, post: service.post });
    const teams = new Teams({ store, session: false, home: stand.home, act: stand.act, t3Home: stand.t3Home }), teamCare = new TeamCare({ teams, patience: 1 }), teamView = new TeamView(() => "");
    return { push, teams, teamCare, answers: new TeamAnswers({ store, teams }), alerts: new Alerts({ store, link, push, view: new View({ link, store, instructions: new Instructions({ store }) }), teams: new TeamAlerts({ store, teams, teamCare, teamView, push }) }) };
  };
  let now = make(), runs = true;
  const app = {
    dir, stand, made, service, devices, said, id, add, speaks,
    get store() { return store; }, get teams() { return now.teams; }, get care() { return now.teamCare; }, get alerts() { return now.alerts; }, get push() { return now.push; }, get answers() { return now.answers; },
    turnOn(name: string) {
      const phone = name.startsWith("phone");
      devices[name] ??= store.devices.add(`hash ${name}`, phone ? "phone" : "mac", phone ? "iPhone" : "Macintosh Chrome/1", Date.now()).id;
      assert.equal(now.push.subscribe(devices[name], service.add(name), phone ? PHONE : "http://127.0.0.1:4747"), true);
      store.devices.pushed(devices[name], store.devices.subscription(devices[name])!.endpoint, { okAt: Date.now() }); // the first one, which says that they're on
    },
    /** What both do every few seconds, in steps, so that neither is ahead of the other. */
    async pass(ms = 0, step = 5 * SECOND) {
      do {
        const part = Math.min(ms, step);
        t.mock.timers.tick(part);
        ms -= part;
        if (runs) for (const { id } of store.teams()) await now.teams.refresh(id).catch(() => {});
        if (runs) await now.teams.lookAtT3(), await now.alerts.look();
        for (const team of stand.all) if (stand.runs(team)) team.team.speak();
      } while (ms > 0);
    },
    /** The app is gone from one moment to the next, and what it only had in memory too. */
    async close() { runs = false; await now.alerts.stop(); await now.teams.stop(); },
    open() { store = new Store(join(dir, "data")); now = make(); runs = true; },
    asks: (text = "Which color?", answers?: string[]) => made.team.ask(LEAD, text, answers),
    texts: () => service.shown.map(({ to, title, body }) => [to, title, body]),
    bodies: () => service.shown.map(({ body }) => body),
  };
  t.after(async () => { await now.alerts.stop(); await now.teams.stop(); await stand.close(); store.close(); });
  for (const name of on) app.turnOn(name);
  if (look) await app.pass();
  return app;
}
const opens = (navigate: string) => decodeURIComponent(navigate.split("#open=")[1]);

// ---------- what goes out ----------
test("a question from a team: once, after 5 seconds, with the project's name, it leads to its card, and agent-team stays quiet", async (t) => {
  const { asks, pass, service, texts, said, id, teams } = await setup(t);
  await asks();
  await pass();
  await pass(WAIT - 1);
  assert.deepEqual(texts(), []);
  await pass(1);
  assert.deepEqual(texts(), [["phone", "Trail Map", "Which color?"]]);
  assert.equal(opens(service.shown[0].navigate), `${id}.${cardOf(teams.of(id).team!.asks[0])}`);
  await pass(10 * MINUTE);
  await pass(5 * HOUR, 5 * MINUTE);
  assert.deepEqual([texts().length, said], [1, []]);
});

test("a plan, work to look at, an agent that can't go on, a session that waits, hours that are over, and a talk that rests, each in plain words", async (t) => {
  const { made, pass, bodies, said } = await setup(t), ask = (kind: string, about = kind) => made.keeps.run("insert into asks(agent,text,thread,kind,at,answers) values('coordinator','x','t1',?,?,'[]')", about, Date.now());
  made.plan(PLAN);
  // A session counts only while it holds something up.
  made.brief({ title: "The map", who: "engineer-2", state: "working", done: "It opens." });
  for (const kind of ["review:1", "agent:engineer-1", "session:engineer-2", "hours", "loop:t1", "limit", "quiet"]) ask(kind);
  await pass();
  await pass(WAIT);
  assert.deepEqual(bodies(), ["I have a plan. Shall we start?", "Something is ready for you to look at", "Engineer 1 can’t go on", "Engineer 2 waits for you in T3", "The team reached its time limit", "A talk on the team’s board rests", "Someone rests for an hour", "The team has gone quiet"]);
  assert.deepEqual(said, []);
});

test("what an agent writes is text in an alert, on one line, and no longer than a lock screen shows", async (t) => {
  const { asks, pass, bodies } = await setup(t);
  await asks(`**Which** <img src=x onerror=alert(1)> [color](https://evil.example)\nfor ${"a very ".repeat(40)}long one?`);
  await pass();
  await pass(WAIT);
  assert.equal(bodies().length, 1);
  assert.doesNotMatch(bodies()[0], /\n|evil\.example|\*\*/);
  assert.ok(bodies()[0].length <= 120);
});

test("a goal that's met gives one alert, as an answer does, and none if the user has gone on since", async (t) => {
  const { made, pass, texts, said, service, id } = await setup(t);
  await pass(MINUTE);
  await made.team.report(LEAD, "**It works** without signal.\nHere is how.");
  await pass();
  await pass(WAIT);
  assert.deepEqual([texts().length, texts()[0][1]], [1, "Trail Map"]);
  assert.match(texts()[0][2], /^The goal is met\. It works without signal\. Here is how\./);
  assert.equal(opens(service.shown[0].navigate), `${id}.`);
  await pass(10 * MINUTE);
  assert.deepEqual([texts().length, said], [1, []]);
  await made.team.setGoal(YOU, "And at night.");
  await made.team.report(LEAD, "At night too.");
  await pass(SECOND);
  await made.team.tell(YOU, "coordinator", "I saw it.");
  await pass(MINUTE);
  assert.deepEqual([texts().length, said], [1, []]);
});

test("a goal that's met while the user's message was on its way to the team still gives its alert", async (t) => {
  const { made, pass, texts, teams, id, store } = await setup(t), tapped = Date.now();
  await pass(SECOND);
  await made.team.report(LEAD, "It works.");
  await pass(SECOND);
  store.board.sending(id, "late", tapped);
  assert.equal((await teams.call(id, "tell", { agent: "coordinator", text: "How is it going?", of: made.self, reads: true, once: "late" })).is, "done");
  await pass(MINUTE);
  assert.deepEqual([texts().length, texts()[0]?.[2].startsWith("The goal is met. It works.")], [1, true]);
});

for (const how of ["waited for Undo", "was on its way"]) test(`a goal that's met while the user's answer to the team ${how} still gives its alert`, async (t) => {
  const { made, asks, pass, texts, answers, teams, id } = await setup(t);
  await asks("Which color?", ["Red", "Blue"]);
  await pass();
  const saw = Date.now(), tap = () => assert.equal(answers.tap(id, cardOf(teams.of(id).team!.asks[0]), 0, saw), "held"), report = () => made.team.report(LEAD, "It works.");
  if (how === "waited for Undo") tap();
  await pass(2 * SECOND);
  await report();
  await pass(SECOND);
  if (how === "was on its way") tap();
  await pass(5 * SECOND);
  answers.start();
  t.after(() => answers.stop());
  await settles("it's sent", () => teams.of(id).team!.said.some(({ kind }) => kind === "answer"));
  await pass(MINUTE);
  assert.deepEqual([texts().length, texts()[0]?.[2].startsWith("The goal is met. It works.")], [1, true]);
});

test("nothing for an agent that's done, for progress, a note, a post, or what the user wrote", async (t) => {
  const { made, pass, texts, said } = await setup(t);
  made.brief({ title: "Draw it", who: "engineer-1", state: "done", done: "it's drawn", evidence: "Drawn." });
  made.step("engineer-1", "Draws");
  made.post("engineer-1", "I'm at it.");
  made.keeps.log("engineer-1-checker", "note", { to: "engineer-1", text: "Mind the edges." });
  await made.team.tell(YOU, "coordinator", "Hurry up.");
  await pass(5 * MINUTE);
  assert.deepEqual([texts(), said], [[], []]);
});

test("a team that stopped by itself, once each time, and none for one that was told to stop", async (t) => {
  const { made, pass, texts, service, id } = await setup(t);
  made.stop();
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  made.up();
  await pass();
  made.crash();
  await pass(HOUR, MINUTE);
  assert.deepEqual(texts(), [["phone", "Trail Map", "The team stopped by itself. Nothing is lost."]]);
  assert.equal(opens(service.shown[0].navigate), `${id}.`);
  made.up();
  await pass();
  await new Promise((done) => setTimeout(done, 20)); // it's told by when it was started
  made.crash();
  await pass(MINUTE);
  assert.equal(texts().length, 2);
});

test("On a Mac: a team that's only slow has not stopped by itself, and one whose port another program has by now has", async (t) => {
  const { made, stand, pass, texts, teams, id } = await setup(t);
  stand.silent = true;
  await pass(MINUTE, 20 * SECOND);
  assert.deepEqual([teams.of(id).run, texts()], ["quiet", []]);
  stand.silent = false;
  await pass(10 * SECOND);
  assert.deepEqual([teams.of(id).run, texts()], ["up", []]);

  // It takes calls and never answers, as a slow team does. But it isn't the team.
  const other = spawn(process.execPath, ["-e", 'const s = require("node:http").createServer(() => {}).listen(0, "127.0.0.1", () => console.log(s.address().port))'], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => other.kill());
  const its = heard(other);
  await its.says(/\d+\n/);
  const port = its.said();
  silent(Number(port));
  t.after(() => silent(Number(port), false));
  made.crash();
  writeFileSync(join(made.dir, "running.db"), ""); // its program held this, and the system let go of it
  writeFileSync(join(made.dir, "port"), String(port).trim());
  // The system has 3 seconds to say whose port it is. Where it takes longer nobody can tell yet, and the app looks again.
  for (const from = performance.now(); texts().length === 0 && performance.now() - from < 3 * MINUTE;) {
    const asked = performance.now();
    await pass(10 * SECOND, 10 * SECOND);
    if (performance.now() - asked < 3 * SECOND) assert.equal(teams.of(id).run, "crashed");
  }
  assert.deepEqual([teams.of(id).run, texts()], ["crashed", [["phone", "Trail Map", "The team stopped by itself. Nothing is lost."]]]);
});

for (const from of ["waits", "is on its way"]) test(`an alert that a team stopped by itself still goes out if nobody can tell for a moment how the team is, while it ${from}`, async (t) => {
  const { made, pass, texts, teams, id, service, alerts } = await setup(t), as = async (run: "quiet" | "crashed") => { const { of } = teams; teams.of = (one) => ({ ...of.call(teams, one), run }); await alerts.look(); teams.of = of; };
  if (from === "is on its way") service.answer = () => 503;
  made.crash();
  await pass(from === "waits" ? 0 : WAIT);
  assert.deepEqual([teams.of(id).run, texts()], ["crashed", []]);
  await as("quiet");
  service.answer = () => 201;
  await pass(MINUTE);
  await as("quiet");
  await pass(HOUR, MINUTE);
  assert.deepEqual(texts(), [["phone", "Trail Map", "The team stopped by itself. Nothing is lost."]]);
});

test("a start that failed, and the next one that fails is news again", async (t) => {
  const { made, pass, texts, care, teams, stand, id } = await setup(t), fails = async () => {
    stand.says.start = { no: "failed" };
    const done = new Promise<void>((ok) => care.on("change", () => { if (!care.of(id).doing) ok(); }));
    care.turn(id, "up", teams.of(id).team!.self);
    await pass();
    await done;
  };
  made.stop();
  await pass();
  await fails();
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Trail Map", "The team didn’t start."]]);
  await fails();
  await pass(MINUTE);
  assert.equal(texts().length, 2);
});

test("a start that came to nothing because nobody can tell whether the team runs is told as a start", async (t) => {
  const { pass, texts, care, teams, stand, id } = await setup(t), tried = new Promise<void>((ok) => care.on("change", () => { if (!care.of(id).doing) ok(); }));
  stand.silent = true;
  await pass();
  assert.equal(teams.of(id).run, "quiet");
  stand.says.start = { no: "unsure" };
  care.turn(id, "up", teams.of(id).team!.self);
  await tried;
  await pass(MINUTE, 20 * SECOND);
  assert.deepEqual(texts(), [["phone", "Trail Map", "The team didn’t start."]]);
});

test("a team that couldn't be made, also before it's on the list, and it leads to its page", async (t) => {
  const { store, pass, texts, service } = await setup(t), problem = (text: string | null) => store.pages.write(() => store.pages.run("UPDATE teamSetups SET problem = ? WHERE id = 'new'", text));
  store.pages.write(() => store.pages.run("INSERT INTO teamSetups VALUES ('new', 'Kite', 'Fly.', '/nowhere', 1, 'folder', NULL, NULL, NULL, ?)", Date.now()));
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  problem("This Mac’s disk is full.");
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Kite", "The team couldn’t be made."]]);
  assert.equal(opens(service.shown[0].navigate), "new.");
  problem(null);
  await pass(MINUTE);
  problem("This Mac’s disk is full.");
  await pass(MINUTE);
  assert.equal(texts().length, 2, "it was tried again and failed again");
});

test("an agent-team that only wants to say something says it through the app", async (t) => {
  const { made, pass, texts, said } = await setup(t);
  made.team.notice("the last turns of 3 agents broke off. The plan they run on may be used up.");
  await pass();
  await pass(5 * MINUTE);
  assert.deepEqual([texts(), said], [[["phone", "Trail Map", "The last turns of 3 agents broke off. The plan they run on may be used up."]], []]);
});

// ---------- the access to T3 ----------
test("access to T3 that ends: once about a week before, once when it has ended while a team runs, and it leads to where it's renewed", async (t) => {
  const { stand, made, store, pass, texts, service, id } = await setup(t);
  stand.t3(30);
  await pass(22 * DAY, 6 * HOUR);
  store.devices.use("hash phone", "phone", "iPhone", Date.now()); // or it's signed out after 30 days
  assert.deepEqual(texts(), []);
  await pass(DAY + HOUR, HOUR);
  assert.deepEqual(texts(), [["phone", names().app, "Your teams’ access to T3 ends in 7 days. Connect them again, so that T3 stays quiet."]]);
  assert.equal(opens(service.shown[0].navigate), `${id}.t3`);
  made.stop();
  await pass(8 * DAY, 6 * HOUR);
  assert.equal(texts().length, 1, "no team runs, so nobody misses it");
  made.up();
  await pass();
  await pass(HOUR, MINUTE);
  assert.deepEqual(texts().slice(1), [["phone", names().app, "Your teams’ access to T3 has ended, so T3 alerts you whenever an agent stops. Connect them again."]]);
  stand.t3(30);
  await pass(DAY, HOUR);
  assert.equal(texts().length, 2);
});

// ---------- when none goes out ----------
test("answered or dealt with elsewhere in time gives none, and later it's taken away", async (t) => {
  const { asks, made, pass, texts, alerts, devices, said } = await setup(t);
  await asks("One?");
  await pass();
  await made.team.answer(YOU, 1, "yes");
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  await asks("Two?");
  await pass();
  await pass(WAIT);
  assert.equal(alerts.open(devices.phone).length, 1);
  await made.team.answer(YOU, 2, "yes");
  await pass();
  assert.deepEqual([alerts.open(devices.phone), said], [[], []]);
});

test("a tap on its card deals with it, also while the team still shows it", async (t) => {
  const { asks, answers, teams, pass, texts, id } = await setup(t);
  await asks("Which color?", ["Red", "Blue"]);
  await pass();
  assert.equal(answers.tap(id, cardOf(teams.of(id).team!.asks[0]), 0), "held");
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
});

test("putting an old question away takes its alert away, and Undo brings no second one", async (t) => {
  const { asks, answers, alerts, devices, made, teams, pass, texts, id } = await setup(t);
  await asks("One?");
  await pass();
  await pass(WAIT);
  await pass(MINUTE);
  await made.team.tell(YOU, "coordinator", "Go on.", true);
  await pass();
  assert.equal(alerts.open(devices.phone).length, 1);
  const card = cardOf(teams.of(id).team!.asks[0]);
  assert.equal(answers.tap(id, card, NOT_NEEDED), "held");
  await pass();
  assert.deepEqual(alerts.open(devices.phone), []);
  assert.equal(answers.undo(id, answers.of(id)[0].id), true);
  await pass(MINUTE);
  assert.deepEqual(texts(), [["phone", "Trail Map", "One?"]]);
});

test("someone is looking at it: none, for no device, and agent-team says nothing either", async (t) => {
  const { asks, alerts, devices, made, pass, texts, said, turnOn, id } = await setup(t, { on: ["phone", "mac"] });
  const looks = (name: string, view: string, project: string | null) => alerts.here(devices[name], { page: name, view, project, active: true }), leaves = (name: string) => alerts.here(devices[name], { page: name, view: "home", project: null, active: false });
  for (const [name, view, project] of [["mac", "chat", "another"], ["phone", "home", null], ["phone", "chat", id], ["phone", "list", id], ["phone", "room", id], ["phone", "agent", id]] as const) {
    looks(name, view, project);
    await asks(`${name} ${view}?`);
    await pass();
    await pass(WAIT);
    leaves(name);
    await pass(5 * MINUTE);
    assert.deepEqual([texts(), said], [[], []], `${name} ${view}`);
  }
  looks("phone", "chat", "another");
  await asks("Elsewhere?");
  await pass();
  await pass(WAIT);
  assert.equal(texts().length, 2);
  // An answer counts as read only in its own conversation.
  leaves("phone");
  looks("mac", "chat", "another");
  await made.team.report(LEAD, "It works.");
  await pass();
  await pass(WAIT);
  assert.equal(texts().length, 4);
});

test("a question that has left the chat gives no second alert, its own leads to the same card, and only a page that shows it there counts as looked at", async (t) => {
  const { asks, alerts, devices, made, pass, texts, said, service, id, teams } = await setup(t);
  await asks("One?");
  await pass();
  await pass(WAIT);
  const card = cardOf(teams.of(id).team!.asks[0]);
  await made.team.tell(YOU, "coordinator", "Go on.", true);
  await pass(HOUR, MINUTE);
  assert.deepEqual([texts(), opens(service.shown[0].navigate), said], [[["phone", "Trail Map", "One?"]], `${id}.${card}`, []]);
  // The next two come at once, so the first of them never stands in the chat.
  const looks = (shows: string[]) => alerts.here(devices.phone, { page: "phone", view: "chat", project: id, active: true, asks: shows });
  looks([]);
  await asks("Two?");
  await asks("Three?");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().slice(1), [["phone", "Trail Map", "Two?"]]);
  await asks("Four?");
  await asks("Five?");
  looks([`${id} ${cardOf(teams.of(id).team!.asks.at(-1)!)}`]);
  await pass();
  const four = teams.of(id).team!.asks.at(-2)!;
  looks([`${id} ${cardOf(four)}`]);
  await pass(WAIT);
  assert.equal(texts().length, 2);
});

test("a page that goes while the app stops doesn't have it read teams again", async (t) => {
  const { alerts, teams, devices, close } = await setup(t), watch = t.mock.method(teams, "watch");
  await close();
  alerts.gone(devices.phone);
  await alerts.look();
  await pause(200); // it would look a tenth of a second later
  assert.equal(watch.mock.callCount(), 0);
});

for (const alerts of [true, false]) test(`what comes after alerts were turned on, but before the team could be read, is news${alerts ? "" : ", also if agent-team's own are off"}`, async (t) => {
  const { asks, pass, bodies, alerts: ours, made, said } = await setup(t, { look: false });
  if (!alerts) made.team.alert = undefined;
  await asks("An old one?");
  made.team.speak();
  t.mock.timers.tick(SECOND);
  await ours.look(); // the first one, without knowing anything of the team
  t.mock.timers.tick(SECOND);
  await asks("A new one?");
  made.team.speak();
  t.mock.timers.tick(4 * SECOND);
  await pass();
  await pass(WAIT);
  assert.deepEqual(bodies(), ["A new one?"]);
  assert.equal(said.length, alerts ? 2 : 0);
});

test("what was there when alerts were turned on, or when the team came on the list, stays quiet", async (t) => {
  const { asks, turnOn, pass, texts, stand, add, speaks, said, made } = await setup(t, { on: [], look: false });
  await asks("Old?");
  assert.deepEqual(said, ["coordinator needs you: Old?"], "nobody else tells the user, so agent-team does");
  turnOn("phone");
  await pass(MINUTE);
  const other = stand.make("lantern", { goal: "Shine.", agents: CREW });
  speaks(other);
  await other.team.ask(LEAD, "Old too?");
  add(other, "Lantern");
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  await asks("New?");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts(), [["phone", "Trail Map", "New?"]]);
});

test("a team that can't be read says nothing, and nothing is taken for dealt with", async (t) => {
  const { asks, made, pass, texts, alerts, devices, stand } = await setup(t);
  await asks();
  await pass();
  await pass(WAIT);
  stand.silent = true;
  await pass(MINUTE);
  made.spoil();
  await pass(MINUTE);
  assert.deepEqual([texts().length, alerts.open(devices.phone).length], [1, 1]);
});

test("a team that's taken off the list takes its alerts along", async (t) => {
  const { asks, store, pass, alerts, devices } = await setup(t);
  await asks();
  await pass();
  await pass(WAIT);
  assert.equal(alerts.open(devices.phone).length, 1);
  store.removeTeam("Trail Map");
  await pass();
  assert.deepEqual(alerts.open(devices.phone), []);
});

test("a team that's started over in the same folder has alerts of its own", async (t) => {
  const { asks, made, pass, texts } = await setup(t);
  await asks("Before?");
  await pass();
  await pass(WAIT);
  made.startOver();
  await pass(MINUTE);
  await asks("After?");
  await pass();
  await pass(WAIT);
  assert.deepEqual(texts().map(([, , body]) => body), ["Before?", "After?"]);
});

// ---------- who speaks ----------
test("without a device that has alerts on agent-team speaks for itself, at once, and the app reads no team", async (t) => {
  const { asks, pass, texts, said, stand } = await setup(t, { on: [] });
  await pass(MINUTE);
  await asks();
  assert.deepEqual([said, texts(), stand.calls], [["coordinator needs you: Which color?"], [], []]);
});

test("the last device turns its alerts off: agent-team speaks at once again, and what nobody heard yet comes from it", async (t) => {
  const { asks, store, devices, pass, texts, said } = await setup(t);
  await pass(MINUTE);
  await asks("One?");
  await pass();
  store.devices.unsubscribe(devices.phone);
  await pass();
  assert.deepEqual([said, texts()], [["coordinator needs you: One?"], []]);
  await asks("Two?");
  assert.equal(said.length, 2);
});

test("the app is closed: what comes after that is said by agent-team within 3 minutes, once, and the app doesn't say it again on the Mac when it's back", async (t) => {
  const { asks, close, open, pass, texts, said } = await setup(t, { on: ["mac"] });
  await pass(5 * MINUTE);
  await close();
  await asks();
  await pass(SECOND);
  assert.deepEqual(said, [], "it doesn't know yet");
  await pass(3 * MINUTE);
  assert.deepEqual(said, ["coordinator needs you: Which color?"]);
  await asks("Two?");
  assert.equal(said.length, 2, "and from then on at once");
  open();
  await pass(10 * MINUTE);
  assert.deepEqual([said.length, texts()], [2, []]);
  await asks("Three?");
  await pass(10 * MINUTE);
  assert.deepEqual([said.length, texts()], [2, [["mac", "Trail Map", "Three?"]]]);
});

test("a phone hasn't heard what agent-team said on the Mac, so it gets that once the app is back, if it's still open", async (t) => {
  const { asks, close, open, pass, texts, said } = await setup(t, { on: ["phone", "mac"] });
  await close();
  await asks();
  await pass(4 * MINUTE);
  assert.equal(said.length, 1);
  open();
  await pass(10 * MINUTE);
  assert.deepEqual([said.length, texts()], [1, [["phone", "Trail Map", "Which color?"]]]);
});

test("restarted at any moment around an alert: it's said once, by one of them", async (t) => {
  for (const [away, back] of [[0, 1], [2, 20], [4, 150], [4, 165], [4, 172], [4, 179], [4, 185], [5, 6], [6, 200]]) {
    await t.test(`gone after ${away} seconds, back after ${back}`, async (t) => {
      const { asks, close, open, pass, texts, said } = await setup(t, { on: ["mac"] });
      await asks();
      await pass(away * SECOND, SECOND);
      await close();
      await pass((back - away) * SECOND, SECOND);
      open();
      await pass(20 * SECOND, SECOND);
      await pass(4 * MINUTE);
      assert.equal(texts().length + said.length, 1, JSON.stringify([texts(), said]));
    });
  }
});

test("no device can be reached: agent-team says it, and what the app is still trying doesn't come to the Mac as well", async (t) => {
  const { asks, service, pass, texts, said } = await setup(t, { on: ["mac"] });
  service.answer = () => null;
  await asks();
  await pass(5 * MINUTE);
  assert.deepEqual([said, texts()], [["coordinator needs you: Which color?"], []]);
  service.answer = () => 201;
  await pass(HOUR + MINUTE, MINUTE);
  assert.deepEqual([said.length, texts()], [1, []]);
  await asks("Two?");
  await pass(10 * MINUTE);
  assert.deepEqual([said.length, texts()], [1, [["mac", "Trail Map", "Two?"]]], "after an hour the app tries it again, with agent-team ready behind it");
});

test("after that hour nothing is lost either if it still can't be reached", async (t) => {
  const { asks, service, pass, texts, said } = await setup(t, { on: ["mac"] });
  service.answer = () => null;
  await asks("One?");
  await pass(HOUR + 10 * MINUTE, MINUTE);
  await asks("Two?");
  await pass(10 * MINUTE);
  assert.deepEqual([said.length, texts()], [2, []]);
  await asks("Three?");
  assert.equal(said.length, 3, "and it's at once again");
});

test("one device that gets it is enough for agent-team to stay quiet, and the other gets it when it can", async (t) => {
  const { asks, service, pass, texts, said } = await setup(t, { on: ["phone", "mac"] });
  service.answer = (to) => (to === "phone" ? null : 201);
  await asks();
  await pass(4 * MINUTE);
  assert.deepEqual([said, texts().map(([to]) => to)], [[], ["mac"]]);
  service.answer = () => 201;
  await pass(20 * MINUTE);
  assert.deepEqual([said, texts().map(([to]) => to)], [[], ["mac", "phone"]]);
});

test("`\"alerts\": false` turns off only agent-team's own", async (t) => {
  const { asks, made, pass, texts, close } = await setup(t);
  made.team.alert = undefined;
  await asks();
  await pass(5 * MINUTE);
  assert.equal(texts().length, 1);
  await close();
  await asks("Two?");
  await pass(5 * MINUTE);
  assert.equal(texts().length, 1);
});

test("the team knows whether a phone is reached, so that T3 can stay quiet there only then", async (t) => {
  const { stand, pass, turnOn, store, devices } = await setup(t, { on: ["mac"] }), last = () => stand.calls.filter(({ cmd }) => cmd === "told").at(-1)!.args;
  await pass();
  assert.deepEqual([last().phone, last().for], [false, 180]);
  turnOn("phone");
  await pass();
  assert.equal(last().phone, true);
  store.devices.unsubscribe(devices.phone);
  await pass();
  assert.equal(last().phone, false);
});

test("the team is told seldom, and not again and again when it doesn't take it", async (t) => {
  const { stand, made, pass, asks, texts, said } = await setup(t), told = () => stand.calls.filter(({ cmd }) => cmd === "told").length;
  await pass(10 * MINUTE);
  assert.ok(told() >= 5 && told() <= 11, `${told()} times in 10 minutes`);
  assert.equal(stand.all[0].keeps.one("select count(*) n from once")!.n, 0, "and it keeps nothing about each");

  // From here on it says no. The app looks every second, and asks again only every few.
  const { team } = made, takes = team.told;
  let asked = 0;
  team.told = () => { asked++; throw new Refused("not now"); };
  await pass(3 * MINUTE + 10 * SECOND, 10 * SECOND);
  asked = 0;
  await pass(MINUTE, SECOND);
  assert.ok(asked >= 6 && asked <= 13, `${asked} times in a minute`);
  await asks();
  await pass(MINUTE);
  assert.deepEqual([said.length, texts().length], [1, 1], "agent-team speaks for itself then, and the phone hears it too");
  team.told = takes;
  await pass(10 * SECOND);
  await asks("Two?");
  await pass(5 * MINUTE);
  assert.deepEqual([said.length, texts().length], [1, 2]);
});

test("the clock is set back: the app tells the team at once again, and if it's closed, agent-team speaks within 3 minutes", async (t) => {
  const { stand, pass, asks, close, said, texts } = await setup(t, { on: ["mac"] }), back = () => t.mock.timers.setTime(Date.now() - 2 * HOUR), told = () => stand.calls.filter(({ cmd }) => cmd === "told").length;
  await pass(MINUTE);
  const before = told();
  back();
  await pass();
  assert.equal(told(), before + 1);
  await asks("One?");
  await pass();
  back();
  await pass(MINUTE);
  assert.deepEqual([texts().length, said], [1, []], "it doesn't wait until the clock is there again");
  await pass(5 * MINUTE);
  assert.deepEqual([texts().length, said], [1, []]);
  back();
  await close();
  await asks("Two?");
  await pass(3 * MINUTE);
  assert.deepEqual(said.at(-1), "coordinator needs you: Two?");
});

/** The team's goal is met, or it has something to say that needs nothing. */
const news = { "a goal that's met": (made: StandTeam) => made.team.report(LEAD, "It works."), "a notice": async (made: StandTeam) => made.team.notice("your plan may be used up") };
for (const [what, comes] of Object.entries(news)) for (const [on, closed] of [["phone", false], ["mac", false], ["mac", true]] as const) test(`${what} right before the Mac falls asleep is heard after that, on the ${on}${closed ? ", with the app gone" : ""}`, async (t) => {
  const { made, pass, close, open, texts, said } = await setup(t, { on: [on] });
  await pass(MINUTE);
  await comes(made);
  await pass(2 * SECOND, SECOND);
  if (closed) await close();
  await pass(8 * HOUR, 8 * HOUR);
  await pass(4 * MINUTE);
  if (closed) open();
  await pass(4 * MINUTE);
  assert.equal(texts().length + said.length, 1, JSON.stringify([texts(), said]));
  if (!closed) assert.equal(texts()[0][0], on, "the app is awake again too, so it's the one that says it");
});

test("what is over here before any device got it is never named to the team", async (t) => {
  const { made, asks, pass, said, texts, stand, id, store } = await setup(t), ids = () => stand.calls.filter(({ cmd }) => cmd === "told").flatMap(({ args }) => args.ids);
  await asks("One?", ["Red", "Blue"]);
  await pass(2 * SECOND, SECOND);
  // A tap hides the card, so its alert is over here. The team doesn't have the tap yet.
  store.holdTeamTap({ id: "tap", teamId: id, target: cardOf(made.team.openAsks()[0] as any), pick: 0, call: { cmd: "answer", args: {} }, label: "Red", due: Date.now() + DAY });
  await pass(10 * SECOND);
  assert.deepEqual([ids(), said, texts()], [[], [], []]);
  await pass(4 * MINUTE);
  assert.deepEqual([ids(), said], [[], ["coordinator needs you: One?"]]);
});

test("alerts are turned off while one is on its way: agent-team says it, and it's news here again after that", async (t) => {
  const { asks, pass, service, store, devices, said, texts, turnOn } = await setup(t);
  service.answer = () => null;
  await asks("One?");
  await pass(10 * SECOND);
  assert.equal((store.pages.get("SELECT count(*) n FROM alerts WHERE state = 'sent' AND key <> 'start'") as any).n, 1, "it's sent, and no device has it");
  store.devices.unsubscribe(devices.phone);
  await pass();
  assert.deepEqual(said, ["coordinator needs you: One?"]);
  assert.equal((store.pages.get("SELECT count(*) n FROM alerts WHERE key <> 'start'") as any).n, 0, "nobody heard of it from here, so nothing says that someone did");
  service.answer = () => 201;
  turnOn("phone");
  await pass(MINUTE);
  assert.deepEqual([said.length, texts()], [1, []], "it's an old one by now");
});

/** Waits for what the app does by itself every few milliseconds. */
const settles = async (what: string, is: () => unknown) => { await until(what, is); };
for (const how of ["the Mac slept", "the team says no", "the team fails", "it's too old for it"]) test(`a tap that wasn't sent, because ${how}: the question is news again, once, on every device`, async (t) => {
  const { made, asks, pass, texts, said, answers, id, teams, stand } = await setup(t, { on: ["phone", "mac"] });
  await asks("Which color?", ["Red", "Blue"]);
  await pass();
  await pass(WAIT);
  assert.equal(texts().length, 2);
  const card = cardOf(teams.of(id).team!.asks[0]);
  assert.equal(answers.tap(id, card, 0), "held");
  await pass(SECOND);
  const { team } = made, takes = team.answer;
  if (how === "the team says no") team.answer = () => { throw new Refused("not like that"); };
  if (how === "the team fails") team.answer = () => { throw new Error("disk full"); };
  if (how === "it's too old for it") stand.forgets = "yes";
  if (how === "the Mac slept") await pass(HOUR, HOUR);
  else t.mock.timers.tick(5 * SECOND);
  await teams.refresh(id);
  answers.start();
  t.after(() => answers.stop());
  await settles("it's dropped", () => answers.of(id)[0]?.state === "dropped");
  team.answer = takes;
  stand.forgets = null;
  await pass(20 * SECOND);
  assert.deepEqual(texts().slice(2).map(([to, , body]) => [to, body]).sort(), [["mac", "Which color?"], ["phone", "Which color?"]]);
  await pass(2 * HOUR, MINUTE);
  assert.deepEqual([texts().length, said], [4, []], "and once");

  // The same for the next try, and an Undo is no news.
  answers.stop();
  assert.equal(answers.tap(id, card, 1), "held");
  await pass(SECOND);
  answers.undo(id, answers.of(id)[0].id);
  await pass(5 * MINUTE);
  assert.equal(texts().length, 4);
  assert.equal(answers.tap(id, card, 1), "held");
  await pass(SECOND);
  await pass(HOUR, HOUR);
  answers.start();
  await settles("dropped again", () => answers.of(id)[0]?.state === "dropped");
  await pass(20 * SECOND);
  assert.equal(texts().length, 6);
});

test("the same for a question that agent-team said on the Mac, which the app doesn't repeat there otherwise", async (t) => {
  const app = await setup(t, { on: ["phone", "mac"] }), { asks, pass, close, open, texts, said, id } = app;
  await close();
  await asks("Which color?", ["Red", "Blue"]);
  await pass(4 * MINUTE);
  open();
  await pass(MINUTE);
  assert.deepEqual([said.length, texts().map(([to]) => to)], [1, ["phone"]]);
  const { store, teams } = app; // the ones since then
  store.holdTeamTap({ id: "tap", teamId: id, target: cardOf(teams.of(id).team!.asks[0]), pick: 0, call: { cmd: "answer", args: {} }, label: "Red", due: Date.now() });
  await pass(SECOND);
  store.moveTeamTap("tap", "held", "dropped", "no");
  await pass(MINUTE);
  assert.deepEqual([said.length, texts().slice(1).map(([to]) => to).sort()], [1, ["mac", "phone"]]);
});

test("a team whose data can't be made sense of costs only its own alerts, and agent-team speaks for it", async (t) => {
  const { made, stand, add, speaks, pass, asks, texts, said, store } = await setup(t), other = stand.make("other", { goal: "Paint.", agents: CREW });
  add(other, "Bird Song");
  const theirs: string[] = [];
  other.team.alert = (text) => theirs.push(text);
  await pass(10 * SECOND);
  const brief = made.brief({ title: "One", done: "it's done" });
  made.keeps.run("update tasks set body=? where id=?", new Uint8Array([1, 2]), brief); // no program of agent-team writes this
  await made.team.askPerson("coordinator", "here is the plan", "plan");
  await pass();
  await pass(10 * SECOND);
  assert.equal(said.length, 1, "at once, because the app says that it doesn't");
  await other.team.ask(LEAD, "What color?");
  await pass(10 * SECOND);
  assert.deepEqual([texts(), theirs], [[["phone", "Bird Song", "What color?"]], []]);

  made.keeps.run("delete from tasks where id=?", brief);
  made.keeps.run("update asks set answer='x' where kind='plan'");
  await pass(10 * SECOND);
  await asks("Better now?");
  await pass(5 * MINUTE);
  assert.deepEqual([texts().at(-1), said.length], [["phone", "Trail Map", "Better now?"], 1], "it's the app's again");
});

test("a plan that can't be shown gives one alert, which says what to do", async (t) => {
  const { made, pass, texts, said } = await setup(t);
  await pass(10 * SECOND);
  made.keeps.set("plan", JSON.stringify({ briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", body: ["First this", "then that"] }] }));
  await made.team.askPerson("coordinator", "here is the plan", "plan");
  await pass(MINUTE);
  assert.deepEqual([texts(), said], [[["phone", "Trail Map", "My plan can’t be shown. Ask me to write it again."]], []]);
});

test("a team whose program is from before this still alerts through the app", async (t) => {
  const { stand, asks, pass, texts } = await setup(t, { look: false });
  stand.old = true;
  await asks();
  await pass();
  await asks("Two?");
  await pass(MINUTE);
  assert.deepEqual(texts().map(([, , body]) => body), ["Two?"]);
  assert.deepEqual(stand.calls, []);
});

test("in an agent's session the app tells no team anything, so agent-team goes on speaking", async (t) => {
  const { stand, store } = await setup(t, { on: [] }), teams = new Teams({ store, session: true, home: stand.home });
  t.after(() => teams.stop());
  await teams.refresh(store.teams()[0].id);
  assert.equal(await teams.told(store.teams()[0].id, { of: teams.of(store.teams()[0].id).team!.self, for: 180, ids: [], phone: true }), false);
  assert.deepEqual(stand.calls, []);
});

test("both are asleep with the Mac: once it's awake it's said once", async (t) => {
  const { asks, pass, texts, said } = await setup(t, { on: ["mac"] });
  await asks();
  await pass(2 * SECOND, SECOND);
  await pass(3 * HOUR, 3 * HOUR);
  await pass(10 * MINUTE);
  assert.equal(texts().length + said.length, 1, JSON.stringify([texts(), said]));
});

// ---------- archived ----------
test("a stopped team that's archived has nothing to say, on neither side, and nothing is news when it's back", async (t) => {
  const { store, stand, care, made, id, asks, pass, texts, said } = await setup(t);
  asks("Which color?");
  await pass(MINUTE);
  assert.equal(texts().length, 1);
  care.turn(id, "down", made.self);
  await until("it's stopped", () => care.of(id).doing === null);
  store.archive(id);
  await pass(10 * MINUTE);
  assert.deepEqual([texts().length, said, stand.calls.filter(({ cmd }) => cmd === "told").every(({ args }) => args.for > 0)], [1, [], true]);
  store.bringBack(id);
  await pass(10 * MINUTE);
  assert.deepEqual([texts().length, said], [1, []]);
});

test("a team that was archived by a slip and started again with Undo: its question still alerts, once, and agent-team stays quiet", async (t) => {
  const { store, care, made, id, asks, pass, texts, said } = await setup(t);
  await asks("Which color?");
  await pass();
  await care.putAway(id, made.self, () => store.archive(id));
  await until("it's archived", () => store.isArchived(id));
  await pass(8 * SECOND, SECOND);
  assert.deepEqual([texts(), said], [[], []]);
  store.bringBack(id, { undone: true });
  care.turn(id, "up", made.self);
  await until("it runs again", () => care.of(id).doing === null);
  await pass(10 * MINUTE);
  assert.deepEqual([texts(), said], [[["phone", "Trail Map", "Which color?"]], []]);
});

test("the end of the teams' access to T3 still alerts after the only team was archived by a slip", async (t) => {
  const { store, stand, id, pass, texts } = await setup(t);
  stand.t3(5);
  await pass();
  store.archive(id);
  await pass(8 * SECOND, SECOND);
  assert.deepEqual(texts(), []);
  store.bringBack(id, { undone: true });
  await pass(MINUTE);
  assert.match(texts().at(-1)?.[2] ?? "", /^Your teams’ access to T3 ends in 5 days/);
  assert.equal(texts().length, 1);
});

test("started in the terminal while it's archived, a team speaks for itself on the Mac, within 3 minutes, and this app says nothing", async (t) => {
  const { store, stand, care, made, id, asks, pass, texts, said } = await setup(t);
  await pass(MINUTE);
  care.turn(id, "down", made.self);
  await until("it's stopped", () => care.of(id).doing === null);
  store.archive(id);
  await pass();
  made.up();
  const before = stand.calls.length;
  asks("Which color?");
  await pass(3 * MINUTE + 10 * SECOND);
  assert.deepEqual([texts(), said.length, stand.calls.length], [[], 1, before]);
  // Back in the app, the app tells the user again, and what agent-team said isn't said twice.
  store.bringBack(id);
  await pass(MINUTE);
  asks("Which size?");
  await pass(MINUTE);
  assert.deepEqual([texts().map(([, , body]) => body), said.length], [["Which size?"], 1]);
});

test("the teams' access to T3 is only worth an alert for a team that isn't archived", async (t) => {
  const { store, stand, id, pass, texts } = await setup(t);
  stand.t3(30);
  store.archive(id);
  await pass(25 * DAY, DAY);
  await pass(MINUTE);
  assert.deepEqual(texts(), []);
  store.bringBack(id);
  await pass(MINUTE);
  assert.match(texts().at(-1)?.[2] as string, /^Your teams’ access to T3 ends in 5 days/);
});
