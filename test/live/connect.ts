// The app gives teams their access to a real T3 after a tap, says in time when it ends, and takes it away again. No model is asked: about a minute.
//   node test/live/connect.ts [folder]
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { parts } from "../../src/parts.ts";
import { Store } from "../../src/store.ts";
import { NAME } from "../../team/src/copy.ts";
import { t3Tools } from "../../team/src/connectors/engine/t3-tools.ts";
import { StandTeams } from "../stand-teams.ts";
import { Window } from "./client.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until } from "./throwaway.ts";

process.env.TEAM_AS_PERSON = "1"; // agent-team's own way for a test to act as the person, on made-up data
const base = ownFolder(), { note, check, end } = report(), DAY = 86_400_000;
const t3 = await throwaway(join(base, "server"), 3776), dir = join(base, "app"), stand = await new StandTeams(base).listen(), store = new Store(dir);
const file = join(stand.home, "t3-access.json"), half = join(stand.home, "t3-connecting.json"), read = () => JSON.parse(readFileSync(file, "utf8"));
Object.assign(process.env, { AGENT_TEAM_HOME: stand.home, AGENT_TEAM_T3_HOME: t3.data });
let app: ReturnType<typeof parts> | undefined, stop = () => {};

const main = async () => {
  note(`T3 ${(await t3.start()).version}`);
  await t3.pair(join(base, "window"));
  await t3.pair(dir);
  const owner = await connect({ t3Url: t3.url, dir: join(base, "window") }), W = new Window(owner);
  stop = () => { void owner.close().catch(() => {}); };
  /** The accesses that T3 has for teams, and the codes that nobody has used. */
  const given = async () => JSON.parse(await t3.t3("auth", "session", "list", "--json")).filter((one: any) => one.client?.label === NAME), codes = async () => JSON.parse(await t3.t3("auth", "pairing", "list", "--json"));
  const team = stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }] }), project = await newProject(t3, "lab", team.repo), thread = await newThread(owner, project, "lab: coordinator", { runtimeMode: "auto" });
  store.addTeam({ name: "Lab", repo: team.repo, place: team.place });
  app = parts({ store, connect: () => connect({ t3Url: t3.url, dir }), port: 0, dir, homes: join(base, "homes"), user: base, coord: "coord", teamHome: stand.home, t3Home: t3.data, agentSession: false, teamEvery: 100, noteWait: 3_600_000 });
  await app.web.listen();
  app.start();
  const { teamCare, teams, web } = app, leave = teams.watch(), was = stop;
  stop = () => { leave(); was(); };
  const url = `http://127.0.0.1:${new URL(web.signInLink()).port}`, { token } = await (await fetch(`${url}/api/signin`, { method: "POST", body: JSON.stringify({ code: new URL(web.signInLink()).hash.slice(1) }) })).json() as { token: string };
  const tap = async (does: string, headers: Record<string, string> = { "x-page-token": token }) => (await fetch(`${url}/api/t3/${does}`, { method: "POST", headers, body: "{}" })).status;
  const done = () => until("it's done", () => teamCare.t3() && teamCare.t3()!.doing === null), now = () => { const { is, problem, half } = teamCare.t3()!; return `${is}${half ? ", half" : ""}${problem ? `: ${problem}` : ""}`; };
  const looks = async () => { await teams.lookAtT3(); return now(); };
  await until("the first look", () => teamCare.t3());

  check("before a tap there's no access, and none comes by itself", now() === "none" && (await given()).length === 0);
  check("nobody who isn't signed in gets one", (await tap("connect", {})) >= 400 && (await tap("connect", { "x-page-token": "wrong" })) >= 400 && !existsSync(file) && (await codes()).length === 0);

  await Promise.all([tap("connect"), tap("connect")]);
  await done();
  const [one, ...more] = await given(), days = (read().until - Date.now()) / DAY, first = read().token as string;
  check("two taps give one access, for 30 days", now() === "on" && one !== undefined && more.length === 0 && days > 29.9 && days <= 30, `${now()}, ${days.toFixed(2)} days`);
  check("it's no wider than what `team connect` asks for", JSON.stringify([...one.scopes].sort()) === JSON.stringify(["orchestration:operate", "orchestration:read"]), one.scopes.join(" "));
  check("no code is left, and the file is only for this user", (await codes()).length === 0 && !existsSync(half) && (statSync(file).mode & 0o777) === 0o600);
  const tools = t3Tools(file);
  await tools.call("t3_thread_organize", { threadId: thread, action: "settle" });
  await W.watch(thread);
  check("teams can tidy up with it", tools.ready() && (await until("the thread is settled", () => JSON.stringify(W.view(thread)).includes("settled"), 10_000).then(() => true, () => false)));

  const change = (until: number) => writeFileSync(file, JSON.stringify({ ...read(), until }), { mode: 0o600 });
  change(Date.now() + 3 * DAY);
  await looks();
  const { until: ends } = teamCare.t3()!;
  await sleep(1000);
  check("when it's about to end, nothing renews it", Math.round((ends! - Date.now()) / DAY) === 3 && read().token === first && (await given()).length === 1);
  await tap("connect");
  await done();
  check("a tap does, and the old one is gone in T3", read().token !== first && (await given()).length === 1 && now() === "on", `${(await given()).length} in T3`);
  change(Date.now() - 1000);
  check("one that ended is said to have ended, and teams don't use it", (await looks()) === "ended" && !t3Tools(file).ready());
  await tap("connect");
  await done();
  check("and a tap brings a new one", now() === "on" && (await given()).length === 1);

  // A try that broke off: its code was never used, and T3 gave an access that nobody has.
  writeFileSync(half, JSON.stringify({ pid: 999_999, at: Date.now() }));
  await t3.t3("auth", "pairing", "create", "--json", "--ttl", "5m", "--label", `${NAME}: a yes`, "--scope", "orchestration:read");
  check("a try that broke off is said", (await looks()) === "on, half", now());
  await tap("connect");
  await done();
  check("and the next one leaves nothing of it", now() === "on" && (await given()).length === 1 && (await codes()).length === 0, `${now()}, ${(await given()).length} access(es), ${(await codes()).length} code(s)`);

  // Nothing of a try that fails touches the access that works.
  writeFileSync(half, JSON.stringify({ pid: 999_999, at: Date.now() - 3_600_000 }));
  const works = read().token as string;
  await t3.stop();
  await tap("connect");
  await done();
  await t3.start();
  check("a try that fails leaves the one that works", read().token === works && (await given()).length === 1 && now().startsWith("on"), now());
  await tap("connect");
  await done();

  // The same T3 at another port: the same data, and another address.
  const kept = read().token as string;
  await t3.stop();
  const moved = await throwaway(join(base, "server"), 3777);
  await moved.start();
  // T3 answers a moment before it writes down where it is.
  let elsewhere = "";
  await until("it's seen at the other port", async () => (elsewhere = await looks()) !== "on", 10_000).catch(() => {});
  const before = await given();
  await tap("disconnect");
  await done();
  check("at another port the access is still known, and a tap ends it in T3", elsewhere === "none, half" && before.length === 1 && now() === "none" && (await given()).length === 0, `${elsewhere}, then ${now()}`);
  await moved.stop();
  await t3.start();
  const gone = await fetch(`${t3.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${kept}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
  check("and T3 doesn't take it back at its old port either", gone.status === 401, `T3 says ${gone.status}`);
  await tap("connect");
  await done();

  const last = read().token as string;
  await t3.stop();
  await tap("disconnect");
  await done();
  check("without T3 it doesn't say that the access is gone", now().startsWith("on: ") && existsSync(file), now());
  await t3.start();
  await tap("disconnect");
  await done();
  const refused = (await fetch(`${t3.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${last}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })).status;
  check("a tap ends it in T3 itself", now() === "none" && refused === 401 && (await given()).length === 0 && !existsSync(file), `T3 says ${refused}`);

  const live = new AbortController(), feed = await fetch(`${url}/api/live`, { headers: { "x-page-token": token }, signal: live.signal }).then((response) => response.body!.getReader().read()).then(({ value }) => new TextDecoder().decode(value)).finally(() => live.abort());
  const holds = (key: string) => { try { return execFileSync("grep", ["-rlF", key, dir, stand.home, team.repo], { encoding: "utf8" }).trim() !== ""; } catch { return false; } }; // grep fails if there's nothing
  const found = [first, last].filter((key) => feed.includes(key) || holds(key));
  check("the key is in no page, log or repo, and nowhere once it ended", feed.includes("\"t3\"") && found.length === 0, `${readdirSync(stand.home).join(" ")}`);
};
const failed = await Promise.race([main().then(() => null, (error) => error), sleep(150_000).then(() => new Error("It took too long."))]);
if (failed) check("ran to the end", false, String(failed.stack ?? failed));
stop();
await app?.stop();
await stand.close();
store.close();
await t3.stop();
end();
process.exit();
