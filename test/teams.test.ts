import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NotAllowed } from "../src/gate.ts";
import { Store } from "../src/store.ts";
import { Teams } from "../src/teams.ts";
import { StandTeams, type StandTeam } from "./stand-teams.ts";
import { temp } from "./temp.ts";
import { pause, timers, until } from "./until.ts";

/** An app with these teams on its list, and the door to them. */
async function setup(t: TestContext, options: Partial<ConstructorParameters<typeof Teams>[0]> = {}) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), store = new Store(join(dir, "data"));
  const door = new Teams({ store, session: false, home: stand.home, every: 20, ...options });
  t.after(async () => { await door.stop(); await stand.close(); store.close(); });
  const add = (team: StandTeam, name: string) => store.addTeam({ name, repo: team.repo, place: team.place }).id;
  return { dir, stand, store, door, add };
}

test("a team is read while someone looks, and what changes in it is news", async (t) => {
  const { stand, door, add } = await setup(t), made = stand.make("trail", { goal: "Work without signal." }), id = add(made, "Trail Map");
  assert.deepEqual(door.of(id), { run: null, problem: null, team: null, old: false, since: null, shares: false, writes: null, brings: null }, "nothing is said about it before it was read");
  const leave = door.watch();
  await until("it's read", () => door.of(id).team?.goal === "Work without signal.");
  assert.equal(door.of(id).run, "up");
  let news = 0;
  door.on("change", () => news++);
  await pause(100);
  assert.equal(news, 0, "nothing changed");
  made.keeps.set("goal", "Something else.");
  await until("the new goal", () => door.of(id).team?.goal === "Something else.");
  // Nobody looks any more as soon as a read has ended. One that's still under way would go on to its end, and see what comes next.
  let left = false;
  door.on("change", () => { if (door.of(id).run === "stopped") { leave(); left = true; } });
  made.stop();
  await until("it's stopped", () => left);
  assert.equal(door.of(id).team?.goal, "Something else.");
  leave();
  made.up();
  made.keeps.set("goal", "Nobody sees this.");
  await pause(150);
  assert.equal(door.of(id).team?.goal, "Something else.", "it isn't read while nobody looks");
});

test("only a team on the list can be asked for, and only those are read", async (t) => {
  const { stand, store, door, add } = await setup(t), one = stand.make("one", { goal: "One." }), other = stand.make("other", { goal: "Other." }), id = add(one, "One");
  const asked: string[] = [];
  door.on("asked", (place: string) => asked.push(place));
  door.watch();
  await until("it's read", () => door.of(id).team !== null);
  assert.deepEqual([...new Set(asked)], [one.place]);
  for (const wrong of [other.place, one.place, "nothing", ""]) assert.throws(() => door.of(wrong), NotAllowed);
  store.removeTeam("One");
  assert.throws(() => door.of(id), NotAllowed);
  const before = asked.length;
  await pause(100);
  assert.equal(asked.length, before, "and it isn't read any more");
});

test("looking at a team never opens the key of its person", async (t) => {
  const { stand, door, add } = await setup(t), made = stand.make("one", { goal: "One.", agents: [{ name: "coordinator" }] }), id = add(made, "One");
  rmSync(join(made.dir, "person.key"));
  door.watch();
  await until("it's read without a key", () => door.of(id).team !== null);
  assert.doesNotMatch(JSON.stringify(door.of(id)), /KEY/);
  assert.doesNotMatch(readFileSync(new URL("../team/src/show.ts", import.meta.url), "utf8"), /person\.key/);
  for (const file of readdirSync(new URL("../src/", import.meta.url))) if (file !== "teams.ts") assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /["'`]person\.key/, file);
});

test("one that can't be read says why, keeps what was last known, and holds up nobody", async (t) => {
  const { stand, door, add } = await setup(t), fine = stand.make("fine", { goal: "Fine." }), broken = stand.make("broken", { goal: "Broken." }), a = add(fine, "Fine"), b = add(broken, "Broken");
  door.watch();
  await until("both are read", () => door.of(a).team && door.of(b).team);
  broken.keeps.db.exec("pragma user_version=99");
  await until("the other version is noticed", () => door.of(b).problem === "version");
  assert.equal(door.of(b).team?.goal, "Broken.");
  rmSync(broken.dir, { recursive: true });
  await until("it's gone", () => door.of(b).problem === "gone");
  fine.keeps.set("goal", "Still fine.");
  await until("the other one goes on", () => door.of(a).team?.goal === "Still fine.");
});

test("it says how a team's program is", async (t) => {
  const { stand, door, add } = await setup(t), made = stand.make("one", { goal: "One.", run: "crashed" }), id = add(made, "One"), run = (is: string) => until(is, () => door.of(id).run === is);
  door.watch();
  await run("crashed");
  writeFileSync(join(made.dir, "starting"), String(process.pid));
  await run("starting");
  made.up();
  await run("up");
  stand.silent = true;
  await run("quiet");
});

/** A program that hangs on one team, or dies on it, and answers for all others. */
const program = (dir: string, onBad: string) => {
  const path = join(dir, "reader.ts");
  writeFileSync(path, `import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, place } = JSON.parse(line);
  console.log(JSON.stringify({ id, now: "reading" }));
  if (place === "bad") { ${onBad} }
  console.log(JSON.stringify({ id, run: "up", stamp: String(Math.random()), team: { goal: place } }));
}).on("close", () => process.exit(0));`);
  return path;
};
// Only the one that hangs is waited for. The time for that also counts for the program's own start, so it's over when the test says so: each time the program hangs, and at no other.
const PATIENCE = 987_654;
for (const [how, what] of [["hangs", "writeFileSync(process.argv[1] + \".hangs\", \"\"); for (;;);"], ["ends", "process.exit(1);"]] as const) {
  test(`a team on which reading ${how} is marked, and the others are still read`, async (t) => {
    const waits = timers(t, PATIENCE), { dir, store } = await setup(t), path = program(dir, what), hangs = `${path}.hangs`, door = new Teams({ store, session: false, home: dir, every: 20, patience: PATIENCE, program: path });
    t.after(() => door.stop());
    const bad = store.addTeam({ name: "Bad", repo: "/bad", place: "bad" }).id, good = store.addTeam({ name: "Good", repo: "/good", place: "good" }).id;
    door.watch();
    await until("the bad one is marked and the good one is there", async () => {
      if (existsSync(hangs)) {
        rmSync(hangs);
        await pause(20);
        await new Promise(setImmediate); // what it said before that has been read by then, also when this program stood still
        waits.over();
      }
      return door.of(bad).problem === "unreadable" && door.of(good).team?.goal === "good";
    });
    assert.equal(door.of(good).problem, null);
  });
}

test("without its program every team says that it can't be read, and nothing else breaks", async (t) => {
  const { dir, store } = await setup(t), door = new Teams({ store, session: false, home: dir, every: 20, program: join(dir, "nothing.ts") }), id = store.addTeam({ name: "One", repo: "/one", place: "one" }).id;
  t.after(() => door.stop());
  door.watch();
  await until("it says so", () => door.of(id).problem === "unreadable");
});

test("it finds the team of a folder for whoever adds it", async (t) => {
  const { dir, stand, door } = await setup(t), made = stand.make("one");
  assert.deepEqual(await door.find(made.repo), { repo: made.repo, place: made.place, there: true });
  made.close();
  rmSync(made.dir, { recursive: true });
  assert.equal((await door.find(made.repo))?.there, false);
  assert.equal(await door.find(dir), null);
  stand.all.length = 0;
});
