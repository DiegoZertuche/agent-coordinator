import { test } from "node:test";
import assert from "node:assert/strict";
import { compare, headingOf, labelOf, patch } from "../src/patch.ts";

const TEXT = `Intro line.

## One
- first
- second, with \`code\`
  - inner

## Two
Only when:
1. a
2. b

Last paragraph.

## Three

## Rules
None yet.
`;
const change = (given: object) => ({ old: null, new: null, heading: null, after: null, ...given });
const at = (from: string, to: string) => { assert.ok(TEXT.includes(from)); return TEXT.replace(from, () => to); };

test("a changed line keeps its place and its mark, and the rest stays byte for byte", () => {
  assert.equal(patch(TEXT, change({ old: "second, with `code`", new: "other $& $1", heading: "One" })), at("second, with `code`", "other $& $1"));
  assert.equal(patch(TEXT, change({ old: "inner", new: "deep", heading: "One" })), at("  - inner", "  - deep"));
  assert.equal(patch(TEXT, change({ old: "b", new: "c", heading: "Two" })), at("2. b", "2. c"));
  assert.equal(patch(TEXT, change({ old: "Intro line.", new: "Hello.", heading: null })), at("Intro line.", "Hello."));
  const bare = TEXT.trimEnd();
  assert.equal(patch(bare, change({ old: "first", new: "1st", heading: "One" })), bare.replace("first", "1st"), "without a last line break");
});

test("a new line goes to the end of its part, or after the line named", () => {
  assert.equal(patch(TEXT, change({ new: "third", heading: "One" })), at("  - inner\n", "  - inner\n- third\n"));
  assert.equal(patch(TEXT, change({ new: "between", heading: "One", after: "first" })), at("- first\n", "- first\n- between\n"));
  assert.equal(patch(TEXT, change({ new: "x", heading: "Two" })), at("Last paragraph.\n", "Last paragraph.\n\nx\n"));
  assert.equal(patch(TEXT, change({ new: "x", heading: "Two", after: "b" })), at("2. b\n", "2. b\n3. x\n"));
  assert.equal(patch(TEXT, change({ new: "x", heading: "Three" })), at("## Three\n", "## Three\n- x\n"));
  assert.equal(patch(TEXT, change({ new: "x", heading: "Rules" })), at("None yet.\n", "- x\n"), "the first rule takes the place of None yet");
  assert.equal(patch("## A\n- a", change({ new: "b", heading: "A" })), "## A\n- a\n- b");
});

test("a line taken out leaves no gap", () => {
  assert.equal(patch(TEXT, change({ old: "first", heading: "One" })), at("- first\n", ""));
  assert.equal(patch(TEXT, change({ old: "Last paragraph.", heading: "Two" })), at("Last paragraph.\n\n", ""));
});

test("what doesn't fit exactly once doesn't fit", () => {
  for (const given of [
    { old: "gone", new: "x", heading: "One" }, { old: "first", new: "x", heading: "Two" }, { old: "first", new: "x", heading: null },
    { old: "firs", new: "x", heading: "One" }, { old: "First", new: "x", heading: "One" }, { new: "x", heading: "Four" }, { new: "x", heading: "One", after: "a" }, { new: "x" }, {},
  ]) assert.equal(patch(TEXT, change(given)), null, JSON.stringify(given));
  assert.equal(patch(`${TEXT}\n## One\n- first\n`, change({ old: "first", new: "x", heading: "One" })), null, "twice");
  assert.equal(patch(`${TEXT}\n## One\n`, change({ new: "x", heading: "One" })), null, "two headings");
});

test("a line and a heading inside code are not taken for the real ones", () => {
  const text = "## A\n```\n## B\n- a\n```\n- a\n";
  assert.equal(patch(text, change({ old: "a", new: "b", heading: "A" })), "## A\n```\n## B\n- a\n```\n- b\n");
  assert.equal(patch(text, change({ new: "x", heading: "B" })), null);
});

test("a line's heading is found, unless the line is there twice", () => {
  assert.deepEqual(headingOf(TEXT, "first"), { heading: "One" });
  assert.deepEqual(headingOf(TEXT, "Intro line."), { heading: null });
  assert.equal(headingOf(TEXT, "gone"), "none");
  assert.equal(headingOf(`${TEXT}\n## B\n- first\n`, "first"), "several");
});

test("a version says in a few words what changed", () => {
  const label = (from: string, to: string) => labelOf(TEXT, at(from, to));
  assert.equal(label("- first\n", "- 1st\n"), "Changed “One”");
  assert.equal(label("- first\n", "- first\n- new\n"), "Added a line to “One”");
  assert.equal(label("- first\n", ""), "Took a line out of “One”");
  assert.equal(label("Intro line.", "Hello."), "Changed the beginning");
  assert.equal(label("## Three", "## Drei"), "Changed the headings");
  assert.equal(labelOf(TEXT, at("- first", "- 1st").replace("1. a", "1. A")), "Changed “One” and more");
  assert.equal(labelOf(TEXT, `${TEXT}\n## New\n- x\n`), "Added “New”");
});

test("two texts side by side: what was changed, taken out and added, under its heading", () => {
  const before = "## Default model\nUse `high` effort for every thread you start.\n\n## Rules\n- Keep it short\n- Never guess\n", after = "## Default model\nUse `low` effort for every thread you start.\n\n## Rules\n- Keep it short\n- Try it on a phone\n\n## More\n- New\n";
  assert.deepEqual(compare(before, after), [
    { head: "Default model", old: "Use `high` effort for every thread you start.", new: "Use `low` effort for every thread you start." },
    { head: "Rules", old: "Never guess" }, { head: "Rules", new: "Try it on a phone" }, { head: "", new: "More" }, { head: "More", new: "New" },
  ]);
  assert.deepEqual(compare("- a\n\n- b\n", "- a\n- b\n"), []);
  assert.deepEqual(compare("## A\nsame words\n", "## A\n- same words\n"), [{ head: "A", old: "same words", new: "- same words" }]);
  assert.deepEqual(compare("## Same\n", "### Same\n"), [{ head: "", old: "## Same", new: "### Same" }]);
});
