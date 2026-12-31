import { test } from "node:test";
import assert from "node:assert/strict";
import type { TeamTap } from "../src/store.ts";
import type { Known, Member, TeamState, Work } from "../src/teams.ts";
import { TeamView } from "../src/team-view.ts";
import { planText } from "./stand-teams.ts";

const entry = { id: "team-1", name: "Trail Map", repo: "/r", place: "trail-00000000", seat: 8 };
const member = (name: string, doing: Member["doing"] = "idle", more: Partial<Member> = {}): Member => ({ name, role: name === "coordinator" ? name : name.endsWith("-checker") ? "checker" : name.replace(/-\d+$/, ""), watches: null, doing, question: "", waits: null, steps: [], task: null, ...more });
const work = (id: number, state: string, more: Partial<Work> = {}): Work => ({ id, title: `Brief ${id}`, role: "engineer", state, holder: null, reviewer: null, verify: false, needs: [], files: [], body: "Done when: it works", note: "", ...more });
const state = (more: Partial<TeamState> = {}): TeamState => ({ goal: "Work without signal.", goal_state: "active", paused: false, branch: "team/result", asks: [], done: 0, total: 0, report: "", agents: [member("coordinator")], briefs: [], plan: null, notes: [], topics: 0, problems: [], goal_id: 1, self: "0123456789abcdef", said: [], reports: [], talks: {}, ...more });
const view = (team: Partial<TeamState> | null = {}, known: Partial<Known> = {}, shows = new TeamView(() => "env-1")) => shows.of(entry, { run: "up", problem: null, old: false, team: team && state(team), ...known });
const goal = (at: number) => ({ id: 1, kind: "goal", to: "coordinator", text: "Work without signal.", at, about: null, read: at, once: null, unmerged: [] }) as TeamState["said"][number];
const asks = (kind: string, text: string, about = kind, answers: string[] = []) => ({ asks: [{ id: 7, at: 5, who: "coordinator", kind, about, text, answers }] });

test("a coordinator that has only just begun isn't said to rest, neither by the line nor on its own page", () => {
  for (const [team, line, words] of [[{ agents: [member("coordinator", "arriving")] }, "The coordinator is starting.", "getting ready"], [{ said: [goal(100)] }, "The coordinator is reading your goal.", "getting ready"], [{}, "Nobody is at work right now.", "resting"]] as const) {
    const shown = view(team as Partial<TeamState>);
    assert.deepEqual([shown.line, shown.agents[0].words], [line, words]);
  }
});

test("after you asked for changes to the plan, the coordinator is said to read those, until its next step", () => {
  const said = [goal(100), { ...goal(200), id: 2, kind: "changes" as const, text: "Leave out the photos." }], after = (at: number) => view({ said, agents: [member("coordinator", "idle", { steps: [{ at, text: "Read the code" }] as Member["steps"] })] });
  assert.deepEqual([view({ said }).line, view({ said }).agents[0].words], ["The coordinator is reading your changes.", "getting ready"]);
  assert.equal(after(150).line, "The coordinator is reading your changes.", "what it did for the first plan says nothing about them");
  assert.equal(after(250).line, "Nobody is at work right now.");
  assert.equal(view({ said: [...said, { ...goal(300), id: 3 }] }).line, "The coordinator is reading your goal.", "a goal after that");
});

test("a team's state is said in plain words, with whoever needs you first", () => {
  const crew = [member("coordinator"), member("engineer-1", "working"), member("engineer-1-checker", "working", { watches: "engineer-1" }), member("engineer-2", "review"), member("researcher-1")];
  for (const [team, known, mood, words] of [
    [{ agents: crew }, {}, "working", "2 at work"],
    [{ agents: [member("coordinator", "working")] }, {}, "working", "Making a plan"],
    [{ agents: [member("coordinator", "working")], briefs: [work(1, "done")] }, {}, "working", "Working"],
    [{ agents: [member("coordinator", "arriving")] }, {}, "resting", "Getting ready"],
    [{ goal: null, goal_state: "none" }, {}, "resting", "No goal yet"],
    [{ goal: null, goal_state: "none", agents: [member("coordinator", "arriving")] }, {}, "resting", "No goal yet"], // a team starts its coordinator only with a goal
    [{}, {}, "resting", "Resting"],
    // T3 has its thread and it has the goal, and nothing has come of that yet.
    [{ said: [goal(100)] }, {}, "resting", "Getting ready"],
    [{ said: [goal(100)], agents: [member("coordinator", "idle", { steps: [{ at: 50, text: "x" }] })] }, {}, "resting", "Getting ready"],
    [{ said: [goal(100)], agents: [member("coordinator", "idle", { steps: [{ at: 150, text: "Looks around" }] })] }, {}, "resting", "Resting"],
    [{ said: [goal(100)], briefs: [work(1, "ready")] }, {}, "resting", "Resting"],
    [{ goal_state: "finished", report: "Done." }, {}, "met", "Goal met"],
    [{ paused: true, agents: crew }, {}, "paused", "Paused"],
    [asks("plan", "x"), {}, "needs", "Has a plan for you"],
    [asks("question", "Which one?"), {}, "needs", "Asks you"],
    [asks("session", "engineer-1 is waiting for you in its own session: x", "session:engineer-1"), {}, "needs", "Needs you"],
    [{ ...asks("question", "Which one?"), goal_state: "finished" }, {}, "needs", "Asks you"],
    [{ ...asks("question", "Which one?") }, { run: "quiet" }, "needs", "Asks you"],
    [{ ...asks("question", "Which one?") }, { run: "stopped" }, "stopped", "Stopped"],
    [{ agents: crew }, { run: "stopped" }, "stopped", "Stopped"],
    [{ agents: crew }, { run: "crashed" }, "stopped", "Stopped by itself"],
    [{ agents: crew }, { run: "starting" }, "resting", "Starting"],
    [{ agents: crew }, { run: "quiet" }, "unsure", "Doesn’t answer"],
    [{ agents: crew }, { problem: "unreadable" }, "unsure", "Can’t be read"],
    [null, { run: null, problem: "version" }, "unsure", "Can’t be read"],
    [null, { run: null, problem: "gone" }, "unsure", "Can’t be found"],
    [null, { run: null }, "unsure", "Looking…"],
  ] as [Partial<TeamState> | null, Partial<Known>, string, string][]) {
    const shown = view(team, known);
    assert.deepEqual([shown.mood, shown.state], [mood, words]);
  }
});

test("when it can't be sure, it says so and claims nothing", () => {
  const crew = [member("coordinator", "working"), member("engineer-1", "working")], gone = view({ agents: crew }, { problem: "unreadable" });
  assert.equal(gone.off, true);
  assert.deepEqual(gone.agents.map((agent) => agent.words), ["not known", "not known"]);
  assert.match(gone.line, /can’t be read.*tries again.*how it was/);
  assert.doesNotMatch(gone.line, /at work/);
  assert.match(view(null, { problem: "gone", run: null }).line, /isn’t there any more/);
  assert.deepEqual(view({ agents: crew }, { run: "crashed" }).agents.map((agent) => agent.words), ["stopped", "stopped"]);
  assert.match(view({ agents: crew }, { run: "crashed" }).line, /without being told to\. Nothing is lost/);
  assert.match(view({ agents: crew }, { run: "quiet" }).line, /doesn’t answer/);
  assert.deepEqual([view({ agents: crew }, { run: "quiet" }).power.sure, view({ agents: crew }, {}).power.sure], [false, true]);
  assert.equal(view({ ...asks("question", "Which one?") }, { problem: "unreadable" }).asks.length, 1, "what was last known stays");
});

test("a plan is shown whole: every brief, what's new and what it leads to", () => {
  const plan = { roles: [{ name: "map-maker", text: "You draw **maps**." }], briefs: [
    { key: "a", role: "researcher", title: "How much fits?", done: "there’s a size for each zoom level", files: [] },
    { key: "b", role: "engineer", title: "Save <b>an area</b>", body: "In `store.ts`.\n\nKeep it small.", done: "It opens in flight mode.", files: ["store.ts"], needs: ["a"], verify: true },
    { key: "c", role: "map-maker", title: "Show the route", done: "It’s there!", files: ["map.ts"], needs: ["a", "b"], reviewer: "you" as const, branch: "team/route" }] };
  const [card] = view({ ...asks("plan", planText(plan, "**engineer** on Opus")), plan }).asks;
  assert.deepEqual([card.id, card.kind, card.q, card.short], ["a7-5", "plan", "Here’s the plan. Shall we start?", "I have a plan. Shall we start?"]);
  assert.deepEqual(card.plan!.briefs.map(({ title, line, more }) => ({ title, line, more })), [
    { title: "How much fits?", line: "Researcher. there’s a size for each zoom level.", more: null },
    { title: "Save <b>an area</b>", line: "Engineer, after the first one. It opens in flight mode. A verifier checks it too.", more: "<p>In <code>store.ts</code>.</p>\n<p>Keep it small.</p>\n<p>Files: <code>store.ts</code></p>\n" },
    { title: "Show the route", line: "Map maker, after the first and the second one. It’s there! You check it.", more: "<p>Files: <code>map.ts</code></p>\n<p>Branch: <code>team/route</code></p>\n" }]);
  assert.deepEqual(card.plan!.roles, [{ name: "Map maker", html: "<p>You draw <strong>maps</strong>.</p>\n" }]);
  assert.match(card.plan!.foot, /Everything goes into one branch, <code>team\/result<\/code>\./);
  assert.match(card.plan!.foot, /Models: <strong>engineer<\/strong> on Opus/);
  assert.doesNotMatch(card.plan!.foot, /Reply|How much fits|You draw/);
});

test("a huge plan loses nothing", () => {
  const plan = { briefs: Array.from({ length: 300 }, (_, i) => ({ key: `k${i}`, role: "engineer", title: `Part ${i}`, done: "x ".repeat(500), body: "y ".repeat(2000), files: [], needs: i > 20 ? [`k${i - 1}`] : [] })) };
  const [card] = view({ ...asks("plan", planText(plan)), plan }).asks;
  assert.equal(card.plan!.briefs.length, 300);
  assert.ok(card.plan!.briefs.every((brief) => brief.more!.length > 4000 && brief.line.length > 1000));
  assert.match(card.plan!.briefs[299].line, /after number 299\./);
});

test("a question stands on its own, with the rest below it as safe text", () => {
  const [short] = view(asks("question", "Save both recipes? One photo out of ten shows two.\n\n- a\n- b")).asks;
  assert.deepEqual([short.q, short.short], ["Save both recipes?", "Save both recipes?"]);
  assert.match(short.html!, /^<p>One photo out of ten shows two\.<\/p>\n<ul>/);
  assert.deepEqual([view(asks("question", "Tell me the region.")).asks[0].q, view(asks("question", "Tell me the region.")).asks[0].html], ["Tell me the region.", null]);
  const [long] = view(asks("question", `${"Many words come first. ".repeat(20)}Which one?`)).asks;
  assert.equal(long.q, "A question for you");
  assert.match(long.html!, /Which one\?<\/p>/);
  const [bad] = view(asks("question", "Is <img src=x onerror=alert(1)> **fine**? ![x](https://evil.example/a.png) [y](javascript:alert(1))")).asks;
  assert.equal(bad.q, "A question for you");
  assert.doesNotMatch(bad.html!, /<img|href="javascript/);
});

test("everything else that waits for you says what it is", () => {
  const of = (kind: string, about: string, text: string) => { const [card] = view(asks(kind, text, about)).asks; return [card.q, card.html]; };
  assert.deepEqual(of("review", "review:3", "please look at task 3, The page. `git diff a b` shows it. Reply \"approve\", or say what to change.\n\n> I tried it."), ["Something is ready for you to look at", "<p>please look at task 3, The page. <code>git diff a b</code> shows it.</p>\n<blockquote>\n<p>I tried it.</p>\n</blockquote>\n"]);
  assert.deepEqual(of("session", "session:engineer-2", "engineer-2 is waiting for you in its own session: t3code://threads/env-1/mcp:launch:2"), ["Engineer 2 waits for you in T3", '<p>engineer-2 is waiting for you in its own session: <a href="t3code://threads/env-1/mcp:launch:2">open it in T3</a></p>\n']);
  assert.equal(of("restart", "agent:engineer-2", "I did not start engineer-2: x")[0], "Engineer 2 can’t go on");
  assert.equal(of("resume", "hours", "the team has worked")[0], "The team reached its time limit");
  assert.equal(of("board", "loop", "agents have posted")[0], "A talk on the team’s board rests");
  assert.equal(of("question", "limit", "engineer-1 was woken 40 times")[0], "Someone rests for an hour");
  assert.equal(of("question", "quiet", "the team has gone quiet")[0], "The team has gone quiet");
});

test("briefs say what they need, who has them and how they are", () => {
  const agents = [member("coordinator"), member("engineer-1", "review"), member("verifier-1", "working"), member("engineer-2", "asking-lead", { question: "no access" })];
  const { briefs } = view({ agents, briefs: [
    work(1, "review", { holder: "engineer-1", reviewer: "verifier-1", body: "Draw **ten** days.\n\nDone when: they fit" }), work(2, "blocked", { holder: "engineer-2", note: "no access" }), work(3, "ready"), work(4, "done", { holder: "engineer-9" }), work(5, "review", { holder: "engineer-1", reviewer: "you" })] });
  assert.deepEqual(briefs.map(({ id, state, done, who }) => [id, state, done, who]), [["b1", "review", "they fit", ["engineer-1", "verifier-1"]], ["b2", "asks", "it works", ["engineer-2"]], ["b3", "next", "it works", []], ["b4", "done", "it works", []], ["b5", "review", "it works", ["engineer-1"]]]);
  assert.equal(briefs[0].html, "<p>Draw <strong>ten</strong> days.</p>\n");
  assert.equal(briefs[1].note, "no access");
  assert.equal(briefs[3].by, "Engineer 9");
  assert.equal(briefs[4].by, "You check it.");
});

test("agents have names, words, a brief, their steps and what their checker said", () => {
  const steps = ["Read it", "Tried it"].map((text, at) => ({ at, text }));
  const agents = [member("coordinator"), member("engineer-1", "working", { steps, task: { id: 2, title: "Two", state: "working" } }), member("engineer-1-checker", "idle", { watches: "engineer-1" }), member("data-analyst-12"), member("verifier-1", "awaiting-fix"), member("verifier-2", "waiting", { waits: { why: "the tests", until: 0 } }), member("engineer-2", "stuck")];
  const { agents: shown } = view({ agents, briefs: [work(1, "done", { holder: "data-analyst-12" }), work(2, "working", { holder: "engineer-1" })], notes: [{ id: 1, by: "x", to: "engineer-1", text: "old" }, { id: 2, by: "x", to: "engineer-1", text: "try a blurry one" }] });
  assert.deepEqual(shown.map(({ id, name, words, mark, brief }) => [id, name, words, mark, brief]), [
    ["coordinator", "Coordinator", "resting", "next", null], ["engineer-1", "Engineer 1", "working", "working", "b2"], ["data-analyst-12", "Data analyst 12", "resting", "next", "b1"],
    ["verifier-1", "Verifier", "waits for a fix", "asks", null], ["verifier-2", "Verifier 2", "waiting", "asks", null], ["engineer-2", "Engineer 2", "needs you", "needs", null]]);
  assert.deepEqual([shown[1].steps, shown[1].note, shown[1].checker !== null, shown[2].checker], [["Read it", "Tried it"], "try a blurry one", true, null]);
  assert.equal(shown[4].says, "Waits for: the tests");
  assert.deepEqual(view({ paused: true, agents }).agents.map(({ words }) => words), ["paused", "working", "paused", "paused", "paused", "needs you"], "whoever is in the middle of something finishes it");
});

test("a desk stays someone's own while others come and go", () => {
  const shows = new TeamView(() => ""), slots = (...names: string[]) => Object.fromEntries(view({ agents: [member("coordinator"), ...names.map((name) => member(name))] }, {}, shows).agents.map(({ id, slot }) => [id, slot]));
  assert.deepEqual(slots("engineer-1", "engineer-2", "verifier-1", "researcher-1"), { coordinator: null, "engineer-1": 0, "engineer-2": 1, "verifier-1": null, "researcher-1": 2 });
  assert.deepEqual(slots("engineer-2", "researcher-1"), { coordinator: null, "engineer-2": 1, "researcher-1": 2 });
  assert.deepEqual(slots("engineer-2", "engineer-3", "researcher-1"), { coordinator: null, "engineer-2": 1, "engineer-3": 0, "researcher-1": 2 });
});

test("what's the same isn't made again", () => {
  const shows = new TeamView(() => "env-1"), known: Known = { run: "up", problem: null, old: false, team: state() }, one = shows.of(entry, known);
  assert.equal(shows.of(entry, { ...known }), one);
  assert.notEqual(shows.of(entry, { ...known, team: state() }), one);
  assert.notEqual(shows.of(entry, known, [tap("a7-5", "held")]), one);
});

test("how far it is, in one line", () => {
  const agents = [member("coordinator"), member("engineer-1", "working")];
  assert.equal(view({ agents, briefs: [work(1, "done"), work(2, "working")] }).line, "1 at work. 1 of 2 briefs is done.");
  assert.equal(view({ agents, briefs: [work(1, "done"), work(2, "done"), work(3, "working")] }).line, "1 at work. 2 of 3 briefs are done.");
  assert.equal(view({ briefs: [work(1, "ready")] }).line, "Nobody is at work right now. The one brief isn’t done yet.");
  assert.equal(view(asks("question", "Which one?")).line, "", "the question says it");
  assert.equal(view({ agents: [member("coordinator", "working")] }).line, "The coordinator is making a plan.");
  assert.deepEqual(view({ problems: ["limits: not changed. <b>"] }).trouble, ["limits: not changed. <b>"]);
});

const tap = (target: string, state: TeamTap["state"], more: Partial<TeamTap> = {}): TeamTap => ({ id: `tap-${target}`, teamId: "team-1", target, pick: 0, call: { cmd: "answer", args: {} }, label: "Both", state, why: null, due: 0, endedAt: null, ...more });
test("each card says what can be tapped, and whether it takes words", () => {
  const plan = { briefs: [{ key: "a", role: "engineer", title: "One", done: "it works" }] }, of = (...given: Parameters<typeof asks>) => { const { picks, words, agent } = view({ ...asks(...given), plan }).asks[0]; return [picks, words, agent]; };
  assert.deepEqual(of("plan", "x"), [["Approve the plan"], "changes", null]);
  assert.deepEqual(of("question", "Which one?", "question", ["Both", "Only the first"]), [["Both", "Only the first"], "answer", null]);
  assert.deepEqual(of("question", "Which one?"), [[], "answer", null]);
  assert.deepEqual(of("review", "x", "review:3"), [["Approve it"], "changes", null]);
  assert.deepEqual(of("restart", "x", "agent:engineer-1"), [["Start it again"], null, "engineer-1"]);
  assert.deepEqual(of("resume", "x", "hours"), [["Let the team go on"], null, null]);
  assert.deepEqual(of("board", "x", "loop"), [["Let them go on"], null, null]);
  assert.deepEqual(of("other", "x", "limit"), [["OK"], null, null]);
  assert.deepEqual(of("other", "x", "quiet"), [[], "answer", null]);
});
const ODD_PLANS: [string, unknown][] = [
  ["a body that's a list", { briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", body: ["First this", "then that"] }] }], ["a file that's an object", { briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", files: [{ path: "a.ts" }] }] }],
  ["nothing in it", {}], ["no pieces of work", { briefs: [] }], ["a piece without its end", { briefs: [{ key: "a", role: "engineer", title: "One" }] }], ["a piece that's a word", { briefs: ["One"] }], ["a list", []], ["a word", "yes"],
  ["a title that's an object", { briefs: [{ key: "a", role: "engineer", title: { is: "One" }, done: "it works" }] }], ["a role without a text", { roles: [{ name: "map-maker" }], briefs: [{ key: "a", role: "engineer", title: "One", done: "it works" }] }],
  ["needs that are a word", { briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", needs: "b" }] }],
];
for (const [what, plan] of ODD_PLANS) test(`a plan with ${what} says that it can't be shown, can't be approved, and can still be changed`, () => {
  const shown = view({ ...asks("plan", 'here is the plan. Reply "approve", or say what to change.\n\n1. **One** <b>'), plan: plan as TeamState["plan"] }), [card] = shown.asks;
  assert.deepEqual([shown.mood, card.id, card.kind, card.plan, card.picks, card.words], ["needs", "a7-5", "plan", null, [], "changes"]);
  assert.match(card.q, /can’t be shown/);
  assert.match(card.html!, /One/);
  assert.doesNotMatch(card.html!, /<b>|Reply/);
});
test("a plan that leaves out what it may is shown", () => {
  const plan = { roles: null, briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", body: null, files: null, needs: null, branch: null, reviewer: null }] };
  assert.deepEqual(view({ ...asks("plan", "x"), plan: plan as unknown as TeamState["plan"] }).asks[0].plan!.briefs, [{ title: "One", line: "Engineer. it works.", more: null }]);
});
test("a brief that isn't text is never handed on as something else", () => {
  for (const more of [{ body: { 0: 1 } }, { title: { 0: 1 } }, { note: { 0: 1 }, state: "blocked" }]) assert.throws(() => view({ briefs: [work(1, "blocked", more as unknown as Partial<Work>)] }), /isn't text/);
});
test("a session that waits in T3 leads there, and its thread's ID is nowhere else", () => {
  const [card] = view({ ...asks("session", "engineer-1 is waiting for you in its own session: x", "session:engineer-1"), talks: { "engineer-1": { session: "thread-7", since: 0 } } }).asks;
  assert.deepEqual([card.picks, card.words, card.agent, card.t3], [[], null, "engineer-1", "t3code://threads/env-1/thread-7"]);
});
test("a tapped card makes room for what was tapped, and the team doesn't need you for it any more", () => {
  const shows = new TeamView(() => "env-1"), known: Known = { run: "up", problem: null, old: false, team: state(asks("question", "Which one?", "question", ["Both"])) }, of = (...taps: TeamTap[]) => { const { asks, settled, mood } = shows.of(entry, known, taps); return [asks.length, settled, mood]; };
  const line = { id: "tap-a7-5", card: "a7-5", text: "Both" };
  assert.deepEqual(of(), [1, [], "needs"]);
  assert.deepEqual(of(tap("a7-5", "held")), [0, [{ ...line, undo: true }], "resting"]);
  assert.deepEqual(of(tap("a7-5", "sending")), [0, [{ ...line, text: "Your answer is on its way to the team.", undo: null }], "resting"], "nobody says yet that it's done");
  assert.deepEqual(of(tap("a7-5", "sending", { why: "The team doesn’t answer." })), [0, [{ ...line, text: "The team doesn’t answer.", undo: null }], "resting"]);
  assert.deepEqual(of(tap("a7-5", "sent")), [0, [], "resting"]);
  assert.deepEqual(of(tap("a7-5", "undone")), [1, [], "needs"]);
  assert.deepEqual(of(tap("a7-6", "sent")), [1, [], "needs"], "that was another question with the same number");
});
test("a tap that wasn't sent says why on its card, or for a minute in its place if the card is gone", () => {
  const team = { ...asks("question", "Which one?"), agents: [member("coordinator"), member("engineer-1", "stuck")] }, of = (target: string, ago: number) => {
    const { asks, restarts, settled } = new TeamView(() => "env-1").of(entry, { run: "up", problem: null, old: false, team: state(team) }, [tap(target, "dropped", { why: "Not sent.", endedAt: Date.now() - ago })]);
    return [...asks, ...restarts].map(({ note }) => note).concat(settled.map(({ text, undo }) => `${undo}: ${text}`));
  };
  for (const ago of [0, 3_600_000]) {
    assert.deepEqual(of("a7-5", ago), ["Not sent.", ""]);
    assert.deepEqual(of("r-engineer-1", ago), ["", "Not sent."]);
  }
  assert.deepEqual(of("a6-5", 0), ["", "", "null: Not sent."]);
  assert.deepEqual(of("a6-5", 61_000), ["", ""]);
});
test("a team that can't hear anyone yet says what to do, and only then", () => {
  assert.match(view({}, { old: true }).line, /can’t hear you yet: its program is from an earlier version\. Start it again, and it can\./);
  assert.deepEqual([view({}, { old: true }).old, view().old], [true, false]);
  assert.doesNotMatch(view({}, { old: true, run: "stopped" }).line, /earlier version/);
});
test("an agent that can't go on can be started from its own page, also if nothing asks about it", () => {
  const stuck = view({ agents: [member("coordinator"), member("engineer-1", "stuck")] });
  assert.deepEqual([stuck.asks.length, stuck.restarts.map(({ id, agent, picks }) => [id, agent, picks])], [0, [["r-engineer-1", "engineer-1", ["Start it again"]]]]);
  assert.deepEqual(view({ agents: [member("coordinator"), member("engineer-1", "stuck")], ...asks("restart", "x", "agent:engineer-1") }).restarts, []);
});
test("what's said in a conversation is safe text, and what the user wrote stays plain", () => {
  const shows = new TeamView(() => "env-1"), base = { at: "2026-12-01T09:00:00.000Z" };
  const talk = { loaded: true, lost: false, replying: false, hasOlder: false, t3: null, items: [{ ...base, id: "1", who: "me" as const, text: "<b>hi</b>" }, { ...base, id: "2", who: "them" as const, text: "**Done.** <script>x</script> ![x](/tmp/a.png)" }, { ...base, id: "3", who: "report" as const, text: "*All*" }] };
  const { items, ...about } = shows.talk("team-1", "coordinator", talk), all = items.map(({ json }) => JSON.parse(json));
  assert.deepEqual(about, { id: "team-1/coordinator", team: "team-1", agent: "coordinator", loaded: true, lost: false, replying: false, hasOlder: false, t3: null });
  assert.equal(all[0].text, "<b>hi</b>");
  assert.match(all[1].html, /<strong>Done\.<\/strong> &lt;script&gt;/);
  assert.doesNotMatch(all[1].html, /<img|data-picture/);
  assert.equal(all[2].html, "<p><em>All</em></p>\n");
});
test("a question whose place on the board makes no sense is asked all the same", () => {
  const { asks: [ask] } = asks("question", "Shall I go on?"), shown = view({ asks: [{ ...ask, thread: "m1" }, { ...ask, id: 8, thread: { 0: 1 } as unknown as string }] });
  assert.deepEqual([shown.asks.length, shown.board.waits], [2, ["m1"]]);
});
