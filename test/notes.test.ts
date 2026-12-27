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
import { pause, until } from "./until.ts";

const END = "\n\nThere's nothing to answer. End this turn with exactly `Nothing for you.`";
const START = "Your instructions changed. This is in force from now on, and your files already have it.\n\n";
/** As long as in the app. No test waits for them: the clock stands still until a test moves it. */
const WAIT = 15_000, AGAIN = 60_000;

/** An app whose clock only goes on with `pass`. After `looked` it has looked for something to say, from beginning to end, since the call. */
async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const base = realpathSync(temp(t)), store = new Store(join(base, "data")), standin = new Standin(), { pages } = store;
  for (const id of ["one", "two", "bare"]) {
    store.addProject({ ...standin.add(id, new Thread().ask("Hi").says("Hello.").end()), name: id });
    if (id === "bare") { tell(store, id, { stuck: "1" }); continue; }
    mkdirSync(join(base, id));
    pages.setHome({ projectId: id, folder: join(base, id), folderId: idOf(join(base, id)), kept: null });
    pages.addVersion({ page: "project", projectId: id, name: id, body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
    tell(store, id);
  }
  const messages = new Messages(store), connected = () => new Link({ connect: standin.connect, projects: () => store.projects(), delay: () => pause(1), delivered: (id) => messages.delivered(id) }), link = connected(), instructions = new Instructions({ store });
  const problems: string[] = [], started: Notes[] = [], looks = { begun: 0, held: false }, { setups } = pages;
  // Each look begins with this, and the next one only begins when it has ended.
  pages.setups = () => { if (looks.held) throw new Error("not now"); looks.begun++; return setups.call(pages); };
  const looked = async () => { const before = looks.begun; await until("two more looks", () => looks.begun >= before + 2); };
  const pass = async (ms: number) => { await looked(); t.mock.timers.tick(ms); await looked(); };
  /** Everything that the app waits for by itself is over, and it has looked again. */
  const later = () => pass(AGAIN);
  const run = ({ again = AGAIN, every = 5, wait = WAIT, link: over = link } = {}) => {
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
  return { base, store, pages, standin, link, anew, instructions, messages, run, save, problems, looks, looked, pass, later };
}

test("several quick saves make one note for each coordinator that has files", async (t) => {
  const { standin, run, save, pass, later } = await setup(t);
  run();
  for (const word of ["one", "two", "three"]) {
    save("checklists", null, (body) => `${body.replace(/\n## Extra[^]*$/, "")}\n## Extra\n- ${word}\n`);
    await pass(WAIT / 2);
    assert.deepEqual(standin.notes, []);
  }
  await pass(WAIT / 2);
  assert.equal(standin.notes.length, 2);
  await later();
  assert.deepEqual(standin.notes.map(([thread]) => thread).sort(), ["thread-one", "thread-two"]);
  for (const [, text] of standin.notes) assert.equal(text, `${START}Checklists, under “Extra”, now says:\n- three${END}`);
});

test("a note never shows in the chat, not as the user's and not in another way", async (t) => {
  const { standin, run, save, store, link, later } = await setup(t), before = link.chat("one").items;
  store.removeProject("two");
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  await until("the note", () => standin.notes.length === 1 && link.chat("one").mood === "working");
  assert.deepEqual(link.chat("one").items, before);
  standin.threads.get("thread-one")!.says("Nothing for you.").end();
  standin.push("one");
  assert.equal(link.chat("one").mood, "resting");
  assert.deepEqual(link.chat("one").items, before);
});

const PAUSE = "The app now tells you when one of your threads fails, waits or goes silent, and it keeps T3 quiet. If you have a scheduled task that only looks for stuck work, pause it now. Don't snooze threads any more.";
test("after the update each coordinator hears once that the app looks for stuck work, in the same note as what else changed", async (t) => {
  const { standin, run, save, store, pages, later } = await setup(t);
  // As the stage before left them. "bare" has no files from the app.
  pages.run("DELETE FROM told WHERE page = 'stuck'");
  pages.run("UPDATE told SET mark = 'old' WHERE page = 'fixed' AND projectId = 'one'");
  run();
  await later();
  await until("all three", () => standin.notes.length === 3);
  const said = Object.fromEntries(standin.notes);
  assert.equal(said["thread-one"], `${START}Read this file in your folder again now: AGENTS.md.\n\n${PAUSE}${END}`);
  for (const id of ["thread-two", "thread-bare"]) assert.equal(said[id], `${PAUSE}${END}`);
  for (const id of ["one", "two", "bare"]) rest(standin, id);
  await later();
  assert.equal(standin.notes.length, 3);
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  await until("the next change", () => standin.notes.length === 5);
  await later();
  assert.deepEqual([standin.notes.length, standin.notes.slice(3).some(([, text]) => text.includes("scheduled task"))], [5, false]);
  assert.deepEqual(store.pages.all("SELECT page FROM told WHERE projectId = 'bare'").map(({ page }) => page), ["stuck"]);
});

test("a coordinator that gets its files later still hears that it has them, and about stuck work only once", async (t) => {
  const { standin, run, pages, base, later } = await setup(t);
  mkdirSync(join(base, "bare"));
  pages.setHome({ projectId: "bare", folder: join(base, "bare"), folderId: idOf(join(base, "bare")), kept: null });
  pages.addVersion({ page: "project", projectId: "bare", name: "bare", body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
  run();
  await later();
  await until("the note", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^This app now keeps your instructions in your folder\./);
  assert.doesNotMatch(standin.notes[0][1], /scheduled task/);
});

test("a rule for one project goes to that one only", async (t) => {
  const { standin, run, save, later } = await setup(t);
  run();
  save("project", "two", (body) => body.replace("None yet.", "- Ask before deploying."));
  await later();
  await until("the note", () => standin.notes.length === 1);
  await later();
  assert.deepEqual(standin.notes, [["thread-two", `${START}two, under “Its own rules”, now says:\n- Ask before deploying.${END}`]]);
});

test("saved and taken back, there's no note", async (t) => {
  const { standin, run, save, instructions, pass, later } = await setup(t);
  run();
  const version = save("ways", null, (body) => `${body}\n- more\n`);
  await pass(WAIT / 2);
  instructions.takeBack("ways", null, { version });
  await later();
  assert.deepEqual(standin.notes, []);
});

test("it waits for the turn, an open request and T3", async (t) => {
  const { standin, run, save, store, link, later } = await setup(t);
  store.removeProject("two");
  const thread = standin.threads.get("thread-one")!;
  thread.ask("Work");
  standin.push("one");
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  assert.deepEqual(standin.notes, [], "it's working");
  thread.wonders("Which one?", [{ label: "A" }, { label: "B" }]);
  thread.end();
  standin.push("one");
  await later();
  assert.deepEqual(standin.notes, [], "a question is still open");
  thread.requests[0].status = "resolved";
  standin.push("one");
  standin.problem = new Error("off");
  standin.drop();
  await until("the connection is gone", () => link.status !== "connected");
  await later();
  assert.deepEqual(standin.notes, []);
  standin.problem = null;
  await until("the note", () => standin.notes.length === 1);
});

test("a note whose answer was lost is found in the thread, and not sent again", async (t) => {
  const { standin, run, save, store, later } = await setup(t);
  store.removeProject("two");
  // The note arrives, and then its command fails.
  standin.afterNote = () => { throw new Error("timed out"); };
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  await until("the note", () => standin.notes.length === 1);
  standin.threads.get("thread-one")!.says("Nothing for you.").end();
  standin.push("one");
  await later();
  await later();
  assert.equal(standin.notes.length, 1);
  assert.equal(store.pages.all("SELECT * FROM notes").length, 0);
});

test("the same after the app itself was stopped while sending", async (t) => {
  const { standin, run, save, store, pages, later } = await setup(t);
  store.removeProject("two");
  const thread = standin.threads.get("thread-one")!;
  for (const [word, arrived] of [["more", true], ["even more", false]] as const) {
    save("ways", null, (body) => `${body}\n- ${word}\n`);
    const text = `${START}Ways of working, under “Doing the work”, now says:\n- ${word}${END}`;
    pages.run("INSERT INTO notes VALUES ('one', ?, ?, ?)", text, JSON.stringify({ ways: String(pages.current("ways")!.id) }), Date.now());
    if (arrived) { thread.now = Date.now(); thread.ask(text, { from: "note" }).says("Nothing for you.").end(); standin.push("one"); }
    const notes = run();
    await later();
    assert.deepEqual(standin.notes, arrived ? [] : [["thread-one", text]]);
    await notes.stop();
  }
});

test("while the note can't be sent, the save counts and it's tried again", async (t) => {
  const { standin, run, save, store, problems, later } = await setup(t);
  store.removeProject("two");
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("The t3 command wasn't found."); };
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  await until("a problem", () => problems.length > 0);
  assert.equal(problems[0], "one The t3 command wasn't found.");
  assert.deepEqual(standin.notes, []);
  off = false;
  await later();
  await until("the note", () => standin.notes.length === 1);
  assert.equal(problems.at(-1), "one fine");
});

test("who hasn't heard about a page is known once sending has failed, until they have", async (t) => {
  const { standin, run, save, store, problems, instructions, later } = await setup(t), seen: string[][] = [];
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("The t3 command wasn't found."); };
  const notes = run();
  store.board.on("change", () => seen.push(notes.unheard("ways", null)));
  save("ways", null, (body) => `${body}\n- more\n`);
  save("project", "two", (body) => body.replace("None yet.", "- Ask before deploying."));
  assert.deepEqual(notes.unheard("ways", null), [], "it's only waiting for a quiet moment");
  await later();
  await until("both problems", () => problems.length >= 2);
  await until("an open page is told", () => seen.at(-1)?.length === 2);
  assert.deepEqual([notes.unheard("ways", null), notes.unheard("checklists", null), notes.unheard("project", "one"), notes.unheard("project", "two")], [["one", "two"], [], [], ["two"]]);
  instructions.takeBack("project", "two", { version: store.pages.current("project", "two")!.id });
  assert.deepEqual(notes.unheard("project", "two"), [], "there's nothing to hear any more");
  store.removeProject("two");
  assert.deepEqual(notes.unheard("ways", null), ["one"]);
  off = false;
  await later();
  await until("the note", () => standin.notes.length === 1);
  await until("an open page is told", () => seen.at(-1)?.length === 0);
});

test("a coordinator that's busy, or got a note whose answer was lost, isn't one that hasn't heard", async (t) => {
  const { standin, run, save, store, problems, looks, later } = await setup(t), thread = standin.threads.get("thread-one")!;
  store.removeProject("two");
  thread.ask("Work");
  standin.push("one");
  const notes = run();
  save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  assert.deepEqual([notes.unheard("ways", null), problems], [[], []]);
  // No further look, so nothing finds the note before the check.
  standin.afterNote = () => { looks.held = true; throw new Error("timed out"); };
  thread.end();
  standin.push("one");
  await until("the problem", () => problems.length > 0);
  assert.deepEqual([standin.notes.length, notes.unheard("ways", null)], [1, []]);
  looks.held = false;
  thread.says("Nothing for you.").end();
  standin.push("one");
  await until("it's found", () => problems.at(-1) === "one fine");
  save("ways", null, (body) => `${body}\n- even more\n`);
  assert.deepEqual(notes.unheard("ways", null), [], "the old problem is over");
});

test("an old problem that is over, or one with a message, doesn't make a later change look unheard", async (t) => {
  const { standin, run, save, store, problems, instructions, messages, looked, later } = await setup(t), thread = standin.threads.get("thread-one")!, work = () => { thread.ask("Work"); standin.push("one"); };
  store.removeProject("two");
  let off = true;
  standin.before = (what) => { if (what === "note" && off) throw new Error("off"); };
  const notes = run();
  const version = save("ways", null, (body) => `${body}\n- more\n`);
  await later();
  await until("a problem", () => problems.length > 0);
  assert.deepEqual(notes.unheard("ways", null), ["one"]);
  instructions.takeBack("ways", null, { version });
  await looked();
  work();
  await looked();
  save("checklists", null, (body) => `${body}\n- other\n`);
  await later();
  assert.deepEqual([notes.unheard("ways", null), notes.unheard("checklists", null)], [[], []], "it's only busy");
  off = false;
  thread.end();
  standin.push("one");
  await until("the note", () => standin.notes.length === 1);
  rest(standin, "one");
  await looked();
  await until("it's told", () => problems.at(-1) === "one fine");
  off = true;
  const before = problems.length;
  messages.send("bare", "one", "hello");
  await until("the message fails", () => problems.length > before);
  save("ways", null, (body) => `${body}\n- again\n`);
  assert.deepEqual(notes.unheard("ways", null), []);
});

test("a coordinator that just got its files is told where they are", async (t) => {
  const { standin, run, store, later } = await setup(t);
  store.removeProject("two");
  store.pages.run("DELETE FROM told WHERE projectId = 'one'");
  run();
  await later();
  await until("the note", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^This app now keeps your instructions in your folder\. Read these files there now: AGENTS\.md, ways-of-working\.md, project\.md, status\.md\./);
});

test("an app update names the file to read again", async (t) => {
  const { standin, run, store, later } = await setup(t);
  store.removeProject("two");
  store.pages.run("UPDATE told SET mark = 'older' WHERE projectId = 'one' AND page = 'fixed'");
  run();
  await later();
  await until("the note", () => standin.notes.length === 1);
  assert.equal(standin.notes[0][1], `${START}Read this file in your folder again now: AGENTS.md.${END}`);
});

test("an app update with several new rules is one note, also for a coordinator that was archived meanwhile, once it's back", async (t) => {
  const { standin, run, store, later } = await setup(t);
  // The settling, the one question and the archiving came one after the other, and each was there for a while on some computer.
  store.pages.run("UPDATE told SET mark = 'older' WHERE page = 'fixed'");
  store.archive("one");
  run();
  await later();
  await until("the other one has it", () => standin.notes.length === 1);
  await later();
  store.bringBack("one");
  await later();
  await until("its own", () => standin.notes.length === 2);
  await later();
  await later();
  assert.deepEqual(standin.notes, ["two", "one"].map((id) => [`thread-${id}`, `${START}Read this file in your folder again now: AGENTS.md.${END}`]));
});

const said = (standin: Standin, id: string) => standin.notes.filter(([thread]) => thread === `thread-${id}`).map(([, text]) => /not from the user:\n\n([^]*?)\n\nThis is/.exec(text)?.[1] ?? text);
const rest = (standin: Standin, id: string) => { const thread = standin.threads.get(`thread-${id}`)!; if (thread.runs.at(-1)?.status === "running") { thread.says("Nothing for you.").end(); standin.push(id); } };

test("messages from other coordinators come one at a time, in order, each once the last turn is over", async (t) => {
  const { standin, run, messages, link, later } = await setup(t);
  run();
  for (const text of ["one", "two", "three"]) messages.send("one", "bare", text);
  await until("the first", () => standin.notes.length === 1);
  await later();
  assert.deepEqual(said(standin, "bare"), ["one"], "the second waits for its turn");
  for (const count of [2, 3]) { rest(standin, "bare"); await until(`${count}`, () => standin.notes.length === count); }
  rest(standin, "bare");
  await later();
  assert.deepEqual([said(standin, "bare"), standin.notes.length, messages.of("one").map(({ state }) => state)], [["one", "two", "three"], 3, ["arrived", "arrived", "arrived"]]);
  assert.deepEqual(link.chat("bare").items.filter((item) => item.who === "from").map((item) => [item.text, item.from, item.project]), ["one", "two", "three"].map((text) => [text, "one", "one"]));
});

test("a change to the instructions goes before a message, and they never go at once", async (t) => {
  const { standin, run, save, messages, store, later } = await setup(t);
  store.removeProject("two");
  save("ways", null, (body) => `${body}\n- more\n`);
  standin.threads.get("thread-one")!.ask("Work");
  standin.push("one");
  run();
  messages.send("bare", "one", "hello");
  await later();
  rest(standin, "one");
  await until("the change", () => standin.notes.length === 1);
  assert.match(standin.notes[0][1], /^Your instructions changed/);
  await later();
  assert.equal(standin.notes.length, 1);
  rest(standin, "one");
  await until("the message", () => standin.notes.length === 2);
  assert.deepEqual(said(standin, "one").at(-1), "hello");
});

test("a message whose answer was lost is found by its text, shown, and not sent again", async (t) => {
  const { standin, run, messages, link, later } = await setup(t);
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
  await later();
  assert.deepEqual([standin.notes.length, link.chat("bare").items.filter((item) => item.who === "from").length], [1, 1]);
  assert.equal(messages.of("bare")[0].messageId, thread.messages.at(-1).id);
});

test("the same words twice are two messages, also when both answers were lost", async (t) => {
  const { standin, run, messages, link, pass, later } = await setup(t);
  standin.afterNote = () => { throw new Error("timed out"); };
  // The second goes out so soon that only its ID can tell it from the first.
  run({ again: 1_000 });
  messages.send("one", "bare", "ok?");
  messages.send("one", "bare", "ok?");
  for (const count of [1, 2]) {
    await until(`${count}`, () => standin.notes.length === count && messages.of("one")[count - 1].state === "arrived");
    rest(standin, "bare");
    await pass(1_000);
  }
  await later();
  assert.equal(standin.notes.length, 2);
  assert.equal(new Set(messages.of("one").map(({ messageId }) => messageId)).size, 2);
  assert.equal(link.chat("bare").items.filter((item) => item.who === "from").length, 2);
});

test("the app stopped while sending: at the next start it looks first, also far back in the thread", async (t) => {
  const { standin, run, messages, store, anew, later } = await setup(t), thread = standin.threads.get("thread-bare")!;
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
    await later();
    await until("it arrived", () => messages.of("one").at(-1)!.state === "arrived");
    await notes.stop();
    rest(standin, "bare");
    assert.equal(standin.notes.length, arrived ? 0 : 1);
    assert.equal(link.chat("bare").items.findLast((item) => item.who === "from")?.text, `arrived: ${arrived}`);
  }
});

test("while T3 can't say what is further back, it isn't sent again, others go on, and it's asked only now and then", async (t) => {
  const { standin, run, messages, store, anew, problems, looked, pass } = await setup(t), thread = standin.threads.get("thread-bare")!;
  messages.send("one", "bare", "hello");
  messages.send("one", "two", "hello");
  const { text, about } = messages.next("bare")!;
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now() - AGAIN);
  thread.now = Date.now() - AGAIN;
  thread.ask(text, { from: "note" }).says("Nothing for you.").end();
  for (let i = 0; i < 40; i++) thread.ask(`${i}`).says("Fine.").end();
  thread.from = thread.items.length - 6;
  const link = await anew(), history = link.gate.history.bind(link.gate);
  let asked = 0;
  link.gate.history = async () => { asked++; throw new Error("no history"); };
  run({ link });
  for (const times of [1, 2, 3]) {
    await looked();
    await pass(AGAIN - 1);
    assert.equal(asked, times);
    await pass(1);
  }
  assert.deepEqual(standin.notes.map(([thread]) => thread), ["thread-two"]);
  assert.equal(asked, 4);
  assert.equal(problems.filter((one) => one === "bare no history").length, asked);
  link.gate.history = history;
  await pass(AGAIN);
  await until("it's found", () => messages.of("bare")[0].state === "arrived");
  assert.equal(standin.notes.length, 1);
});

test("the same note from long ago isn't taken for the one on its way", async (t) => {
  const { standin, run, store, messages, later } = await setup(t), thread = standin.threads.get("thread-bare")!;
  messages.send("one", "bare", "ok?");
  const { text, about } = messages.next("bare")!;
  thread.now = Date.now() - 600_000;
  thread.ask(text, { from: "note" }).says("Nothing for you.").end();
  standin.push("bare");
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now());
  run();
  await later();
  await until("it's sent", () => standin.notes.length === 1);
});

test("a message the user has waiting goes first", async (t) => {
  const { standin, run, messages, later } = await setup(t), thread = standin.threads.get("thread-bare")!;
  thread.ask("Work").end("interrupted").queue("Then this", { held: true });
  standin.push("bare");
  messages.send("one", "bare", "hello");
  run();
  await later();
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
  const { standin, run, messages, store, pass, later } = await setup(t);
  messages.send("one", "bare", "hello");
  const { text, about } = messages.next("bare")!;
  store.pages.run("INSERT INTO notes VALUES ('bare', ?, ?, ?)", text, JSON.stringify({ kind: "message", ...about }), Date.now());
  run();
  await pass(AGAIN / 2);
  assert.equal(standin.notes.length, 0);
  // The command of the app that was killed ends only now.
  const thread = standin.threads.get("thread-bare")!;
  thread.now = Date.now();
  thread.ask(text, { from: "note" });
  standin.push("bare");
  await until("it arrived", () => messages.of("one")[0].state === "arrived");
  rest(standin, "bare");
  await later();
  assert.equal(standin.notes.length, 0);
});

test("a message waits for T3 and for an open request, and isn't brought to a project that's still being made", async (t) => {
  const { standin, run, messages, store, pages, link, later } = await setup(t), thread = standin.threads.get("thread-bare")!;
  pages.run("INSERT INTO setups VALUES ('bare', 'bare', 'x', '/x', '/y', 'm', 'high', 0, NULL, NULL, 't', 'coordinator', 0, NULL, 1)");
  messages.send("one", "bare", "hello");
  run();
  await later();
  assert.equal(standin.notes.length, 0, "its hello comes first");
  pages.write(() => pages.run("DELETE FROM setups"));
  standin.problem = new Error("off");
  standin.drop();
  thread.ask("Go").wonders("Which one?", [{ label: "A" }, { label: "B" }]).end();
  standin.push("bare");
  await later();
  standin.problem = null;
  await until("connected again", () => link.ready("bare", null));
  await later();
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
  await pause(120); // it looks 50 ms after a change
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
  const { standin, run, messages, store, later } = await setup(t);
  standin.threads.get("thread-bare")!.ask("Work");
  standin.push("bare");
  run();
  messages.send("one", "bare", "hello");
  await later();
  store.removeProject("one");
  rest(standin, "bare");
  await later();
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

test("a coordinator whose note can't be made sense of holds no other up", async (t) => {
  const { standin, run, save, pass, later, pages } = await setup(t);
  pages.run("INSERT INTO notes VALUES (?, ?, ?, ?)", "one", "x", "{rubbish", Date.now());
  run();
  save("checklists", null, (body) => `${body}\n## Extra\n- one\n`);
  await pass(WAIT);
  assert.deepEqual(standin.notes.map(([thread]) => thread), ["thread-two"]);
  await later();
  assert.deepEqual(standin.notes.map(([thread]) => thread), ["thread-two", "thread-one"], "what makes no sense is given up in the end");
});

test("an archived coordinator gets no note, so no turn starts, and it hears once what it missed when it's back", async (t) => {
  const { store, standin, messages, run, save, later } = await setup(t);
  store.archive("one");
  run();
  save("ways", null, (body) => `${body}\n- more\n`);
  store.pages.run("INSERT INTO messages (fromId, fromName, toId, toName, text, state, askedAt) VALUES ('two', 'two', 'one', 'one', 'hi', 'waiting', ?)", Date.now());
  await later();
  await until("the other one has it", () => standin.notes.length === 1);
  await later();
  assert.deepEqual([standin.notes.map(([thread]) => thread), standin.taken.some((command) => command.threadId === "thread-one"), messages.of("one")[0].state], [["thread-two"], false, "waiting"]);
  store.bringBack("one");
  await later();
  await until("what changed", () => standin.notes.some(([thread]) => thread === "thread-one"));
});

test("a note that was on its way when its project was archived isn't sent again, and it's known to have arrived when it's back", async (t) => {
  const { store, pages, standin, run, save, later } = await setup(t);
  standin.afterNote = () => { store.archive("one"); throw new Error("timed out"); };
  run();
  save("project", "one", (body) => `${body}\n- more\n`);
  await later();
  await until("it was sent", () => standin.notes.length === 1);
  await later();
  assert.deepEqual([standin.notes.length, pages.all("SELECT * FROM notes").length], [1, 1]);
  store.bringBack("one");
  await later();
  await later();
  assert.deepEqual([standin.notes.length, pages.all("SELECT * FROM notes").length], [1, 0]);
});
