import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  const app = parts({ store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(dir, "homes"), user: dir, coord: "coord", teamHome: stand.home, act: stand.act, t3Home: stand.t3Home, teamEvery: 20, every: 5, noteWait: 3_600_000 });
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

const ONE = { key: "a", role: "engineer", title: "One", done: "it works" };
const ODD: [string, (team: StandTeam) => void, string][] = [
  ["a plan whose body is a list", (team) => plans(team, { briefs: [{ ...ONE, body: ["First this", "then that"] }] }), "Has a plan for you"],
  ["a plan with a file that's an object", (team) => plans(team, { briefs: [{ ...ONE, files: [{ path: "a.ts" }] }] }), "Has a plan for you"],
  ["an empty plan", (team) => plans(team, {}), "Has a plan for you"],
  ["a plan with a piece that never ends", (team) => plans(team, { briefs: [{ ...ONE, done: undefined }] }), "Has a plan for you"],
  ["a brief that isn't text", (team) => { team.keeps.run("update tasks set body=? where id=?", new Uint8Array([1, 2]), team.brief({ title: "One", done: "it works" })); }, "Can’t be read"],
];
function plans(team: StandTeam, plan: object) { team.keeps.set("plan", JSON.stringify(plan)); team.ask("here is the plan.", "plan"); }

for (const [what, spoil, state] of ODD) test(`${what} costs only that team, on an open page and on a new one`, async (t) => {
  const { stand, add, live, standin } = await setup(t), bad = stand.make("bad", MADE["Choir Site"]), good = stand.make("good", MADE["Weather Desk"]);
  const ids = [add("Bad", bad), add("Good", good)], open = await live();
  await until("both are there", () => ids.every((id) => open.teams.get(id)?.goal));
  spoil(bad);
  await until("it says so", () => open.teams.get(ids[0]).state === state);
  const fresh = await live();
  await until("a new page has both", () => fresh.teams.get(ids[0])?.state === state && fresh.teams.get(ids[1])?.goal);
  good.step("engineer-1", "Went on");
  standin.threads.get("thread-mine")?.ask("Two").says("Second.").end();
  standin.push("mine");
  for (const { lines, teams } of [open, fresh]) {
    await until("the other team goes on", () => teams.get(ids[1]).agents.some((agent: any) => agent.steps.at(-1) === "Went on"));
    await until("the coordinator's chat goes on", () => JSON.stringify(lines).includes("Second."));
  }
});

test("a team that couldn't be read is back once it can be", async (t) => {
  const { stand, add, live } = await setup(t), made = stand.make("one", MADE["Choir Site"]), id = add("One", made), { teams } = await live(), brief = made.brief({ title: "One", done: "it works" });
  made.keeps.run("update tasks set body=? where id=?", new Uint8Array([1, 2]), brief);
  await until("it says so", () => teams.get(id)?.state === "Can’t be read");
  made.keeps.run("update tasks set body='Done when: it works' where id=?", brief);
  await until("it's back", () => teams.get(id).state === "Goal met" && teams.get(id).goal);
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
  assert.deepEqual(app.teams.of(id), { run: null, problem: null, team: null, old: false, since: null, shares: false, writes: null, brings: null });
});

test("a signed-in page can make, start, stop and set a team, and nobody else can", async (t) => {
  const { stand, store, add, base, headers, live } = await setup(t), made = stand.make("trail", { goal: "Work without signal.", agents: [{ name: "coordinator" }] }), id = add("Trail Map", made);
  const post = async (path: string, body: object = {}, how: Record<string, string> = headers) => { const response = await fetch(`${base}/api/${path}`, { method: "POST", headers: how, body: JSON.stringify(body) }); return [response.status, response.status === 204 ? "" : await response.json()] as [number, any]; };
  const { lines, teams } = await live(), top = () => lines.at(-1), is = () => teams.get(id)?.power.is;
  await until("it's there", () => is() === "up" && top().t3);
  const all = ["new/look", "new/team", "t3/connect", "t3/disconnect", ...["start", "stop", "pause", "resume", "set", "github", "off"].map((does) => `teams/${id}/${does}`)];
  for (const path of all) for (const how of [{}, { "x-page-token": "wrong" }]) assert.equal((await post(path, { folder: "~/x" }, how as any))[0], 401, path);
  assert.equal((await fetch(`${base}/api/new/folders`)).status, 401);
  assert.deepEqual([stand.acts, stand.calls], [[], []]);
  for (const does of ["start", "stop", "pause", "set", "github", "off"]) assert.equal((await post(`teams/${stand.make(`other-${does}`).place}/${does}`))[0], 404);

  assert.deepEqual(await post(`teams/${id}/stop`, { of: made.self }), [204, ""]);
  await until("it's stopped", () => is() === "stopped");
  assert.deepEqual([teams.get(id).state, /team-next|npm/.test(teams.get(id).line)], ["Stopped", false]);
  stand.says.start = { no: "missing", what: ["openboard"] };
  await post(`teams/${id}/start`, { of: made.self });
  await until("it says why", () => /Openboard isn’t installed/.test(teams.get(id).power.problem ?? ""));
  await post(`teams/${id}/start`, { of: made.self });
  await until("it runs", () => is() === "up" && teams.get(id).power.problem === null);
  await post(`teams/${id}/pause`, { of: made.self });
  await until("it's paused", () => teams.get(id).power.paused);
  assert.deepEqual(await post(`teams/${id}/set`, { of: made.self, limit: "max_working", value: 9 }), [204, ""]);
  await until("the limit is there", () => teams.get(id).set.limits.max_working === 9);
  assert.equal((await post(`teams/${id}/set`, { of: made.self, limit: "max_working", value: 100_000 }))[0], 400);
  for (const does of ["start", "stop", "pause", "resume", "set"]) for (const other of [undefined, "0123456789abcdef"]) assert.match((await post(`teams/${id}/${does}`, { of: other, prs: true }))[1].error ?? "", /started over/, does);
  assert.equal(is(), "up");
  assert.deepEqual(await post(`teams/${id}/github`), [200, { remote: true, gh: "ready", account: "made-up-name", key: null }]);
  assert.equal((await post(`teams/${id}/off`))[0], 409, "it's still there, so it isn't taken off by a page that's behind");

  assert.deepEqual(await post("t3/connect"), [204, ""]);
  await until("it's connected", () => lines.findLast((line) => line.t3)?.t3.is === "on");

  const looked = (await post("new/look", { folder: "~/fresh" }))[1], setup_ = { id: randomUUID() as string, name: "Fresh", goal: "Do it.", folder: "~/fresh" };
  assert.equal((await post("new/look", { folder: 5 }))[0], 400);
  assert.deepEqual([(await post("new/team", { ...setup_, mark: "another" }))[0], (await post("new/team", { ...setup_, goal: "x".repeat(100_001), mark: looked.mark }))[1].field], [409, "goal"]);
  for (const goal of [undefined, null, 5]) assert.equal((await post("new/team", { ...setup_, goal, mark: looked.mark }))[0], 400, "a goal that’s left empty is an empty text");
  assert.deepEqual(await post("new/team", { ...setup_, mark: looked.mark }), [204, ""]);
  await until("it's on the list", () => teams.get(setup_.id)?.goal === "Do it." && store.teamSetups().length === 0);
  const empty = { id: randomUUID() as string, name: "Quiet", goal: "", folder: "~/quiet" }, told = stand.calls.length;
  assert.deepEqual(await post("new/team", { ...empty, mark: (await post("new/look", { folder: empty.folder }))[1].mark }), [204, ""]);
  await until("the one without a goal is there", () => store.teamSetups().length === 0 && teams.get(empty.id)?.power?.is === "up");
  assert.deepEqual([teams.get(empty.id).goal, stand.calls.length], [null, told]);
  assert.doesNotMatch(JSON.stringify(lines), /THE-KEY/, "no key is in what the page gets");
});
