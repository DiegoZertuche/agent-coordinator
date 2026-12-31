import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { asking } from "./greeting.ts";

/** up: it answers. starting: it was started a moment ago. stopped: its person stopped it. crashed: it ended without being told to. quiet: whatever has its port takes calls and does not answer in time. */
export type Run = "up" | "starting" | "stopped" | "crashed" | "quiet";

const START = 60_000;
export const readIn = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return null; } };
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const OFF = "off";
/** Holds the process ID of a team's program from its start on, and "off" once its person stopped it. Any other end leaves it, also one that the system asks for when the computer shuts down. */
export const onFile = (dir: string) => join(dir, "on");
const isOff = (dir: string) => readIn(onFile(dir)) === OFF;
/** Writes down that its person stopped it. That counts whatever happens to its program, and one that hangs follows it once it can. */
export const turnOff = (dir: string) => writeFileSync(onFile(dir), OFF, { mode: 0o600 });
/** Takes that back, for a program that has not followed it yet. */
export const keepOn = (dir: string) => { if (isOff(dir)) writeFileSync(onFile(dir), "on", { mode: 0o600 }); };
/** Whether its person wants the team to run. One from before there was such a file has only its port, which a program that was told to stop takes along. */
export const isOn = (dir: string) => (existsSync(onFile(dir)) ? !isOff(dir) : existsSync(join(dir, "port")));
/** Whether a program is starting a team right now. It writes its process ID down, and says that again while it waits for the one before it to end. */
export function isStarting(dir: string): boolean {
  const file = join(dir, "starting"), pid = Number(readIn(file));
  return Number.isSafeInteger(pid) && pid > 0 && alive(pid) && Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < START;
}

/** Whether a team's program lives for sure. It holds this file for as long as it does, and nobody else can read it then. One from before there was such a file never takes it. */
function holds(dir: string): boolean {
  let db: DatabaseSync | undefined;
  try { db = new DatabaseSync(join(dir, "running.db"), { readOnly: true }); db.prepare("select count(*) from sqlite_master").get(); return false; }
  catch (e) { return /locked|busy/.test((e as Error).message); } finally { db?.close(); }
}

/** The process ID of the program that answers on this port and also has this team's own file open. Undefined if there is none, null if the system did not say, or not in time. */
export async function programOf(dir: string, port: string, patience = 20_000): Promise<number | undefined | null> {
  let late = false; // it fails if there is none, and says what it found all the same
  const pids = (...a: string[]) => new Promise<string[]>((ok) => { execFile("lsof", ["-nP", "-t", ...a], { timeout: patience, env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/usr/sbin` } }, (e, out) => { if (e && typeof e.code !== "number") late = true; ok(out.split("\n").filter(Boolean)); }); });
  for (const pid of await pids(`-iTCP@127.0.0.1:${port}`, "-sTCP:LISTEN")) if ((await pids("-a", "-p", pid, join(dir, "team.db"))).length) return Number(pid);
  return late ? null : undefined;
}

/** How the program of the team that is kept in this folder is. It needs no key. `takes`: what a call can say to a program that is up. Nothing, for one from before it said so. `since`: when the one that ended without being told to had started, so one end can be told from the next.
 *  `unsure`: with "quiet", nobody can tell right now whether that is the team's program at all. */
export async function stateOf(dir: string): Promise<{ run: Run; takes?: string[]; since?: number; unsure?: true }> {
  const port = readIn(join(dir, "port"));
  if (port !== null && /^\d+$/.test(port)) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${asking(dir)}`, { signal: AbortSignal.timeout(1000), redirect: "manual" });
      const said = r.status === 403 ? await r.json() as { error?: string; team?: boolean; takes?: string[] } : void r.body?.cancel().catch(() => {});
      if (said?.error === "not allowed" && said.team !== false) return { run: "up", takes: said.takes ?? [] }; // anything else is another program or another team, which got the port after ours ended
    } catch (e) {
      if ((e as Error).name === "TimeoutError") { // busy is not gone. But the port of one that crashed can be another program's by now
        const it = holds(dir) || (await programOf(dir, port, 3000)); if (it === null) return { run: "quiet", unsure: true }; if (it) return { run: "quiet" };
      }
    }
  }
  if (isStarting(dir)) return { run: "starting" };
  if (!isOn(dir)) return { run: "stopped" };
  const from = [onFile(dir), join(dir, "port")].map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs).find((at) => at !== undefined);
  return from === undefined ? { run: "stopped" } : { run: "crashed", since: Math.round(from) };
}
export const runs = async (dir: string): Promise<Run> => (await stateOf(dir)).run;

/** Nobody can tell whether the team runs. */
export class Unsure extends Error { constructor() { super("the team does not answer, so it may still be running. Try again in a moment"); } }
/** Whether its program runs, for whoever starts or ends it. The system gets longer to say so than for a look. */
export async function running(dir: string): Promise<boolean> {
  const { run, unsure } = await stateOf(dir); if (!unsure) return run === "up" || run === "quiet";
  const it = await programOf(dir, readIn(join(dir, "port")) ?? ""); if (it === null) throw new Unsure(); return it !== undefined;
}
