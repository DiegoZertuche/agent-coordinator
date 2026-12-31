// What a signed-in page can ask of the instructions and New project, and what nobody else can.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { idOf } from "../src/home.ts";
import { parts } from "../src/parts.ts";
import { projectBody } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { suggest } from "../src/suggest.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause as sleep, until } from "./until.ts";

const ID = "00000000-0000-4000-8000-000000000001";

async function setup(t: TestContext, { noteWait = 3_600_000, hold = 60 } = {}) {
  const base = realpathSync(temp(t)), user = join(base, "user"), dir = join(user, ".coordinator"), standin = new Standin(), store = new Store(dir), { pages } = store;
  for (const id of ["one", "two", "bare"]) {
    store.addProject({ ...standin.add(id, new Thread().ask("Hi").says("Hello.").end()), name: id });
    if (id === "bare") continue;
    const folder = join(base, id);
    mkdirSync(folder);
    pages.setHome({ projectId: id, folder, folderId: idOf(folder), kept: null });
    pages.addVersion({ page: "project", projectId: id, name: id, body: projectBody(`For ${id}.`), by: "start", suggestedBy: null, label: "The text it started with" });
  }
  const app = parts({ store, connect: standin.connect, port: 0, dir, homes: join(user, "Coordinators"), user, coord: "coord", delay: () => sleep(5), tendEvery: 5, hold, every: 5, noteWait });
  const url = await app.web.listen();
  app.start();
  t.after(async () => { await app.stop(); store.close(); });
  await until("connected", () => app.link.status === "connected");
  const raw = (method: string, path: string, body?: object, token?: string) => new Promise<{ status: number; json: any; text: string }>((resolve, reject) => {
    const req = request(`${url}${path}`, { method, headers: token ? { "x-page-token": token } : {} }, async (res) => {
      let text = "";
      for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode!, text, json: text.startsWith("{") ? JSON.parse(text) : null });
    });
    req.on("error", reject).end(body && JSON.stringify(body));
  });
  const { token } = (await raw("POST", "/api/signin", { code: new URL(app.web.signInLink()).hash.slice(1) })).json;
  const get = (path: string) => raw("GET", path, undefined, token), post = (path: string, body: object = {}) => raw("POST", path, body, token);
  /** The first line of the live stream. */
  const live = async () => { const stop = new AbortController(), response = await fetch(`${url}/api/live`, { headers: { "x-page-token": token }, signal: stop.signal }), reader = response.body!.pipeThrough(new TextDecoderStream()).getReader(); let text = ""; while (!text.includes("\n")) text += (await reader.read()).value; stop.abort(); return JSON.parse(text.split("\n")[0]); };
  return { base, user, dir, standin, store, pages, app, raw, get, post, live, token };
}

const ROUTES: [string, string][] = [
  ["GET", "/api/pages/ways"], ["GET", "/api/pages/project/one"], ["GET", "/api/pages/fixed"], ["GET", "/api/pages/ways?version=1"], ["POST", "/api/pages/blocks"], ["POST", "/api/new"], ["POST", "/api/new/again"], ["POST", "/api/new/off"], ["POST", "/api/models"], ["POST", "/api/projects/one/model"],
  ...["save", "restore", "keep", "back", "follow", "compare"].flatMap((name): [string, string][] => [["POST", `/api/pages/ways/${name}`], ["POST", `/api/pages/project/one/${name}`]]),
];
test("every new route needs a signed-in page", async (t) => {
  const { raw, pages } = await setup(t), before = pages.all("SELECT * FROM versions");
  for (const [method, path] of ROUTES) for (const token of [undefined, "wrong"]) assert.equal((await raw(method, path, method === "POST" ? { base: 1, body: "x", id: ID, name: "x", purpose: "x", folder: "~/x" } : undefined, token)).status, 401, path);
  assert.deepEqual([pages.all("SELECT * FROM versions"), pages.setups()], [before, []]);
});

test("a page can be read, changed, looked back at and restored", async (t) => {
  const { get, post, pages, live } = await setup(t), { json: ways } = await get("/api/pages/ways");
  assert.equal(ways.body, ways.blocks.map((block: any) => block.src + block.tail).join(""));
  assert.match(ways.html, /<h2>Talking to me<\/h2>/);
  assert.deepEqual([ways.title, ways.outside, ways.versions.length, ways.versions[0].label], ["Ways of working", null, 1, "The text it started with"]);
  const save = (body: string, base = ways.version) => post("/api/pages/ways/save", { base, body });
  const { json: { version } } = await save(`${ways.body}- One more.\n`);
  assert.equal(pages.current("ways")!.id, version);
  const { json: old } = await get(`/api/pages/ways?version=${version}`);
  assert.deepEqual([old.changes, old.after, old.by, old.html], [[{ head: "Doing the work", new: "One more." }], 0, "user", null]);
  assert.deepEqual((await save("other")).json, { newer: version });
  assert.deepEqual((await post("/api/pages/ways/compare", { body: ways.body })).json, { changes: [{ head: "Doing the work", old: "One more." }] });
  const { json: { version: third } } = await post("/api/pages/ways/restore", { base: version, version: ways.version });
  assert.equal(pages.current("ways")!.body, ways.body);
  assert.deepEqual((await post("/api/pages/ways/back", { version: third })).json, { done: true });
  assert.equal(pages.current("ways")!.id, version);
  assert.deepEqual((await live()).pages.map((entry: any) => [entry.page, entry.project]), [["ways", null], ["checklists", null], ["project", "one"], ["project", "two"]]);
  assert.equal((await get("/api/pages/ways?version=99")).status, 404);
  const { json: fixed } = await get("/api/pages/fixed?project=two");
  assert.equal(fixed.name, "two");
  assert.match(fixed.html, /<strong>two<\/strong>: For two\. I talk[^]*Start now/);
  assert.doesNotMatch(fixed.html, /until-stage-4/);
});

test("a page of a project without files, or that isn't there, can't be reached", async (t) => {
  const { get, post, store } = await setup(t);
  for (const path of ["project/bare", "project/none", "project", "other", "ways/x", "fixed/save", "project/one/x", "constructor"]) {
    assert.equal((await get(`/api/pages/${path}`)).status, 404, path);
    assert.equal((await post(`/api/pages/${path}`, { base: 1, body: "x" })).status, 404, path);
  }
  for (const body of [{}, { base: "1", body: "x" }, { base: 1 }, { base: 1, body: 5 }]) assert.equal((await post("/api/pages/ways/save", body)).status, 400);
  assert.equal(store.pages.versions("ways").length, 1);
});

test("a tap applies a suggestion once its time for Undo is over, and Undo stops it", async (t) => {
  // Far longer than the test takes, also on a busy Mac. Only `pass` makes it go by.
  const hold = 60_000, { post, live, store, pages } = await setup(t, { hold }), now = Date.now;
  let shift = 0;
  t.mock.method(Date, "now", () => now() + shift);
  const pass = () => { shift += hold; return sleep(450); }; // it looks every 200 ms
  const one = suggest(store, "one", "ways", { question: "Shorter?", why: "Because.", old: "Keep it short, in plain words.", new: "Keep it very short." });
  const project = async () => (await live()).projects.find((entry: any) => entry.id === "one"), [card] = (await project()).cards;
  assert.deepEqual([card.kind, card.question, card.picks, card.change], ["change", "Shorter?", ["Change", "Don’t"], { old: "Keep it short, in plain words.", new: "Keep it very short.", page: "Ways of working", all: true }]);
  assert.equal((await post("/api/projects/two/answer", { card: card.id, pick: 0 })).status, 410, "it's the other project's");
  assert.equal((await post("/api/projects/one/answer", { card: card.id, pick: 0 })).status, 204);
  assert.deepEqual((await project()).settled.map((entry: any) => [entry.id, entry.text, entry.undo]), [[`s${one.id}`, "Changed in Ways of working", true]]);
  assert.equal((await post("/api/projects/one/undo", { id: `s${one.id}` })).status, 204);
  await pass();
  assert.doesNotMatch(pages.current("ways")!.body, /very short/);
  await post("/api/projects/one/answer", { card: card.id, pick: 0 });
  await sleep(250);
  assert.doesNotMatch(pages.current("ways")!.body, /very short/, "not before the time is over");
  await pass();
  await until("applied", () => /very short/.test(pages.current("ways")!.body));
  assert.deepEqual((await project()).cards, []);
  assert.equal((await post("/api/projects/one/undo", { id: `s${one.id}` })).status, 410);
  const { json } = await post("/api/pages/ways/follow", { base: 1, body: "## Talking to me\n- Keep it short, in plain words.\n- mine\n" });
  assert.deepEqual([json.base, json.body, json.blocks.length], [pages.current("ways")!.id, "## Talking to me\n- Keep it very short.\n- mine\n", 3], "it goes into an unsaved text too");
  assert.deepEqual((({ base, body }) => [base, body])((await post("/api/pages/ways/follow", { base: 1, body: "- mine\n" })).json), [1, "- mine\n"]);
});

test("a suggestion whose line has changed says so, and OK ends it", async (t) => {
  const { post, live, store, pages, app } = await setup(t);
  suggest(store, "one", "ways", { question: "Shorter?", why: "Because.", old: "Keep it short, in plain words.", new: "Keep it very short." });
  const now = pages.current("ways")!, cards = async () => (await live()).projects.find((entry: any) => entry.id === "one").cards, [before] = await cards();
  app.instructions.save("ways", null, { base: now.id, body: now.body.replace("Keep it short, in plain words.", "Be brief.") });
  assert.equal((await post("/api/projects/one/answer", { card: before.id, pick: 0 })).status, 410, "the card on the screen is an older one");
  const [card] = await cards();
  assert.deepEqual([card.why, card.picks], ["The page has changed since. This no longer fits.", ["OK"]]);
  await post("/api/projects/one/answer", { card: card.id, pick: 0 });
  assert.deepEqual(await cards(), []);
  assert.match(pages.current("ways")!.body, /Be brief/);
});

test("a text from outside is shown as a difference, and only a tap decides", async (t) => {
  const { get, post, pages, base, live } = await setup(t), file = join(base, "one", "checklists.md");
  await until("written", () => existsSync(file));
  const approved = readFileSync(file, "utf8");
  writeFileSync(file, approved.replace("- What to read first", "- What to read never"));
  await until("noticed", async () => (await live()).pages.some((entry: any) => entry.page === "checklists" && entry.outside));
  assert.equal(readFileSync(file, "utf8"), approved);
  const { json } = await get("/api/pages/checklists");
  assert.deepEqual(json.outside.changes, [{ head: "Briefing a thread", old: "What to read first", new: "What to read never" }]);
  assert.equal((await post("/api/pages/ways/keep", { outside: json.outside.id, which: "outside", base: 1 })).status, 410, "not from another page");
  assert.equal((await post("/api/pages/checklists/keep", { outside: json.outside.id, which: "both", base: json.version })).status, 400);
  // It's written again while the card is open.
  const seen = JSON.stringify((await live()).pages);
  writeFileSync(file, approved.replace("- What to read first", "- Read nothing"));
  await until("noticed again", async () => JSON.stringify((await live()).pages) !== seen);
  assert.equal((await post("/api/pages/checklists/keep", { outside: json.outside.id, which: "outside", base: json.version })).status, 410, "the card showed another text");
  assert.doesNotMatch(pages.current("checklists")!.body, /Read nothing/);
  writeFileSync(file, approved.replace("- What to read first", "- What to read never"));
  await until("and once more", async () => (await get("/api/pages/checklists")).json.outside.changes[0].new === "What to read never");
  json.outside.id = (await get("/api/pages/checklists")).json.outside.id;
  const { json: kept } = await post("/api/pages/checklists/keep", { outside: json.outside.id, which: "outside", base: json.version });
  assert.match(pages.current("checklists")!.body, /read never/);
  assert.deepEqual((await post("/api/pages/checklists/back", { version: kept.version, outside: json.outside.id })).json, { done: true });
  assert.doesNotMatch(pages.current("checklists")!.body, /read never/);
  assert.notEqual((await get("/api/pages/checklists")).json.outside, null);
});

test("New project takes only what was typed and picked, and the feed shows its steps", async (t) => {
  const { post, live, standin, store, user, get } = await setup(t);
  mkdirSync(join(user, "Projects"), { recursive: true });
  assert.equal((await live()).folder, "~/Projects/");
  const bad = await post("/api/new", { id: ID, name: "ONE", purpose: "x", folder: "~/x" });
  assert.deepEqual([bad.status, bad.json], [400, { error: "There is already a project called one.", field: "name" }]);
  for (const body of [{}, { id: ID }, { id: "../../x", name: "x", purpose: "x", folder: "~/x" }]) assert.equal((await post("/api/new", body)).status, 400);
  standin.before = (what) => { standin.refuse = what === "project" ? "always" : null; };
  const all = { id: ID, name: "New", purpose: "A test.", folder: "~/Projects/new", runtimeMode: "full-access", interactionMode: "plan", model: { provider: "claudeAgent", model: "claude-opus-5-6", effort: "low", instanceId: "evil", options: [{ id: "fastMode", value: true }], runtimeMode: "full-access" }, threadId: "t-mine", home: "/etc", t3ProjectId: "p", step: "done", attempt: 9 };
  assert.equal((await post("/api/new", all)).status, 204);
  await until("it failed", async () => (await live()).setups[0]?.problem);
  assert.deepEqual((await live()).setups, [{ id: ID, name: "New", step: "t3", problem: "T3 didn’t make a project for this folder." }]);
  standin.before = () => { standin.refuse = null; };
  assert.equal((await post("/api/new/again", { id: ID })).status, 204);
  await until("done", () => store.projects().some((project) => project.id === ID) && store.pages.setups().length === 0);
  const [thread] = standin.took("thread.create");
  assert.deepEqual([thread.runtimeMode, thread.interactionMode, thread.modelSelection, thread.threadId === "t-mine"], ["auto", "default", { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "low" }] }, false]);
  assert.equal(store.pages.home(ID)!.folder, join(user, "Coordinators", "new"));
  const told = [JSON.stringify(await live()).replaceAll(/t3code:\/\/[^"]*/g, ""), (await get(`/api/pages/project/${ID}`)).text, (await get(`/api/pages/fixed?project=${ID}`)).text].join("\n");
  for (const secret of [thread.threadId, `coordinator-ui-${ID}-home`, `coordinator-ui-${ID}-folder`]) assert.ok(!told.includes(secret), secret);
});
