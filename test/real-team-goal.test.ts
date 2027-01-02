// A goal that comes with its plan, with a real team: the user writes what they want, and one tap on the card sets the goal and sends the work out.
// The team is the real program with its real board, git and hooks. Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store as Keeps } from "../team/src/core/store.ts";
import { pidsOf } from "../team/test/pids.ts";
import { missing, WHOLE, world } from "./real-team-world.ts";
import { until } from "./until.ts";

test("a real team takes its first goal and the next ones from what the user writes, and only from a tap on the card that stands there", { skip: missing, timeout: WHOLE }, async (t) => {
  const { first, open, close, pass, status, met, run, git, repo, id, kept } = await world(t, "wishing-engine.ts");
  let app = first;
  const signIn = async () => ({ "x-page-token": (await (await fetch(`${app.base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) })).json() as { token: string }).token });
  let headers = await signIn(), said = 0;
  const post = async (action: string, body: object) => (await fetch(`${app.base}/api/teams/${id}/${action}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  const say = async (text: string, about: string | null = null) => assert.equal(await post("say", { id: `a-message-${++said}`, agent: "coordinator", text, about }), 204);
  const card = () => app.shown().asks.find((ask) => ask.kind === "plan"), goals = () => { const s = new Keeps(join(kept, "team.db"), true); try { return s.all("select 1 from log where kind='goal'").length; } finally { s.close(); } };
  /** The card with this goal on it, as a page would show it. */
  const shows = async (name: string) => { await until(`a card for ${name}`, () => card()?.plan!.goal === `There is a file ${name}.`); return card()!; };
  const start = (one: ReturnType<typeof card>) => post("answer", { card: one!.id, pick: 0, says: one!.says });
  const has = (at: string, ...names: string[]) => assert.deepEqual(git("ls-tree", "--name-only", at).trim().split("\n").filter((file) => file.endsWith(".txt")), names.map((name) => `${name}.txt`));
  /** The branch that the team works in. Each goal has its own. */
  const branch = () => { const s = new Keeps(join(kept, "team.db"), true); try { return s.get("branch")!; } finally { s.close(); } };
  const now = async () => { const { goal, goal_state, tasks } = await status(); return { goal, state: goal_state, open: tasks.filter((task: { state: string }) => task.state !== "done").length }; };

  // The first goal. A yes in words sets nothing, and a card that was replaced does nothing.
  await say("I want apples");
  const apples = await shows("apples");
  assert.equal(apples.plan!.start, null, "there is no result yet, so there's nothing to say about one");
  assert.deepEqual([(await now()).goal, goals()], [null, 0]);
  await say("yes");
  await say("ok, start");
  await say("Rather pears", apples.id);
  const pears = await shows("pears");
  assert.equal(await start(apples), 410);
  assert.deepEqual([(await now()).goal, goals()], [null, 0]);

  // Two taps at once are one. Until the time for Undo is over, nothing is set.
  assert.deepEqual(await Promise.all([start(pears), start(pears)]), [204, 204]);
  assert.deepEqual([(await now()).goal, goals()], [null, 0]);
  pass();
  await until("the work begins", async () => (await now()).goal === "There is a file pears.");
  await met();
  assert.equal(goals(), 1);
  has("team/result", "pears");
  await until("it shows", () => app.shown().state === "Goal met");

  // A thank-you after that is no goal. Then a wish, and the card says that the last result isn't merged.
  await say("Thank you!");
  await say("I want plums");
  const plums = await shows("plums");
  assert.match(plums.plan!.start!, /isn’t merged, so this starts without it/);
  assert.deepEqual([(await now()).state, goals()], ["finished", 1]);

  // The team is stopped while the card waits. A tap says so and isn't kept for later.
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
  assert.equal(await start(plums), 409);
  await run("up");
  await until("it runs, and the card is there again", () => app.shown().state !== "Stopped" && card()?.id === plums.id);
  assert.equal(goals(), 1);

  // Its program dies between the plan and the tap, and the app is opened again. The user merges the last result meanwhile, so the card no longer warns.
  for (const pid of await pidsOf(`daemon.ts ${repo}`)) process.kill(Number(pid), "SIGKILL");
  await until("the crash shows", () => app.shown().state === "Stopped by itself");
  await close();
  git("merge", "-q", "--no-edit", "team/result");
  await run("up");
  app = await open();
  headers = await signIn();
  await until("the card says what's true now", () => card()?.id === plums.id && card()!.plan!.start === null);

  // What the user commits before the tap is in it.
  writeFileSync(join(repo, "mine.txt"), "mine\n");
  git("add", "mine.txt");
  git("commit", "-qm", "mine");
  assert.equal(await start(card()), 204);
  pass();
  await until("the next goal is set", async () => (await now()).goal === "There is a file plums.");
  await met();
  has(branch(), "mine", "pears", "plums");
  has("main", "mine", "pears");

  // A wish that builds on a result that isn't merged. The card says so, and the user's own branch stays as it is.
  await until("it shows that too", () => app.shown().state === "Goal met");
  await say("On top of that cherries");
  const cherries = await shows("cherries"), main = git("rev-parse", "main");
  assert.match(cherries.plan!.start!, /builds on the last result, which isn’t merged yet/);
  assert.equal(await start(cherries), 204);
  pass();
  await until("the third goal is set", async () => (await now()).goal === "There is a file cherries.");
  await met();
  has(branch(), "cherries", "mine", "pears", "plums");
  assert.deepEqual([git("rev-parse", "main"), goals()], [main, 3]);

  // The user sets a goal by itself, and the plan for it brings another one. The card says that it replaces theirs, and Start does that.
  await until("it shows that one too", () => app.shown().state === "Goal met");
  await run("goal", "I want dates");
  const dates = await shows("dates");
  assert.equal(dates.plan!.replaces, "This replaces the goal you set.");
  assert.deepEqual([cherries.plan!.replaces, plums.plan!.replaces, apples.plan!.replaces], [null, null, null], "none was set that they could replace");
  assert.deepEqual([(await now()).goal, goals()], ["I want dates", 4]);
  assert.equal(await start(dates), 204);
  pass();
  await until("the plan's goal is set", async () => (await now()).goal === "There is a file dates.");
  await met();
  assert.equal(goals(), 5);
});
