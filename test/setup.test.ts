import { execFileSync } from "node:child_process";
import { COPY } from "../src/copy.ts";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Files } from "../src/files.ts";
import { NotAllowed } from "../src/gate.ts";
import { Link } from "../src/link.ts";
import { Refusal, Setups, slug } from "../src/setup.ts";
import { Store } from "../src/store.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

const ID = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002";

/** A person's computer in a temporary folder, with the app on it. `reached` runs after everything the app makes or notes. */
function computer(t: TestContext) {
  const user = realpathSync(temp(t)), dir = join(user, ".coordinator"), homes = join(user, "Coordinators"), standin = new Standin();
  const running: (() => Promise<void>)[] = [];
  const start = (reached: (point: string) => void = () => {}) => {
    const store = new Store(dir);
    const link = new Link({ connect: standin.connect, projects: () => store.projects(), setups: () => store.pages.setups(), delay: () => new Promise((resolve) => setTimeout(resolve, 1)) });
    const files = new Files({ store, coord: join(dir, "coord") });
    const setups = new Setups({ store, gate: link.gate, catalog: () => link.catalog, files, dir, homes, user, delay: () => new Promise((resolve) => setTimeout(resolve, 20)), reached });
    link.start();
    let stopped = false;
    const stop = async () => { if (stopped) return; stopped = true; setups.stop(); await link.stop(); await setups.idle(); store.close(); };
    running.push(stop);
    return { store, link, files, setups, stop };
  };
  t.after(async () => { for (const stop of running) await stop(); });
  const at = (...path: string[]) => join(user, ...path);
  const make = (...path: string[]) => { mkdirSync(at(...path), { recursive: true }); return at(...path); };
  return { user, dir, homes, standin, start, at, make };
}
const given = (more: object = {}) => ({ id: ID, name: "Juniper", purpose: "A booking site.", folder: "~/Projects/juniper", ...more });
const git = (folder: string, ...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
const done = (app: { store: Store }) => until("the setup ended", () => app.store.pages.setups().length === 0).catch((error) => { throw new Error(`${error.message}: ${JSON.stringify(app.store.pages.setups())}`); });

test("New project: a folder with a repo, two T3 projects, the coordinator's files, its thread and its first message", async (t) => {
  const { start, standin, at, homes } = computer(t), app = start();
  app.setups.begin(given());
  await done(app);
  const folder = at("Projects/juniper"), home = join(homes, "juniper");
  assert.deepEqual(readdirSync(folder), [".git"]);
  assert.equal(git(folder, "rev-list", "--count", "HEAD"), "1");
  assert.equal(git(folder, "status", "--porcelain"), "");
  assert.deepEqual(readdirSync(join(user(at), "Projects")), ["juniper"], "nothing else is left there");
  assert.deepEqual(readdirSync(home).sort(), ["AGENTS.md", "CLAUDE.md", "checklists.md", "decisions.md", "project.md", "status.md", "ways-of-working.md"]);
  assert.deepEqual(readdirSync(homes), ["juniper"]);
  const [project] = app.store.projects();
  assert.deepEqual({ ...project, threadId: "" }, { id: ID, name: "Juniper", t3ProjectId: `coordinator-ui-${ID}-folder`, threadId: "", threadProjectId: `coordinator-ui-${ID}-home` });
  assert.match(readFileSync(join(home, "project.md"), "utf8"), /^# Juniper\n[^]*A booking site\./);
  assert.ok(readFileSync(join(home, "status.md"), "utf8").includes(project.threadId));
  assert.ok(readFileSync(join(home, "AGENTS.md"), "utf8").includes(folder));
  assert.deepEqual(app.store.folders(ID), { folder, home });
  assert.deepEqual(standin.taken.map((command) => command.type), ["thread.create", "message.dispatch"]);
  const [{ modelSelection, runtimeMode }] = standin.taken;
  assert.deepEqual([modelSelection, runtimeMode], [{ instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "high" }] }, "auto"]);
  await until("the chat is there", () => app.link.chat(ID).loaded);
  assert.deepEqual(app.link.chat(ID).items, [], "the first message isn't something the user wrote");
  assert.equal(app.link.chat(ID).mood, "working");
});
const user = (at: (...path: string[]) => string) => at();

test("a folder that's there is used as it is", async (t) => {
  const { start, make } = computer(t), app = start(), folder = make("Projects/old");
  writeFileSync(join(folder, "notes.txt"), "mine");
  app.setups.begin(given({ folder }));
  await done(app);
  assert.deepEqual(readdirSync(folder), ["notes.txt"]);
});

test("the T3 project that's there for the folder is used", async (t) => {
  const { start, standin, make, user, at } = computer(t), app = start(), folder = make("Projects/old");
  symlinkSync(folder, at("shortcut"));
  standin.folders.push({ id: "theirs", workspaceRoot: folder });
  app.setups.begin(given({ folder: join(user, "shortcut") }));
  await done(app);
  assert.equal(app.store.projects()[0].t3ProjectId, "theirs");
  assert.equal(app.store.folders(ID).folder, folder);
  assert.equal(standin.folders.length, 2);
});

test("the first commit needs no name set in git, and takes the user's if there is one", async (t) => {
  const { start, make, at } = computer(t), app = start(), before = { ...process.env };
  t.after(() => { for (const key of ["HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_DIR"]) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; });
  Object.assign(process.env, { HOME: make("empty"), GIT_CONFIG_GLOBAL: at("gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_DIR: at("elsewhere") });
  writeFileSync(at("gitconfig"), "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /usr/bin/false\n");
  app.setups.begin(given());
  await done(app);
  writeFileSync(at("gitconfig"), "[user]\n\tname = Sam\n\temail = sam@example.com\n");
  app.setups.begin(given({ id: OTHER, name: "Two", folder: "~/Projects/two" }));
  await done(app);
  delete process.env.GIT_DIR;
  assert.equal(git(at("Projects/juniper"), "log", "--format=%an"), "Coordinator");
  assert.equal(git(at("Projects/two"), "log", "--format=%an <%ae>"), "Sam <sam@example.com>");
  assert.equal(existsSync(at("elsewhere")), false);
});

test("On a Mac: what can't work is refused before anything is made", async (t) => {
  const { start, standin, make, at, user, homes } = computer(t), app = start();
  app.setups.begin(given());
  await done(app);
  app.store.addProject({ id: "own", name: "Café", t3ProjectId: "p", threadId: "t-own", threadProjectId: "h" });
  app.store.setFolders("own", { folder: make("Projects/own"), home: make("elsewhere/own-coordinator") });
  writeFileSync(at("file"), "");
  chmodSync(make("locked"), 0o500);
  symlinkSync(join(homes, "juniper"), at("way-in"));
  t.after(() => chmodSync(at("locked"), 0o700));
  const before = [...standin.calls], tree = () => readdirSync(user, { recursive: true }).filter((path) => !String(path).startsWith(".coordinator")).sort(), was = tree();
  const taken = "That folder belongs to a coordinator. Choose another one.", wide = "Choose a folder inside your home folder, not the whole of it.";
  for (const [more, field, message] of [
    [{ name: "JUNIPER" }, "name", "There is already a project called Juniper."], [{ name: "cafe\u0301" }, "name", "There is already a project called Café."],
    [{ name: "  " }, "name", "The name can't be empty."], [{ name: "a\nb" }, "name", "The name has to be one line."],
    [{ purpose: "" }, "purpose", "Say in one sentence what it’s for."],
    [{ folder: "~/file" }, "folder", "That’s a file, not a folder."], [{ folder: "~/file/in" }, "folder", "That’s a file, not a folder."],
    [{ folder: "~/locked" }, "folder", "This app can’t write there."], [{ folder: "~/locked/new" }, "folder", "This app can’t write there."],
    [{ folder: "~" }, "folder", wide], [{ folder: "~/" }, "folder", wide], [{ folder: "/" }, "folder", wide], [{ folder: join(user, "..") }, "folder", wide], [{ folder: "~/Projects/../" }, "folder", wide],
    [{ folder: "~/.coordinator" }, "folder", taken], [{ folder: "~/.coordinator/x" }, "folder", taken], [{ folder: "~/Coordinators" }, "folder", taken], [{ folder: "~/Coordinators/new" }, "folder", taken],
    ...(COPY ? [[{ folder: "~/.agent-team/x" }, "folder", taken]] as const : []), // the real teams' folder, next to this copy's
    [{ folder: "~/coordinators/JUNIPER/x" }, "folder", taken], [{ folder: "~/way-in" }, "folder", taken], [{ folder: "~/elsewhere/own-coordinator/x" }, "folder", taken], [{ folder: "~/elsewhere" }, "folder", taken],
    [{ folder: "~/Projects/own/" }, "folder", "Café already works in that folder."], [{ folder: "~/projects/JUNIPER" }, "folder", "Juniper already works in that folder."],
    [{ folder: "Projects/x" }, "folder", "Start the folder with / or ~/."], [{ folder: "" }, "folder", "Start the folder with / or ~/."], [{ folder: "~sam/x" }, "folder", "Start the folder with / or ~/."], [{ folder: "~/a\0b" }, "folder", "Start the folder with / or ~/."],
  ] as const) {
    assert.throws(() => app.setups.begin(given({ id: OTHER, name: "New", folder: "~/Projects/new", ...more })), (error) => {
      assert.ok(error instanceof Refusal, String(error));
      assert.deepEqual([error.field, error.message], [field, message], JSON.stringify(more));
      return true;
    });
  }
  assert.throws(() => app.setups.begin(given({ id: "../x" })), /ID/);
  assert.deepEqual(standin.calls, before);
  assert.deepEqual(tree(), was);
  assert.deepEqual(app.store.pages.setups(), []);
});

const usual = (store: Store, text: string) => store.pages.addVersion({ page: "ways", projectId: null, name: null, body: `## Default model\n${text}\n`, by: "user", suggestedBy: null, label: "l" });
const refused = (work: () => void, message: RegExp) => assert.throws(work, (error) => error instanceof Refusal && error.field === "model" && message.test(error.message));

test("without a model in the ways of working that T3 offers, the user has to choose one", async (t) => {
  const { start, at, standin } = computer(t);
  standin.problem = new Error("away");
  const app = start();
  usual(app.store, "`gpt-6` with `high`");
  refused(() => app.setups.begin(given()), /^T3 hasn’t said yet which models there are\. Open T3 Code, then try again\.$/);
  standin.problem = null;
  await until("T3 says what it offers", () => app.link.catalog !== null);
  refused(() => app.setups.begin(given()), /^Choose a model for the coordinator\.$/);
  assert.equal(existsSync(at("Projects")), false);
  app.setups.begin(given({ model: { provider: "claudeAgent", model: "claude-sonnet-5-6", effort: "low" } }));
  await done(app);
  assert.deepEqual(standin.took("thread.create")[0].modelSelection, { instanceId: "claudeAgent", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "low" }] });
});

test("a model that's chosen in the form is for this coordinator only", async (t) => {
  const { start, standin } = computer(t), app = start(), before = app.store.pages.current("ways");
  await until("T3 says what it offers", () => app.link.catalog !== null);
  app.setups.begin(given({ model: { provider: "codex", model: "gpt-6.2-sol", effort: "ultra" } }));
  await done(app);
  const [{ modelSelection, runtimeMode }] = standin.took("thread.create");
  assert.deepEqual([modelSelection, runtimeMode], [{ instanceId: "codex", model: "gpt-6.2-sol", options: [{ id: "reasoningEffort", value: "ultra" }] }, "auto"]);
  assert.deepEqual(app.store.pages.current("ways"), before);
  app.setups.begin(given({ id: OTHER, name: "Two", folder: "~/Projects/two" }));
  await done(app);
  assert.equal(standin.took("thread.create")[1].modelSelection.model, "claude-opus-5-6");
});

test("a model that T3 doesn't offer any more is refused at its field, and nothing is made", async (t) => {
  const { start, at } = computer(t), app = start();
  await until("T3 says what it offers", () => app.link.catalog !== null);
  for (const model of [{ provider: "codex", model: "gpt-9" }, { provider: "nobody", model: "claude-opus-5-6" }, { provider: "claudeAgent", model: "claude-opus-5-6", effort: "deep" }]) refused(() => app.setups.begin(given({ model })), /^T3 doesn’t offer this model any more\. Choose another one\.$/);
  assert.equal(existsSync(at("Projects")), false);
});

test("a project that an earlier version began goes on with its Claude model", async (t) => {
  const { start, standin } = computer(t), app = start(() => { throw new Error("stopped here"); });
  app.setups.begin(given());
  await until("it stopped", () => app.store.pages.setups()[0].problem !== null);
  app.store.pages.write(() => app.store.pages.run("DELETE FROM setupModels"));
  await app.stop();
  const later = start();
  later.setups.again(ID);
  await done(later);
  assert.deepEqual(standin.took("thread.create")[0].modelSelection, { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "high" }] });
});

test("any name works", async (t) => {
  const { start, homes, at } = computer(t), app = start();
  mkdirSync(join(homes, "cafe-uber"), { recursive: true });
  const names = ["Café/Über", "🌱", "../x", "-rf $(x) `y`"];
  for (const [n, name] of names.entries()) {
    app.setups.begin(given({ id: ID.replace(/1$/, String(n + 1)), name, folder: `~/Projects/p${n}` }));
    await done(app);
  }
  assert.deepEqual(app.store.projects().map(({ name }) => name), names);
  assert.deepEqual(readdirSync(homes).sort(), ["cafe-uber", "cafe-uber-2", "project", "rf-x-y", "x"]);
  assert.deepEqual(readdirSync(join(homes, "cafe-uber")), []);
  assert.deepEqual(readdirSync(at("Projects")).sort(), ["p0", "p1", "p2", "p3"]);
  assert.equal(slug("a".repeat(90)).length, 40);
});

test("Create twice makes one", async (t) => {
  const { start, standin } = computer(t), app = start();
  app.setups.begin(given());
  app.setups.begin(given());
  await done(app);
  app.setups.begin(given());
  assert.deepEqual([standin.folders.length, standin.took("thread.create").length, standin.took("message.dispatch").length, app.store.projects().length], [2, 1, 1, 1]);
});

/** What there must be exactly one of, however often it was interrupted. */
function assertOne(app: { store: Store }, { standin, at, homes }: ReturnType<typeof computer>, when: string) {
  assert.deepEqual(readdirSync(at("Projects")), ["juniper"], when);
  assert.equal(git(at("Projects/juniper"), "rev-list", "--count", "HEAD"), "1", when);
  assert.deepEqual(readdirSync(homes), ["juniper"], when);
  assert.equal(readdirSync(join(homes, "juniper")).length, 7, when);
  assert.deepEqual(standin.folders.map(({ workspaceRoot }) => workspaceRoot), [at("Projects/juniper"), join(homes, "juniper")], when);
  assert.deepEqual([standin.threads.size, standin.took("message.dispatch").length, app.store.projects().length, app.store.pages.versions("project", ID).length], [1, 1, 1, 1], when);
}

test("stopped after any step and started again, it ends with one of each", async (t) => {
  const points: string[] = [];
  for (let stop = 0; ; stop++) {
    const mac = computer(t);
    let n = 0, killed = false;
    const first = mac.start((point) => { if (stop === 0) points.push(point); if (killed || ++n === stop) { killed = true; first.setups.stop(); throw new Error("killed"); } });
    first.setups.begin(given());
    if (stop === 0) await done(first);
    else await until(`it stopped at ${stop}`, () => killed);
    await first.setups.idle();
    await first.stop();
    const again = mac.start();
    again.setups.resume();
    await done(again);
    assertOne(again, mac, `stopped after ${points[stop - 1]}`);
    if (stop === points.length) break;
  }
  assert.ok(points.length >= 12, points.join(", "));
});

test("with any of T3's answers lost, it goes on by itself and makes nothing twice", async (t) => {
  for (const how of ["dropBeforeDispatch", "dropAfterDispatch"] as const) for (let lost = 1; lost <= 4; lost++) {
    const mac = computer(t), { standin } = mac, app = mac.start();
    let n = 0;
    standin.before = () => { if (++n === lost) standin[how] = true; };
    app.setups.begin(given());
    await done(app);
    assertOne(app, mac, `${how} ${lost}`);
  }
});

test("a step that fails says so, keeps what was made, and works on the next try", async (t) => {
  const mac = computer(t), { standin, start, at } = mac, app = start();
  let no = "project";
  standin.before = (what) => { standin.refuse = what === no ? "always" : null; };
  const failed = async (step: string, problem: string) => {
    await until(`${step} failed`, () => app.store.pages.setups()[0]?.problem !== null);
    const [setup] = app.store.pages.setups();
    assert.deepEqual([setup.step, setup.problem], [step, problem]);
  };
  app.setups.begin(given());
  await failed("t3", "T3 didn’t make a project for this folder.");
  assert.ok(existsSync(at("Projects/juniper/.git")));
  no = "thread.create";
  app.setups.again(ID);
  await failed("coordinator", "T3 didn’t start the coordinator.");
  assert.deepEqual(app.store.projects(), []);
  no = "message.dispatch";
  app.setups.again(ID);
  await failed("coordinator", "T3 didn’t start the coordinator.");
  no = "";
  app.setups.again(ID);
  app.setups.again(ID);
  await done(app);
  assertOne(app, mac, "after three failures");
});

test("T3 can be off: it says so, and a failed setup waits for the user, also after a restart", async (t) => {
  const mac = computer(t), { standin, start } = mac, app = start();
  standin.problem = new Error("off");
  standin.drop();
  app.setups.begin(given());
  await until("it failed", () => app.store.pages.setups()[0]?.problem !== null);
  assert.deepEqual([app.store.pages.setups()[0].step, app.store.pages.setups()[0].problem], ["t3", "T3 can’t be reached. Open T3 Code, then try again."]);
  standin.problem = null;
  await app.stop();
  const again = start();
  again.setups.resume();
  await again.setups.idle();
  assert.equal(again.store.pages.setups().length, 1);
  again.setups.again(ID);
  await done(again);
  assertOne(again, mac, "after T3 was off");
});

test("a folder someone made in the meantime is used as it is, and one that went away is said", async (t) => {
  const { start, make, at } = computer(t), app = start((point) => { if (point === "begun") writeFileSync(join(make("Projects/juniper"), "theirs"), ""); });
  app.setups.begin(given());
  await done(app);
  assert.deepEqual(readdirSync(at("Projects/juniper")), ["theirs"]);
  assert.deepEqual(readdirSync(at("Projects")), ["juniper"]);
});

test("the Folder field starts where the last project was made", async (t) => {
  const { start, make } = computer(t), app = start();
  assert.equal(app.setups.startsWith(), "~/Projects/");
  app.store.addProject({ id: "own", name: "Own", t3ProjectId: "p", threadId: "t-own", threadProjectId: "h" });
  app.store.setFolders("own", { folder: make("Developer/own"), home: null });
  assert.equal(app.setups.startsWith(), "~/Developer/");
  app.setups.begin(given({ folder: "~/Work/new" }));
  await done(app);
  assert.equal(app.setups.startsWith(), "~/Work/");
});

test("a setup taken off the list ends, and nothing it made is deleted", async (t) => {
  const { start, standin, at } = computer(t), app = start();
  standin.refuse = "always";
  app.setups.begin(given());
  await until("it failed", () => app.store.pages.setups()[0]?.problem !== null);
  assert.equal(app.store.removeProject("Juniper"), true);
  app.setups.again(ID);
  assert.deepEqual(app.store.pages.setups(), []);
  assert.ok(existsSync(at("Projects/juniper/.git")));
});

test("only a failed one can be taken off the list from the page, by its ID, and it can be made again", async (t) => {
  const mac = computer(t), { start, standin, at, homes } = mac, app = start(), { store, setups } = app;
  let no = "message.dispatch";
  standin.before = (what) => { standin.refuse = what === no ? "always" : null; };
  setups.begin(given());
  assert.equal(setups.takeOff(ID), false, "it's still being made");
  await until("it failed", () => store.pages.setups()[0]?.problem !== null);
  // By now it's on the app's list too, and may have got another name there.
  const [project] = store.projects(), before = [...standin.calls];
  store.addProject({ ...project, name: "Renamed" });
  assert.equal(setups.takeOff(OTHER), false);
  assert.equal(setups.takeOff(ID), true);
  assert.deepEqual([store.pages.setups(), store.projects()], [[], []]);
  assert.equal(setups.takeOff(ID), false);
  assert.deepEqual(standin.calls, before, "T3 isn't asked for anything");
  assert.ok(existsSync(at("Projects/juniper/.git")) && existsSync(join(homes, "juniper", "AGENTS.md")));
  no = "";
  setups.begin(given({ id: OTHER }));
  await done(app);
  assert.deepEqual(store.projects().map(({ id, name }) => [id, name]), [[OTHER, "Juniper"]]);
});

test("what goes wrong on this Mac isn't blamed on T3, and isn't tried over and over", async (t) => {
  let act: [string, () => void] | null = null;
  const mac = computer(t), { standin, start, at, homes } = mac, app = start((point) => { if (act?.[0] === point) { const [, work] = act; act = null; work(); } });
  const failed = async (at: string, work: () => void) => {
    act = [at, work];
    app.store.pages.setups().length ? app.setups.again(ID) : app.setups.begin(given());
    await until(`it failed after ${at}`, () => app.store.pages.setups()[0]?.problem != null);
    return app.store.pages.setups()[0].problem;
  };
  const folder = at("Projects/juniper");
  assert.equal(await failed("folder noted", () => rmSync(folder, { recursive: true })), "This folder isn’t there any more.");
  mkdirSync(folder);
  t.after(() => chmodSync(at("Projects"), 0o700));
  assert.equal(await failed("begun", () => chmodSync(at("Projects"), 0)), "This app can’t open this folder.");
  chmodSync(at("Projects"), 0o700);
  assert.equal(await failed("coordinator's folder made", () => rmSync(join(homes, "juniper"), { recursive: true })), "The coordinator’s folder isn’t there any more.");
  const { gate } = app.link, { t3Project } = gate;
  for (const error of [Object.assign(new Error("database is locked"), { code: "ERR_SQLITE_ERROR" }), new NotAllowed("no")]) {
    let tries = 0;
    gate.t3Project = async () => { tries++; throw error; };
    assert.doesNotMatch(await failed("never", () => {}), /T3/);
    assert.equal(tries, 1);
  }
  gate.t3Project = t3Project;
  app.setups.again(ID);
  await done(app);
  assert.deepEqual([standin.folders.length, app.store.projects().length], [2, 1]);
});
