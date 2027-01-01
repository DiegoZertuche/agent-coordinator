// The app with a real team: what the user writes and taps gets there, and the team keeps working while the app is closed or cut off from T3.
// The team is the real program with its real board, git and hooks. Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { signInAsPerson } from "../team/test/person.ts";
import { pidsOf } from "../team/test/pids.ts";
import { missing, WHOLE, world } from "./real-team-world.ts";
import { Thread } from "./threads.ts";
import { pause, until } from "./until.ts";

test("a real team goes on while the app is closed or cut off from T3", { skip: missing, timeout: WHOLE }, async (t) => {
  const { first, open, close, standin, run, status, met, git, repo } = await world(t, "../team/test/scripted-engine.ts");
  let app = first;
  await run("goal", "add two files");
  await until("and its plan", () => app.shown().asks[0]?.kind === "plan");
  const [ask] = app.shown().asks;
  assert.equal(app.shown().goal, "add two files");
  assert.ok(ask.plan!.briefs.length >= 2 && ask.plan!.briefs.every((brief) => brief.title && brief.line));

  // T3 is gone for the app. What a team does shows all the same, and the app says nothing to it.
  standin.problem = new Error("cut");
  standin.drop();
  await until("the app has lost T3", () => app.link.status !== "connected");
  await run("pause");
  await until("it's paused on the page too", () => app.shown().line.startsWith("Paused."));
  await run("resume");
  await until("and goes on", () => !app.shown().line.startsWith("Paused."));

  // The app is closed, and the person says yes in the team's own board. The work is done without it.
  await close();
  const say = await signInAsPerson(await run("board")), plan = (await status()).asks[0];
  await say("approve", "team/demo", plan.thread);
  await met();
  assert.match(git("log", "--format=%s", "team/result"), /\S/);

  app = await open();
  await until("the app shows what became of it", () => app.shown().state === "Goal met");
  assert.match(app.teams.of(app.shown().id).team!.reports.at(-1)!.text, /team\/result/);
  assert.deepEqual([...new Set(app.shown().briefs.map((brief) => brief.state))], ["done"]);
  assert.ok(app.shown().agents.some((agent) => agent.steps.length > 0));

  // It dies while the app is open. Then it's started again, and stopped as it should be.
  for (const pid of await pidsOf(`daemon.ts ${repo}`)) process.kill(Number(pid), "SIGKILL");
  await until("the crash shows", () => app.shown().state === "Stopped by itself");
  assert.equal(app.shown().goal, "add two files");
  await run("up");
  await until("it's back", () => app.shown().state === "Goal met");
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
});

test("what the user writes reaches the agent of a real team, its answer shows, and only their tap approves a plan, once", { skip: missing, timeout: WHOLE }, async (t) => {
  const { first: app, pass, status, standin, run, repo, id, kept } = await world(t, "talking-engine.ts");
  const signin = await fetch(`${app.base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token }, post = async (action: string, body: object) => (await fetch(`${app.base}/api/teams/${id}/${action}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  const say = (key: string, text: string, about: string | null = null, agent = "coordinator") => post("say", { id: `a-message-${key}`, agent, text, about });
  const woken = (): { id: string; text: string }[] => (existsSync(join(kept, "woken.jsonl")) ? readFileSync(join(kept, "woken.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const got = (text: string) => woken().filter((one) => one.text.includes(text)), shows = (agent: string) => app.talks.of(id, agent)!.items.map((item) => `${item.who}: ${item.text}${item.waiting ? " (unread)" : ""}`);
  const planned = () => app.shown().asks.find((ask) => ask.kind === "plan")?.id, plan = async () => { await until("a plan", planned); return planned()!; };

  // The agents' sessions are threads in the stand-in, where each answers what it was woken with.
  standin.folders = [{ id: "t3-demo", workspaceRoot: repo }];
  const thread = Object.assign(new Thread(), { projectId: "t3-demo" });
  standin.threads.set("coordinator", thread);
  const answers = (text: string, answer: string) => { thread.now = Date.now(); thread.ask(got(text)[0].text, { from: "note" }).says(answer).end(); standin.push("coordinator"); };

  // What they want is a message, and the plan brings the goal along. Nothing is set yet.
  assert.equal(await say("wish", "Please add two files."), 204);
  const one = await plan();
  assert.equal(app.shown().asks.find((ask) => ask.id === one)!.plan!.goal, "add two files");
  assert.equal((await status()).goal, null);

  // A message: once, also when it's sent again, in the session of the agent it's for, and with its answer in the app.
  assert.deepEqual([await say("how", "ok, how long will it take?"), await say("how", "ok, how long will it take?")], [204, 204]);
  await until("the coordinator has it", () => got("how long will it take?").length > 0);
  assert.deepEqual(got("how long will it take?").map((one) => one.id), ["coordinator"]);
  answers("how long will it take?", "An hour.");
  await until("its answer shows", () => shows("coordinator").slice(-2).join() === "me: ok, how long will it take?,them: An hour.");

  // Words don't approve, not even "ok" as a change. That takes the plan back, and its button counts for nothing any more.
  assert.equal(planned(), one);
  assert.equal(await say("ok", "ok", one), 204);
  await until("the plan is gone", () => !planned());
  assert.equal((await status()).tasks.length, 0);
  assert.equal(await post("answer", { card: one, pick: 0 }), 410);
  // Its script does nothing about that. Without a goal nothing is left undone, so the team asks nobody about it either.
  await until("the coordinator has it", () => got("No goal is set now").some((one) => /asked for changes|answering "here is the plan/.test(one.text)));
  assert.deepEqual([app.shown().asks, (await status()).goal], [[], null]);
  assert.equal(await say("again", "Then add two files, as before."), 204);

  // The tap: two of them are one, and the work begins.
  const two = await plan(), { says } = app.shown().asks.find((ask) => ask.id === two)!;
  assert.notEqual(two, one);
  assert.deepEqual([await post("answer", { card: two, pick: 0, says }), await post("answer", { card: two, pick: 0, says })], [204, 204]);
  assert.equal((await status()).tasks.length, 0, "it waits for Undo");
  pass();
  await until("the work begins", async () => (await status()).tasks.length > 0);
  assert.equal((await status()).goal, "add two files");
  await until("the coordinator knows", () => got("approved the plan").length > 0);
  await pause(1000);
  assert.equal(got("approved the plan").length, 1);
  assert.equal(await post("answer", { card: two, pick: 0, says }), 204, "the same tap again changes nothing");

  // Nothing is swallowed by a team that's stopped.
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
  assert.equal(await say("late", "Are you there?"), 409);
  assert.equal(got("Are you there?").length, 0);
});
