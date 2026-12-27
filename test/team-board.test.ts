// How a team's board looks to the page: each thread in one line, and who said what.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TeamBoard } from "../src/team-board.ts";
import type { Post } from "../src/teams.ts";

const view = new TeamBoard(() => "here");
let n = 0;
const post = (by: string, text: string, more: Partial<Post> = {}): Post => ({ id: `m${++n}`, by, text, at: 1_700_000_000_000 + n, once: null, ...more });
const row = (by: string, text: string, more = 0) => { const { title, line } = view.threads({ of: 1, threads: [{ ...post(by, text), more }] }).threads[0]; return [title, line]; };
const thread = (...posts: Post[]) => view.thread({ id: "t", first: posts[0], older: 0, posts });

test("a thread says in one line what it's about, who began it and how much was said since", () => {
  assert.deepEqual(row("engineer-1", "Finding: The old files use two formats. One of them has no year.", 2), ["The old files use two formats", "Finding from Engineer 1, 2 replies"]);
  assert.deepEqual(row("engineer-3", "decision: new numbers come once an hour\n\nMore of it.", 1), ["New numbers come once an hour", "Decision from Engineer 3, 1 reply"]);
  assert.deepEqual(row("engineer-2", "question: @engineer-1 does a day open below the list? I'm drawing it."), ["Does a day open below the list?", "Question from Engineer 2, no replies"]);
  assert.deepEqual(row("researcher-1", "Day ten is right about half the time"), ["Day ten is right about half the time", "From Researcher 1, no replies"], "without such a word nobody guesses one");
  assert.deepEqual(row("engineer-1", "done: finished task 3, Draw the ten days"), ["Finished task 3, Draw the ten days", "Result from Engineer 1, no replies"]);
  assert.deepEqual(row("you", "Use one format, please"), ["Use one format, please", "From you, no replies"]);
});
test("what the team's own program says reads as from the team, and the user's words in it as theirs", () => {
  assert.deepEqual(row("runner", "your person told engineer-1: use tabs"), ["You told Engineer 1: use tabs", "From the team, no replies"]);
  assert.deepEqual(row("runner", "question: @you the team has gone quiet. What now?"), ["The team has gone quiet", "Question from the team, no replies"]);
  assert.equal(thread(post("runner", "your person told engineer-1 directly: use **tabs**")).items[0].html, "<p>You told Engineer 1: use <strong>tabs</strong></p>\n");
});
test("what waits for the user doesn't tell them to answer it on the board, because nothing written there from here does", () => {
  const says = (by: string, text: string) => { const { title, items } = thread(post(by, text)); return [title, ...items.map(({ html }) => html!.replace(/<[^>]*>/g, "").trim())]; };
  assert.deepEqual(says("coordinator", `question: @you here is the plan. Reply "approve" in this thread, or say what to change.\n\n1. **engineer**: Draw it`), ["Here is the plan", "engineer: Draw it"]);
  assert.deepEqual(says("coordinator", `question: @you please look at task 3, Draw it. \`git show c0ffee\` shows it. Reply "approve", or say what to change.\n\n> it works`), ["Please look at task 3, Draw it", "git show c0ffee shows it.\n\nit works"]);
  const rests = "question: @you agents have posted 12 times in this thread without you, so it rests for an hour. What they say in it reaches the others after that. Post here to let them go on now.";
  assert.doesNotMatch(thread(post("engineer-1", "Hello there"), post("runner", rests)).items[0].html!, /Post here/);
  assert.match(thread(post("engineer-1", "Hello there"), post("engineer-1", 'Reply "approve", or say what to change.')).items[0].html!, /Reply/, "an agent's own words stay as they are");
});
test("the rest of the first message stands below the title, and nothing is there twice or lost", () => {
  const one = thread(post("engineer-1", "Finding: The old files use two formats. One of them has no year."), post("coordinator", "Good to know."), post("you", "Use *one*."));
  assert.deepEqual([one.title, one.line], ["The old files use two formats", "Finding from Engineer 1"]);
  assert.deepEqual(one.items.map(({ who, name, seat, html, text }) => [who, name, typeof seat, html ?? text]), [["them", "Engineer 1", "number", "<p>One of them has no year.</p>\n"], ["them", "Coordinator", "number", "<p>Good to know.</p>\n"], ["me", undefined, "undefined", "Use *one*."]]);
  assert.equal(one.items[1].seat, -1);
  assert.deepEqual(thread(post("engineer-1", "All of it is up there")).items, []);
  const long = `${"word ".repeat(60)}end`, all = thread(post("engineer-1", long));
  assert.ok(all.title.length <= 141 && all.title.endsWith("…")); assert.ok(all.items[0].html!.includes("end"), "one that's cut is there in full below");
  const marked = thread(post("engineer-1", "**Use** `a.ts` and [this](https://example.com/x)\nMore")); assert.equal(marked.title, "Use a.ts and this"); assert.match(marked.items[0].html!, /<strong>Use<\/strong>[\s\S]*https:\/\/example.com\/x[\s\S]*More/);
  assert.deepEqual(thread(post("you", "First line\nand a second one")).items.map(({ text }) => text), ["and a second one"]);
});
test("when only the latest of a long thread is loaded, its beginning isn't among it", () => {
  const first = post("engineer-1", "How it began. And more."), last = post("engineer-2", "How it ended. And more."), shown = view.thread({ id: "t", first, older: 60, posts: [last] });
  assert.deepEqual([shown.title, shown.older, shown.items.map(({ html }) => html)], ["How it began", 60, ["<p>How it ended. And more.</p>\n"]]);
});
test("a message of the user's keeps the ID it was sent with, so the page knows it", () => {
  assert.deepEqual(thread(post("engineer-1", "Hello there"), post("you", "hi", { once: "my-message" }), post("you", "from the board's own page", { id: "m-other" })).items.map(({ id }) => id.replace(/^m\d+\//, "")), ["my-message", "m-other"]);
  assert.equal(view.threads({ of: 1, threads: [{ ...post("you", "hi", { once: "my-message" }), more: 0 }] }).threads[0].once, "my-message");
});
test("each part of a long message is a message of its own, and the page knows all of them as the one that was sent", () => {
  const { items } = thread(post("engineer-1", "Hello there"), ...["one", "two", "three"].map((text) => post("you", text, { once: "my-message" })));
  assert.deepEqual(items.map(({ text }) => text), ["one", "two", "three"]); assert.equal(new Set(items.map(({ id }) => id)).size, 3); assert.ok(items.every(({ id }) => id.endsWith("my-message")));
});
test("what an agent writes can't bring anything else onto the page", () => {
  const bad = "<img src=x onerror=alert(1)> [x](javascript:alert(1)) ![p](https://example.com/p.png)", { items } = thread(post("engineer-1", "Hello there"), post("engineer-1", bad), post("<b>evil</b>", bad));
  for (const { html } of items) assert.doesNotMatch(html!, /<img|<script|href="javascript/);
  assert.equal(row("engineer-1", "<img src=x>")[0], "<img src=x>", "a title is text, and the page escapes it");
  assert.equal(items[1].name, "<b>evil</b>".replace(/^./, (c) => c.toUpperCase()));
});
