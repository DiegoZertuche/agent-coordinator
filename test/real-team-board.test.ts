// The team's board in the app, with a real team and a real Openboard: what the user writes in one place is in the other, once, and nothing written there approves anything unless it was on Openboard's own page.
// Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { signInAsPerson } from "../team/test/person.ts";
import { missing, WHOLE, world } from "./real-team-world.ts";
import { pause, until } from "./until.ts";

test("the app's board is the real team's board, and words from there reach its agents once and approve nothing", { skip: missing, timeout: WHOLE }, async (t) => {
  const { first: app, status, met, run, id, kept } = await world(t, "talking-engine.ts"), got: string[] = [];
  const signin = await fetch(`${app.base}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(app.web.signInLink()).hash.slice(1) }) });
  const headers = { "x-page-token": (await signin.json() as { token: string }).token };
  const call = async (path: string, body?: object): Promise<[number, any]> => {
    const response = await fetch(`${app.base}/api/teams/${id}/${path}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) }), text = await response.text();
    got.push(text);
    return [response.status, text && JSON.parse(text)];
  };
  const write = (key: string, text: string, thread: string | null) => call("post", { id: `a-message-${key}`, thread, text });
  const board = async (): Promise<{ id: string; title: string; line: string }[]> => (await call("board"))[1].threads;
  const thread = async (of: string): Promise<{ who: string; name?: string; text?: string; html?: string }[]> => (await call(`board?thread=${encodeURIComponent(of)}`))[1].items;
  const says = async (of: string) => (await thread(of)).map((item) => (item.who === "me" ? `you: ${item.text}` : `${item.name}: ${item.html!.replace(/<[^>]*>/g, "").trim()}`));
  const heard = (text: string) => (existsSync(join(kept, "woken.jsonl")) ? readFileSync(join(kept, "woken.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { id: string; text: string }) : []).filter((one) => one.text.includes(text)).map((one) => one.id);

  // A thread from the app. It's there once, also when the page asks again because it never heard.
  const [first, again] = [await write("one", "Which names will they get?", null), await write("one", "Which names will they get?", null)];
  assert.equal(first[0], 200); assert.deepEqual(again, first);
  const mine = first[1].thread as string;
  await until("it's on the app's board", async () => (await board()).some((row) => row.id === mine));
  assert.deepEqual((await board()).filter((row) => row.title === "Which names will they get?").map((row) => row.line), ["From you, no replies"]);
  assert.equal((await run("read", "--thread", mine)).split("Which names will they get?").length, 2, "once on the board that the agents read");

  // Openboard's own page writes in the same thread, and the app in one that began there.
  const say = await signInAsPerson(await run("board"));
  assert.equal(await say("One and two, I think", "team/demo", mine), mine);
  await until("the app shows it", async () => (await says(mine)).includes("you: One and two, I think"));
  const theirs = await say("Begun on its own page", "team/demo");
  await until("the app shows that too", async () => (await board()).some((row) => row.id === theirs));
  assert.deepEqual(await write("two", "And answered in the app", theirs), [200, { thread: theirs }]);
  assert.match(await run("read", "--thread", theirs), /Begun on its own page[^]*And answered in the app/);
  await until("both show", async () => (await says(theirs)).join() === "you: And answered in the app");

  // The plan waits in a thread. No word from the app says yes to it.
  await run("goal", "add two files");
  await until("a plan", () => app.shown().asks.some((ask) => ask.kind === "plan"));
  await until("it hears what waited for it", () => heard("Which names will they get?").length > 0);
  assert.deepEqual(heard("Which names will they get?"), ["coordinator"], "it's told what waited for it, once");
  const plan = (await status()).asks[0];
  // The card is there a moment before the team has read its own thread on the board. In the app nobody can open that thread, or write in it, before then.
  await until("the plan's thread is on the app's board", async () => (await board()).some((row) => row.id === plan.thread));
  for (const [i, word] of ["approve", "yes", "ok", "Approve."].entries()) assert.deepEqual(await write(`word-${i}`, word, plan.thread), [200, { thread: plan.thread }]);
  assert.equal((await write("alone", "approve", null))[0], 200);
  await until("they all stand there", async () => (await says(plan.thread)).filter((text) => text.startsWith("you: ")).length === 4);
  await pause(1000); // ten rounds of the team
  assert.deepEqual([(await status()).tasks.length, (await status()).asks.map((ask: { id: number }) => ask.id)], [0, [plan.id]]);

  // On Openboard's own page it does, as always. Then its agents' own posts are in the app.
  await say("approve", "team/demo", plan.thread);
  await until("the work begins", async () => (await status()).tasks.length > 0);
  await met();
  await until("what they found is on the board", async () => (await board()).some((row) => /Researcher 1/.test(row.line)) || (await Promise.all((await board()).map((row) => says(row.id)))).flat().some((text) => text.startsWith("Researcher 1: ")));

  await until("and what became of it", async () => (await board()).some((row) => row.title === "Both files are there"));

  // Stopped, it can be read, and takes nothing.
  const before = await board();
  await run("down");
  await until("it's stopped", () => app.shown().state === "Stopped");
  assert.deepEqual(await board(), before);
  assert.ok((await says(theirs)).includes("you: And answered in the app"));
  assert.equal((await write("late", "Are you there?", theirs))[0], 409);

  // Started again, it still knows what it had.
  await run("up");
  await until("it's back", () => app.shown().state === "Goal met");
  assert.deepEqual(await write("two", "And answered in the app", theirs), [200, { thread: theirs }]);
  assert.equal((await run("read", "--thread", theirs)).split("And answered in the app").length, 2);
  assert.deepEqual(heard("Are you there?"), []);

  // Neither the key nor a sign-in to the board got anywhere it could be read.
  const key = readFileSync(join(kept, "person.key"), "utf8").trim(), files = readdirSync(kept, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && /\.(log|jsonl?|md|txt)$/.test(one.name)).map((one) => readFileSync(join(one.parentPath, one.name), "utf8"));
  assert.ok(key.length > 10);
  for (const text of [...got, ...files]) assert.ok(!text.includes(key) && !/obw1_[\w-]{8}|obsess|openboard_session/.test(text));
});
