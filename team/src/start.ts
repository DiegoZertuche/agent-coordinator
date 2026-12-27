import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadEngine } from "./connectors/index.ts";
import { config, gitEnv, home, project } from "./project.ts";
import { alive, readIn, runs } from "./runs.ts";

/** Why it cannot be done here: an agent's session has the person's files at hand, so it could take the person's place by accident. */
export const inSession = () => !!(process.env.TEAM_KEY || (process.env.CLAUDECODE && !process.env.TEAM_AS_PERSON));
export const SESSION = "this is one of your person's commands, and it is off inside an agent session. They can run it in their own terminal";

/** The longest a team may take. It can have to wait for the last one to end what it was in the middle of. */
const LONGEST = 150_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start the program that runs the team of this repo, and wait until it takes calls. It goes on when whoever started it ends. False: it was running already.
 *  However many start it at the same time, only one stays. */
export async function start(repo: string): Promise<boolean> {
  config(repo); // what cannot work is said now
  const { dir } = project(repo), now = await runs(dir); if (now === "up" || now === "quiet") return false;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = join(dir, "daemon.log"), out = openSync(log, "a", 0o600), from = statSync(log).size;
  const child = spawn(realpathSync(process.execPath), ["--no-warnings", join(import.meta.dirname, "daemon.ts"), repo], { detached: true, stdio: ["ignore", out, out], cwd: repo, env: gitEnv() });
  let ended: number | null | undefined; child.once("exit", (code) => (ended = code)); child.once("error", () => (ended = 1)); child.unref();
  for (const end = Date.now() + LONGEST; Date.now() < end; await wait(200)) {
    const is = await runs(dir); if (is === "up") return true;
    if (ended === undefined) continue;
    // Another one was faster, and this one left it to that.
    if (ended === 0 && is === "starting") continue;
    if (ended === 0 && (await wait(500), ["up", "starting"].includes(await runs(dir)))) continue;
    break;
  }
  if (ended === undefined) try { process.kill(child.pid!, "SIGKILL"); } catch {}
  const said = readFileSync(log).subarray(from).toString("utf8").trim().split("\n").slice(-8).join("\n");
  throw new Error(`it did not start:\n${said || (ended === undefined ? "it took too long" : "it said nothing about why")}\n(${log})`);
}
/** End a team's program without a call, so without its person's key. For one from before a program said which team it is: the port that a team left behind can be another one's by now.
 *  So it is only ended if it is the one that answers there and also has this team's own file open. It gets what a terminal sends to stop it. False: there was nothing to end. */
export async function end(dir: string): Promise<boolean> {
  const now = await runs(dir), port = readIn(join(dir, "port")); if (now !== "up" && now !== "quiet") return false;
  const pids = (...a: string[]) => { try { return execFileSync("lsof", ["-nP", "-t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000, env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/usr/sbin` } }).split("\n").filter(Boolean); } catch (e) { return String((e as { stdout?: string }).stdout ?? "").split("\n").filter(Boolean); } }; // it fails if there is none
  const file = join(dir, "team.db"), it = pids(`-iTCP@127.0.0.1:${port}`, "-sTCP:LISTEN").map(Number).find((pid) => pids("-a", "-p", String(pid), file).length);
  if (!it) throw new Error("the program that runs this team was not found");
  process.kill(it, "SIGTERM");
  for (const last = Date.now() + LONGEST; Date.now() < last; await wait(100)) if (!alive(it)) return true;
  throw new Error("it was told to stop, and still runs");
}
/** Whether this repo ever had a team that ran. */
export const hadTeam = (repo: string) => existsSync(join(project(repo).dir, "team.db"));

/** What the engine needs before it can start agents here, and what it has to tell the person. */
export async function prepare(repo: string) {
  const { name, dir } = project(repo), engine = await loadEngine({ project: name, repo, dir, shared: home(), options: config(repo).engine });
  return [await engine.prepare?.(repo), engine.advice?.()];
}
