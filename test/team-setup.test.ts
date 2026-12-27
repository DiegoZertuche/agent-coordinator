import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { Changed, TeamSetups } from "../src/team-setup.ts";
import { Teams } from "../src/teams.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

// Making a team, in folders of a made-up home. What goes into them is agent-team's own code.
Object.assign(process.env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Someone", GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "someone@example.com" });
async function setup(t: TestContext) {
  const dir = realpathSync(temp(t)), user = join(dir, "user"), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data"));
  mkdirSync(join(user, "Projects"), { recursive: true });
  const git = (folder: string, ...args: string[]) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  /** `stopAt` is where the app is "killed". */
  const app = (stopAt?: string) => {
    const teams = new Teams({ store, home: stand.home, act: stand.act, every: 20 });
    const setups: TeamSetups = new TeamSetups({ store, teams, user, dir: join(dir, "data"), homes: join(user, "Coordinators"), teamHome: stand.home, parent: () => join(user, "Projects"), delay: async () => {}, reached: (point) => { if (point === stopAt) { setups.stop(); throw new Error("killed"); } } });
    t.after(async () => { setups.stop(); await setups.idle(); await teams.stop(); });
    return { teams, setups };
  };
  t.after(async () => { await stand.close(); store.close(); });
  const at = (name: string) => join(user, "Projects", name);
  const repo = (name: string, files: Record<string, string> = { "a.txt": "a\n" }) => {
    mkdirSync(at(name), { recursive: true });
    git(at(name), "init", "-q", "-b", "main");
    for (const [file, text] of Object.entries(files)) writeFileSync(join(at(name), file), text);
    git(at(name), "add", "-A");
    git(at(name), "commit", "-qm", "First", "--allow-empty");
    return at(name);
  };
  const make = async (setups: TeamSetups, folder: string, more: object = {}) => {
    const asked = { id: randomUUID() as string, name: "Weather Desk", goal: "Show the week.", folder, ...more };
    await setups.begin({ ...asked, mark: (await setups.look(folder)).mark });
    return asked;
  };
  const solo = (name: string, folder: string) => { store.addProject({ id: name, name, t3ProjectId: `p-${name}`, threadId: `t-${name}`, threadProjectId: `p-${name}` }); store.setFolders(name, { folder, home: null }); };
  return { dir, user, stand, store, app, git, at, repo, make, solo };
}
const goals = (stand: StandTeams) => stand.calls.filter(({ cmd }) => cmd === "goal").map(({ args }) => args.text);

test("a team in a new folder: the page says what goes in, and that's all that does", async (t) => {
  const { stand, store, app, git, at, make } = await setup(t), { setups } = app(), look = await setups.look("~/Projects/weather");
  assert.deepEqual([look.folder, look.no, look.team], ["~/Projects/weather", null, null]);
  assert.match(look.says.join(" "), /one commit: the team’s settings and its safety rules/);
  assert.equal(existsSync(at("weather")), false, "looking makes nothing");
  const { id } = await make(setups, "~/Projects/weather");
  await until("it's made", () => store.teamSetups().length === 0);
  assert.deepEqual(store.teams().map(({ id, name, repo }) => ({ id, name, repo })), [{ id, name: "Weather Desk", repo: at("weather") }]);
  assert.deepEqual([git(at("weather"), "log", "--format=%s"), git(at("weather"), "show", "--name-only", "--format=").split("\n").sort(), git(at("weather"), "status", "--porcelain"), git(at("weather"), "remote")], ["Set up the agent team", [".claude/settings.json", ".team/config.json"], "", ""]);
  assert.deepEqual([stand.acts.map((what) => what.do).filter((what) => what !== "look"), goals(stand)], [["setup", "start"], ["Show the week."]]);
});

test("in a folder that exists only the two files are committed, never the user's own work", async (t) => {
  const { store, app, git, repo, make } = await setup(t), { setups } = app(), folder = repo("garden", { "a.txt": "a\n", "b.txt": "b\n" });
  writeFileSync(join(folder, "a.txt"), "changed\n");
  writeFileSync(join(folder, "b.txt"), "staged\n");
  git(folder, "add", "b.txt");
  writeFileSync(join(folder, "new.txt"), "new\n");
  const { says, no } = await setups.look(folder);
  assert.equal(no, null);
  assert.match(says.join(" "), /in one commit on main: .*settings\.json and .*config\.json/);
  assert.match(says.join(" "), /3 of your changes aren’t committed.*won’t see those/);
  await make(setups, folder);
  await until("it's made", () => store.teamSetups().length === 0);
  assert.deepEqual(git(folder, "show", "--name-only", "--format=").split("\n").sort(), [".claude/settings.json", ".team/config.json"]);
  assert.equal(git(folder, "status", "--porcelain"), "M a.txt\nM  b.txt\n?? new.txt");
});

test("folders where a team would be a surprise are said in plain words, before anything happens", async (t) => {
  const { dir, user, store, app, git, at, repo, solo } = await setup(t), { setups } = app(), folder = repo("garden"), says = async (path: string) => { const look = await setups.look(path); return look.no ?? look.says.join(" "); };
  mkdirSync(at("plain"));
  writeFileSync(join(at("plain"), "mine.txt"), "x");
  assert.match(await says(at("plain")), /becomes a git repo.*None of your files are in it.*commit the files that they need/);
  mkdirSync(join(folder, "part"));
  assert.match(await says(join(folder, "part")), /part of garden, so the team works in all of ~\/Projects\/garden/);
  assert.match(await says(join(folder, "not-there")), /inside the repo ~\/Projects\/garden/);
  mkdirSync(at("empty"));
  git(at("empty"), "init", "-q", "-b", "main");
  writeFileSync(join(at("empty"), "x.txt"), "x");
  assert.match(await says(at("empty")), /commit the files that they need/);
  assert.match(await says(join(user, "Projects")), /other repos in this folder/);
  git(folder, "checkout", "-q", "--detach");
  assert.match(await says(folder), /isn’t on a branch/);
  git(folder, "checkout", "-q", "main");
  for (const [path, words] of [[user, /not the whole of it/], [dir, /not the whole of it/], ["Projects/x", /Start the folder/], [join(user, "Coordinators", "x"), /belongs to a coordinator/], [join(dir, "teams", "x"), /teams keep their own/]] as const) await assert.rejects(setups.look(path), words);
  // One way of working for each project, whatever path leads there.
  solo("Garden notes", folder);
  symlinkSync(folder, at("another-way"));
  for (const path of [folder, at("another-way")]) await assert.rejects(setups.look(path), /Garden notes already works in that folder/);
  await assert.rejects(setups.look(join(folder, "part")), /just a coordinator/);
  assert.deepEqual([store.teams(), store.teamSetups(), git(folder, "log", "--format=%s")], [[], [], "First"]);
});

test("nothing is made if the folder isn't what the user saw any more", async (t) => {
  const { store, app, git, repo } = await setup(t), { setups } = app(), folder = repo("garden"), { mark } = await setups.look(folder), begin = () => setups.begin({ id: randomUUID(), name: "Garden", goal: "Grow.", folder, mark });
  git(folder, "checkout", "-q", "-b", "other");
  await assert.rejects(begin(), Changed);
  git(folder, "checkout", "-q", "main");
  writeFileSync(join(folder, "a.txt"), "changed");
  await assert.rejects(begin(), Changed);
  assert.deepEqual([store.teamSetups(), git(folder, "log", "--format=%s")], [[], "First"]);
});

test("a team that's already there only comes on the list, as it is", async (t) => {
  const { stand, store, app, git } = await setup(t), { setups } = app(), made = stand.make("trail", { goal: "Work without signal." }), before = git(made.repo, "status", "--porcelain");
  const look = await setups.look(made.repo);
  assert.deepEqual([look.no, look.team], [null, { goal: "Work without signal." }]);
  const id = randomUUID();
  await setups.begin({ id, name: "Trail Map", goal: "", folder: made.repo, mark: look.mark });
  assert.deepEqual([store.teams().map(({ id, place }) => [id, place]), store.teamSetups(), stand.calls, stand.acts.filter((what) => what.do !== "look")], [[[id, made.place]], [], [], []]);
  assert.equal(git(made.repo, "status", "--porcelain"), before);
  await assert.rejects(setups.look(made.repo), /Trail Map already works in that folder/);
});

test("what's missing on the computer, a bad name and an empty goal are said before anything is made", async (t) => {
  const { stand, store, app, solo, at } = await setup(t), { setups } = app(), folder = "~/Projects/weather";
  for (const [answer, words] of [[{ missing: ["openboard"], t3: true }, /Openboard isn’t installed/], [{ missing: [], t3: false }, /no T3 to work in/], [{ missing: [], t3: true, name: false }, /doesn’t know your name/]] as const) {
    stand.says.look = { ok: true, there: false, ...answer } as any;
    const { no, mark } = await setups.look(folder);
    assert.match(no!, words);
    stand.says.look = { ok: true, there: false, ...answer } as any;
    await assert.rejects(setups.begin({ id: randomUUID(), name: "Weather", goal: "x", folder, mark }), words);
  }
  solo("Garden", "/elsewhere");
  const { mark } = await setups.look(folder), begin = (name: string, goal: string) => setups.begin({ id: randomUUID(), name, goal, folder, mark });
  await assert.rejects(begin("garden", "x"), /already a project called Garden/);
  await assert.rejects(begin("Weather", "  "), /Say what should be done/);
  await assert.rejects(begin("", "x"));
  assert.deepEqual([store.teamSetups(), existsSync(at("weather"))], [[], false]);
});

test("two taps, two windows and two names for one folder make one team", async (t) => {
  const { stand, store, app, make } = await setup(t), { setups } = app(), { mark } = await setups.look("~/Projects/weather"), id = randomUUID();
  const one = { id, name: "Weather Desk", goal: "Show the week.", folder: "~/Projects/weather", mark };
  await Promise.all([setups.begin(one), setups.begin(one), setups.begin(one)]);
  await assert.rejects(setups.begin({ ...one, id: randomUUID(), name: "Another" }), /Weather Desk already works in that folder/);
  await until("it's made", () => store.teamSetups().length === 0);
  await setups.begin(one);
  assert.deepEqual([store.teams().length, goals(stand), stand.acts.filter((what) => what.do === "setup").length], [1, ["Show the week."], 1]);
  await assert.rejects(make(setups, "~/Projects/WEATHER", { name: "Third" }));
});

test("a second tap whose look at the folder comes late is the same tap", async (t) => {
  const { store, stand, app, make } = await setup(t), { setups } = app(), folder = "~/Projects/weather", asked = { id: randomUUID() as string, name: "Weather Desk", goal: "Show the week.", folder, mark: (await setups.look(folder)).mark };
  const first = setups.begin(asked);
  stand.slow.look = 300;
  await Promise.all([first, setups.begin(asked)]);
  await until("it's made", () => store.teamSetups().length === 0 && store.teams().length === 1);
  assert.equal(goals(stand).length, 1);
});

test("wherever the app is killed, it goes on from there and nothing is made twice", async (t) => {
  for (const point of ["begun", "folder made", "folder noted", "rules added", "on the list", "started", "goal sent"]) await t.test(point, async (t) => {
    const { stand, store, app, git, at, make } = await setup(t), first = app(point), { id } = await make(first.setups, "~/Projects/weather");
    await first.setups.idle();
    assert.deepEqual(store.teamSetups().map(({ id, problem }) => [id, problem]), [[id, null]], "it waits for the next start");
    const { setups } = app();
    setups.resume();
    await until("it's made", () => store.teamSetups().length === 0);
    assert.deepEqual([store.teams().map((team) => team.id), git(at("weather"), "log", "--format=%s"), stand.all.length], [[id], "Set up the agent team", 1]);
    assert.equal(stand.all[0].keeps.all("select 1 from log where kind='goal'").length, 1);
  });
});

test("a step that fails says why, can be tried again, or taken off the list with everything left as it is", async (t) => {
  const { stand, store, app, git, at, make } = await setup(t), { setups } = app();
  stand.says.start = { no: "missing", what: ["openboard"] };
  const { id } = await make(setups, "~/Projects/weather");
  await until("it says why", () => store.teamSetups()[0]?.problem);
  assert.deepEqual([store.teamSetups()[0].step, /Openboard isn’t installed/.test(store.teamSetups()[0].problem!)], ["coordinator", true]);
  stand.says.start = { no: "failed", said: "SECRET" };
  setups.again(id);
  setups.again(id);
  await until("it failed again", () => /didn’t start/.test(store.teamSetups()[0]?.problem ?? ""));
  assert.doesNotMatch(store.teamSetups()[0].problem!, /SECRET/);
  assert.equal(setups.takeOff(id), true);
  assert.equal(setups.takeOff(id), false);
  assert.deepEqual([store.teams(), store.teamSetups(), git(at("weather"), "log", "--format=%s")], [[], [], "Set up the agent team"]);
  // The same folder can be used again.
  const again = await make(setups, "~/Projects/weather", { name: "Weather Two" });
  await until("it's made", () => store.teamSetups().length === 0 && store.teams().some((team) => team.id === again.id));
});

test("a new folder that someone filled in the meantime is left alone", async (t) => {
  const { store, app, at, make } = await setup(t), first = app("begun"), { id } = await make(first.setups, "~/Projects/weather");
  await first.setups.idle();
  mkdirSync(at("weather"));
  writeFileSync(join(at("weather"), "theirs.txt"), "x");
  const { setups } = app();
  setups.resume();
  await until("it says so", () => store.teamSetups().find((setup) => setup.id === id)?.problem);
  assert.match(store.teamSetups()[0].problem!, /something in this folder now/);
  assert.deepEqual([readdirSync(at("weather")), readFileSync(join(at("weather"), "theirs.txt"), "utf8")], [["theirs.txt"], "x"]);
});

test("folders to choose from are those that no project works in", async (t) => {
  const { store, app, at, repo, solo, stand } = await setup(t), { setups } = app();
  for (const name of ["Garden notes", "Club website", "photo tools"]) mkdirSync(at(name));
  mkdirSync(at(".hidden"));
  writeFileSync(at("a file"), "x");
  solo("Used", repo("used"));
  assert.deepEqual(setups.folders(), ["Club website", "Garden notes", "photo tools"].map((name) => ({ name, folder: `~/Projects/${name}` })));
  assert.deepEqual([store.teams(), stand.acts], [[], []]);
});
