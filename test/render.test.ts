import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { bodyOf, decisionsText, fileOf, fixedText, LOADER, modelIn, projectBody, projectText, purposeOf, readProject, sameText, STARTING, startText, statusText } from "../src/render.ts";

const facts = { name: "Juniper", purpose: "A booking site for a small guesthouse.", folder: "/somewhere/juniper", home: "/homes/juniper", threadId: "thread-1", t3ProjectId: "p-1", coord: "/data/coord" };
const texts = join(import.meta.dirname, "../texts"), read = (name: string) => readFileSync(join(texts, name), "utf8");

test("the fixed part has nothing left to fill in, and no notes", () => {
  const text = fixedText(facts) + startText();
  assert.doesNotMatch(text, /[{}＋]|Draft \d|checklists\//);
  assert.match(text, /coordinator for \*\*Juniper\*\*: A booking site for a small guesthouse\. I talk only to you/);
  assert.match(text, /`\/homes\/juniper`\. You run here[^]*`\/somewhere\/juniper`\. The code is here/);
});

/** The words that were agreed on. A change to one of these texts needs the owner's OK first, and then its new sum here. */
const AGREED = {
  "checklists.md": "f815c84412d7c655dd1f7de14b37ad3d63d3f51179eabdd885c4ac79ab864bc9",
  "coordinator.md": "c5d2d44122ba80724cbe1eb8e381991de31ef0d5c4856a769b6a81a2ff8ac117",
  "message.md": "fa9928d1b201a8110368355ba46a50446f6bc4bfab726809b597670556a65dea",
  "start.md": "148bb31840e6e3f74f39185407a36a375abfed2af014d5bc8b71f9cda3f3bfa9",
  "ways-of-working.md": "0cc8706652b0c6f1cd0520758d61ff41b0e89edfd269779a6e58f90b7cd8dba2",
};
test("the texts for coordinators say word for word what was agreed on", () => {
  assert.deepEqual(readdirSync(texts).sort(), Object.keys(AGREED));
  for (const [name, sum] of Object.entries(AGREED)) assert.equal(createHash("sha256").update(read(name)).digest("hex"), sum, `texts/${name} has changed`);
});

test("a coordinator gets these words with only its own facts filled in", () => {
  const filled = [["{project}", facts.name], ["{purpose}", "A booking site for a small guesthouse"], ["{coordinator folder}", facts.home], ["{project folder}", facts.folder]];
  assert.equal(fixedText(facts), filled.reduce((text, [from, to]) => text.replaceAll(from, () => to), read("coordinator.md")));
  assert.equal(startText(), read("start.md"));
});

test("the part on snoozing by hand is gone", () => {
  assert.doesNotMatch(fixedText(facts), /<!--|Keeping T3 quiet/);
});

test("a name or purpose is put in as it is", () => {
  const odd = { ...facts, name: "$& {purpose}", purpose: "Costs $1, says {project folder}. For @home" };
  assert.match(fixedText(odd), /\*\*\$& \{purpose\}\*\*: Costs \$1, says \{project folder\}\. For @home\. I talk/);
  assert.match(fixedText({ ...facts, purpose: "" }), /\*\*Juniper\*\*: a new project\. I talk/);
});

test("project.md read back gives the same name and text", () => {
  const body = "## What it’s for\nA booking site.\n\n## Its own rules\n- One\n\n## More\n# Odd\n- Two\n";
  assert.equal(projectText(facts, body), "# Juniper\n\n- **Folder:** `/somewhere/juniper`\n- **Agent:** the default in `ways-of-working.md`, unless a rule below says otherwise\n\n" + body);
  assert.deepEqual(readProject(projectText(facts, body), facts), { name: "Juniper", body });
  assert.deepEqual(readProject(projectText(facts, body).replace("# Juniper", "# Other").replaceAll("\n", "\r\n"), facts), { name: "Other", body });
  assert.equal(readProject(projectText(facts, body).replace("**Folder:**", "Folder"), facts), null);
  assert.equal(readProject(projectText(facts, body).replace("# Juniper", `# ${"x".repeat(41)}`), facts), null);
  assert.equal(readProject("", facts), null);
});

test("a project's page starts with what it's for, and that can be read from it", () => {
  assert.equal(projectBody("A booking site.  "), "## What it’s for\nA booking site.\n\n## Its own rules\nNone yet.\n");
  assert.equal(purposeOf(projectBody("A booking site.")), "A booking site.");
  assert.equal(purposeOf(projectBody("")), "");
  assert.equal(purposeOf("## What it's for\n\nOne\ntwo.\n\nThree\n## Its own rules\n- x\n"), "One two.");
  assert.equal(purposeOf("- only rules\n"), "");
});

test("a shared page's file is its title and its text, and gives the text back", () => {
  for (const page of ["ways", "checklists"] as const) {
    assert.doesNotMatch(STARTING[page], /^# |Draft/);
    assert.match(STARTING[page], /^## /);
    assert.equal(bodyOf(page, fileOf(page, STARTING[page])), STARTING[page]);
  }
  assert.equal(bodyOf("ways", "# Mine\n\n- x\n"), "# Mine\n\n- x\n", "another title is part of the text");
  assert.equal(bodyOf("ways", "# Ways of working\r\n\r\n- x\r\n- y\r\n"), "- x\n- y\n");
});

test("only line breaks make no difference", () => {
  assert.ok(sameText("a\nb\n", "a\r\nb") && sameText("a\n\n", "a") && !sameText("a\n\nb", "a\nb") && !sameText("a ", "a"));
});

test("the model and effort come from Default model, and only a Claude model counts", () => {
  assert.deepEqual(modelIn(STARTING.ways), { model: "claude-opus-5-6", effort: "high" });
  assert.deepEqual(modelIn("`claude-x` `low`\n## Default model\nThreads: `gpt-5` with `max`. Coordinators: `claude-sonnet-5-6` with `medium`.\n## Next\n`claude-y`"), { model: "claude-sonnet-5-6", effort: "medium" });
  assert.deepEqual(modelIn("## Default model\n\nWith `high` effort:\n- `claude-opus-5-6`\n"), { model: "claude-opus-5-6", effort: "high" });
  for (const text of ["", "## Default model\n`gpt-5` with `high`", "## Default model\n`claude-opus-5-6`", "## Other\n`claude-opus-5-6` `high`"]) assert.equal(modelIn(text), null, text);
});

test("CLAUDE.md loads the four that are always needed", () => {
  assert.equal(LOADER, "@AGENTS.md\n@ways-of-working.md\n@project.md\n@status.md\n");
});

const task = { now: "", steps: [], stepsDone: 0, byUser: false, startedAt: null, revision: 1, changedAt: 0 };
test("status.md has the thread, what waits, the open tasks with their threads, and what was suggested", () => {
  const text = statusText(facts, {
    tasks: [{ ...task, id: 1, title: "Reminder emails", now: "Trying it.\nAgain.", steps: ["Write", "Try it"], stepsDone: 1, state: "working" }, { ...task, id: 2, title: "Old one", state: "done" }, { ...task, id: 3, title: "Later", state: "todo" }],
    links: [{ id: 1, taskId: 1, threadId: "mcp:launch:8dcb", asked: "Write a reminder.", problem: null }, { id: 4, taskId: 1, threadId: "5b1f", asked: "Try it", problem: null }, { id: 2, taskId: 2, threadId: "old", asked: "x", problem: null }],
    questions: [{ id: 3, taskId: 1, text: "When?", why: "w", answers: ["Before", "After"], link: null, picture: null, state: "open", answer: null, askedAt: 0, endedAt: null }],
    suggestions: [{ id: 2, page: "ways", question: "Less effort?", state: "open", endedAt: null }, { id: 1, page: "project", question: "A rule?", state: "declined", endedAt: 5 }, { id: 3, page: "checklists", question: "B?", state: "stale", endedAt: 6 }],
    checks: new Map([[4, new Date(2026, 11, 24, 10, 32).getTime()]]),
    kept: [{ id: 1, name: "status.md", file: "kept/x status.md" }],
  });
  assert.equal(text, `# Status

<!-- The app writes this from what \`coord\` stores. A change by hand is put back, and kept in \`kept/\`. -->
- **k1:** \`status.md\` was changed by hand. The changed text is in \`kept/x status.md\`. Bring in what's missing with \`coord\`, then run \`coord remove k1\`.

- **Your thread ID:** \`thread-1\`
- **This project's \`projectId\` in T3:** \`p-1\`
- **Your command:** \`/data/coord\`. Run it alone and it explains itself.

## Waiting for the user
- q3, on t1: When? (Before / After)

## Open tasks
- **t1 Reminder emails** [needs the user]. Trying it. Again. Steps: 1 of 2 done, next: Try it.
  - Thread \`mcp:launch:8dcb\`: Write a reminder.
  - Thread \`5b1f\`: Try it. Checked 2026-12-24 10:32.
- **t3 Later** [to do].

## Suggested changes
- s2, for Ways of working: Less effort? Waiting for the user.
- s3, for Checklists: B? Not applied, because the text had changed.
- s1, for Juniper: A rule? The user said no.
`);
});

test("an empty status.md and decisions.md say so", () => {
  assert.match(statusText(facts, { tasks: [], links: [], checks: new Map(), questions: [], suggestions: [], kept: [] }), /explains itself\.\n\n## Open tasks\nNone yet\.\n$/);
  assert.match(decisionsText([]), /-->\nNone yet\.\n$/);
  const at = new Date(2026, 11, 24, 12).getTime();
  assert.match(decisionsText([{ id: 1, text: "One\ntwo", at }]), /-->\n- 2026-12-24 \(d1\): One\n  two\n$/);
});
