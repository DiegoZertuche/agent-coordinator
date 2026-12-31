import { execFile } from "node:child_process";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { run } from "../src/coord.ts";
import { writeStarter } from "../src/starter.ts";
import { Store } from "../src/store.ts";
import { readThreadId } from "../src/thread-id.ts";
import { program } from "../team/test/program.ts";
import { temp } from "./temp.ts";
import { pause } from "./until.ts";

const NOW = new Date(2026, 11, 24, 10, 32).getTime(), HOUR = 3_600_000;
/** Two projects with their folders: Juniper's coordinator has a folder of its own, Postcard's sits in the project's. */
function setup(t: TestContext) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir);
  t.after(() => store.close());
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const at = (name: string) => { const path = join(base, name); mkdirSync(path, { recursive: true }); return path; };
  for (const id of ["juniper", "postcard"]) store.addProject({ id, name: id[0].toUpperCase() + id.slice(1), t3ProjectId: `p-${id}`, threadId: `thread-${id}`, threadProjectId: "p-home" });
  store.setFolders("juniper", { folder: at("juniper"), home: at("juniper-coordinator") });
  store.setFolders("postcard", { folder: at("postcard"), home: at("postcard") });
  const call = async (args: string[], { cwd = join(base, "juniper"), stdin = "", patience = undefined as number | undefined } = {}) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { cwd, dir, patience, name: "coord", stdin: async () => stdin, print: (text) => out.push(text), fail: (text) => err.push(text) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  const ok = async (args: string[], more = {}) => { const { code, out, err } = await call(args, more); assert.equal(err, ""); assert.equal(code, 0); return out; };
  const no = async (args: string[], more = {}) => { const { code, out, err } = await call(args, more); assert.equal(out, ""); assert.equal(code, 1); return err; };
  return { base, dir, store, board: store.board, at, call, ok, no };
}

test("it finds its project by the folder it runs in", async (t) => {
  const { base, at, ok, no, store } = setup(t);
  for (const folder of ["juniper", "juniper-coordinator", "juniper/src/deep"]) assert.match(await ok([], { cwd: at(folder) }), /^Juniper: /, folder);
  symlinkSync(join(base, "postcard"), join(base, "way-in"));
  assert.match(await ok([], { cwd: join(base, "way-in") }), /^Postcard: /);
  assert.equal(await no([], { cwd: at("juniper-2") }), "This folder doesn't belong to a project on the list (Juniper, Postcard). Say which one: coord --project <name>");
  assert.match(await ok(["--project", "Postcard"], { cwd: at("juniper") }), /^Postcard: /);
  assert.match(await ok(["add", "One", "--project", "postcard"], { cwd: at("juniper-2") }), /^Added t1/);
  assert.match(await ok(["--project", "Postcard", "change", "t1", "--now", "Going."], { cwd: at("juniper-2") }), /^Changed t1/);
  assert.match(await ok(["--project=Postcard", "add", "Two", "--working"], { cwd: at("juniper-2") }), /^Added t2/);
  assert.match(await ok(["--project", "Postcard", "help", "add"]), /add "<title>"/);
  assert.match(await no(["--project", "Postcard", "add", "Three", "--now"]), /^--now needs a text after it\./);
  assert.equal(await ok(["--project", "Postcard", "--all"]), await ok(["--all", "--project", "Postcard"]));
  assert.equal(await no(["--project", "Lantern"]), "There's no project called Lantern on the list (Juniper, Postcard).");
  store.setFolders("postcard", { folder: join(base, "postcard"), home: join(base, "juniper-coordinator") });
  assert.equal(await no(["add", "x"], { cwd: at("juniper-coordinator") }), "This folder belongs to 2 projects: Juniper, Postcard. Say which one: coord add … --project Juniper");
});

test("before the app has told it the folders, or without projects, it says what to do", async (t) => {
  const { store, no, at } = setup(t);
  store.addProject({ id: "fern", name: "Fern", t3ProjectId: "p-fern", threadId: "t-fern", threadProjectId: "h" });
  assert.equal(await no([], { cwd: at("elsewhere") }), "The app hasn't noted the folder of Fern yet. It does when it runs. Until then, say which one: coord --project <name>");
  for (const name of ["Juniper", "Postcard", "Fern"]) store.removeProject(name);
  assert.equal(await no([]), "There are no projects on the list yet. The user adds one with npm run add, in the app's own folder.");
});

test("add, change, link, ask, close, decide and remove print what happened", async (t) => {
  const { board, ok } = setup(t);
  assert.equal(await ok(["add", "Reminder emails", "--now", "Writing.", "--step", "Write", "--step", "Try it", "--steps-done", "1", "--working"]), "Added t1 Reminder emails [working].");
  assert.equal(await ok(["add", "Welcome page"]), "Added t2 Welcome page [to do].");
  assert.equal(await ok(["change", "t1", "--now", "Ready.", "--steps-done", "2"]), "Changed t1: now, steps done 2 of 2.");
  assert.equal(await ok(["change", "t2", "--state", "working", "--title", "Welcome"]), "Changed t2: title, state working.");
  assert.equal(await ok(["link", "t1", "t3code://threads/env-1/mcp:launch:8dcb", "--asked", "Write a short reminder."]),
    "Linked to t1. The page shows it once T3 confirms that it's in this project. If it doesn't, coord says why.");
  assert.equal(board.links("juniper")[0].threadId, "mcp:launch:8dcb");
  assert.equal(await ok(["ask", "t1", "When should reminders go out?", "--why", "I'd take the day before.", "--answer", "The day before", "--answer", "That morning"]),
    `Asked as q1. The card is on the user's page.
End your reply with exactly this line, so it's in T3 too:

When should reminders go out? (The day before / That morning)

There's no answer yet. When the user answers, you get a message such as "Reminder emails: The day before".

If you've checked the work of its thread, say so, and T3 stops listing it: coord checked mcp:launch:8dcb`);
  assert.equal(await ok(["close", "q1", "--answer", "The day before"]), `Closed q1 with "The day before".`);
  await ok(["ask", "t1", "Again?", "--why", "x", "--answer", "Yes", "--answer", "No"]);
  assert.equal(await ok(["close", "q2"]), "Closed q2.");
  assert.equal(await ok(["decide", "Only people who agreed get emails."]), "Noted d1, 2026-12-24.");
  assert.equal(await ok(["decide", "We use blue.", "--on", "2026-11-03"]), "Noted d2, 2026-11-03.");
  assert.equal(await ok(["remove", "d1"]), `Removed d1 "Only people who agreed get emails."`);
  assert.equal(await ok(["remove", "mcp:launch:8dcb"]), "Removed the thread from this project's page. It's untouched in T3.");
  assert.equal(await ok(["remove", "q2"]), `Removed q2 "Again?"`);
  await ok(["link", "t1", "t-9", "--asked", "x"]);
  assert.equal(await ok(["remove", "t1"]), "Removed t1 Reminder emails, with 1 thread and 1 question. The thread itself is untouched in T3.");
  assert.equal(await ok(["remove", "t2"]), "Removed t2 Welcome.");
});

const ASK = (task: string, text: string) => ["ask", task, text, "--why", "x", "--answer", "Yes", "--answer", "No"];
test("asking while another question is open says in one line which ones left the chat, and how one comes back", async (t) => {
  const { board, ok, no } = setup(t), left = (said: string) => said.split("\n").filter((line) => line.includes("no longer in the chat"));
  for (const title of ["Emails", "Logo", "Phones"]) board.addTask("juniper", { title });
  assert.deepEqual(left(await ok(ASK("t1", "Send them?"))), []);
  assert.deepEqual(left(await ok(ASK("t2", "Blue?"))), ["Ask one thing at a time. Still open, but no longer in the chat: q1 (left just now). Only if you need its answer now: coord ask q1"]);
  assert.deepEqual(left(await ok(ASK("t3", "Old ones?"))), ["Ask one thing at a time. Still open, but no longer in the chat: q1, q2 (left just now). Only if you need an answer now: coord ask q1"]);
  assert.equal(await ok(["ask", "q1"]), `q1 is back in the chat, as it was asked.
End your reply with exactly this line, so it's in T3 too:

Send them? (Yes / No)

There's no answer yet. When the user answers, you get a message such as "Emails: Yes".

Still open, but no longer in the chat: q2, q3 (left just now). Only if you need an answer now: coord ask q2`);
  assert.equal(board.questions("juniper").length, 3);
  assert.match(await no(["ask", "q1", "--why", "y"]), /^A question never changes\. To change q1, close it and ask again\.\nLike this: /);
  assert.match(await no(["ask", "q1", "Something else?"]), /^A question never changes\./);
  assert.equal(await no(["ask", "q9"]), "There's no question q9 in this project. See them all: coord --all");
  const said = await ok([]);
  assert.deepEqual(left(said), ["Still open, but no longer in the chat: q2, q3. Only if you need an answer now: coord ask q2"]);
  assert.equal(left(await ok(["--all"])).length, 1);
  for (const id of ["q2", "q3"]) await ok(["close", id]);
  assert.deepEqual(left(await ok([])), []);
});

test("a coordinator that asks one thing at a time isn't told to, and one that brings back what's there hears that it is", async (t) => {
  const { board, ok, no } = setup(t);
  for (const title of ["Emails", "Logo"]) board.addTask("juniper", { title });
  await ok(ASK("t1", "Send them?"));
  assert.match(await no(ASK("t1", "Send them now?")), /^t1 already has an open question, q1\. To bring it back into the chat: coord ask q1\. To ask something else, close it first: coord close q1$/);
  board.wrote("juniper", NOW + HOUR);
  const said = await ok(ASK("t2", "Blue?"));
  assert.doesNotMatch(said, /Ask one thing at a time/);
  assert.match(said, /\n\nStill open, but no longer in the chat: q1\. Only if you need its answer now: coord ask q1$/);
});

test("with the clock set back, what coord says about the chat is true", async (t) => {
  const { board, ok } = setup(t);
  board.addTask("juniper", { title: "Emails" });
  await ok(ASK("t1", "Send them?"));
  board.wrote("juniper", NOW + HOUR);
  assert.match(await ok(["ask", "q1"]), /^q1 is back in the chat/);
  board.wrote("juniper", NOW + HOUR);
  assert.doesNotMatch(await ok([]), /no longer in the chat/);
});

test("help ask says to ask one thing at a time, and when to bring one back", async (t) => {
  const { ok } = setup(t), said = await ok(["help", "ask"]);
  assert.match(said, /Ask one thing at a time/);
  assert.match(said, /Only if you need the answer now/);
  assert.match(said, /ask q1/);
});

test("the overview alone is enough to pick the work up again", async (t) => {
  const { board, store, ok } = setup(t), id = "juniper";
  board.addTask(id, { title: "Reminder emails", now: "The email is written.\nIt needs a send time.", steps: ["Write", "Pick a time", "Try"], stepsDone: 1, state: "working" });
  board.addTask(id, { title: "Checkout on phones", now: "Being tested.", state: "working" });
  board.addTask(id, { title: "Gift cards", byUser: true });
  board.addTask(id, { title: "Welcome page" });
  board.addTask(id, { title: "Sign-in link", state: "done" });
  board.startTask(id, 4, 1, NOW);
  board.link(id, 1, "mcp:launch:0000", "Write a short reminder.");
  board.setProblem(board.link(id, 2, "5b1f", "Make checkout easy.").id, "elsewhere");
  board.setProblem(board.link(id, 2, "5b20", "Test it.").id, "gone");
  board.ask(id, 2, { text: "Keep the old layout?", why: "x", answers: ["Yes", "No"] });
  board.close(id, 1, "No");
  board.ask(id, 1, { text: "When should reminders go out?", why: "I'd take the day before.", answers: ["The day before", "That morning"] });
  board.decide(id, "Only people who agreed get emails.", NOW - 86_400_000);
  assert.equal(await ok([]), `Juniper: what the user sees on their page. Keep it true.

NEEDS THE USER
q2  When should reminders go out? (The day before / That morning)
    For t1 Reminder emails. Asked 2026-12-24 10:32. No answer yet.
    Why: I'd take the day before.

LATEST ANSWERS
q1  Keep the old layout? → "No" (t2 Checkout on phones, 2026-12-24 10:32)

TASKS
t1  Reminder emails [needs the user]
    Now: The email is written.
      It needs a send time.
    Steps: 1 of 3 done. ✓ Write · Pick a time · Try
    Thread mcp:launch:0000: Write a short reminder.
t2  Checkout on phones [working]
    Now: Being tested.
    Thread 5b1f: Make checkout easy.
      Not on the page: T3 says this thread isn't in this project.
    Thread 5b20: Test it.
      Not on the page: T3 no longer has this thread.
t4  Welcome page [working]
    The user tapped Start on 2026-12-24 10:32. You haven't changed it since.
t3  Gift cards [to do]
    Added by the user on the page.

DONE (1, titles only)
t5  Sign-in link

DECISIONS
d1  2026-12-23  Only people who agreed get emails.

Not shown: the details of finished tasks. See everything: coord --all
Next: coord help`);
  board.hold({ id: "answer-1", projectId: id, target: "q2", what: {}, label: "That morning", due: NOW });
  assert.match(await ok([]), /Asked 2026-12-24 10:32\. The user has just answered "That morning"\. Their message is on its way\./);
  assert.equal(store.board.tasks("postcard").length, 0);
  assert.equal(await ok(["--project", "Postcard"]), `Postcard: what the user sees on their page. Keep it true.

Nothing here yet. Add the first task: coord add "<title>" --now "<what's happening>"
Next: coord help`);
});

test("the overview says how much it leaves out, and --all leaves out nothing", async (t) => {
  const { board, ok } = setup(t), id = "juniper";
  for (let i = 1; i <= 17; i++) board.addTask(id, { title: `Done ${i}`, now: `Result ${i}`, state: "done" });
  board.addTask(id, { title: "Open", state: "working" });
  for (let i = 1; i <= 6; i++) { board.ask(id, 18, { text: `Question ${i}?`, why: "x", answers: ["Yes", "No"] }); board.close(id, i, "Yes"); }
  for (let i = 1; i <= 41; i++) board.decide(id, `Decision ${i}.`, NOW - (50 - i) * 86_400_000);
  const short = await ok([]), all = await ok(["--all"]);
  assert.match(short, /\nNot shown: 26 older decisions, 3 older answers, 12 finished tasks and the details of the others\. See everything: coord --all\n/);
  assert.match(short, /Decision 41\./);
  assert.doesNotMatch(short, /Decision 26\.|Question 3\?|Done 12\b/);
  for (let i = 1; i <= 41; i++) assert.ok(all.includes(`Decision ${i}.`));
  for (let i = 1; i <= 6; i++) assert.ok(all.includes(`Question ${i}?`));
  for (let i = 1; i <= 17; i++) assert.ok(all.includes(`Done ${i} [done]\n    Now: Result ${i}`));
  assert.doesNotMatch(all, /Not shown/);
});

test("nothing left out, no line about it", async (t) => {
  const { board, ok } = setup(t);
  board.addTask("juniper", { title: "One", state: "working" });
  assert.doesNotMatch(await ok([]), /Not shown/);
});

test("long text comes from standard input, once per command", async (t) => {
  const { board, ok, no } = setup(t);
  await ok(["add", "One", "--now", "-"], { stdin: "It's \"done\"\nand $HOME stays.\n" });
  assert.equal(board.tasks("juniper")[0].now, "It's \"done\"\nand $HOME stays.");
  await ok(["decide", "-"], { stdin: "We use blue.\n" });
  assert.equal(board.decisions("juniper")[0].text, "We use blue.");
  assert.equal(await no(["add", "-", "--now", "-"], { stdin: "x" }), "Only one text can be -, because there's one standard input.");
  assert.equal(await no(["decide", "-"], { stdin: "" }), "The decision can't be empty.");
});

test("text that looks like an option is kept as written", async (t) => {
  const { board, ok } = setup(t);
  await ok(["add", "-- a title with dashes", "--now", "-5 % less"]);
  assert.deepEqual([board.tasks("juniper")[0].title, board.tasks("juniper")[0].now], ["-- a title with dashes", "-5 % less"]);
  await ok(["ask", "t1", "Ready? 🎉 \"Now\"", "--why=because", "--answer", "-n", "--answer=It's $5"]);
  assert.deepEqual(board.questions("juniper")[0].answers, ["-n", "It's $5"]);
});

test("mistakes say what's wrong and how it's done", async (t) => {
  const { no, ok } = setup(t);
  await ok(["add", "One"]);
  assert.equal(await no(["remember", "x"]), "There's no command called remember. The commands are: add, change, link, checked, ask, close, decide, suggest, tell, remove, help. Explain one: coord help add");
  assert.equal(await no(["add"]), `coord add needs a title.\nLike this: coord add "<title>" [--now "<what's happening>"] [--step "<step>"]… [--steps-done <number>] [--working]`);
  assert.match(await no(["add", "One", "Two"]), /^That's one text too many: Two\. Put quotes around each text\.\nLike this: coord add/);
  assert.match(await no(["add", "One", "--nwo", "x"]), /^coord add has no --nwo\.\nLike this:/);
  assert.match(await no(["add", "One", "--now"]), /^--now needs a text after it\.\nLike this:/);
  assert.match(await no(["add", "One", "--now", "--step", "x"]), /^--now needs a text after it\./);
  assert.match(await no(["add", "One", "--steps-done", "many"]), /^--steps-done needs a number\./);
  assert.match(await no(["add", "One", "--now", "a", "--now", "b"]), /^--now is there twice\./);
  assert.match(await no(["change", "one", "--now", "x"]), /^coord change needs a task, such as t1\./);
  assert.match(await no(["change", "t1"]), /^Say what to change\./);
  assert.match(await no(["change", "t1", "--state", "finished"]), /^--state can be todo, working or done\./);
  assert.equal(await no(["change", "t12", "--now", "x"]), "There's no task t12 in this project. Its tasks: t1. See them all: coord --all");
  assert.match(await no(["link", "t1", "https://example.com/x", "--asked", "x"]), /^That isn't a thread ID or a link to a thread in T3\./);
  assert.match(await no(["link", "t1", "t-1"]), /^coord link needs --asked\./);
  assert.match(await no(["ask", "t1", "Ok?", "--why", "x", "--answer", "Yes"]), /^A question needs two to four --answer\. You gave 1\./);
  assert.match(await no(["ask", "t1", "Ok?", "--why", "x", "--answer", "Yes", "--answer", "No", "--picture", "nowhere.png"]), /^There's no file /);
  assert.match(await no(["close", "t1"]), /^coord close needs a question, such as q1\./);
  assert.match(await no(["decide", "x", "--on", "2026-02-30"]), /^--on needs a date, such as 2026-12-24\./);
  assert.equal(await no(["decide", "x", "--on", "2026-12-25"]), "2026-12-25 is still ahead. A decision has the date it was made.");
  await ok(["ask", "t1", "Ok?", "--why", "x", "--answer", "Yes", "--answer", "No"]);
  assert.equal(await no(["change", "t1", "--state", "done"]), "t1 can't be done while q1 is open. Close it first: coord close q1");
});

test("a picture is found from the folder coord runs in, and has to be one", async (t) => {
  const { board, base, ok, no } = setup(t), more = ["--why", "x", "--answer", "Yes", "--answer", "No", "--picture"];
  for (const title of ["One", "Two", "Three"]) await ok(["add", title]);
  writeFileSync(join(base, "juniper", "a b.png"), "x");
  writeFileSync(join(base, "juniper", "notes.txt"), "x");
  assert.match(await no(["ask", "t1", "Ok?", ...more, "notes.txt"]), /^A picture has to be a /);
  await ok(["ask", "t1", "Ok?", ...more, "a b.png"]);
  assert.equal(board.questions("juniper")[0].picture, join(base, "juniper", "a b.png"));
  assert.doesNotMatch(await ok(["ask", "t2", "And this?", ...more, "a b.png"]), /only its name/);
  writeFileSync(join(base, "outside.png"), "x");
  const folder = join(base, "juniper");
  assert.ok((await ok(["ask", "t3", "Or this?", ...more, join(base, "outside.png")])).includes(
    `\n\nThe page can only show pictures inside ${folder} or a worktree of it. This one is outside, so the user may see only its name. If so, copy it there, take the question back with coord remove q3, and ask again.\n\nAsk one thing at a time. `), "what's wrong with this question comes first");
});

test("help explains all commands, and each with an example", async (t) => {
  const { ok, no } = setup(t), all = await ok(["help"]);
  assert.equal(await ok(["--help"]), all);
  for (const name of ["add", "change", "link", "checked", "ask", "close", "decide", "tell", "remove"]) {
    assert.ok(all.includes(`coord ${name} `), name);
    const one = await ok(["help", name]);
    assert.match(one, new RegExp(`For example: coord ${name} `));
    assert.equal(await ok([name, "--help"]), one);
  }
  assert.match(await no(["help", "x"]), /There's no command called x/);
});

test("a thread's ID can come as an ID or any of T3's links", () => {
  for (const text of ["mcp:launch:8d", " mcp:launch:8d ", "t3-thread://v1/mcp:launch:8d", "t3-thread://v1/mcp%3Alaunch%3A8d"]) assert.deepEqual(readThreadId(text), { threadId: "mcp:launch:8d", environmentId: undefined }, text);
  assert.deepEqual(readThreadId("t3code://threads/env-1/d0af-1?tab=chat"), { threadId: "d0af-1", environmentId: "env-1" });
  assert.deepEqual(readThreadId("[A title](t3-thread://v2/env-1/mcp:launch:8d)"), { threadId: "mcp:launch:8d", environmentId: "env-1" });
  for (const text of ["", "https://example.com/x", "t3code://threads/env-1/", "two words", "t3code://threads/%zz/x"]) assert.equal(readThreadId(text), null, text);
});

/** The starter as an agent would call it, from any folder. */
const exec = (file: string, args: string[], env: Record<string, string>, cwd: string) => new Promise<{ code: number; out: string; err: string }>((resolve) =>
  execFile(file, args, { env, cwd }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out, err })));

test("On a Mac: the starter works from any folder, with no server and almost no environment", async (t) => {
  const base = realpathSync(temp(t)), dir = join(base, "it's my data"), store = new Store(dir);
  t.after(() => store.close());
  store.addProject({ id: "one", name: "One", t3ProjectId: "p", threadId: "t", threadProjectId: "p" });
  const coord = writeStarter(dir), bare = { PATH: "/usr/bin:/bin" };
  assert.equal(coord, join(dir, "coord"));
  assert.equal(statSync(coord).mode & 0o777, 0o700);
  const added = await exec(coord, ["add", "It's $5 \"now\"", "--project", "One"], { ...bare, COORDINATOR_DIR: "/nowhere" }, "/");
  assert.deepEqual(added, { code: 0, out: "Added t1 It's $5 \"now\" [to do].\n", err: "" });
  assert.equal(store.board.tasks("one")[0].title, "It's $5 \"now\"");
  const lost = await exec(coord, [], bare, "/");
  assert.equal(lost.code, 1);
  assert.ok(lost.err.includes(`'${dir.replace("'", `'\\''`)}/coord' --project <name>`), lost.err);

  // Linked from somewhere else, it still uses its own folder.
  mkdirSync(join(base, "links"));
  symlinkSync(coord, join(base, "links", "direct"));
  symlinkSync("direct", join(base, "links", "twice"));
  for (const name of ["direct", "twice"]) assert.match((await exec(join(base, "links", name), ["--project", "One"], bare, "/")).out, /^One: /);
  assert.deepEqual(readdirSync(join(base, "links")).sort(), ["direct", "twice"]);

  const text = readFileSync(coord, "utf8");
  writeFileSync(coord, text.replaceAll(process.execPath, "/gone/node"));
  const none = await exec(coord, [], bare, "/");
  assert.deepEqual([none.code, none.out, none.err.trim().split("\n").length], [1, "", 1]);
  assert.match(none.err, /can't find Node\. Ask the user to run npm start/);
  mkdirSync(join(base, "bin"));
  symlinkSync(process.execPath, join(base, "bin", "node"));
  assert.equal((await exec(coord, ["--project", "One"], { PATH: `/usr/bin:/bin:${join(base, "bin")}` }, "/")).code, 0);
  mkdirSync(join(base, "bin2"));
  program(join(base, "bin2", "node"), "#!/bin/sh\nexit 9\n");
  assert.match((await exec(coord, ["--project", "One"], { PATH: `/usr/bin:/bin:${join(base, "bin2")}` }, "/")).err, /can't find Node/);
  writeFileSync(coord, text.replace("/src/coord.ts", "/moved/coord.ts"));
  const moved = await exec(coord, [], bare, "/");
  assert.equal(moved.code, 1);
  assert.match(moved.err, /^coord can't find its app in .+\. If it has moved, ask the user to run npm start there\.\n$/);
});

test("what only prints doesn't open the data, so it can't change it either", async (t) => {
  const dir = join(temp(t), "data"), says: string[] = [], io = { cwd: "/", dir, name: "coord", stdin: async () => "", print: (text: string) => { says.push(text); }, fail: (text: string) => { says.push(text); } };
  for (const [args, code, what] of [[["help"], 0, /Commands:/], [["--help"], 0, /Commands:/], [["help", "ask"], 0, /For example/], [["ask", "--help"], 0, /For example/], [["--project", "One", "help"], 0, /Commands:/],
    [["help", "nothing"], 1, /no command called nothing/], [["nothing"], 1, /no command called nothing/], [["--nothing"], 1, /--nothing/], [["add", "One", "--colour", "red"], 1, /--colour/]] as const) {
    assert.equal(await run([...args], io), code, args.join(" "));
    assert.match(says.at(-1)!, what);
    assert.equal(existsSync(dir), false, args.join(" "));
  }
});

test("run by its file and not by the command in the data folder, it goes to no data", async (t) => {
  const home = temp(t), file = join(import.meta.dirname, "../src/coord.ts");
  for (const args of [[], ["help"], ["add", "One"]]) {
    const { code, out, err } = await exec(process.execPath, ["--disable-warning=ExperimentalWarning", file, ...args], { PATH: "/usr/bin:/bin", HOME: home }, "/");
    assert.deepEqual([code, out], [1, ""]);
    assert.match(err, /coord command/);
    assert.deepEqual(readdirSync(home), []);
  }
});

/** Holds the data as another program does that writes. */
function held(dir: string) {
  const db = new DatabaseSync(join(dir, "coordinator.db"));
  db.exec("BEGIN IMMEDIATE");
  return { free() { db.exec("ROLLBACK"); db.close(); } };
}
const BUSY = "The app's data was busy, so nothing was changed. Run the same command again.";

test("while another program holds the data, coord waits for it, also longer than the app does", async (t) => {
  const { base, dir, board } = setup(t), coord = writeStarter(dir), other = held(dir);
  const added = exec(coord, ["add", "In the end"], { PATH: "/usr/bin:/bin" }, join(base, "juniper"));
  await pause(7_000);
  other.free();
  assert.deepEqual(await added, { code: 0, out: "Added t1 In the end [to do].\n", err: "" });
  assert.deepEqual(board.tasks("juniper").map((task) => task.title), ["In the end"]);
});

test("if the data stays busy, coord says so in one line, and the same command works once it's free", async (t) => {
  const { dir, no, ok, board } = setup(t), other = held(dir);
  assert.equal(await no(["add", "Later"], { patience: 50 }), BUSY);
  assert.deepEqual(board.tasks("juniper"), []);
  other.free();
  await ok(["add", "Later"]);
  assert.deepEqual(board.tasks("juniper").map((task) => task.title), ["Later"]);
});

test("what coord has stored is never called undone, whatever is busy after that", async (t) => {
  const { dir, at, call, board, store } = setup(t), cwd = at("juniper-coordinator");
  board.addTask("juniper", { title: "One" });
  const link = board.link("juniper", 1, "worker-1", "Look at it");
  store.pages.run("INSERT INTO written (id, projectId, linkId, text, at, there) VALUES ('w1', 'juniper', ?, 'Make it blue', ?, 1)", link.id, NOW);
  // Another program gets in right after the change.
  let other: ReturnType<typeof held> | undefined;
  const { exec: real } = DatabaseSync.prototype;
  t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, sql: string) {
    real.call(this, sql);
    if (sql === "COMMIT") other ??= held(dir);
  });
  const { code, out, err } = await call(["change", "t1", "--now", "Now."], { cwd, patience: 50 });
  other!.free();
  assert.deepEqual([code, out, err], [0, "Changed t1: now.", ""]);
  assert.match((await call(["change", "t1", "--now", "Then."], { cwd })).out, /Make it blue/, "it comes with the next one instead");
});

test("if the data can't be read any more after a change, coord says that the change is stored", async (t) => {
  const { call, board } = setup(t);
  board.addTask("juniper", { title: "One" });
  let stored = false;
  const { exec: real, prepare } = DatabaseSync.prototype;
  t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, sql: string) { real.call(this, sql); if (sql === "COMMIT") stored = true; });
  const reads = t.mock.method(DatabaseSync.prototype, "prepare", function (this: DatabaseSync, sql: string) {
    if (stored) throw Object.assign(new Error("database is locked"), { errcode: 5 });
    return prepare.call(this, sql);
  });
  const { code, out, err } = await call(["ask", "t1", "Which blue?", "--why", "Both fit", "--answer", "Dark", "--answer", "Light"]);
  reads.mock.restore();
  assert.deepEqual([code, out, err], [0, "", "That's stored, but the app's data was too busy to say more. Don't run it again. See it with coord"]);
  assert.deepEqual(board.questions("juniper").map(({ text }) => text), ["Which blue?"]);
});
