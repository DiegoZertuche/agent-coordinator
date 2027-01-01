// What agents and the person are told once an app speaks for the team. There everything is a button, and nobody has a terminal open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { command } from "../src/core/commands.ts";
import { BUTTONS } from "../src/core/page.ts";
import { Store } from "../src/core/store.ts";
import { playbook } from "../src/playbook.ts";
import { boxes, dies, e1, lead, running, team, wakes, you } from "./helpers.ts";

/** A command of the person's, as an agent or a card could name it. */
const COMMAND = /`team (?:goal|approve|answer|tell|up|down|pause|resume|retry|adopt|open|limits|prs|connect|office|board|setup|status)\b/;
let n = 0;
/** As the app says things: each with an ID. */
const fromApp = (x: any, cmd: string, args: object = {}) => command(x.t, you, cmd, { once: `tap-${++n}`, ...args });
const onPage = async (limits = {}, names?: string[]) => { const x = await running(limits, names); await fromApp(x, "tell", { agent: "coordinator", text: "Hello", reads: true }); await x.runner.tick(); return x; };
const why = async (f: () => unknown) => { try { await f(); } catch (e) { return (e as Error).message; } assert.fail("it was not refused"); };
/** Everything that the person can get to see of the team by itself, and everything its agents are told. */
const all = (x: any): string[] => [...x.board.posts.map((p: any) => p.text), ...x.store.all("select text from asks").map((r: any) => r.text), ...x.store.all("select text from alerts").map((r: any) => r.text), ...x.store.all("select text from wakes").map((r: any) => r.text)];
const plan = { briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", files: ["a.ts"] }] };

test("with an app, nothing that the team's program says names a command of the person's", async () => {
  const x = await onPage();
  await x.t.plan(lead, plan as any); // what the coordinator hears of it is looked at below
  await x.t.approve(you); await x.runner.tick();
  x.store.set("started", "0"); await x.runner.tick(); await fromApp(x, "resume"); // the hours are over
  dies(x, "engineer-2"); await x.runner.tick();
  x.t.addAgent("engineer-2-checker", "checker", "engineer-2"); await x.runner.tick(); await x.runner.tick(); dies(x, "engineer-2-checker"); await x.runner.tick();
  dies(x, "coordinator"); await x.runner.tick();
  const kinds = x.store.all("select kind from asks").map((r) => r.kind); assert.ok(["plan", "hours", "agent:coordinator"].every((k) => kinds.includes(k)), kinds.join());
  assert.ok(x.board.posts.some((p) => /nobody follows engineer-2 now/.test(p.text)));
  for (const text of all(x)) assert.doesNotMatch(text, COMMAND);
});
test("without one, the commands are named as before", async () => {
  const x = await running(); x.store.set("started", "0"); await x.runner.tick(); dies(x, "coordinator"); x.t.resume(you); await x.runner.tick();
  assert.match(all(x).join("\n"), /`team resume`[^]*`team retry coordinator`/); x.store.set("goal_state", "finished");
  assert.match(await why(() => x.t.plan(lead, plan as any)), /no goal to plan for[^]*`team goal "…"`/); assert.match(await why(() => x.t.pr(e1, "login", "t")), /`team prs on`/);
});
test("one that could not start says what to do on the page", async () => {
  const x = await team(); await fromApp(x, "goal", { text: "ship it", reads: true }); await x.runner.tick(); await x.runner.tick();
  const asks = x.store.all("select text from asks").map((r) => r.text as string); assert.match(asks.join("\n"), /I did not start coordinator[^]*start it again here/); for (const text of all(x)) assert.doesNotMatch(text, COMMAND);
});
test("what a coordinator is told when something waits names the button for it", async () => {
  const x = await onPage(); x.store.set("started", "0"); await x.runner.tick(); await x.runner.tick();
  assert.match(boxes(x, "coordinator").at(-1)!, new RegExp(`for your person:[^]*24 hours[^]*"${BUTTONS.goOn}"`));
  await fromApp(x, "resume"); await x.t.askPerson("runner", "I did not start engineer-3", "agent:engineer-3"); await x.runner.tick(); assert.match(boxes(x, "coordinator").at(-1)!, new RegExp(`engineer-3[^]*"${BUTTONS.again}"`));
  assert.match(await x.t.plan(lead, plan as any), new RegExp(`"${BUTTONS.approve}"[^]*"${BUTTONS.changes}"`));
  await fromApp(x, "tell", { agent: "coordinator", text: "ok", reads: true }); assert.match(wakes(x, "coordinator").at(-1)!, new RegExp(`does not approve your plan[^]*"${BUTTONS.approve}"`));
});
test("a new team hears with its first goal that its person is on the page, and one without an app does not", async () => {
  const x = await team(), of = () => playbook(x.t, "/nowhere", (a) => `/bin/${a}/team`)(x.store.agent("coordinator")!), says = /They use the app's page and have no terminal open/;
  await command(x.t, you, "goal", { text: "ship it" }); assert.doesNotMatch(of(), says);
  await fromApp(x, "goal", { text: "ship it", reads: true }); assert.match(of(), says);
});
test("a call that is refused leaves it as it was, and one that counts says it at once", async () => {
  const x = await running(), says = /no terminal open/;
  await why(() => fromApp(x, "tell", { agent: "nobody", text: "Hello" })); assert.equal(x.t.onPage(), false);
  await fromApp(x, "tell", { agent: "coordinator", text: "Hello", reads: true }); assert.match(wakes(x, "coordinator").at(-1)!, says); assert.equal(x.t.onPage(), true);
  await why(() => command(x.t, you, "tell", { agent: "nobody", text: "Hello" })); assert.equal(x.t.onPage(), true);
  await command(x.t, you, "tell", { agent: "coordinator", text: "Hello" }); assert.doesNotMatch(wakes(x, "coordinator").at(-1)!, says); assert.equal(x.t.onPage(), false);
});
test("what they write on the board says it too, from the app and on the board's own page", async () => {
  const x = await onPage(), says = /no terminal open/, last = () => [...boxes(x, "coordinator"), ...wakes(x, "coordinator")].at(-1)!;
  await fromApp(x, "write", { text: "Can you open a pull request?" }); assert.match(last(), /on the board[^]*pull request\?[^]*`team post[^]*no terminal open/);
  x.board.person("And the door?"); await x.t.readBoard(); assert.match(last(), /And the door\?/); assert.match(last(), says);
  const y = await running(); y.board.person("And the door?"); await y.t.readBoard(); assert.doesNotMatch([...boxes(y, "coordinator"), ...wakes(y, "coordinator")].at(-1)!, says);
});
test("an agent that tries what only the person can do hears which button does it", async () => {
  const x = await onPage(), no = async (f: () => unknown, button: string) => { const said = await why(f); assert.ok(said.includes(button), said); assert.doesNotMatch(said, COMMAND); };
  await no(() => x.t.pr(e1, "login", "t"), BUTTONS.prs); await no(() => x.t.setGoal(lead, "more"), BUTTONS.goal); await no(() => x.t.approve(lead), BUTTONS.approve); await no(() => x.t.resume(lead), BUTTONS.goOn); await no(() => x.t.retry(lead, "engineer-1"), BUTTONS.again);
  x.store.set("goal_state", "finished"); await no(() => x.t.plan(lead, plan as any), BUTTONS.goal);
});
test("a wish without a goal: the coordinator is told to make no plan, and how the person sets one", async () => {
  const x = await onPage(); assert.doesNotMatch(boxes(x, "coordinator").at(-1)!, /No goal is set/); x.store.set("goal_state", "finished");
  const last = () => wakes(x, "coordinator").at(-1)!, said = new RegExp(`No goal is set[^]*make no plan[^]*"${BUTTONS.goal}"[^]*to copy`);
  await fromApp(x, "tell", { agent: "coordinator", text: "Measure the roof too", reads: true }); assert.match(last(), said); assert.match(last(), /no terminal open/);
  await x.t.askPerson("coordinator", "Which size?", "question"); await fromApp(x, "answer", { id: 1, text: "Small", reads: true }); assert.match(last(), said);
  await fromApp(x, "tell", { agent: "engineer-1", text: "Thanks", reads: true }); assert.doesNotMatch(wakes(x, "engineer-1").at(-1)!, /No goal is set/);
  await command(x.t, you, "tell", { agent: "coordinator", text: "And the door" }); assert.match(last(), /No goal is set[^]*`team goal "…"`/);
});
test("whoever spoke last counts: an app, or the person's own command and office", async () => {
  const x = await running(); assert.equal(x.t.onPage(), false);
  await command(x.t, you, "told", { for: 0, of: x.store.get("self") ?? undefined, once: "t" }); assert.equal(x.t.onPage(), true);
  await command(x.t, you, "status"); await command(x.t, lead, "status", { once: "x" }); assert.equal(x.t.onPage(), true, "a look says nothing about it, and nor does an agent");
  await command(x.t, you, "pause"); assert.equal(x.t.onPage(), false); await fromApp(x, "resume"); assert.equal(x.t.onPage(), true);
});
test("the command that an agent has in its shell sends nobody to a terminal either", () => {
  const dir = mkdtempSync(join(tmpdir(), "team-page-")), repo = join(dir, "repo"); mkdirSync(join(repo, ".team"), { recursive: true }); execFileSync("git", ["init", "-q", repo]); writeFileSync(join(repo, ".team/config.json"), "{}");
  const s = new Store(join(dir, "team.db")), { TEAM_AS_PERSON: _, ...env } = process.env;
  const run = (...a: string[]) => { try { return execFileSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "../src/cli.ts"), ...a], { cwd: repo, encoding: "utf8", stdio: "pipe", env: { ...env, TEAM_KEY: "k", TEAM_DIR: dir } }); } catch (e) { return String((e as any).stderr); } };
  try {
    assert.match(run("prs", "on"), /in their own terminal/); s.set("page", "1");
    for (const [a, button] of [[["prs", "on"], BUTTONS.prs], [["limits", "max_working", "9"], BUTTONS.limits], [["office"], "page"]] as [string[], string][]) { const said = run(...a); assert.ok(said.includes(button), said); assert.doesNotMatch(said, /in their own terminal/); assert.doesNotMatch(said, COMMAND); }
  } finally { s.close(); rmSync(dir, { recursive: true, force: true }); }
});
test("every text of the team's program that names a command of the person's has words for the page too", () => {
  const core = join(import.meta.dirname, "../src/core"), lines = readdirSync(core).filter((f) => f.endsWith(".ts")).flatMap((f) => readFileSync(join(core, f), "utf8").split("\n").map((line, i) => ({ at: `${f}:${i + 1}`, line })));
  const names = lines.filter(({ line }) => /\\?`team (?:goal|approve|answer|up|down|pause|resume|retry|open|limits|prs|connect|office)\b/.test(line) && !/^\s*(?:\*|\/\/|\/\*)/.test(line)); assert.ok(names.length > 5);
  // Only the person's own command gets this one, and that isn't the page.
  for (const { at, line } of names) assert.ok(/onPage\(\)|\bhow\(/.test(line) || /return "paused\./.test(line), `${at} says it only for a terminal: ${line.trim().slice(0, 200)}`);
});
test("the pages that agents begin with name such a command only beside its button", () => {
  const book = join(import.meta.dirname, "../playbook"), pages = ["PROTOCOL.md", ...readdirSync(join(book, "roles")).map((f) => `roles/${f}`)];
  for (const page of pages) for (const line of readFileSync(join(book, page), "utf8").split("\n")) if (COMMAND.test(line)) assert.match(line, /^\| /, `${page}: ${line}`);
  const table = readFileSync(join(book, "roles/coordinator.md"), "utf8"); for (const button of [BUTTONS.goal, BUTTONS.approve, BUTTONS.changes, BUTTONS.again, BUTTONS.goOn, BUTTONS.prs, BUTTONS.limits]) assert.ok(table.includes(button), button);
  assert.match(readFileSync(join(book, "PROTOCOL.md"), "utf8"), /no terminal open/);
});
