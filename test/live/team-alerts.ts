// What T3 itself still says about a team's threads, beside the app's alerts: with and without the teams' access to T3, and with and without a phone that the app reaches.
// The team is agent-team's real program with its agents in a real T3, and a stand-in answers for the model, so it costs nothing: about a minute.
// Alerts go to a stand-in for the push services, and the team's own notifications to a file.
//   node test/live/team-alerts.ts [folder]
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parts } from "../../src/parts.ts";
import { Store } from "../../src/store.ts";
import { connect } from "../../src/t3.ts";
import { standPush } from "../stand-push.ts";
import { Window } from "./client.ts";
import { model } from "./model.ts";
import { ownFolder, report, sleep, throwaway, until } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report();
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");
const asked = new Set<string>();
/** The coordinator asks, or answers, or has nothing to do. Everyone else has nothing to say. */
const fake = await model(base, async ({ last }) => {
  const [, question] = /ASK-([\w-]+)/.exec(last) ?? [], [, answer] = /SAY-([\w-]+)/.exec(last) ?? [];
  // In auto mode a real model has to look at each command first. So while the coordinator's turn runs, its own command is run from here.
  if (question && !asked.has(question)) {
    asked.add(question);
    await new Promise<void>((done) => execFile(join(state, "projects", place, "agents/coordinator/team"), ["ask", `Which one, ${question}?`], (error, _, err) => { if (error) note(`it couldn't ask: ${err || error.message}`); done(); }));
  }
  return answer ? `Answer ${answer}.` : "Nothing to do.";
});
let place = "";
const t3 = await throwaway(join(base, "server"), 3781, fake), settings = join(t3.data, "userdata/settings.json"), dir = join(base, "app"), state = join(base, "teams"), repo = join(base, "lab"), bin = join(base, "bin"), said = join(base, "said");
writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, "utf8")), defaultRuntimeMode: "auto", defaultModelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-6" } })); // as a team needs it
for (const folder of [repo, bin]) mkdirSync(folder);
writeFileSync(join(bin, "osascript"), `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$(printf %s "$last" | tr '\\n' ' ')" >> '${said}'\n`, { mode: 0o755 });
writeFileSync(join(base, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
// This process and what it starts: its own home, its own teams, that T3, agent-team's own way for a test to be the person, and no notification on this Mac.
for (const name of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|T3_|T3CODE_|AGENT_TEAM_|TEAM_)/.test(name)) delete process.env[name];
Object.assign(process.env, { AGENT_TEAM_HOME: state, AGENT_TEAM_T3_HOME: t3.data, TEAM_AS_PERSON: "1", TEAM_NODE: process.execPath, GIT_CONFIG_GLOBAL: join(base, ".gitconfig"), PATH: `${bin}:${process.env.PATH}` });
if (execFileSync("sh", ["-c", "command -v osascript"], { encoding: "utf8" }).trim() !== join(bin, "osascript")) throw new Error("A notification could show on this Mac.");
const team = (...args: string[]) => new Promise<string>((done, failed) => execFile(join(import.meta.dirname, "../../team/bin/team"), args, { cwd: repo, encoding: "utf8" }, (error, out, err) => (error ? failed(new Error(err || out || error.message)) : done(out))).stdin!.end());
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
const store = new Store(dir), service = standPush();
let app: ReturnType<typeof parts> | undefined, stop = () => {};

const main = async () => {
  note(`T3 ${(await t3.start()).version}`);
  await t3.pair(join(base, "window"));
  await t3.pair(dir);
  const owner = await connect({ t3Url: t3.url, dir: join(base, "window") }), W = new Window(owner);
  stop = () => { void owner.close().catch(() => {}); };
  git("init", "-q");
  writeFileSync(join(repo, "README.md"), "demo\n");
  git("add", ".");
  git("commit", "-qm", "start");
  await team("init");
  await team("up");
  app = parts({ store, connect: () => connect({ t3Url: t3.url, dir }), port: 0, dir, homes: join(base, "homes"), user: base, coord: "coord", teamHome: state, t3Home: t3.data, agentSession: false, noteWait: 3_600_000, post: service.post, alertWait: 500, teamEvery: 300 });
  await app.web.listen();
  app.start();
  const { teams, teamCare, push } = app, found = (await teams.find(repo))!, { id } = store.addTeam({ name: "Lab", repo: found.repo, place: found.place });
  place = found.place;
  const phone = store.devices.add("a phone of this check", "phone", "iPhone", Date.now()).id;
  const turnOn = async () => { push.subscribe(phone, service.add("phone"), "https://my-mac.example.ts.net:8444"); await push.send(phone, { topic: "on", title: "x", body: "Alerts are on.", open: "" }); await sleep(3000); };
  const own = () => (existsSync(said) ? readFileSync(said, "utf8").trim().split("\n") : []);
  const lead = () => teams.of(id).team?.talks.coordinator?.session;
  /** The coordinator hears this, and its turn ends. Then: does T3 ring, how many alerts came from the app, and what agent-team said on the Mac. */
  const turn = async (send: () => Promise<unknown>) => {
    const thread = lead()!, was = W.ended(thread).length, shown = service.shown.length, here = own().length;
    await send();
    await until("the end of its turn", () => W.ended(thread).length > was && !W.running(thread), 40_000);
    await sleep(3000);
    return { t3: !W.silent(lead()!), app: service.shown.slice(shown).map(({ body }) => body), mac: own().slice(here) };
  };
  const as = (one: object) => JSON.stringify(one);

  await turnOn();
  await team("goal", "SAY-hello"); // its first turn only checks the hooks, and the second has the goal
  await until("the coordinator's thread", async () => { await teams.refresh(id); return lead(); }, 40_000);
  await W.watch(lead()!);
  await until("its first words", () => W.replies(lead()!).includes("Answer hello.") && !W.running(lead()!), 60_000);
  await sleep(2000);
  const none = await turn(() => team("tell", "coordinator", "ASK-first"));
  check("without the teams' access T3 rings too when a coordinator asks, so a phone with both gets two", none.t3 && none.app.join() === "Which one, first?", as(none));
  const checker = teams.of(id).team!.talks["coordinator-checker"]?.session;
  if (checker) await W.watch(checker);
  const rest = { t3: checker !== undefined && W.ended(checker).length > 0 && !W.silent(checker), app: service.shown.filter(({ title, body }) => title === "Lab" && !body.includes("first")).map(({ body }) => body) };
  check("and at the end of each turn of any other agent, about which the app says nothing", rest.t3 && rest.app.length === 0, as(rest));

  await teams.connect(true);
  await until("the access", async () => { await teams.lookAtT3(); return teams.t3?.is === "on"; });
  const asks = await turn(() => team("tell", "coordinator", "ASK-second"));
  check("with it, only the app says that the coordinator asks", !asks.t3 && asks.app.join() === "Which one, second?" && asks.mac.length === 0, as(asks));
  const quiet = await turn(() => team("answer", String(teams.of(id).team!.asks.at(-1)!.id), "Go on, and say nothing."));
  note(`after an answer to what it asked: ${as(quiet)}`);
  const talk = await turn(() => team("tell", "coordinator", "SAY-second"));
  check("an answer to the user's own message comes from T3, and the app says nothing", talk.t3 && talk.app.length === 0, as(talk));

  store.devices.unsubscribe(phone);
  await sleep(3000);
  const back = await turn(() => team("tell", "coordinator", "ASK-third"));
  check("with no device that has the app's alerts on, T3 rings and agent-team speaks on the Mac", back.t3 && back.app.length === 0 && back.mac.length === 1 && back.mac[0].includes("Which one, third?"), as(back));
  note(`access: ${teamCare.t3()?.is}`);
};
const failed = await Promise.race([main().then(() => null, (error) => error), sleep(170_000).then(() => new Error("It took too long."))]);
if (failed) {
  check("ran to the end", false, String(failed.stack ?? failed));
  note(`the team wrote down last: ${await team("log").then((text) => text.split("\n").slice(-12).join("\n"), String)}`);
}
stop();
await app?.stop();
await team("down").catch(() => {});
store.close();
await t3.stop();
fake.close();
end();
process.exit();
