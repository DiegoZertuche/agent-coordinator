// Who tells the user what a real team has for them, while the app is there, cut off from T3, closed, restarted and back. The team is agent-team's real program, and
// its own notifications go to a file. Pushes go to a stand-in, for a phone and a Mac at once, and no page is open after they were turned on. So the app reads the team only for its alerts.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { cardOf } from "../src/team-answers.ts";
import { Store as Keeps } from "../team/src/core/store.ts";
import { pidsOf } from "../team/test/pids.ts";
import { missing, WHOLE, world } from "./real-team-world.ts";
import { standPush } from "./stand-push.ts";
import { pause, until } from "./until.ts";

/** How long the team leaves it to the app each time, in seconds. Three minutes in the real app. With much less, a busy computer that stands still for a few of them makes the team say something itself, which is right. */
const LASTS = 20, WHILE = LASTS * 1000 + 2500;

const pids = (repo: string) => pidsOf(`daemon.ts ${repo}`);
const end = async (repo: string, signal: NodeJS.Signals) => { for (const pid of await pids(repo)) process.kill(Number(pid), signal); };

/** A real team, the app beside it, and what a phone and a Mac got. */
async function both(t: TestContext) {
  const service = standPush(), w = await world(t, "asking-engine.ts", { alerts: true, page: false, post: service.post, alertWait: 200, alertLasts: LASTS, hold: 300 }), { store, id, first } = w;
  const got = (to: string) => service.shown.filter((one) => one.to === to && one.body !== "Alerts are on.").map(({ body }) => body), count = (all: string[], text: string) => all.filter((one) => one.includes(text)).length;
  const teller = () => { const s = new Keeps(join(w.kept, "team.db"), true); try { return JSON.parse(s.get("teller") ?? "null"); } finally { s.close(); } };
  const alert = (text: string) => { const s = new Keeps(join(w.kept, "team.db"), true); try { return s.one("select at, due from alerts where text like ?", `%${text}%`) as { at: number; due: number }; } finally { s.close(); } };
  return {
    ...w, service, got, alert, count, asks: (text: string) => w.run("tell", "coordinator", `Ask me: ${text}`),
    /** How often each device has heard it. On the Mac it doesn't matter who said it. */
    heard: (text: string) => [count(got("phone"), text), count(got("mac"), text) + count(w.said(), text)],
    arrives: (text: string) => until(`both have “${text}”`, () => count(got("phone"), text) > 0 && count(got("mac"), text) > 0),
    async turnOn() {
      await first.teams.refresh(id); // they're turned on from a page, which has just read the team
      for (const door of ["phone", "mac"] as const) {
        const { id } = store.devices.add(`hash ${door}`, door, door, Date.now());
        assert.equal(first.push.subscribe(id, service.add(door), `https://${door}.example`), true);
        await first.push.send(id, { topic: "on", title: "x", body: "Alerts are on.", open: "" });
      }
      await this.leaves();
    },
    leaves: () => until("the team leaves it to the app", () => { const now = teller(); return now?.phone === true && now.until > Date.now() + LASTS * 500; }),
    team: () => first.teams.of(id).team!,
  };
}

describe("On a Mac: alerts of a real team, with none lost and none said twice", { skip: missing, concurrency: 4, timeout: WHOLE }, () => {
  test("from the app while it's there, also without T3, and from agent-team while it's closed", async (t) => {
    const w = await both(t), { first, open, close, said, got, service, standin, run, asks, arrives, heard } = w;
    await run("goal", "Ask me: Nobody has alerts on?");
    await until("agent-team speaks for itself", () => said().length === 1);
    assert.deepEqual([said(), service.shown], [["coordinator needs you: Nobody has alerts on?"], []]);

    await w.turnOn();
    await asks("With both on?");
    await arrives("With both on?");
    standin.problem = new Error("cut");
    standin.drop();
    await until("the app has lost T3", () => first.link.status !== "connected");
    await asks("Without T3?");
    await arrives("Without T3?");
    await pause(WHILE);
    assert.deepEqual([said().length, heard("With both on?"), heard("Without T3?")], [1, [1, 1], [1, 1]], "agent-team stays quiet all the while");

    // The app is gone, and the team doesn't know.
    await close();
    await asks("While it's closed?");
    await until("agent-team says it", () => said().length === 2);
    assert.equal(said()[1], "coordinator needs you: While it's closed?");
    await asks("At once now?");
    await until("and the next one", () => said().length === 3);
    const { at, due } = w.alert("At once now?");
    assert.ok(due <= at, "at once: it waited for nobody");

    // It's back. The phone hasn't heard those two, and the Mac has.
    await open();
    await until("the phone gets both", () => got("phone").length === 4);
    await w.leaves();
    await asks("Back again?");
    await arrives("Back again?");
    await pause(WHILE);
    for (const text of ["With both on?", "Without T3?", "While it's closed?", "At once now?", "Back again?"]) assert.deepEqual(heard(text), [1, 1], text);
    assert.equal(said().length, 3);
  });

  test("the app is restarted right around them, and the team itself dies", async (t) => {
    const w = await both(t), { open, close, said, run, asks, repo, arrives, heard, got } = w;
    await run("goal", "Ask me: What for?");
    await w.turnOn();
    for (const [i, wait] of [0, 300, 700].entries()) {
      await asks(`Restart ${i}?`);
      await pause(wait);
      await close();
      await open();
    }
    for (const i of [0, 1, 2]) await until(`both have “Restart ${i}?”`, () => heard(`Restart ${i}?`).every((times) => times > 0));
    await pause(WHILE);
    for (const i of [0, 1, 2]) assert.deepEqual(heard(`Restart ${i}?`), [1, 1], `Restart ${i}?`);

    const before = [got("phone").length, got("mac").length, said().length];
    await end(repo, "SIGKILL");
    await arrives("The team stopped by itself. Nothing is lost.");
    await run("up");
    await pause(WHILE);
    assert.deepEqual([got("phone").length, got("mac").length, said().length], [before[0] + 1, before[1] + 1, before[2]], "what was open before is no news");
  });

  test("the Mac restarts, which ends the app and the team: once the app is back it says that the team is off, and not after the user's own stop", async (t) => {
    const w = await both(t), { open, close, said, run, asks, repo, arrives, heard, got, id } = w, OFF = "The team stopped by itself. Nothing is lost.";
    await w.turnOn();
    await run("goal", "Ask me: Before it?");
    await arrives("Before it?");
    await close();
    await end(repo, "SIGTERM"); // as the system does it
    await until("it has ended", async () => (await pids(repo)).length === 0);
    const again = await open();
    await arrives(OFF);
    assert.equal(again.shown().state, "Stopped by itself");
    await pause(WHILE);
    assert.deepEqual([heard(OFF), said()], [[1, 1], []]);

    // It goes on where it was.
    await run("up");
    await asks("After it?");
    await arrives("After it?");
    assert.ok(again.teams.of(id).team!.asks.some(({ text }) => text === "Before it?"));

    // The user stops it, and its program is killed before it's through.
    const before = [got("phone").length, got("mac").length];
    await run("down");
    await end(repo, "SIGKILL");
    await until("the app knows", () => again.teams.of(id).run === "stopped");
    await pause(WHILE);
    assert.deepEqual([got("phone").length, got("mac").length, said().length], [...before, 0]);
  });

  test("a plan, the tap that approves it, and the goal that's met", async (t) => {
    const w = await both(t), { first, run, said, got, id, team, arrives, heard } = w;
    await w.turnOn();
    await run("goal", "add two files");
    await arrives("I have a plan. Shall we start?");
    assert.equal(first.teamAnswers.tap(id, cardOf(team().asks.find((ask) => ask.kind === "plan")!), 0), "held");
    await w.met();
    await arrives("The goal is met.");
    await pause(WHILE);
    assert.deepEqual([heard("The goal is met."), said(), got("phone").length, got("mac").length], [[1, 1], [], 2, 2], "and nothing about anything in between");
  });
});
