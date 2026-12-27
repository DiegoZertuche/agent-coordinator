import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { names } from "../src/copy.ts";
import { config as read } from "../src/config.ts";
import { add, remove } from "../src/main.ts";
import { Setups } from "../src/setup.ts";
import { Store } from "../src/store.ts";
import { StandTeams } from "./stand-teams.ts";
import { temp } from "./temp.ts";

/** Nothing here may ask T3 for anything, or ask anyone. */
async function setup(t: TestContext) {
  const dir = realpathSync(temp(t)), stand = await new StandTeams(dir).listen(), printed: string[] = [];
  t.after(() => stand.close());
  const io = { print: (text: string) => { printed.push(text); }, open: () => assert.fail("opened"), ask: async () => assert.fail("asked") };
  const config = { ...read({ COORDINATOR_DIR: join(dir, "data"), AGENT_TEAM_HOME: stand.home }), t3Url: null };
  const teams = () => { const store = new Store(config.dir); try { return store.teams(); } finally { store.close(); } };
  const run = (...args: string[]) => add(config, args, io as never, async () => assert.fail("asked T3"));
  return { dir, stand, config, printed, teams, run, off: (name: string) => remove(config, ["--name", name], io as never) };
}

test("a team that exists is added by its folder, without T3 and without changing the team", async (t) => {
  const { stand, run, teams, printed } = await setup(t), made = stand.make("trail", { goal: "Work without signal." });
  mkdirSync(join(made.repo, "sub"));
  const before = [readdirSync(made.dir).filter((name) => !/-(wal|shm)$/.test(name)), readFileSync(join(made.dir, "person.key"), "utf8")];
  assert.equal(await run("--name", "Trail Map", "--team", join(made.repo, "sub")), true);
  const [{ id, seat, ...rest }] = teams();
  assert.deepEqual(rest, { name: "Trail Map", repo: made.repo, place: made.place });
  assert.match(printed.at(-1)!, /^Added Trail Map\. /);
  assert.equal(await run("--name", "Trail Map", "--team", made.repo), true);
  assert.equal(printed.at(-1), "Trail Map is already on the list.");
  assert.equal(await run("--name", "Trails", "--team", `${made.repo}/`), true);
  assert.equal(printed.at(-1), "Changed Trails.");
  assert.deepEqual(teams(), [{ id, seat, ...rest, name: "Trails" }]);
  assert.deepEqual([readdirSync(made.dir).filter((name) => !/-(wal|shm)$/.test(name)), readFileSync(join(made.dir, "person.key"), "utf8")], before);
});

test("a stopped team can be added, and the same one by a link to its folder is the same one", async (t) => {
  const { dir, stand, run, teams } = await setup(t), made = stand.make("bike", { goal: "Sort repairs.", run: "stopped" });
  symlinkSync(made.repo, join(dir, "link"));
  assert.equal(await run("--name", "Bike Shop", "--team", join(dir, "link")), true);
  await run("--name", "Bike Shop", "--team", made.repo);
  assert.equal(teams().length, 1);
});

test("what isn't a team is refused in one line, and nothing is added", async (t) => {
  const { dir, stand, run, teams, printed } = await setup(t), made = stand.make("one"), empty = join(dir, "empty");
  mkdirSync(empty);
  writeFileSync(join(dir, "file"), "");
  const { team } = names();
  for (const [args, line] of [
    [["--name", "A", "--team", empty], `There is no team in that folder. If it should have one, start it there first: ${team} up`],
    [["--name", "A", "--team", join(dir, "nowhere")], `There is no team in that folder. If it should have one, start it there first: ${team} up`],
    [["--name", "A", "--team", "repos/one"], "Give the team's folder in full, starting with / or ~/."],
    [["--name", "A".repeat(41), "--team", made.repo], "A name can have at most 40 letters."],
    [["--name", "A\nB", "--team", made.repo], "A name has to fit on one line."],
    [["--team", made.repo], /^Use it like this: npm run add/],
    [["--name", "A", "--team", made.repo, "--thread", "t"], /^Use it like this: npm run add/],
    [["--name", "A", "--team", made.repo, "--project", "p"], /^Use it like this: npm run add/],
  ] as [string[], string | RegExp][]) {
    assert.equal(await run(...args), false, args.join(" "));
    typeof line === "string" ? assert.equal(printed.at(-1), line) : assert.match(printed.at(-1)!, line);
  }
  assert.deepEqual(teams(), []);
});

test("no two projects have the same name, whatever they are", async (t) => {
  const { dir, stand, config, run, teams, printed } = await setup(t), one = stand.make("one"), two = stand.make("two");
  const store = new Store(config.dir);
  store.addProject({ id: "p", name: "Juniper", t3ProjectId: "p", threadId: "t", threadProjectId: "p" });
  assert.equal(await run("--name", "juniper", "--team", one.repo), false);
  assert.equal(printed.at(-1), "There is already a project called Juniper.");
  await run("--name", "Trail Map", "--team", one.repo);
  assert.equal(await run("--name", "trail map", "--team", two.repo), false);
  assert.equal(teams().length, 1);
  const setups = new Setups({ store, gate: null as never, files: null as never, dir: config.dir, homes: join(dir, "homes"), user: dir });
  assert.throws(() => setups.begin({ id: randomUUID(), name: "Trail map", purpose: "x", folder: "~/new" }), /There is already a project called Trail Map/);
  store.close();
});

test("remove takes a team off the list and leaves the team alone", async (t) => {
  const { stand, run, teams, printed, off } = await setup(t), made = stand.make("one", { goal: "One." });
  await run("--name", "One", "--team", made.repo);
  assert.equal(off("One"), true);
  assert.equal(printed.at(-1), "Removed One from this app's list. The team itself goes on as it is.");
  assert.deepEqual(teams(), []);
  assert.equal(made.keeps.get("goal"), "One.");
  assert.ok(readdirSync(made.dir).includes("port"));
  assert.equal(off("One"), false);
});

test("faces of teams differ as long as there are enough, and stay when another team goes", async (t) => {
  const store = new Store(join(temp(t), "data"));
  const seats = Array.from({ length: 9 }, (_, i) => store.addTeam({ name: `T${i}`, repo: `/${i}`, place: `t${i}-00000000` }).seat);
  assert.equal(new Set(seats).size, 9);
  assert.equal(seats[0], 8);
  store.removeTeam("T3");
  assert.deepEqual(store.teams().map(({ seat }) => seat), seats.toSpliced(3, 1));
  assert.equal(store.addTeam({ name: "New", repo: "/n", place: "n-00000000" }).seat, seats[3]);
  store.close();
});
