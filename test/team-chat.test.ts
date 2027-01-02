import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PUT_AWAY } from "../src/team-answers.ts";
import { conversation } from "../src/team-chat.ts";
import type { Said, TeamState } from "../src/teams.ts";
import { START, Thread } from "./threads.ts";

const said = (more: Partial<Said>): Said => ({ id: 1, kind: "tell", to: "engineer-1", text: "Use tabs.", at: START, about: null, read: null, once: null, unmerged: [], ...more });
const team = (all: Said[], more: Partial<TeamState> = {}) => ({ said: all, reports: [], talks: { "engineer-1": { session: "s", since: 0 }, coordinator: { session: "c", since: 0 } }, ...more }) as unknown as TeamState;
const lines = (state: any, all: Said[], name = "engineer-1", more: Partial<TeamState> = {}) => conversation(team(all, more), name, state).items.map(({ who, text, label, waiting }) => [who, label ? `[${label}] ${text}` : text, ...(waiting ? [waiting] : [])].join(": "));

describe("a conversation with an agent", () => {
  test("a message waits at the end until the agent has read it, and nothing says that it answers", () => {
    const thread = new Thread().ask("[team runner]", { from: "note" }).tool();
    const { items, replying } = conversation(team([said({ once: "my-message" })]), "engineer-1", thread.state());
    assert.deepEqual(items.map(({ id, waiting }) => [id, waiting]), [["my-message", "unread"]]);
    assert.equal(replying, false);
  });
  test("once it's read, the agent answers it, and the answer comes below", () => {
    const thread = new Thread().ask("[team runner]", { from: "note" }).tool(), read = thread.now + 30_000, all = [said({ read })];
    assert.equal(conversation(team(all), "engineer-1", thread.tool().state()).replying, true);
    const state = thread.says("Tabs it is.").tool().state();
    assert.deepEqual(lines(state, all), ["me: Use tabs.", "them: Tabs it is."]);
    assert.equal(conversation(team(all), "engineer-1", state).replying, false);
  });
  test("an answer that begins just before the team writes down that its message was read still comes below it", () => {
    const thread = new Thread().ask("[team runner]", { from: "note" }), read = START + 1500;
    thread.now = START - 59_000; // so it begins a second after the turn
    assert.deepEqual(lines(thread.says("Hello.").end().state(), [said({ read })]), ["me: Use tabs.", "them: Hello."]);
  });
  test("what was said to someone else isn't there", () => {
    assert.deepEqual(lines(null, [said({ to: "engineer-2" }), said({ id: 2, text: "Mine." })]), ["me: Mine.: unread"]);
  });
  test("without T3 what the user said still shows", () => {
    const { loaded, items } = conversation(team([said({ read: START })]), "engineer-1", null);
    assert.deepEqual([loaded, items.length], [false, 1]);
  });
  test("a goal, an answer, an approval and a change each say what they are", () => {
    const at = (n: number, more: Partial<Said>) => said({ id: n, to: "coordinator", at: START + n, read: START + n, ...more });
    assert.deepEqual(lines(null, [
      at(1, { kind: "goal", text: "Work offline." }), at(2, { kind: "changes", text: "yes" }), at(3, { kind: "approved", text: "" }),
      at(4, { kind: "answer", text: "Both", about: "Save both recipes? One photo out of ten shows two." }), at(5, { kind: "answer", text: "Yes", about: "Look at `this`." }),
      at(6, { kind: "passed", text: "", about: "The tests" }), at(7, { kind: "sent-back", text: "ok", about: "The tests" }),
      at(8, { kind: "goal", text: "More.", unmerged: ["team/result"] }),
    ], "coordinator"), [
      "me: [Goal] Work offline.", "me: [Changes to the plan] yes", "note: You approved the plan", "me: [Answer to: Save both recipes?] Both", "me: [Answer] Yes",
      "note: You approved “The tests”", "me: [Changes to “The tests”] ok", "me: [Goal] More.",
      "note: The last result isn’t merged, so this goal starts without it. If it builds on that, tell the coordinator.",
    ]);
    const set = conversation({ said: [at(8, { kind: "goal", text: "More.", unmerged: ["team/result"] })], reports: [], talks: {} } as unknown as TeamState, "coordinator", null, false);
    assert.match(set.items[1].text, /merge team\/result and set the goal again\.$/, "a plan can't change that where the program takes no goal with one");
  });
  test("a question that was put away is one line, where the user did that, and not their words", () => {
    const put = said({ id: 2, to: "coordinator", kind: "answer", text: PUT_AWAY, about: "Save both recipes? One photo out of ten shows two.", at: START + 2 });
    assert.deepEqual(lines(null, [put, said({ id: 3, to: "coordinator", at: START + 3, read: START + 3 })], "coordinator"), ["note: You put away “Save both recipes?”", "me: Use tabs."]);
    assert.deepEqual(lines(null, [{ ...put, about: "Look at `this`." }], "coordinator"), ["note: You put a question away"]);
    // While the agent answers what the user wrote before, it still does, and once it has this it's at work on it.
    const thread = new Thread().ask("[team runner]", { from: "note" }).tool(), read = thread.now + 30_000, asked = said({ read }), away = { ...put, to: "engineer-1", at: read + 1 }, at = (all: Said[], state: any) => conversation(team(all), "engineer-1", state).replying;
    assert.deepEqual([at([asked], thread.tool().state()), at([asked, away], thread.state())], [true, true]);
    const answered = new Thread().ask("[team runner]", { from: "note" }).says("Nearly there.").tool(), then = { ...away, at: answered.now + 1 };
    assert.deepEqual([at([then], answered.state()), at([{ ...then, read: then.at + 1 }], answered.state())], [false, true]);
  });
  test("a stop and the next start are there where they happened, and end nobody's answer", () => {
    const thread = new Thread().ask("[team runner]", { from: "note" }).tool(), read = thread.now + 30_000, state = thread.tool().state();
    const all = [said({ read }), said({ id: 2, kind: "stopped", text: "", at: read + 1, read: read + 1 }), said({ id: 3, kind: "started", text: "", at: read + 2, read: read + 2 })];
    assert.deepEqual(lines(state, all), ["me: Use tabs.", "note: You stopped the team.", "note: You started the team again."]);
    assert.equal(conversation(team(all), "engineer-1", state).replying, true);
  });
  test("a report stands where it came, between what was said before and after", () => {
    const all = [said({ to: "coordinator", kind: "goal", text: "One.", at: START, read: START }), said({ id: 2, to: "coordinator", kind: "goal", text: "Two.", at: START + 2000, read: START + 2000 })];
    assert.deepEqual(lines(null, all, "coordinator", { reports: [{ id: 5, at: START + 1000, text: "All *done*." }] }), ["me: [Goal] One.", "report: All *done*.", "me: [Goal] Two."]);
    assert.deepEqual(lines(null, all.map((one) => ({ ...one, to: "engineer-1" })), "engineer-1", { reports: [{ id: 5, at: START, text: "x" }] }).length, 2);
  });
  test("while there's more in T3 to load, nothing older than what's loaded stands above it", () => {
    const thread = new Thread();
    for (let i = 0; i < 40; i++) thread.ask("[team runner]", { from: "note" }).says(`Turn ${i}.`).end();
    thread.from = 60;
    const state = thread.state();
    assert.ok(state.historyCursor !== null);
    assert.equal(lines(state, [said({ read: START + 1 })]).some((line) => line.includes("tabs")), false);
  });
});
