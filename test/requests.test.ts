import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { requestsOf } from "../src/requests.ts";
import { Thread } from "./threads.ts";

const of = (thread: Thread, salt = "a") => { const { cards, line } = requestsOf(thread.state(), salt); return { cards, line }; };
const text = (thread: Thread) => of(thread).cards[0].detail!.map((part) => (part.named ? `⟨${part.text}⟩` : part.text)).join("");
const two = [{ label: "Small", description: "The smaller size." }, { label: "Large", description: "The larger size." }];
const PERMISSION = "It's asking for permission.";

test("a command is shown whole, with only allow once and deny", () => {
  const command = "cd /work && npm test\necho 'done'";
  const { cards: [card], line } = of(new Thread().ask("x").wants({ input: command }, { reason: "This command requires approval" }));
  assert.equal(line, null);
  assert.deepEqual({ ...card, id: "" }, {
    id: "", requestId: card.requestId, kind: "allow", question: "Allow this command?", detail: [{ text: command }], why: "This command requires approval", notes: [],
    picks: [{ label: "Allow once", answer: { decision: "accept" } }, { label: "Deny", answer: { decision: "decline" } }],
  });
  const long = `echo ${"x".repeat(99_000)}`;
  assert.equal(text(new Thread().ask("x").wants({ input: long })), long);
});

test("another tool shows its name and everything it's given", () => {
  const thread = new Thread().ask("x").wants({ type: "dynamic_tool", toolName: "mcp__mail__send", input: { to: "a@example.com", text: "Hi\nthere" } });
  assert.equal(of(thread).cards[0].question, "Allow this?");
  assert.equal(text(thread), `mcp__mail__send\n{\n  "to": "a@example.com",\n  "text": "Hi\\nthere"\n}`);
});

describe("what a card can't show exactly stays a line", () => {
  const command = { input: "ls" };
  for (const [name, thread] of [
    ["a file edit", new Thread().ask("x").wants({ type: "file_change", fileName: "/work/a.txt" })],
    ["a web page, which T3 calls a command", new Thread().ask("x").wants({ type: "web_search" }, { prompt: "https://example.com" })],
    ["a subagent", new Thread().ask("x").wants({ type: "subagent" })],
    ["a request without its tool call", new Thread().ask("x").needs("approval_request", { prompt: "rm -rf /" })],
    ["a text that differs from the tool call's", new Thread().ask("x").wants(command, { prompt: "ls " })],
    ["a tool's input that T3 shortened, as it does above 16 KB", new Thread().ask("x").wants({ type: "dynamic_tool", toolName: "mcp__mail__send", input: { summary: '{"to":"a@example.com","text":"Hi…', truncated: true } })],
    ["a tool without its input", new Thread().ask("x").wants({ type: "dynamic_tool", toolName: "mcp__mail__send" })],
    ["a tool without a name", new Thread().ask("x").wants({ type: "dynamic_tool", input: {} })],
    ["push hooks, which come with more than a text", new Thread().ask("x").wants(command, { pushHooks: { files: ["a"] } })],
    ["choices without a plain allow", new Thread().ask("x").wants(command, { options: [{ decision: "acceptForSession", label: "Session" }, { decision: "decline", label: "No" }] })],
    ["choices without a deny", new Thread().ask("x").wants(command, { options: [{ decision: "accept", label: "Yes" }] })],
    ["more text than fits a page", new Thread().ask("x").wants({ input: "x".repeat(100_001) })],
    ["an empty command", new Thread().ask("x").wants({ input: " " })],
  ] as [string, Thread][]) {
    test(name, () => assert.deepEqual(of(thread), { cards: [], line: PERMISSION }));
  }
  test("a request T3 can no longer take an answer for", () => {
    const thread = new Thread().ask("x").wants(command);
    thread.requests[0].responseCapability = { type: "not_resumable", reason: "x" };
    assert.deepEqual(of(thread), { cards: [], line: PERMISSION });
  });
  for (const [type, status, line] of [
    ["secret_request", { secretStatus: "pending", label: "Password" }, "It's asking for a password or code."],
    ["link_request", { linkStatus: "pending" }, "It wants to link another computer."],
    ["feedback_request", { feedbackStatus: "pending" }, "It has a report for T3 to approve."],
    ["handoff_request", { handoffStatus: "pending" }, "It wants to move to another computer."],
  ] as const) test(type, () => assert.deepEqual(of(new Thread().ask("x").needs(type, status)), { cards: [], line }));
});

test("choices that have a plain allow and a deny get the card", () => {
  const thread = new Thread().ask("x").wants({ input: "ls" }, { options: [{ decision: "decline", label: "Decline" }, { decision: "accept", label: "Approve" }] });
  assert.deepEqual(of(thread).cards[0].picks.map((pick) => pick.label), ["Allow once", "Deny"]);
});

test("characters that hide or turn text around are shown by name, and emoji stay", () => {
  assert.equal(text(new Thread().ask("x").wants({ input: "echo a\u202Eb\u200Bc\rd\u001B[2K\ttab\nline 👩‍👧 ❤️" })), "echo a⟨U+202E⟩b⟨U+200B⟩c⟨\\r⟩d⟨\\e⟩[2K\ttab\nline 👩‍👧 ❤️");
  assert.match(text(new Thread().ask("x").wants({ type: "dynamic_tool", toolName: "t", input: { a: "x\u202Ey" } })), /x⟨U\+202E⟩y/);
  assert.equal(of(new Thread().ask("x").wants({ input: "ls" }, { reason: "a\u202Eb" })).cards[0].why, "a\\u202Eb");
});

test("one of T3's questions with one choice gets a card, and its answer is what T3 expects", () => {
  const { cards: [card], line } = of(new Thread().ask("x").wonders("Which size?", [{ ...two[0], value: "s" } as any, two[1]]));
  assert.equal(line, null);
  assert.deepEqual({ ...card, id: "" }, {
    id: "", requestId: card.requestId, kind: "choose", question: "Which size?", detail: null, why: null,
    notes: [{ label: "Small", text: "The smaller size." }, { label: "Large", text: "The larger size." }],
    picks: [{ label: "Small", answer: { answers: { "Which size?": "s" } } }, { label: "Large", answer: { answers: { "Which size?": "Large" } } }],
  });
});

test("a question a card can't show stays a line with the question", () => {
  const five = ["1", "2", "3", "4", "5"].map((label) => ({ label }));
  for (const thread of [
    new Thread().ask("x").wonders("Which size?", two, { multiSelect: true }),
    new Thread().ask("x").wonders("Which size?", [two[0]]),
    new Thread().ask("x").wonders("Which size?", []),
    new Thread().ask("x").wonders("Which size?", five),
    new Thread().ask("x").wonders("Which size?", [two[0], two[0]]),
    new Thread().ask("x").wonders("Which size?", [{ ...two[0], preview: "<b>" } as any, two[1]]),
    new Thread().ask("x").needs("user_input_request", { questions: [{ id: "a", question: "Which size?", options: two }, { id: "b", question: "And colour?", options: two }] }),
  ]) assert.deepEqual(of(thread), { cards: [], line: "Which size?" });
  assert.equal(of(new Thread().ask("x").needs("user_input_request", { questions: [] })).line, "It has a question.");
});

test("a card's ID changes with every part of it that is shown, and with the thread", () => {
  const ids = new Set<string>(), thread = new Thread().ask("x").wants({ input: "ls" }, { reason: "why" }), [row] = thread.items.slice(-1), call = thread.items.at(-2);
  const note = (salt = "a") => { const { id } = of(thread, salt).cards[0]; assert.match(id, /^r[\w-]{20,}$/); ids.add(id); };
  note();
  note();
  assert.equal(ids.size, 1);
  note("b");
  row.item = { ...row.item, reason: "why not" };
  note();
  row.item = { ...row.item, prompt: "ls -a" };
  call.item = { ...call.item, input: "ls -a" };
  note();
  thread.requests[0].id = row.item.requestId = "another";
  note();
  assert.equal(ids.size, 5);
});

test("several requests each get their card, and an answered one is gone", () => {
  const thread = new Thread().ask("x").wants({ input: "one" }).wants({ input: "two" }).wants({ type: "file_change", fileName: "a" });
  assert.deepEqual([of(thread).cards.length, of(thread).line], [2, PERMISSION]);
  thread.resolve().resolve().resolve();
  assert.deepEqual(of(thread), { cards: [], line: null });
  assert.deepEqual(requestsOf({ projection: null }, "a"), { cards: [], line: null, lineId: null });
});
