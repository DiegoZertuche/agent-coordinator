import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/coord.ts";
import { Messages } from "../src/messages.ts";
import { projectBody } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

const NOW = new Date(2026, 11, 24, 10, 32).getTime();
/** Juniper's and Postcard's coordinators have folders of their own. Fern's sits in the project's. */
function setup(t: TestContext) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir), messages = new Messages(store);
  t.after(() => store.close());
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const at = (name: string) => { const path = join(base, name); mkdirSync(path, { recursive: true }); return path; };
  for (const [id, purpose] of [["juniper", "A shop for small gardens."], ["postcard", "Send a photo as\na real postcard.\n\nMore about it."], ["fern", ""]]) {
    const name = id[0].toUpperCase() + id.slice(1);
    store.addProject({ id, name, t3ProjectId: `p-${id}`, threadId: `thread-${id}`, threadProjectId: "h" });
    store.setFolders(id, { folder: at(id), home: at(id === "fern" ? id : `${id}-home`) });
    if (purpose) store.pages.addVersion({ page: "project", projectId: id, name, body: projectBody(purpose), by: "start", suggestedBy: null, label: "l" });
  }
  const call = async (args: string[], { cwd = "juniper-home", thread = "thread-juniper" as string | null, stdin = "" } = {}) => {
    const out: string[] = [];
    const code = await run(args, { cwd: at(cwd), dir, thread: thread ?? undefined, name: "coord", stdin: async () => stdin, print: (text) => out.push(text), fail: (text) => out.push(text) });
    return { code, text: out.join("\n") };
  };
  const ok = async (args: string[], more = {}) => { const { code, text } = await call(args, more); assert.equal(code, 0, text); return text; };
  const no = async (args: string[], more = {}) => { const { code, text } = await call(args, more); assert.equal(code, 1, text); return text; };
  const sent = () => store.pages.all("SELECT fromId, toId, text FROM messages ORDER BY id").map((one: any) => `${one.fromId} > ${one.toId}: ${one.text}`);
  const bring = (id: string) => messages.arrived(id, messages.next(id)!.about, `m-${Math.random()}`);
  return { base, store, messages, at, ok, no, sent, bring };
}
const POSTCARD = { cwd: "postcard-home", thread: "thread-postcard" };

test("tell sends as the project whose coordinator runs it, and says what happens next", async (t) => {
  const { ok, sent } = setup(t);
  assert.equal(await ok(["tell", "Postcard", "Which day does the January issue go out?"]), `Sent to Postcard. Its coordinator gets it as soon as it's free, or once the app runs again. coord shows whether it has arrived.
If you asked something, the answer comes later as a message of its own. Don't wait for it: end your turn, and say who you asked.`);
  await ok(["tell", "juniper", "-"], { ...POSTCARD, stdin: "On Friday.\n\nIt's \"$8\"." });
  await ok(["tell", "Fern", "hi"], { cwd: "elsewhere" });
  await ok(["tell", "Juniper", "hi"], { cwd: "fern", thread: "thread-fern" });
  assert.deepEqual(sent(), ["juniper > postcard: Which day does the January issue go out?", "postcard > juniper: On Friday.\n\nIt's \"$8\".", "juniper > fern: hi", "fern > juniper: hi"]);
});

test("outside T3 only a coordinator's own folder speaks for it", async (t) => {
  const { ok, no, sent } = setup(t);
  await ok(["tell", "Postcard", "hi"], { thread: null });
  assert.deepEqual(sent(), ["juniper > postcard: hi"]);
  for (const cwd of ["juniper", "juniper/src", "fern", "elsewhere"]) assert.match(await no(["tell", "Postcard", "hi"], { thread: null, cwd }), /^Only a coordinator can write to another one, from its own thread or its own folder\./, cwd);
  assert.equal(sent().length, 1);
});

test("a worker, a project that isn't on the list and a wrong folder can't send, and nobody can speak as another", async (t) => {
  const { no, sent, store } = setup(t);
  for (const cwd of ["juniper", "juniper-home", "fern", "elsewhere"]) for (const thread of ["thread-worker", ""]) assert.match(await no(["tell", "Postcard", "hi"], { cwd, thread }), /^Only a coordinator can write to another one[^]*If you work for one, tell it what you need/, `${cwd} ${thread}`);
  assert.match(await no(["tell", "Fern", "hi"], { cwd: "postcard-home" }), /^You're in the folder of Postcard, and this thread is the coordinator of Juniper\. Run it in your own folder\./);
  for (const args of [["tell", "Fern", "hi", "--project", "Postcard"], ["--project", "Postcard", "tell", "Fern", "hi"], ["--project=Postcard", "tell", "Fern", "hi"], ["tell", "--project=Postcard", "Fern", "hi"]]) assert.match(await no(args), /^coord tell has no --project\./);
  assert.equal(await no(["tell", "Lantern", "hi"]), "There's no project called Lantern on the list. You can reach: Postcard, Fern.");
  assert.match(await no(["tell", "Juniper", "hi"]), /^That's your own project\./);
  store.removeProject("Juniper");
  assert.match(await no(["tell", "Fern", "hi"]), /^Only a coordinator/);
  store.removeProject("Fern");
  assert.equal(await no(["tell", "Juniper", "hi"], POSTCARD), "There's no other project on the list.");
  assert.deepEqual(sent(), []);
});

test("mistakes say how it's done, and too much is refused whole", async (t) => {
  const { no, ok, sent } = setup(t);
  assert.match(await no(["tell"]), /^coord tell needs a project's name\.\nLike this: coord tell <project> "<message>"/);
  assert.match(await no(["tell", "Postcard"]), /^coord tell needs a message\./);
  assert.match(await no(["tell", "Postcard", "one", "two"]), /^That's one text too many: two/);
  assert.match(await no(["tell", "Postcard", " \n "]), /message/);
  assert.match(await no(["tell", "Postcard", "x".repeat(2001)]), /2000|2,000/);
  assert.deepEqual(sent(), []);
  await ok(["tell", "Postcard", "x".repeat(2000)]);
  assert.match(await ok(["help", "tell"]), /For example: coord tell Postcard /);
});

test("after six messages between two, both have to ask the user first", async (t) => {
  const { no, ok, messages } = setup(t);
  for (let i = 0; i < 3; i++) { await ok(["tell", "Postcard", `${i}`]); await ok(["tell", "Juniper", `${i}`], POSTCARD); }
  assert.match(await no(["tell", "Postcard", "again"]), /^Six messages have gone between Juniper and Postcard[^]*Ask the user/);
  assert.match(await no(["tell", "Juniper", "again"], POSTCARD), /Ask the user/);
  await ok(["tell", "Fern", "hi"]);
  messages.wrote("postcard", NOW + 1);
  await ok(["tell", "Postcard", "again"]);
});

test("a project that was renamed can be answered under the name it wrote with", async (t) => {
  const { ok, no, store, sent } = setup(t);
  await ok(["tell", "Postcard", "hi"]);
  store.pages.write(() => store.pages.run("UPDATE projects SET name = 'Garden' WHERE id = 'juniper'"));
  assert.match(await ok(["tell", "juniper", "hello"], POSTCARD), /^Sent to Garden\./);
  await ok(["tell", "Garden", "hello"], POSTCARD);
  assert.deepEqual(sent().slice(1), ["postcard > juniper: hello", "postcard > juniper: hello"]);
  // Another project has the old name now. The answer must not go there.
  store.addProject({ id: "new", name: "Juniper", t3ProjectId: "p-new", threadId: "thread-new", threadProjectId: "h" });
  assert.equal(await no(["tell", "Juniper", "hello"], POSTCARD), "The Juniper that wrote to you is called Garden now, and another project is called Juniper. To answer, write to Garden. If you mean the other one, ask the user to tell it.");
  assert.equal(sent().length, 3);
  await ok(["tell", "Juniper", "hello"], { cwd: "fern", thread: "thread-fern" });
  assert.equal(sent().at(-1), "fern > new: hello");
});

test("coord alone shows whom it can reach and whether its messages have arrived", async (t) => {
  const { ok, bring, store } = setup(t);
  assert.equal(await ok([]), `Juniper: what the user sees on their page. Keep it true.

Nothing here yet. Add the first task: coord add "<title>" --now "<what's happening>"

OTHER PROJECTS
Postcard: Send a photo as a real postcard.
Fern
Ask or tell one of them something: coord tell Postcard "<message>"

Next: coord help`);
  await ok(["add", "One"]);
  await ok(["tell", "Postcard", "Which day?"]);
  await ok(["tell", "Fern", `First line\n${"long ".repeat(100)}`]);
  await ok(["tell", "Juniper", "On Friday."], POSTCARD);
  bring("postcard");
  assert.match(await ok([]), /\n\nMESSAGES\nTo Postcard, 2026-12-24 10:32, arrived: Which day\?\nTo Fern, 2026-12-24 10:32, not there yet: First line\n      long long [^\n]*…\n\nOTHER PROJECTS\n/);
  assert.doesNotMatch(await ok([]), /On Friday/);
  bring("juniper");
  store.removeProject("Fern");
  const said = await ok([]);
  assert.match(said, /not delivered, because one of you was taken off the list: First line/);
  assert.match(said, /\nFrom Postcard, 2026-12-24 10:32: On Friday\.\n/);
  assert.ok((await ok(["--all"])).includes("long ".repeat(99)));
  for (let i = 0; i < 4; i++) { store.pages.write(() => store.pages.run("INSERT INTO wrote VALUES ('juniper', ?1) ON CONFLICT DO UPDATE SET at = ?1", NOW + 1)); await ok(["tell", "Postcard", `more ${i}`]); }
  assert.match(await ok([]), /Not shown: 2 older messages\. See everything: coord --all/);
});

test("a worker sees neither, and neither does someone who looks at a project from outside", async (t) => {
  const { ok } = setup(t);
  await ok(["add", "One"]);
  await ok(["tell", "Postcard", "Which day?"]);
  for (const [args, more] of [[[], { cwd: "juniper", thread: "thread-worker" }], [[], { cwd: "juniper", thread: null }], [["--project", "Juniper"], POSTCARD]] as const) assert.doesNotMatch(await ok([...args], more), /MESSAGES|OTHER PROJECTS|Which day/);
});

test("an archived project can't be reached and reaches nobody, isn't offered to others, and coord has no way to change that", async (t) => {
  const { ok, no, sent, store, bring } = setup(t);
  await ok(["tell", "Juniper", "hi"], POSTCARD);
  bring("juniper");
  store.archive("postcard");
  assert.equal(await no(["tell", "Postcard", "hi"]), "The user has archived Postcard, so its coordinator gets no messages until they bring it back.");
  assert.equal(await no(["tell", "Fern", "hi"], POSTCARD), "The user has archived Postcard, so its messages reach nobody until they bring it back.");
  assert.equal(await no(["tell", "Lantern", "hi"]), "There's no project called Lantern on the list. You can reach: Fern.");
  const text = await ok([]);
  assert.match(text, /OTHER PROJECTS\n\s*Fern\n/);
  assert.equal(sent().length, 1);
  // Its own page stays in order.
  await ok(["add", "Print the cards"], POSTCARD);
  assert.equal(store.board.tasks("postcard").length, 1);
  for (const command of ["archive", "bring-back", "back"]) assert.match(await no([command], POSTCARD), /^There's no command called/);
  assert.equal(store.isArchived("postcard"), true);
});

test("in an archived project coord says in one line that the user sees it once it's back, and only there", async (t) => {
  const { store, ok } = setup(t), says = "The user has archived this project, so they see this once it's back.", lines = async (args: string[]) => (await ok(args, POSTCARD)).split("\n");
  assert.ok(!(await lines([])).includes(says));
  store.archive("postcard");
  assert.equal((await lines([]))[1], says, "with nothing on the list yet");
  await ok(["add", "Emails", "--working"], POSTCARD);
  assert.deepEqual((await lines([])).slice(0, 3), ["Postcard: what the user sees on their page. Keep it true.", says, ""]);
  const asked = await lines(["ask", "t1", "When?", "--why", "Because.", "--answer", "Now", "--answer", "Later"]);
  assert.equal(asked[0], `Asked as q1. ${says}`);
  assert.equal(asked[1], "End your reply with exactly this line, so it's in T3 too:", "the rest is as always");
  assert.ok(!(await ok(["--all"])).includes(says));
  store.bringBack("postcard");
  assert.doesNotMatch((await lines([])).join("\n"), /archived/);
});

test("when everything comes at once, coord says what's wrong with this question first, then what else is open, then the reminder, and in an archived project nothing about an answer now", async (t) => {
  const { store, ok } = setup(t), says = "The user has archived this project, so they see this once it's back.", { board } = store, base = store.folders("postcard").home!;
  for (const title of ["Emails", "Logo", "Phones"]) board.addTask("postcard", { title, state: "working" });
  for (const [task, text] of [[1, "When?"], [2, "Blue?"]] as const) board.ask("postcard", task, { text, why: "w", answers: ["Yes", "No"] });
  board.link("postcard", 3, "worker", "Try them.");
  const picture = join(base, "..", "outside.png");
  writeFileSync(picture, "x");
  store.archive("postcard");
  const parts = async (args: string[]) => (await ok(args, POSTCARD)).split("\n\n");
  const asked = await parts(["ask", "t3", "Old ones?", "--why", "w", "--answer", "Yes", "--answer", "No", "--picture", picture]);
  assert.equal(asked[0].split("\n")[0], `Asked as q3. ${says}`);
  assert.match(asked[3], /^The page can only show pictures inside /);
  assert.deepEqual(asked.slice(4), ["Ask one thing at a time. Still open, but no longer in the chat: q1, q2 (left just now).", "If you've checked the work of its thread, say so, and T3 stops listing it: coord checked worker"]);
  const again = await parts(["ask", "q1"]);
  assert.deepEqual([again[0].split("\n")[0], again.at(-1)], [`q1 is back in the chat, as it was asked. ${says}`, "Still open, but no longer in the chat: q2, q3 (left just now)."]);
  assert.match(await ok([], POSTCARD), /\nStill open, but no longer in the chat: q2, q3\.\n/);
  store.bringBack("postcard");
  assert.match(await ok([], POSTCARD), /\nStill open, but no longer in the chat: q2, q3\. Only if you need an answer now: coord ask q2\n/);
  assert.equal((await parts(["ask", "q2"]))[0].split("\n")[0], "q2 is back in the chat, as it was asked.");
});

test("the one that wrote to you is archived, and another project has its name now", async (t) => {
  const { ok, no, store, bring } = setup(t);
  await ok(["tell", "Juniper", "hi"], POSTCARD);
  bring("juniper");
  store.addProject({ ...store.projects().find(({ id }) => id === "postcard")!, name: "Cards" });
  store.addProject({ ...store.projects().find(({ id }) => id === "fern")!, name: "Postcard" });
  store.archive("postcard");
  assert.match(await no(["tell", "Postcard", "hi"]), /is called Cards now/);
});
