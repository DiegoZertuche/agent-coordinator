import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { MADE } from "./made-teams.ts";
import { StandTeams, type StandTeam } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

async function setup(t: TestContext) {
  const dir = temp(t), stand = await new StandTeams(dir).listen(), standin = new Standin(), store = new Store(join(dir, "data"));
  store.addProject(standin.add("mine", new Thread().ask("One").says("First.").end()));
  const add = (name: string, team: StandTeam) => store.addTeam({ name, repo: team.repo, place: team.place }).id;
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", teamHome: stand.home, teamEvery: 20, every: 5, noteWait: 3_600_000 });
  const base = await app.web.listen();
  app.start();
  t.after(async () => { await app.stop(); await stand.close(); store.close(); });
  const signin = await fetch(`${base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token };
  /** Reads the live feed and puts it together as the page does. */
  async function live() {
    const stop = new AbortController(), response = await fetch(`${base}/api/live`, { headers, signal: stop.signal }), lines: any[] = [], teams = new Map<string, any>();
    t.after(() => stop.abort());
    (async () => {
      let rest = "";
      for await (const chunk of response.body!) {
        const all = (rest + Buffer.from(chunk).toString()).split("\n");
        rest = all.pop()!;
        for (const line of all.filter(Boolean).map((one) => JSON.parse(one))) {
          lines.push(line);
          for (const team of line.teams) teams.set(team.id, team);
        }
      }
    })().catch(() => {});
    return { lines, teams };
  }
  return { stand, store, add, base, headers, live, app, standin };
}

test("the page gets the teams on the list, in order, and then only the ones that change", async (t) => {
  const { stand, add, live } = await setup(t), one = stand.make("weather", MADE["Weather Desk"]), two = stand.make("choir", MADE["Choir Site"]);
  const ids = [add("Weather Desk", one), add("Choir Site", two)], { lines, teams } = await live();
  await until("both are there", () => ids.every((id) => teams.get(id)?.goal));
  assert.deepEqual(lines[0].teamList, ids);
  assert.deepEqual(lines[0].list, ["mine"]);
  assert.deepEqual([teams.get(ids[0]).state, teams.get(ids[1]).state], ["5 at work", "Goal met"]);
  await pause(100);
  const before = lines.length;
  one.step("engineer-1", "Drew the last day");
  await until("the new step", () => teams.get(ids[0]).agents.find((agent: any) => agent.id === "engineer-1").steps.at(-1) === "Drew the last day");
  assert.deepEqual([...new Set(lines.slice(before).flatMap((line) => line.teams.map((team: any) => team.id)))], [ids[0]]);
});

test("a team that isn't on the list is never sent, and nothing of a team that the page doesn't show is", async (t) => {
  const { stand, add, live } = await setup(t), one = stand.make("listed", MADE["Recipe Box"]);
  stand.make("another", { goal: "SECRET OF ANOTHER TEAM", agents: [{ name: "coordinator" }] });
  const id = add("Recipe Box", one), { lines, teams } = await live();
  await until("it's there", () => teams.get(id)?.goal);
  const all = JSON.stringify(lines);
  for (const word of ["SECRET OF ANOTHER TEAM", "THE-KEY-OF-THE-PERSON", "HASH-OF-A-KEY", "session-engineer-1", one.repo, one.place, stand.home]) assert.equal(all.includes(word), false, word);
});

test("a team taken off the list leaves the page", async (t) => {
  const { stand, add, live, store } = await setup(t), one = stand.make("one", MADE["Choir Site"]), id = add("One", one), { lines, teams } = await live();
  await until("it's there", () => teams.get(id)?.goal);
  store.removeTeam("One");
  await until("it's gone", () => lines.at(-1).teamList?.length === 0);
});

test("a team that can't be read says so, and holds nothing else up", async (t) => {
  const { stand, add, live, standin } = await setup(t), bad = stand.make("bad"), good = stand.make("good", MADE["Weather Desk"]);
  bad.spoil();
  const ids = [add("Bad", bad), add("Good", good)], { lines, teams } = await live();
  await until("both say what's known", () => teams.get(ids[0])?.state === "Can’t be read" && teams.get(ids[1])?.goal);
  standin.threads.get("thread-mine")?.ask("Two").says("Second.").end();
  standin.push("mine");
  await until("the coordinator's chat goes on", () => JSON.stringify(lines).includes("Second."));
});

test("without a sign-in there are no teams", async (t) => {
  const { stand, add, base } = await setup(t);
  add("One", stand.make("one", MADE["Choir Site"]));
  const response = await fetch(`${base}/api/live`);
  assert.equal(response.status, 401);
  assert.equal((await response.text()).includes("singers"), false);
});

test("nobody looks, so no team is read", async (t) => {
  const { stand, add, app } = await setup(t), id = add("One", stand.make("one", MADE["Choir Site"]));
  await pause(200);
  assert.deepEqual(app.teams.of(id), { run: null, problem: null, team: null, old: false });
});
