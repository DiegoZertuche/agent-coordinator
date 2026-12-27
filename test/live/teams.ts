// The app reads the conversations of a team's agents in a real T3, and nothing more. The team is made up, with agent-team's own rules, and a stand-in answers for the model, so it costs nothing: under a minute.
//   node test/live/teams.ts [folder]
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { Store } from "../../src/store.ts";
import { parts } from "../../src/parts.ts";
import { StandTeams } from "../stand-teams.ts";
import { Window } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report();
const fake = await model(base, ({ last }) => {
  const [, seconds] = /WORK-FOR-(\d+)/.exec(last) ?? [], [, answer] = /SAY-([\w-]+)/.exec(last) ?? [];
  return seconds ? { tool: "Bash", input: { command: `sleep ${seconds}`, description: "Work" } } : answer ? `Answer ${answer}.` : last.includes("RESULT") ? "Work is done." : "Fine.";
});
const t3 = await throwaway(join(base, "server"), 3779, fake), dir = join(base, "app"), stand = await new StandTeams(base).listen(), store = new Store(dir);
let app: ReturnType<typeof parts> | undefined, stop = () => {};

const main = async () => {
  note(`T3 ${(await t3.start()).version}`);
  await t3.pair(join(base, "window"));
  await t3.pair(dir);
  const owner = await connect({ t3Url: t3.url, dir: join(base, "window") }), W = new Window(owner);
  stop = () => { void owner.close().catch(() => {}); };
  const team = stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1", busy: true }, { name: "engineer-2" }] });
  const project = await newProject(t3, "lab", team.repo), other = await newProject(t3, "other");
  const threads = { coordinator: await newThread(owner, project, "lab coordinator"), "engineer-1": await newThread(owner, project, "lab engineer-1"), "engineer-2": await newThread(owner, other, "somebody else's") };
  for (const [name, id] of Object.entries(threads)) {
    team.keeps.run("update agents set session=? where name=?", id, name);
    await W.watch(id);
  }
  /** As agent-team sends: T3's own command, never as the user. */
  const wake = (id: string, text: string) => t3.t3("thread", "send", "--json", id, `[team runner] ${text}`);
  await wake(threads.coordinator, "SECRET-1 WORK-FOR-1");
  await wake(threads["engineer-2"], "SAY-hidden");
  await until("the first turns to end", () => W.ended(threads.coordinator).length === 1 && W.ended(threads["engineer-2"]).length === 1);

  const entry = store.addTeam({ name: "Lab", repo: team.repo, place: team.place });
  app = parts({ store, connect: () => connect({ t3Url: t3.url, dir }), port: 0, dir, homes: join(base, "homes"), user: base, coord: "coord", teamHome: stand.home, agentSession: false, teamEvery: 100, talkEvery: 50, noteWait: 3_600_000 });
  await app.web.listen();
  app.start();
  const leave = app.teams.watch(), { talks, teams } = app, was = stop;
  stop = () => { leave(); was(); };
  const says = (name: string) => talks.of(entry.id, name)?.items.map(({ who, text, waiting }) => `${who}: ${text}${waiting ? " (unread)" : ""}`) ?? [];
  await until("the coordinator's conversation", () => says("coordinator").includes("them: Work is done."));
  check("what the coordinator said shows, and what the team's program sent doesn't", !says("coordinator").join().includes("SECRET"), says("coordinator").join(" | "));

  const once = randomUUID();
  await teams.call(entry.id, "tell", { agent: "coordinator", text: "How far? SAY-half", once });
  await until("it waits", () => says("coordinator").at(-1) === "me: How far? SAY-half (unread)");
  for (const text of team.hears("coordinator")) await wake(threads.coordinator, text);
  await until("the answer", () => says("coordinator").at(-1) === "them: Answer half.", 30_000).catch(() => {});
  check("a message goes the team's way, and its answer comes from T3, in this order", says("coordinator").slice(-2).join(" | ") === "me: How far? SAY-half | them: Answer half.", says("coordinator").join(" | "));
  await W.send(threads.coordinator, "Straight from T3 SAY-window");
  await until("that shows too", () => says("coordinator").at(-1) === "them: Answer window.", 30_000).catch(() => {});
  check("what the user writes in T3 itself shows, once", says("coordinator").slice(-2).join(" | ") === "me: Straight from T3 SAY-window | them: Answer window.", says("coordinator").slice(-3).join(" | "));

  talks.open(entry.id, "engineer-1");
  await teams.call(entry.id, "tell", { agent: "engineer-1", text: "Go on. WORK-FOR-3", once: randomUUID() });
  for (const text of team.hears("engineer-1")) await wake(threads["engineer-1"], text);
  await until("it works", () => talks.of(entry.id, "engineer-1")?.replying, 20_000);
  await until("its words", () => says("engineer-1").at(-1) === "them: Work is done." && !talks.of(entry.id, "engineer-1")!.replying, 20_000);
  check("an agent that works on the user's words shows as answering, until it has", true);

  // A team archives a thread once the goal is met.
  await W.command(threads["engineer-1"], { type: "thread.archive" });

  talks.open(entry.id, "engineer-2");
  await sleep(1500);
  check("a thread in another T3 project isn't read, whatever the team says", says("engineer-2").length === 0 && !talks.of(entry.id, "engineer-2")!.loaded);

  // T3 goes away and comes back.
  const before = says("coordinator");
  await t3.stop();
  await until("the app has lost T3", () => app!.link.status !== "connected");
  check("without T3, what was known stays", says("coordinator").join() === before.join());
  await t3.start();
  await until("it's back", () => app!.link.status === "connected", 60_000);
  await wake(threads.coordinator, "SAY-back");
  await until("the new answer", () => says("coordinator").at(-1) === "them: Answer back.", 30_000).catch(() => {});
  check("after a restart of T3 it goes on, with nothing twice", says("coordinator").join() === [...before, "them: Answer back."].join(), says("coordinator").slice(-3).join(" | "));

  await until("the archived one", () => !talks.of(entry.id, "engineer-1")!.lost, 10_000).catch(() => {});
  check("an archived thread can still be read, also after the restart", says("engineer-1").at(-1) === "them: Work is done." && !talks.of(entry.id, "engineer-1")!.lost);

  const user = W.view(threads.coordinator).messages.filter((message: any) => message.role === "user" && message.createdBy === "user");
  check("the app itself sent nothing to T3", user.length === 1, `${user.length} message(s) by the user`);
};

const failed = await Promise.race([main().then(() => null, (error) => error), sleep(100_000).then(() => new Error("It took too long."))]);
if (failed) check("ran to the end", false, String(failed.stack ?? failed));
stop();
await app?.stop();
await stand.close();
store.close();
await t3.stop();
fake.close();
end();
process.exit();
