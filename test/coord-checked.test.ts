// What a coordinator says with `coord checked`, and who may say it.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/coord.ts";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

const NOW = new Date(2026, 11, 24, 10, 32).getTime();
/** Juniper's coordinator has a folder of its own, Fern's sits in the project's. Juniper has a task with a builder and a reviewer. */
function setup(t: TestContext) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir), { board } = store;
  t.after(() => store.close());
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const at = (name: string) => { const path = join(base, name); mkdirSync(path, { recursive: true }); return path; };
  for (const [id, name] of [["juniper", "Juniper"], ["fern", "Fern"]]) {
    store.addProject({ id, name, t3ProjectId: `p-${id}`, threadId: `thread-${id}`, threadProjectId: "h" });
    store.setFolders(id, { folder: at(id), home: at(id === "fern" ? id : `${id}-home`) });
  }
  board.addTask("juniper", { title: "Reminder emails", state: "working" });
  board.link("juniper", 1, "builder", "Write a reminder.");
  board.link("juniper", 1, "reviewer", "Review it.");
  const call = async (args: string[], { cwd = "juniper-home", thread = "thread-juniper" as string | null } = {}) => {
    const out: string[] = [];
    const code = await run(args, { cwd: at(cwd), dir, thread: thread ?? undefined, name: "coord", stdin: async () => "", print: (text) => out.push(text), fail: (text) => out.push(text) });
    return { code, text: out.join("\n") };
  };
  const ok = async (args: string[], more = {}) => { const { code, text } = await call(args, more); assert.equal(code, 0, text); return text; };
  const no = async (args: string[], more = {}) => { const { code, text } = await call(args, more); assert.equal(code, 1, text); return text; };
  return { store, board, ok, no };
}

test("a coordinator says that a thread's work is checked, by its ID or link, and hears what happens then", async (t) => {
  const { board, ok } = setup(t), due = () => board.due().map(({ threadId }) => threadId);
  assert.equal(await ok(["checked", "builder"]), "Noted that builder is checked. The app settles it in T3 once nothing is open there. t1 stays as it is.\nIf the thread gets more work, check that too and say it again.");
  assert.deepEqual([due(), board.tasks("juniper")[0].state], [["builder"], "working"]);
  await ok(["checked", "t3code://threads/env-1/reviewer"]);
  assert.deepEqual(due(), ["builder", "reviewer"]);
});

test("the overview says when a thread was checked, and only then", async (t) => {
  const { ok } = setup(t);
  await ok(["checked", "builder"]);
  assert.match(await ok([]), /\n    Thread builder: Write a reminder\.\n      Checked 2026-12-24 10:32\.\n    Thread reviewer: Review it\.\n\n/);
});

test("only the project's own coordinator can say it: from its thread, or outside T3 from its own folder", async (t) => {
  const { board, ok, no } = setup(t), args = ["checked", "builder"];
  for (const thread of ["builder", "reviewer", ""]) for (const cwd of ["juniper", "juniper-home"]) assert.equal(await no(args, { thread, cwd }), "Only a coordinator can say that work is checked, from its own thread or its own folder. If you work for one, tell it that you're done.", `${thread} ${cwd}`);
  for (const cwd of ["juniper", "fern"]) assert.match(await no(args, { thread: null, cwd }), /^Only a coordinator can say/, cwd);
  // Another project's coordinator, also in this one's folder, and there's no way to name a project.
  assert.match(await no(args, { thread: "thread-fern", cwd: "fern" }), /^There's no linked thread builder in this project\. See them all: coord --all$/);
  assert.match(await no(args, { thread: "thread-fern" }), /^You're in the folder of Juniper/);
  assert.match(await no([...args, "--project", "Juniper"], { thread: "thread-fern", cwd: "fern" }), /^coord checked has no --project\./);
  assert.deepEqual(board.due(), []);
  await ok(args, { thread: null });
  assert.equal(board.due().length, 1);
});

test("mistakes say what's wrong", async (t) => {
  const { no } = setup(t);
  assert.equal(await no(["checked"]), "coord checked needs a thread's ID or link.\nLike this: coord checked <thread ID or link>");
  assert.match(await no(["checked", "t1 is good"]), /^That isn't a thread ID or a link to a thread in T3\./);
  assert.match(await no(["checked", "t1"]), /^That's a task\. Name the thread whose work you checked\. See them all: coord --all/);
  assert.match(await no(["checked", "builder", "reviewer"]), /^That's one text too many: reviewer\./);
});

test("asking about a task reminds of its threads that nobody has checked yet, and costs nothing", async (t) => {
  const { ok, board } = setup(t), ask = ["ask", "t1", "Ready to try?", "--why", "x", "--answer", "Looks good", "--answer", "Not yet"];
  assert.ok((await ok(ask)).endsWith("\n\nIf you've checked the work of one of its threads, say so, and T3 stops listing it: coord checked <thread ID>"));
  await ok(["close", "q1"]);
  await ok(["checked", "builder"]);
  assert.ok((await ok(ask)).endsWith("\n\nIf you've checked the work of its thread, say so, and T3 stops listing it: coord checked reviewer"));
  await ok(["close", "q2"]);
  await ok(["checked", "reviewer"]);
  assert.doesNotMatch(await ok(ask), /checked/);
  assert.deepEqual(board.due().map(({ threadId }) => threadId), ["builder", "reviewer"], "a question holds back nothing");
});

test("work after the check: it's no longer said to be checked, and asking reminds of it again", async (t) => {
  const { ok, board } = setup(t);
  await ok(["checked", "builder"]);
  await ok(["checked", "reviewer"]);
  board.dealt(board.due("builder")[0]);
  // What the app notes once it sees the work.
  board.worked("builder", NOW + 1000);
  const all = await ok([]);
  assert.match(all, /Thread builder: Write a reminder\.\n    Thread reviewer: Review it\.\n      Checked /);
  assert.ok((await ok(["ask", "t1", "Ready to try?", "--why", "x", "--answer", "Yes", "--answer", "No"])).endsWith("say so, and T3 stops listing it: coord checked builder"));
  // A check that came after it stands.
  t.mock.timers.tick(2000);
  await ok(["checked", "builder"]);
  board.worked("builder", NOW + 1000);
  assert.equal(board.checks("juniper").size, 2);
});

test("the reminder names no thread that T3 no longer has, or has elsewhere", async (t) => {
  const { ok, board } = setup(t), ask = ["ask", "t1", "Ready to try?", "--why", "x", "--answer", "Yes", "--answer", "No"], [builder, reviewer] = board.links("juniper");
  board.setProblem(builder.id, "gone");
  assert.ok((await ok(ask)).endsWith("say so, and T3 stops listing it: coord checked reviewer"));
  await ok(["close", "q1"]);
  board.setProblem(reviewer.id, "elsewhere");
  assert.doesNotMatch(await ok(ask), /checked/);
});

test("nothing is said about a check once the task is done", async (t) => {
  const { ok } = setup(t);
  await ok(["change", "t1", "--state", "done"]);
  await ok(["checked", "builder"]);
  assert.doesNotMatch(await ok(["--all"]), /Checked/);
});

test("the help says when to say it, and which commands work only for one's own project", async (t) => {
  const { ok, no } = setup(t);
  assert.match(await ok(["help", "checked"]), / Say it before you send the thread more work\./);
  const [, listed] = /From another folder, add --project <name>\. That doesn't work with (.+), which are only for your own project\./.exec(await ok(["help"])) ?? [];
  assert.equal(listed, "checked, suggest and tell");
  for (const [name, ...texts] of [["checked", "builder"], ["suggest", "ways", "x"], ["tell", "Fern", "x"]]) assert.match(await no([name, ...texts, "--project", "Juniper"]), /has no --project\./);
});
