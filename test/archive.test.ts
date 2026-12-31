// What an archived project keeps, what it leaves, and that only the user puts it away.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { config as readConfig } from "../src/config.ts";
import { add, remove } from "../src/main.ts";
import { parts } from "../src/parts.ts";
import { projectBody } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { MADE } from "./made-teams.ts";
import { StandTeams } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until } from "./until.ts";

const project = (id: string, name = id) => ({ id, name, t3ProjectId: `p-${id}`, threadId: `thread-${id}`, threadProjectId: "h" });
function data(t: TestContext) {
  const dir = join(temp(t), "data");
  let store = new Store(dir);
  t.after(() => store.close());
  return { dir, get store() { return store; }, restart() { store.close(); store = new Store(dir); } };
}

test("an archived project keeps its place, its face and everything else, also after a restart", (t) => {
  const app = data(t);
  for (const id of ["one", "two", "three"]) app.store.addProject(project(id));
  const team = app.store.addTeam({ name: "Trail Map", repo: "/trail", place: "trail-01234567" });
  app.store.board.addTask("two", { title: "Emails" });
  const was = [app.store.projects(), app.store.teams()];
  app.store.archive("two");
  app.store.archive(team.id);
  app.restart();
  assert.deepEqual([...app.store.archived()].sort(), ["two", team.id].sort());
  assert.deepEqual([app.store.isArchived("two"), app.store.isArchived(team.id), app.store.isArchived("one")], [true, true, false]);
  assert.deepEqual([app.store.projects(), app.store.teams()], was);
  app.store.bringBack("two");
  app.store.bringBack(team.id);
  app.restart();
  assert.deepEqual([[...app.store.archived()], app.store.projects(), app.store.teams(), app.store.board.tasks("two").length], [[], ...was, 1]);
});

test("only what's on the list can be archived, once, and an open page hears of it", (t) => {
  const { store } = data(t);
  store.addProject(project("one"));
  let changes = 0;
  store.board.on("change", () => { changes++; });
  store.archive("nobody");
  assert.deepEqual([...store.archived()], []);
  changes = 0;
  store.archive("one");
  store.archive("one");
  assert.deepEqual([[...store.archived()], changes > 0], [["one"], true]);
});

test("taking an archived project off the list ends that too, so it comes back as any other", (t) => {
  const { store } = data(t), team = { name: "Trail Map", repo: "/trail", place: "trail-01234567" };
  store.addProject(project("one"));
  const { id } = store.addTeam(team);
  store.archive("one");
  store.archive(id);
  assert.deepEqual([store.removeProject("one"), store.removeTeam("Trail Map")], [true, true]);
  store.addProject(project("other-id", "One again"));
  // Its thread gives it the ID it had.
  store.projects().find((entry) => entry.threadId === "thread-one") ?? store.addProject({ ...project("one"), id: "fresh" });
  store.addTeam({ ...team, id });
  assert.deepEqual([[...store.archived()], store.projects().length, store.teams().length], [[], 2, 1]);
});

// ---------- the page ----------
/** Juniper, Postcard and Lantern, each with a coordinator, two teams, and one signed-in page. */
async function page(t: TestContext) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), standin = new Standin(), store = new Store(join(dir, "data"));
  for (const id of ["juniper", "postcard", "lantern"]) {
    store.addProject({ ...standin.add(id, new Thread().ask("One").says(`First of ${id}.`).end()), name: id[0].toUpperCase() + id.slice(1) });
    store.pages.setHome({ projectId: id, folder: join(dir, id), folderId: "1:1", kept: null });
    store.pages.addVersion({ page: "project", projectId: id, name: id, body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
  }
  const made = stand.make("trail", MADE["Trail Map"]), other = stand.make("weather", MADE["Weather Desk"]), add = (name: string, team: typeof made) => store.addTeam({ name, repo: team.repo, place: team.place }).id, trail = add("Trail Map", made), weather = add("Weather Desk", other);
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", teamHome: stand.home, act: stand.act, t3Home: stand.t3Home, teamEvery: 20, every: 5, noteWait: 3_600_000 });
  const base = await app.web.listen();
  app.link.start();
  t.after(async () => { await app.stop(); await stand.close(); store.close(); });
  const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token };
  const post = async (path: string, body: object = {}, how: Record<string, string> = headers) => (await fetch(`${base}/api/${path}`, { method: "POST", headers: how, body: JSON.stringify(body) })).status;
  const get = async (path: string) => (await fetch(`${base}/api/${path}`, { headers })).status;
  const stop = new AbortController(), feed = await fetch(`${base}/api/live`, { headers, signal: stop.signal }), lines: any[] = [];
  t.after(() => stop.abort());
  void (async () => {
    let rest = "";
    for await (const chunk of feed.body!) {
      const all = (rest + Buffer.from(chunk).toString()).split("\n");
      rest = all.pop()!;
      lines.push(...all.filter(Boolean).map((line) => JSON.parse(line)));
    }
  })().catch(() => {});
  const top = () => lines.at(-1), away = () => Object.fromEntries((top()?.archived ?? []).map((one: any) => [one.id, one.state]));
  await until("all of it is there", () => top() && store.projects().every(({ id }) => app.link.ready(id, null)) && [trail, weather].every((id) => app.teams.of(id).team));
  return { dir, stand, standin, store, made, other, trail, weather, app, post, get, lines, top, away };
}

test("archived on the page, a project moves out of the lists and into the group, and one tap brings it back as it was", async (t) => {
  const { post, get, top, lines, store, made, trail, weather, away } = await page(t);
  assert.deepEqual([top().list, top().order, top().archived], [["juniper", "postcard", "lantern"], ["juniper", "postcard", "lantern"], []]);
  assert.equal(await post("projects/postcard/archive"), 204);
  await until("it's in the group", () => top().archived.length === 1);
  assert.deepEqual([top().list, top().order, top().archived], [["juniper", "lantern"], ["juniper", "postcard", "lantern"], [{ id: "postcard", name: "Postcard", seat: 1, team: false, state: "Resting" }]]);
  assert.deepEqual(top().pages.map((entry: any) => entry.project), [null, null, "juniper", "lantern"]);
  assert.equal(await post(`teams/${trail}/archive`, { of: made.self }), 204);
  await until("the team is too, once it's stopped", () => top().archived.length === 2);
  assert.deepEqual([top().teamList, top().talkList.some((id: string) => id.startsWith(trail)), away()[trail]], [[weather], false, "Stopped, waits for you"]);
  // Nothing else can be done with either.
  for (const path of ["projects/postcard/send", "projects/postcard/task", "projects/postcard/seen", `teams/${trail}/start`, `teams/${trail}/say`, `teams/${trail}/answer`, `teams/${trail}/post`, `teams/${trail}/off`]) assert.equal(await post(path, { id: "0123456789", text: "x", of: made.self }), 410, path);
  for (const path of ["projects/postcard/picture?path=/x", `teams/${trail}/board`]) assert.equal(await get(path), 410, path);
  assert.equal(await get("pages/project/postcard"), 404);

  const before = lines.length;
  assert.deepEqual([await post("projects/postcard/back"), await post(`teams/${trail}/back`)], [204, 204]);
  await until("they're back", () => top().archived.length === 0);
  assert.deepEqual([top().list, top().teamList, store.projects().length], [["juniper", "postcard", "lantern"], [trail, weather], 3]);
  const sent = lines.slice(before);
  assert.ok(sent.some((line) => line.projects.some((one: any) => one.id === "postcard" && JSON.stringify(one).includes("First of postcard."))), "with its whole chat");
  assert.equal(sent.flatMap((line) => line.teams).findLast((team: any) => team.id === trail).power.is, "stopped", "nobody started it");
});

test("Undo keeps the alerts as they were before the tap, and bringing back begins them anew", async (t) => {
  const { post, store, trail } = await page(t), alerts = () => store.pages.all("SELECT projectId, key, state FROM alerts ORDER BY projectId = 'postcard' DESC, key").map((row) => [row.key, row.state]);
  for (const id of ["postcard", trail]) for (const [key, state] of [["q1", "waiting"], ["start", "over"]]) store.pages.run("INSERT INTO alerts (projectId, key, kind, body, at, state) VALUES (?, ?, 'card', 'x', ?, ?)", id, key, Date.now(), state);
  const was = alerts();
  for (const undone of [true, false]) {
    store.archive("postcard"), store.archive(trail);
    for (const path of ["projects/postcard/back", `teams/${trail}/back`]) assert.equal(await post(path, undone ? { undone } : {}), 204);
    assert.deepEqual(alerts(), undone ? was : [["q1", "over"], ["q1", "over"]]);
  }
});

test("the group says who's held up, who still works and what runs, and the page gets nothing else of them", async (t) => {
  const { post, away, top, lines, standin, store, app, stand, other, made, trail, weather } = await page(t);
  standin.threads.get("thread-postcard")!.ask("Go on");
  standin.push("postcard");
  store.board.addTask("lantern", { title: "Emails", state: "working" });
  store.board.ask("lantern", 1, { text: "SECRET QUESTION?", why: "Because.", answers: ["Yes", "No"] });
  await until("it works", () => app.link.chat("postcard").mood === "working");
  for (const id of ["juniper", "postcard", "lantern"]) await post(`projects/${id}/archive`);
  other.stop();
  await app.teams.refresh(weather);
  await post(`teams/${weather}/archive`, { of: other.self });
  await until("they're in the group", () => top().archived.length === 4);
  assert.deepEqual([top().archived.map((one: any) => one.name), away()], [["Juniper", "Postcard", "Lantern", "Weather Desk"], { juniper: "Resting", postcard: "Still working", lantern: "Waits for you", [weather]: "Stopped" }]);
  const from = lines.length;
  other.up();
  await until("someone started it in the terminal", () => away()[weather] === "Running");
  other.crash();
  await until("it ended", () => away()[weather] === "Stopped by itself");
  store.board.ask("lantern", store.board.addTask("lantern", { title: "More", state: "working" }).id, { text: "ANOTHER SECRET?", why: "Because.", answers: ["Yes", "No"] });
  standin.threads.get("thread-postcard")!.says("HIDDEN WORDS.").end();
  standin.push("postcard");
  await until("it rests", () => away().postcard === "Resting");
  assert.doesNotMatch(JSON.stringify(lines.slice(from)), /SECRET|HIDDEN/);
  assert.deepEqual([stand.acts, made.runs, trail in away()], [[], true, false]);
});

test("only a signed-in page archives or brings back, only what's on the list, and nothing that's still being made", async (t) => {
  const { post, store, trail, made, stand } = await page(t);
  store.archive("postcard");
  for (const how of [{}, { "x-page-token": "wrong" }]) for (const path of ["projects/juniper/archive", "projects/postcard/back", `teams/${trail}/archive`, `teams/${trail}/back`]) assert.equal(await post(path, { of: made.self }, how as Record<string, string>), 401, path);
  assert.deepEqual([[...store.archived()], stand.calls], [["postcard"], []]);
  assert.deepEqual([await post("projects/nobody/archive"), await post("projects/nobody/back"), await post("teams/nobody/archive")], [404, 404, 404]);
  assert.equal(await post(`teams/${trail}/archive`, { of: "0123456789abcdef" }), 400, "another team than on the screen");
  store.pages.run("INSERT INTO setups SELECT 'juniper', 'Juniper', 'x', 'x', 'x', 'm', 'high', 1, NULL, NULL, 'k', 'folder', 0, 'failed', 1");
  store.pages.run("INSERT INTO teamSetups VALUES (?, 'Trail Map', 'x', 'x', 1, 'coordinator', 'failed', NULL, NULL, 1)", trail);
  assert.deepEqual([await post("projects/juniper/archive"), await post(`teams/${trail}/archive`, { of: made.self })], [409, 409]);
  assert.deepEqual([...store.archived()], ["postcard"]);
});

test("a tap that comes twice, from two windows, does the same once", async (t) => {
  const { post, store, top, made, trail, stand } = await page(t);
  assert.deepEqual(await Promise.all([1, 2].map(() => post("projects/postcard/archive"))), [204, 204]);
  assert.deepEqual(await Promise.all([1, 2].map(() => post(`teams/${trail}/archive`, { of: made.self }))), [204, 204]);
  await until("both are in the group", () => top().archived.length === 2);
  assert.equal(await post(`teams/${trail}/archive`, { of: made.self }), 204);
  assert.deepEqual(await Promise.all([1, 2].map(() => post(`teams/${trail}/back`))), [204, 204]);
  assert.deepEqual([[...store.archived()], stand.calls.map(({ cmd }) => cmd)], [["postcard"], ["down"]]);
});

// ---------- names, folders and the terminal ----------
test("the name and the folder of an archived project are still its own, and whoever wants them hears that it's archived", async (t) => {
  const { dir, store, app, trail, made, post } = await page(t);
  store.archive("postcard");
  store.archive(trail);
  store.setFolders("postcard", { folder: join(dir, "Projects", "cards"), home: null });
  store.setFolders("juniper", { folder: join(dir, "Projects", "garden"), home: null });
  const begin = (more: object) => () => app.setups.begin({ id: randomUUID(), name: "Fresh", purpose: "x", folder: "~/Projects/fresh", ...more });
  assert.throws(begin({ name: "postcard" }), { message: "There is already an archived project called Postcard." });
  assert.throws(begin({ name: "Trail map" }), { message: "There is already an archived project called Trail Map." });
  assert.throws(begin({ name: "juniper" }), { message: "There is already a project called Juniper." });
  assert.throws(begin({ folder: "~/Projects/cards" }), { message: "Postcard, which is archived, already works in that folder." });
  assert.throws(begin({ folder: "~/Projects/garden" }), { message: "Juniper already works in that folder." });
  assert.throws(begin({ folder: made.repo }), { message: "Trail Map, which is archived, works in that folder, and it’s a team. A project has either a team or just a coordinator." });
  await assert.rejects(app.teamSetups.look(made.repo), { message: "Trail Map, which is archived, already works in that folder." });
  await assert.rejects(app.teamSetups.look("~/Projects/cards"), { message: "Postcard, which is archived, already works in that folder." });
  const { id, body } = store.pages.current("project", "juniper")!;
  assert.equal(await post("pages/project/juniper/save", { base: id, body, name: "Postcard" }), 400);
});

test("add says that a team is archived and changes nothing about that, and remove takes it off the list", async (t) => {
  const app = data(t), stand = await new StandTeams(join(app.dir, "..")).listen(), made = stand.make("trail", { goal: "Work without signal." }), printed: string[] = [];
  t.after(() => stand.close());
  const io = { print: (text: string) => { printed.push(text); }, open: () => assert.fail("opened"), ask: async () => assert.fail("asked") } as never, config = { ...readConfig({ COORDINATOR_DIR: app.dir, AGENT_TEAM_HOME: stand.home }), t3Url: null };
  const run = (name: string) => add(config, ["--name", name, "--team", made.repo], io, async () => assert.fail("asked T3"));
  await run("Trail Map");
  const [{ id }] = app.store.teams();
  app.store.archive(id);
  assert.deepEqual([await run("Trail Map"), printed.at(-1)], [true, "Trail Map is already on the list. It's archived, and you can bring it back in the app."]);
  assert.deepEqual([await run("Trails"), printed.at(-1)], [true, "Changed Trails. It's archived, and you can bring it back in the app."]);
  assert.equal(app.store.isArchived(id), true);
  app.store.addProject(project("one", "One"));
  app.store.archive("one");
  assert.deepEqual([await run("One"), printed.at(-1)], [false, "There is already an archived project called One."]);
  assert.deepEqual([remove(config, ["--name", "Trails"], io), printed.at(-1)], [true, "Removed Trails from this app's list. The team itself goes on as it is."]);
  assert.deepEqual([remove(config, ["--name", "One"], io), printed.at(-1)], [true, "Removed One from this app's list. Its thread in T3 stays as it is."]);
  assert.deepEqual([[...app.store.archived()], await run("Trail Map"), app.store.teams().length, [...app.store.archived()]], [[], true, 1, []]);
});
