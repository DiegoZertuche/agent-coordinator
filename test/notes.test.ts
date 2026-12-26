import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { idOf } from "../src/home.ts";
import { Instructions } from "../src/instructions.ts";
import { Link } from "../src/link.ts";
import { Changes, noteFor, tell } from "../src/changes.ts";
import { Messages } from "../src/messages.ts";
import { Notes } from "../src/notes.ts";
import type { Page } from "../src/render.ts";
import { projectBody } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";

const END = "\n\nThere's nothing to answer. End this turn with exactly `Nothing for you.`";
const START = "Your instructions changed. This is in force from now on, and your files already have it.\n\n";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, check: () => boolean) => {
  for (const end = Date.now() + 5_000; Date.now() < end; ) { if (check()) return; await sleep(2); }
  assert.fail(`never happened: ${what}`);
};
const WAIT = 80;

async function setup(t: TestContext) {
  const base = realpathSync(temp(t)), store = new Store(join(base, "data")), standin = new Standin(), { pages } = store;
  for (const id of ["one", "two", "bare"]) {
    store.addProject({ ...standin.add(id, new Thread().ask("Hi").says("Hello.").end()), name: id });
    if (id === "bare") { tell(store, id, { stuck: "1" }); continue; }
    mkdirSync(join(base, id));
    pages.setHome({ projectId: id, folder: join(base, id), folderId: idOf(join(base, id)), kept: null });
    pages.addVersion({ page: "project", projectId: id, name: id, body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
    tell(store, id);
  }
  const messages = new Messages(store), connected = () => new Link({ connect: standin.connect, projects: () => store.projects(), delay: () => sleep(1), delivered: (id) => messages.delivered(id) }), link = connected(), instructions = new Instructions({ store });
  const problems: string[] = [], started: Notes[] = [];
  const run = ({ again = 60, every = 5, wait = WAIT, link: over = link } = {}) => {
    const changes = new Changes({ store, wait }), notes = new Notes({ store, link: over, sources: [changes, messages], every, again, onProblem: (id, error) => problems.push(`${id} ${error?.message ?? "fine"}`) });
    notes.start();
    started.push(notes);
    return Object.assign(notes, { unheard: (page: Page, id: string | null) => changes.unheard(page, id).filter((id) => notes.isFailing(id, "changes")) });
  };
  link.start();
  t.after(async () => { for (const notes of started) await notes.stop(); await link.stop(); store.close(); });
  await until("connected", () => link.status === "connected");
  const save = (page: Page, projectId: string | null, change: (body: string) => string) => {
    const { id, body } = pages.current(page, projectId)!;
    return (instructions.save(page, projectId, { base: id, body: change(body) }) as { version: number }).version;
  };
  /** The link of an app that has just started, and knows only what T3 sends it now. */
  const anew = async () => { const link = connected(); link.start(); t.after(() => link.stop()); await until("connected anew", () => link.status === "connected"); return link; };
  return { base, store, pages, standin, link, anew, instructions, messages, run, save, problems };
}

test("several quick saves make one note for each coordinator that has files", async (t) => {
  const { standin, run, save } = await setup(t);
  run({ wait: WAIT * 6 }); // long enough that a busy Mac doesn't make two notes of it
  for (const word of ["one", "two", "three"]) {
    save("checklists", null, (body) => `${body.replace(/\n## Extra[^]*$/, "")}\n## Extra\n- ${word}\n`);
    await sleep(WAIT / 2);
    assert.deepEqual(standin.notes, []);
  }
  await until("both notes", () => standin.notes.length === 2);
  await sleep(WAIT * 2);
  assert.deepEqual(standin.notes.map(([thread]) => thread).sort(), ["thread-one", "thread-two"]);
  for (const [, text] of standin.notes) assert.equal(text, `${START}Checklists, under “Extra”, now says:\n- three${END}`);
});

test("a note never shows in the chat, not as the user's and not in another way", async (t) => {
  const { standin, run, save, store, link } = await setup(t), before = link.chat("one").items;
  store.removeProject("two");
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await until("the note", () => standin.notes.length === 1 && link.chat("one").mood === "working");
  assert.deepEqual(link.chat("one").items, before);
  standin.threads.get("thread-one")!.says("Nothing for you.").end();
  standin.push("one");
  assert.equal(link.chat("one").mood, "resting");
  assert.deepEqual(link.chat("one").items, before);
});

const PAUSE = "The app now tells you when one of your threads fails, waits or goes silent, and it keeps T3 quiet. If you have a scheduled task that only looks for stuck work, pause it now. Don't snooze threads any more.";
test("after the update each coordinator hears once that the app looks for stuck work, in the same note as what else changed", async (t) => {
  const { standin, run, save, store, pages } = await setup(t);
  // As the stage before left them. "bare" has no files from the app.
  pages.run("DELETE FROM told WHERE page = 'stuck'");
  pages.run("UPDATE told SET mark = 'old' WHERE page = 'fixed' AND projectId = 'one'");
  run();
  await until("all three", () => standin.notes.length === 3);
  const said = Object.fromEntries(standin.notes);
  assert.equal(said["thread-one"], `${START}Read this file in your folder again now: AGENTS.md.\n\n${PAUSE}${END}`);
  for (const id of ["thread-two", "thread-bare"]) assert.equal(said[id], `${PAUSE}${END}`);
  for (const id of ["one", "two", "bare"]) rest(standin, id);
  await sleep(WAIT * 2);
  assert.equal(standin.notes.length, 3);
  save("ways", null, (body) => `${body}\n- more\n`);
  await until("the next change", () => standin.notes.length === 5);
  await sleep(WAIT * 2);
  assert.deepEqual([standin.notes.length, standin.notes.slice(3).some(([, text]) => text.includes("scheduled task"))], [5, false]);
  assert.deepEqual(store.pages.all("SELECT page FROM told WHERE projectId = 'bare'").map(({ page }) => page), ["stuck"]);
});

test("a coordinator that gets its files later still hears that it has them, and about stuck work only once", async (t) => {
  const { standin, run, pages, base } = await setup(t);
  mkdirSync(join(base, "bare"));
  pages.setHome({ projectId: "bare", folder: join(base, "bare"), folderId: idOf(join(base, "bare")), kept: null });
  pages.addVersion({ page: "project", projectId: "bare", name: "bare", body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
  run();
  await until("the note", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^This app now keeps your instructions in your folder\./);
  assert.doesNotMatch(standin.notes[0][1], /scheduled task/);
});

test("a rule for one project goes to that one only", async (t) => {
  const { standin, run, save } = await setup(t);
  run();
  save("project", "two", (body) => body.replace("None yet.", "- Ask before deploying."));
  await until("the note", () => standin.notes.length === 1);
  await sleep(WAIT * 2);
  assert.deepEqual(standin.notes, [["thread-two", `${START}two, under “Its own rules”, now says:\n- Ask before deploying.${END}`]]);
});

test("saved and taken back, there's no note", async (t) => {
  const { standin, run, save, instructions } = await setup(t);
  // Long enough to be taken back in time, also when the computer is busy.
  run({ wait: 1000 });
  const version = save("ways", null, (body) => `${body}\n- more\n`);
  await sleep(WAIT / 2);
  instructions.takeBack("ways", null, { version });
  await sleep(1300);
  assert.deepEqual(standin.notes, []);
});

test("it waits for the turn, an open request and T3", async (t) => {
  const { standin, run, save, store } = await setup(t);
  store.removeProject("two");
  const thread = standin.threads.get("thread-one")!;
  thread.ask("Work").wonders("Which one?", [{ label: "A" }, { label: "B" }]);
  standin.push("one");
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await sleep(WAIT * 2);
  thread.end();
  standin.push("one");
  await sleep(WAIT);
  assert.deepEqual(standin.notes, [], "a question is still open");
  thread.requests[0].status = "resolved";
  standin.push("one");
  standin.problem = new Error("off");
  standin.drop();
  await sleep(WAIT);
  assert.deepEqual(standin.notes, []);
  standin.problem = null;
  await until("the note", () => standin.notes.length === 1);
});

test("a note whose answer was lost is found in the thread, and not sent again", async (t) => {
  const { standin, run, save, store } = await setup(t);
  store.removeProject("two");
  // The note arrives, and then its command fails.
  standin.afterNote = () => { throw new Error("timed out"); };
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await until("the note", () => standin.notes.length === 1);
  standin.threads.get("thread-one")!.says("Nothing for you.").end();
  standin.push("one");
  await sleep(WAIT * 4);
  assert.equal(standin.notes.length, 1);
  assert.equal(store.pages.all("SELECT * FROM notes").length, 0);
});

test("the same after the app itself was stopped while sending", async (t) => {
  const { standin, run, save, store, pages } = await setup(t);
  store.removeProject("two");
  const text = `${START}Ways of working now says:\n- more${END}`;
  save("ways", null, (body) => `${body}\n- more\n`);
  for (const arrived of [true, false]) {
    pages.run("INSERT INTO notes VALUES ('one', ?, ?, ?)", text, JSON.stringify({ ways: String(pages.current("ways")!.id) }), Date.now());
    const thread = standin.threads.get("thread-one")!;
    if (arrived) { thread.now = Date.now(); thread.ask(text, { from: "note" }).says("Nothing for you.").end(); standin.push("one"); }
    else save("ways", null, (body) => `${body}\n- even more\n`);
    const before = standin.notes.length, notes = run();
    await sleep(WAIT * 4);
    assert.equal(standin.notes.length - before, arrived ? 0 : 1);
    await notes.stop();
  }
});

test("while the note can't be sent, the save counts and it's tried again", async (t) => {
  const { standin, run, save, store, problems } = await setup(t);
  store.removeProject("two");
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("The t3 command wasn't found."); };
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await until("a problem", () => problems.length > 0);
  assert.equal(problems[0], "one The t3 command wasn't found.");
  assert.deepEqual(standin.notes, []);
  off = false;
  await until("the note", () => standin.notes.length === 1);
  assert.equal(problems.at(-1), "one fine");
});

test("who hasn't heard about a page is known once sending has failed, until they have", async (t) => {
  const { standin, run, save, store, problems, instructions } = await setup(t), seen: string[][] = [];
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("The t3 command wasn't found."); };
  const notes = run();
  store.board.on("change", () => seen.push(notes.unheard("ways", null)));
  save("ways", null, (body) => `${body}\n- more\n`);
  save("project", "two", (body) => body.replace("None yet.", "- Ask before deploying."));
  assert.deepEqual(notes.unheard("ways", null), [], "it's only waiting for a quiet moment");
  await until("both problems", () => problems.length >= 2);
  await until("an open page is told", () => seen.at(-1)?.length === 2);
  assert.deepEqual([notes.unheard("ways", null), notes.unheard("checklists", null), notes.unheard("project", "one"), notes.unheard("project", "two")], [["one", "two"], [], [], ["two"]]);
  instructions.takeBack("project", "two", { version: store.pages.current("project", "two")!.id });
  assert.deepEqual(notes.unheard("project", "two"), [], "there's nothing to hear any more");
  store.removeProject("two");
  assert.deepEqual(notes.unheard("ways", null), ["one"]);
  off = false;
  await until("the note", () => standin.notes.length === 1);
  await until("an open page is told", () => seen.at(-1)?.length === 0);
});

test("a coordinator that's busy, or got a note whose answer was lost, isn't one that hasn't heard", async (t) => {
  const { standin, run, save, store, problems } = await setup(t), thread = standin.threads.get("thread-one")!;
  store.removeProject("two");
  thread.ask("Work");
  standin.push("one");
  const notes = run({ every: 40 });
  save("ways", null, (body) => `${body}\n- more\n`);
  await sleep(WAIT * 3);
  assert.deepEqual([notes.unheard("ways", null), problems], [[], []]);
  standin.afterNote = () => { throw new Error("timed out"); };
  thread.end();
  standin.push("one");
  await until("the problem", () => problems.length > 0);
  assert.deepEqual([standin.notes.length, notes.unheard("ways", null)], [1, []]);
  thread.says("Nothing for you.").end();
  standin.push("one");
  await until("it's found", () => problems.at(-1) === "one fine");
  save("ways", null, (body) => `${body}\n- even more\n`);
  assert.deepEqual(notes.unheard("ways", null), [], "the old problem is over");
});

test("an old problem that is over, or one with a message, doesn't make a later change look unheard", async (t) => {
  const { standin, run, save, store, problems, instructions, messages } = await setup(t), thread = standin.threads.get("thread-one")!, work = () => { thread.ask("Work"); standin.push("one"); };
  store.removeProject("two");
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("off"); };
  const notes = run({ again: 100 });
  const version = save("ways", null, (body) => `${body}\n- more\n`);
  await until("a problem", () => problems.length > 0);
  assert.deepEqual(notes.unheard("ways", null), ["one"]);
  instructions.takeBack("ways", null, { version });
  await sleep(50);
  work();
  await sleep(50);
  save("checklists", null, (body) => `${body}\n- other\n`);
  await sleep(50);
  assert.deepEqual([notes.unheard("ways", null), notes.unheard("checklists", null)], [[], []], "it's only busy");
  off = false;
  thread.end();
  standin.push("one");
  await until("the note", () => standin.notes.length === 1);
  rest(standin, "one");
  await until("it's told", () => problems.at(-1) === "one fine");
  off = true;
  const before = problems.length;
  messages.send("bare", "one", "hello");
  await until("the message fails", () => problems.length > before);
  save("ways", null, (body) => `${body}\n- again\n`);
  assert.deepEqual(notes.unheard("ways", null), []);
});

test("a coordinator that just got its files is told where they are", async (t) => {
  const { standin, run, store } = await setup(t);
  store.removeProject("two");
  store.pages.run("DELETE FROM told WHERE projectId = 'one'");
  run();
  await until("the note", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^This app now keeps your instructions in your folder\. Read these files there now: AGENTS\.md, ways-of-working\.md, project\.md, status\.md\./);
});

test("an app update names the file to read again", async (t) => {
  const { standin, run, store } = await setup(t);
  store.removeProject("two");
  store.pages.run("UPDATE told SET mark = 'older' WHERE projectId = 'one' AND page = 'fixed'");
  run();
  await until("the note", () => standin.notes.length === 1);
  assert.equal(standin.notes[0][1], `${START}Read this file in your folder again now: AGENTS.md.${END}`);
});

const said = (standin: Standin, id: string) => standin.notes.filter(([thread]) => thread === `thread-${id}`).map(([, text]) => /not from the user:\n\n([^]*?)\n\nThis is/.exec(text)?.[1] ?? text);
const rest = (standin: Standin, id: string) => { const thread = standin.threads.get(`thread-${id}`)!; if (thread.runs.at(-1)?.status === "running") { thread.says("Nothing for you.").end(); standin.push(id); } };

test("messages from other coordinators come one at a time, in order, each once the last turn is over", async (t) => {
  const { standin, run, messages, link } = await setup(t);
  run();
  for (const text of ["one", "two", "three"]) messages.send("one", "bare", text);
  await until("the first", () => standin.notes.length === 1);
  await sleep(100);
  assert.deepEqual(said(standin, "bare"), ["one"], "the second waits for its turn");
  for (const count of [2, 3]) { rest(standin, "bare"); await until(`${count}`, () => standin.notes.length === count); }
  rest(standin, "bare");
  await sleep(100);
  assert.deepEqual([said(standin, "bare"), standin.notes.length, messages.of("one").map(({ state }) => state)], [["one", "two", "three"], 3, ["arrived", "arrived", "arrived"]]);
  assert.deepEqual(link.chat("bare").items.filter((item) => item.who === "from").map((item) => [item.text, item.from, item.project]), ["one", "two", "three"].map((text) => [text, "one", "one"]));
});

test("a change to the instructions goes before a message, and they never go at once", async (t) => {
  const { standin, run, save, messages, store } = await setup(t);
  store.removeProject("two");
  save("ways", null, (body) => `${body}\n- more\n`);
  standin.threads.get("thread-one")!.ask("Work");
  standin.push("one");
  run();
  messages.send("bare", "one", "hello");
  await sleep(WAIT * 2);
  rest(standin, "one");
  await until("the change", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^Your instructions changed/);
  await sleep(50);
  assert.equal(standin.notes.length, 1);
  rest(standin, "one");
  await until("the message", () => standin.notes.length === 2);
  assert.deepEqual(said(standin, "one").at(-1), "hello");
});

test("a message whose answer was lost is found by its text, shown, and not sent again", async (t) => {
  const { standin, run, messages, link } = await setup(t);
  standin.afterNote = () => { standin.afterNote = () => {}; throw new Error("timed out"); };
  // It says the same as one from the coordinator's own worker, and as one the user typed.
  const text = () => messages.next("bare")!.text;
  messages.send("one", "bare", "hello");
  const thread = standin.threads.get("thread-bare")!;
  thread.now = Date.now();
  thread.ask(text()).says("?").end().ask(text(), { from: "agent" }).says("Nothing for you.").end();
  thread.now = Date.now();
  standin.push("bare");
  run();
  await until("it arrived", () => messages.of("bare")[0].state === "arrived");
  await sleep(150);
  assert.deepEqual([standin.notes.length, link.chat("bare").items.filter((item) => item.who === "from").length], [1, 1]);
  assert.equal(messages.of("bare")[0].messageId, thread.messages.at(-1).id);
});

test("the same words twice are two messages, also when both answers were lost", async (t) => {
  const { standin, run, messages, link } = await setup(t);
  standin.afterNote = () => { throw new Error("timed out"); };
  run();
  messages.send("one", "bare", "ok?");
  messages.send("one", "bare", "ok?");
  for (const count of [1, 2]) { await until(`${count}`, () => standin.notes.length === count && messages.of("one")[count - 1].state === "arrived"); rest(standin, "bare"); }
  await sleep(150);
  assert.equal(standin.notes.length, 2);
  assert.equal(new Set(messages.of("one").map(({ messageId }) => messageId)).size, 2);
  assert.equal(link.chat("bare").items.filter((item) => item.who === "from").length, 2);
});

test("the app stopped while sending: at the next start it looks first, also far back in the thread", async (t) => {
  const { standin, run, messages, store, anew } = await setup(t), thread = standin.threads.get("thread-bare")!;
  for (const arrived of [true, false]) {
    messages.send("one", "bare", `arrived: ${arrived}`);
    const { text, about } = messages.next("bare")!;
    store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now());
    thread.now = Date.now();
    if (arrived) thread.ask(text, { from: "note" }).says("Nothing for you.").end();
    // Meanwhile a lot has happened there, and T3 sends only the latest part.
    for (let i = 0; i < 40; i++) thread.ask(`${i}`).says("Fine.").end();
    thread.from = thread.items.length - 6;
    const link = await anew(), notes = run({ link });
    assert.equal(link.heard("bare", text, 0), undefined, "it isn't in what T3 sends");
    await until("it arrived", () => messages.of("one").at(-1)!.state === "arrived");
    await notes.stop();
    rest(standin, "bare");
    assert.equal(standin.notes.length, arrived ? 0 : 1);
    assert.equal(link.chat("bare").items.findLast((item) => item.who === "from")?.text, `arrived: ${arrived}`);
  }
});

test("while T3 can't say what is further back, it isn't sent again, others go on, and it's asked only now and then", async (t) => {
  const { standin, run, messages, store, anew, problems } = await setup(t), thread = standin.threads.get("thread-bare")!;
  messages.send("one", "bare", "hello");
  messages.send("one", "two", "hello");
  const { text, about } = messages.next("bare")!;
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now() - 1000);
  thread.now = Date.now() - 1000;
  thread.ask(text, { from: "note" }).says("Nothing for you.").end();
  for (let i = 0; i < 40; i++) thread.ask(`${i}`).says("Fine.").end();
  thread.from = thread.items.length - 6;
  const link = await anew(), history = link.gate.history.bind(link.gate);
  let asked = 0;
  link.gate.history = async () => { asked++; throw new Error("no history"); };
  run({ again: 100, link });
  await sleep(350);
  assert.deepEqual(standin.notes.map(([thread]) => thread), ["thread-two"]);
  assert.ok(asked >= 2 && asked <= 4, `asked ${asked} times`);
  assert.equal(problems.filter((one) => one === "bare no history").length, asked);
  link.gate.history = history;
  await until("it's found", () => messages.of("bare")[0].state === "arrived");
  assert.equal(standin.notes.length, 1);
});

test("the same note from long ago isn't taken for the one on its way", async (t) => {
  const { standin, run, store, messages } = await setup(t), thread = standin.threads.get("thread-bare")!;
  messages.send("one", "bare", "ok?");
  const { text, about } = messages.next("bare")!;
  thread.now = Date.now() - 600_000;
  thread.ask(text, { from: "note" }).says("Nothing for you.").end();
  standin.push("bare");
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now());
  run();
  await until("it's sent", () => standin.notes.length === 1);
});

test("a message the user has waiting goes first", async (t) => {
  const { standin, run, messages } = await setup(t), thread = standin.threads.get("thread-bare")!;
  thread.ask("Work").end("interrupted").queue("Then this", { held: true });
  standin.push("bare");
  messages.send("one", "bare", "hello");
  run();
  await sleep(100);
  assert.deepEqual(standin.notes, [], "T3 holds it until the user goes on");
  thread.runs.pop();
  thread.ask("Then this").says("Done.").end();
  standin.push("bare");
  await until("the message", () => standin.notes.length === 1);
});

test("a look that fails doesn't end the app", async (t) => {
  const { standin, run, messages, store } = await setup(t), { setups } = store.pages;
  let fails = 3;
  store.pages.setups = () => { if (fails-- > 0) throw new Error("database is locked"); return setups.call(store.pages); };
  messages.send("one", "bare", "hello");
  run();
  await until("the message", () => standin.notes.length === 1);
});

test("one that may still be on its way isn't given up too soon", async (t) => {
  const { standin, run, messages, store } = await setup(t);
  messages.send("one", "bare", "hello");
  const { text, about } = messages.next("bare")!;
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now());
  run({ again: 400 });
  await sleep(200);
  assert.equal(standin.notes.length, 0);
  // The command of the app that was killed ends only now.
  const thread = standin.threads.get("thread-bare")!;
  thread.now = Date.now();
  thread.ask(text, { from: "note" });
  standin.push("bare");
  await until("it arrived", () => messages.of("one")[0].state === "arrived");
  rest(standin, "bare");
  await sleep(400);
  assert.equal(standin.notes.length, 0);
});

test("a message waits for T3 and for an open request, and isn't brought to a project that's still being made", async (t) => {
  const { standin, run, messages, store, pages } = await setup(t), thread = standin.threads.get("thread-bare")!;
  pages.run("INSERT INTO setups VALUES ('bare', 'bare', 'x', '/x', '/y', 'm', 'high', 0, NULL, NULL, 't', 'coordinator', 0, NULL, 1)");
  messages.send("one", "bare", "hello");
  run();
  await sleep(100);
  assert.equal(standin.notes.length, 0, "its hello comes first");
  pages.write(() => pages.run("DELETE FROM setups"));
  standin.problem = new Error("off");
  standin.drop();
  thread.ask("Go").wonders("Which one?", [{ label: "A" }, { label: "B" }]).end();
  standin.push("bare");
  await sleep(100);
  standin.problem = null;
  await sleep(100);
  assert.equal(standin.notes.length, 0);
  thread.requests[0].status = "resolved";
  standin.push("bare");
  await until("the message", () => standin.notes.length === 1);
  assert.equal(store.pages.all("SELECT * FROM notes").length, 0);
});

test("only what the user writes themselves lets two coordinators go on after six messages", async (t) => {
  const { standin, messages, link, store } = await setup(t), thread = standin.threads.get("thread-two")!, six = () => { for (let i = 0; i < 6; i++) messages.send("one", "two", `${i}`); };
  const wrote = () => store.pages.get("SELECT at FROM wrote WHERE projectId = 'two'")?.at ?? 0, stop = () => messages.send("one", "two", "again");
  messages.start(link);
  six();
  assert.throws(stop, /Ask the user/);
  thread.now = Date.now() + 1_000;
  thread.ask("Go on, the user says.", { from: "agent" }).says("OK.").end().ask("The user said yes.", { from: "note" }).says("Go on.").end();
  standin.push("two");
  await sleep(120);
  assert.throws(stop, /Ask the user/);
  thread.ask("Go on.");
  standin.push("two");
  await until("the user's message counts", () => wrote() > Date.now());
  assert.doesNotThrow(stop);
  thread.says("Fine.");
  standin.push("two");
  messages.stop(link);
  store.board.emit("change");
});

test("removed while it waits, a message goes nowhere", async (t) => {
  const { standin, run, messages, store } = await setup(t);
  standin.threads.get("thread-bare")!.ask("Work");
  standin.push("bare");
  run();
  messages.send("one", "bare", "hello");
  await sleep(50);
  store.removeProject("one");
  rest(standin, "bare");
  await sleep(150);
  assert.deepEqual([standin.notes.length, messages.of("bare")[0].state], [0, "dropped"]);
});

test("what a note says", () => {
  const page = (before: string | null, after: string, title = "Ways of working", file = "ways-of-working.md") => ({ title, file, before, after });
  assert.equal(noteFor([page("## A\n- one\n- two\n\n## B\ntext\n", "## A\n- one\n- 2\n\n## B\ntext\nmore\n")]), `${START}Ways of working, under “A”, now says:\n- 2\n\nWays of working, under “B”, now says:\nmore${END}`);
  assert.equal(noteFor([page("## A\n- one\n- two\n", "## A\n- one\n")]), `${START}Ways of working, under “A”, no longer says:\n- two${END}`);
  assert.equal(noteFor([page("## A\n- one\n", "## A\n- one\n\n## New\n- x\n")]), `${START}Ways of working, under “New”, now says:\n- x${END}`);
  assert.equal(noteFor([page("one\n", "two\n", "Juniper", "project.md")]), `${START}Juniper now says:\ntwo${END}`);
  assert.equal(noteFor([page("- a\n", "\n- a\n\n")]), null);
  assert.equal(noteFor([page("- a\n", `- ${"b".repeat(1600)}\n`), page("- a\n", "- c\n", "Checklists", "checklists.md")]), `${START}Read these files in your folder again now: ways-of-working.md, checklists.md.${END}`);
  assert.equal(noteFor([page(null, "- a\n")]), `${START}Read this file in your folder again now: ways-of-working.md.${END}`);
});
