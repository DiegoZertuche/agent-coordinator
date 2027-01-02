// An old question that the user doesn't need any more, with a real team: it holds up the end of the goal, and one tap puts it away.
// The team is the real program with its real board, git and hooks. Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PUT_AWAY } from "../src/team-answers.ts";
import { Store as Keeps } from "../team/src/core/store.ts";
import { missing, WHOLE, world } from "./real-team-world.ts";
import { pause, until } from "./until.ts";

test("an old question holds up the end of a goal until the user puts it away, and then its agent goes on without taking that for a yes", { skip: missing, timeout: WHOLE }, async (t) => {
  const { first: app, pass, status, met, run, id, kept } = await world(t, "leaving-engine.ts"), signin = await fetch(`${app.base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token }, post = async (action: string, body: object) => (await fetch(`${app.base}/api/teams/${id}/${action}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  const ask = () => app.shown().asks[0], put = () => post("answer", { card: ask().id, pick: -1, says: null }), heard = () => readFileSync(join(kept, "woken.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { id: string; text: string });
  const keeps = <T>(read: (s: Keeps) => T) => { const s = new Keeps(join(kept, "team.db"), true); try { return read(s); } finally { s.close(); } };

  await run("goal", "There are apples.");
  await until("a plan", () => ask()?.kind === "plan");
  assert.equal(await put(), 410, "a plan can't be put away");
  assert.equal(await post("answer", { card: ask().id, pick: 0, says: null }), 204);
  pass();
  await until("the question", () => ask()?.q === "May I delete the old pictures too?");
  assert.equal(await put(), 410, "nor what still stands in the chat");
  await until("all the work is done", async () => { const { tasks } = await status(); return tasks.length === 1 && tasks[0].state === "done"; });

  // Words put nothing away, in the chat or on the board. They only move on from it.
  assert.equal(await post("say", { id: "a-message-1", agent: "coordinator", text: "Not needed any more", about: null }), 204);
  await until("it has left the chat", () => ask().away);
  const { thread } = (await status()).asks[0];
  await until("the team has read its own question on the board", () => keeps((s) => s.one("select 1 from posts where thread=?", thread) !== undefined));
  assert.equal(await post("post", { id: "a-message-2", thread, text: "Not needed any more" }), 200);
  await until("the coordinator has both", () => heard().filter((one) => one.id === "coordinator").map((one) => one.text).join("\n").split("Not needed any more").length === 3); // the team can hand over both at once
  await pause(1500); // fifteen rounds of the team
  const ends = () => heard().some(({ text }) => /Every brief is done/.test(text));
  assert.deepEqual([(await status()).goal_state, app.shown().state, ends()], ["active", "Asks you", false], "it waits");

  assert.deepEqual(await Promise.all([put(), put()]), [204, 204]);
  assert.equal(ends(), false, "Undo still can");
  pass();
  await met();
  const told = heard().filter(({ text }) => text.includes(PUT_AWAY));
  assert.deepEqual(told.map((one) => one.id), ["coordinator"], "whoever asked hears it, once");
  assert.match(told[0].text, /From your person, answering "May I delete the old pictures too\? I would\."/);
  assert.equal(ends(), true);
  assert.deepEqual(keeps((s) => [s.all("select answer from asks where kind='question'").map(({ answer }) => answer), s.all("select 1 from log where kind='plan.approved'").length]), [[PUT_AWAY], 1], "and nothing was approved with it");
  await until("nothing needs the user", () => app.shown().state === "Goal met" && app.shown().asks.length === 0);
});
