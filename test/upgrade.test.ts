// Data made by the code of stages 1 to 3 has to open in this version by itself. Those stages came before the app was public.
// What this needs of their code is in test/earlier/.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { Messages } from "../src/messages.ts";
import { Device } from "../src/device.ts";
import { STARTING } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { FakeT3 } from "./fake-signin.ts";
import { temp } from "./temp.ts";

const STAGE_1 = "stage-1", STAGE_2 = "stage-2", STAGE_3 = "stage-3";
const codeOf = (stage: string) => join(import.meta.dirname, "earlier", stage, "src");
const projects = [
  { id: "one", name: "One", t3ProjectId: "p-1", threadId: "t-1", threadProjectId: "p-home" },
  { id: "two", name: "Two", t3ProjectId: "p-2", threadId: "mcp:launch:2", threadProjectId: "p-2" },
];

/** A data folder made by an earlier stage's own code: two projects, a signed-in browser and the key for T3. */
async function old(stage = STAGE_1) {
  const dir = join(temp(), "data"), code = codeOf(stage);
  const first = await import(join(code, "store.ts")), device = await import(join(code, "device.ts"));
  const store = new first.Store(dir);
  for (const project of projects) store.addProject(project);
  store.addSignIn("browser", Date.now() + 60_000);
  if (stage === STAGE_2) {
    store.setFolders("one", { folder: "/one", home: "/one-home" });
    const { board } = store, task = board.addTask("one", { title: "Emails", now: "Going.", steps: ["a", "b"], stepsDone: 1 });
    board.link("one", task.id, "worker", "Write it.");
    const question = board.ask("one", task.id, { text: "When?", why: "w", answers: ["A", "B"] });
    board.decide("one", "Only A.", 5);
    board.hold({ id: "tap", projectId: "one", target: `q${question.id}`, what: { text: "Emails: A" }, label: "A", due: 9 });
  }
  store.close();
  const t3 = new FakeT3();
  await new Promise<void>((resolve) => t3.server.listen(0, "127.0.0.1", resolve));
  const url = (t3.url = `http://127.0.0.1:${(t3.server.address() as { port: number }).port}`);
  await device.Device.pair("SECRET-CODE", url, dir).finally(() => { t3.server.closeAllConnections(); t3.server.close(); });
  return { dir, url, Old: first.Store as typeof Store, key: readFileSync(join(dir, "t3-device.json")) };
}

test("projects, browser sign-ins and the key for T3 stay as they were", async () => {
  const { dir, url, Old, key } = await old();
  const store = new Store(dir);
  assert.deepEqual(store.projects(), projects);
  assert.equal(store.isSignedIn("browser"), true);
  assert.deepEqual(readFileSync(join(dir, "t3-device.json")), key);
  assert.notEqual(Device.load(url, dir), null);
  assert.equal(store.board.addTask("two", { title: "Works" }).id, 1);
  assert.throws(() => store.board.link("two", 1, "mcp:launch:2", "x"), /own thread/, "the old projects are known to the new tables");
  store.close();

  const before = new Old(dir);
  before.addProject({ id: "three", name: "Three", t3ProjectId: "p-3", threadId: "t-3", threadProjectId: "p-3" });
  before.close();
  const again = new Store(dir);
  assert.equal(again.board.addTask("three", { title: "Also works" }).id, 2);
  assert.equal(again.idFor("t-3"), "three", "stage 1's code can still use the file, and nothing is lost");
  again.close();
});

test("two programs that open old data at the same moment both work", async () => {
  const { dir } = await old();
  const url = new URL("../src/store.ts", import.meta.url).href;
  const open = () => spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e",
    `import { Store } from ${JSON.stringify(url)}; const s = new Store(${JSON.stringify(dir)}); s.board.addTask("one", { title: "x" }); s.close();`], { stdio: "inherit" });
  const ends = await Promise.all([open(), open(), open(), open()].map((child) => once(child, "exit")));
  assert.deepEqual(ends.map(([code]) => code), [0, 0, 0, 0]);
  const store = new Store(dir);
  assert.equal(store.board.tasks("one").length, 4);
  store.close();
});

test("data of a newer version is left alone", async () => {
  const { dir } = await old();
  const db = new DatabaseSync(join(dir, "coordinator.db"));
  db.exec("PRAGMA user_version = 3");
  db.close();
  assert.throws(() => new Store(dir), /newer version of this app/);
});

const boardOf = ({ board }: Store) => ({
  tasks: board.tasks("one"), links: board.links("one"), questions: board.questions("one"), decisions: board.decisions("one"), answers: board.answers("one"),
});
test("stage 2's tasks, threads, questions, decisions and answers stay as they were, and its code can go on using the file", async () => {
  const { dir, Old } = await old(STAGE_2), before = new Old(dir), was = { projects: before.projects(), ...boardOf(before), folders: before.folders("one") };
  assert.equal(was.answers.length, 1);
  before.close();
  const store = new Store(dir);
  assert.deepEqual({ projects: store.projects(), ...boardOf(store), folders: store.folders("one") }, was);
  assert.equal(store.isSignedIn("browser"), true);
  store.close();

  const older = new Old(dir);
  assert.deepEqual(boardOf(older), was && { tasks: was.tasks, links: was.links, questions: was.questions, decisions: was.decisions, answers: was.answers });
  assert.equal(older.board.addTask("two", { title: "By stage 2" }).id, 2);
  assert.equal(older.removeProject("One"), true);
  older.close();
  const again = new Store(dir);
  assert.deepEqual([again.board.tasks("two").length, again.projects().length], [1, 1]);
  again.close();
});

for (const stage of [STAGE_1, STAGE_2]) test(`data of ${stage} gets the starting texts once, also with several programs at the same moment`, async () => {
  const { dir } = await old(stage), url = new URL("../src/store.ts", import.meta.url).href;
  const open = () => spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e",
    `import { Store } from ${JSON.stringify(url)}; new Store(${JSON.stringify(dir)}).close();`], { stdio: "inherit" });
  await Promise.all([open(), open(), open(), open()].map((child) => once(child, "exit")));
  const store = new Store(dir);
  for (const page of ["ways", "checklists"] as const) assert.deepEqual(store.pages.versions(page).map(({ by, label, body }) => [by, label, body]), [["start", "The text it started with", STARTING[page]]]);
  assert.deepEqual(store.pages.homes(), []);
  store.close();
});

test("stage 3's texts, files and a note on its way stay as they were, and its code can go on using the file", async () => {
  const dir = join(temp(), "data");
  const { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store }, before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.pages.setHome({ projectId: "one", folder: "/one-home", folderId: "1:1", kept: null });
  before.pages.addVersion({ page: "project", projectId: "one", name: "One", body: "mine", by: "user", suggestedBy: null, label: "Changed it" });
  before.pages.run("INSERT INTO notes VALUES ('one', 'Your instructions changed.', '{\"ways\":\"1\"}', 5)");
  const all = (store: Store) => JSON.stringify(["versions", "homes", "notes", "told", "suggestions"].map((table) => store.pages.all(`SELECT * FROM ${table} ORDER BY 1`))), was = all(before);
  before.close();

  const store = new Store(dir), messages = new Messages(store);
  assert.equal(all(store), was);
  messages.send("one", "two", "hi");
  messages.arrived("two", messages.next("two")!.about, "m-1");
  messages.send("two", "one", "hello");
  store.close();

  const older = new Old(dir);
  assert.equal(all(older), was);
  assert.equal(older.removeProject("Two"), true);
  older.close();
  const again = new Store(dir);
  assert.deepEqual(new Messages(again).of("one").map((one) => one.state), ["arrived", "waiting"], "stage 3's code knows nothing of them");
  assert.equal(new Messages(again).next("one"), null, "but nothing arrives from a project that's gone");
  again.close();
});

test("stage 3's code and this one use the same file: sign-ins, versions and projects", async () => {
  const dir = join(temp(), "data");
  const { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store };
  const before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.addSignIn("browser", Date.now() + 60_000);
  const versions = before.pages.versions("ways");
  before.close();

  const store = new Store(dir);
  assert.deepEqual([store.projects(), store.pages.versions("ways")], [projects, versions]);
  const device = store.devices.use("browser", "mac", "", Date.now())!;
  store.devices.add("phone", "phone", "", Date.now());
  store.close();

  const older = new Old(dir);
  assert.equal(older.isSignedIn("browser", Date.now() + 20 * 24 * 3600_000), true, "renewed for older code too");
  older.addSignIn("second", Date.now() + 60_000);
  assert.equal(older.removeProject("One"), true);
  older.close();
  const again = new Store(dir);
  again.devices.out(device.id);
  assert.equal(again.isSignedIn("browser"), false);
  assert.ok(again.devices.use("second", "mac", "", Date.now()));
  again.close();
});

test("a task that an earlier version saw done settles nothing until it's done again, and that version can go on using the file", async () => {
  const dir = join(temp(), "data"), { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store }, before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.board.addTask("one", { title: "Emails" });
  before.board.link("one", 1, "worker", "Write it.");
  before.board.changeTask("one", 1, { state: "done" });
  before.close();

  const store = new Store(dir), { board } = store;
  assert.deepEqual(board.due(), []);
  for (const state of ["working", "done"] as const) board.changeTask("one", 1, { state });
  const [due] = board.due();
  assert.equal(due.threadId, "worker");
  board.dealt(due);
  store.close();

  const older = new Old(dir);
  for (const state of ["working", "done"] as const) older.board.changeTask("one", 1, { state });
  older.close();
  const again = new Store(dir);
  assert.deepEqual(again.board.due(), []);
  again.close();
});

test("nothing counts as checked in older data, and what was checked since stays while an earlier version uses the file", async () => {
  const dir = join(temp(), "data"), { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store }, before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.board.addTask("one", { title: "Emails", state: "working" });
  for (const thread of ["worker", "reviewer"]) before.board.link("one", 1, thread, "Write it.");
  before.close();

  const store = new Store(dir);
  assert.deepEqual([store.board.due(), store.board.checks("one").size], [[], 0]);
  store.board.check("one", "worker");
  const due = store.board.due();
  assert.deepEqual(due.map(({ threadId }) => threadId), ["worker"]);
  store.close();

  const older = new Old(dir);
  older.board.changeTask("one", 1, { now: "Going." });
  older.board.remove("one", { thread: "reviewer" });
  older.close();
  const again = new Store(dir);
  assert.deepEqual(again.board.due(), due);
  again.board.dealt(due[0]);
  assert.deepEqual(again.board.due(), []);
  again.close();
});

test("stage 3's code can go on using a file with teams in it, and they stay on the list", async () => {
  const dir = join(temp(), "data"), { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store }, before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.close();

  const store = new Store(dir);
  assert.deepEqual([store.projects(), store.teams()], [projects, []]);
  const team = store.addTeam({ name: "Trail Map", repo: "/trail", place: "trail-00000000" });
  store.close();

  const older = new Old(dir);
  assert.deepEqual(older.projects(), projects);
  assert.equal(older.removeProject("Two"), true);
  older.close();
  const again = new Store(dir);
  assert.deepEqual([again.projects().length, again.teams()], [1, [team]]);
  again.close();
});

test("an earlier version opens data with archived projects and shows them as before, and this one still knows them after that", async () => {
  const dir = join(temp(), "data"), { Store: Old } = await import(join(codeOf(STAGE_3), "store.ts")) as { Store: typeof Store };
  const before = new Old(dir);
  for (const project of projects) before.addProject(project);
  before.close();
  const store = new Store(dir);
  assert.deepEqual([[...store.archived()], store.projects()], [[], projects], "nothing is archived in data from before this");
  for (const { id } of projects) store.archive(id);
  store.close();

  const older = new Old(dir);
  assert.deepEqual(older.projects(), projects);
  assert.equal(older.removeProject("One"), true);
  older.close();
  const again = new Store(dir);
  assert.deepEqual([...again.archived()], ["two"]);
  again.addProject({ ...projects[0], id: "another" });
  assert.deepEqual([again.idFor("t-1"), [...again.archived()]], ["one", ["two"]], "one that was taken off there comes back as any other");
  again.addProject({ ...projects[1], name: "Second" });
  assert.deepEqual([...again.archived()], ["two"], "a new name brings nothing back");
  again.close();
});

/** What each of four changes added. They were built side by side, so any of these may be missing in someone's data. */
const ADDED = { checked: ["checked"], chat: ["passed", "shownAgain", "lastWrote", "lastSent", "sendings"], archived: ["archived"], written: ["written"] };
for (const has of [null, "checked", "chat", "archived", "written"] as const) test(`data ${has === null ? "from before checks, one question in the chat, archiving and writing to threads" : `that only knows "${has}"`} opens with all four, and what it knew stays`, async () => {
  const dir = join(temp(), "data"), before = new Store(dir), { board } = before;
  for (const project of projects) before.addProject(project);
  for (const title of ["Emails", "Logo"]) board.addTask("one", { title, state: "working" });
  board.link("one", 1, "worker", "Write it.");
  for (const task of [1, 2]) board.ask("one", task, { text: `Question ${task}?`, why: "w", answers: ["Yes", "No"] }), await new Promise((resolve) => setTimeout(resolve, 3));
  if (has === "checked") board.check("one", "worker");
  if (has === "chat") board.bringBack("one", 1), board.wrote("one", Date.now() + 5);
  if (has === "archived") before.archive("one");
  const linkId = board.links("one")[0].id, wrote = (store: Store, id: string) => { store.written.begin({ id, projectId: "one", linkId, text: `Words ${id}` }); store.written.arrived(id); };
  if (has === "written") wrote(before, "a");
  const was = boardOf(before);
  before.close();
  const db = new DatabaseSync(join(dir, "coordinator.db"));
  for (const [name, tables] of Object.entries(ADDED)) if (name !== has) for (const table of tables) db.exec(`DROP TABLE ${table}`);
  db.close();

  const store = new Store(dir);
  assert.deepEqual(boardOf(store), was);
  assert.deepEqual({ checked: store.board.checks("one").size, away: [...store.board.away("one")], archived: [...store.archived()], written: store.written.news("one").map(({ text }) => text) },
    { checked: has === "checked" ? 1 : 0, away: has === "chat" ? [1, 2] : [1], archived: has === "archived" ? ["one"] : [], written: has === "written" ? ["Words a"] : [] });
  wrote(store, "b");
  store.board.check("one", "worker"), store.board.bringBack("one", 2), store.archive("two");
  store.close();
  const again = new Store(dir);
  assert.deepEqual([again.board.checks("one").size, again.board.away("one").has(2), again.isArchived("two"), again.written.of("one").length], [1, false, true, has === "written" ? 2 : 1]);
  again.close();
});
