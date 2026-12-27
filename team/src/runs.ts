import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { asking } from "./greeting.ts";

/** up: it answers. starting: it was started a moment ago. stopped: its person stopped it. crashed: it ended without being told to. quiet: it takes calls and does not answer in time. */
export type Run = "up" | "starting" | "stopped" | "crashed" | "quiet";

const START = 60_000;
export const readIn = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return null; } };
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
/** Whether a program is starting a team right now. It writes its process ID down, and says that again while it waits for the one before it to end. */
export function isStarting(dir: string): boolean {
  const file = join(dir, "starting"), pid = Number(readIn(file));
  return Number.isSafeInteger(pid) && pid > 0 && alive(pid) && Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < START;
}

/** Whether a team's program lives. It holds this file for as long as it does, and nobody else can read it then. One from before there was such a file can't be asked. */
function holds(dir: string): boolean {
  let db: DatabaseSync | undefined;
  try { db = new DatabaseSync(join(dir, "running.db"), { readOnly: true }); db.prepare("select count(*) from sqlite_master").get(); return false; }
  catch { return true; } finally { db?.close(); }
}

/** How the program of the team that is kept in this folder is. It needs no key. `takes`: what a call can say to a program that is up. Nothing, for one from before it said so. */
export async function stateOf(dir: string): Promise<{ run: Run; takes?: string[] }> {
  const port = readIn(join(dir, "port"));
  if (port !== null && /^\d+$/.test(port)) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${asking(dir)}`, { signal: AbortSignal.timeout(1000), redirect: "manual" });
      const said = r.status === 403 ? await r.json() as { error?: string; team?: boolean; takes?: string[] } : void r.body?.cancel().catch(() => {});
      if (said?.error === "not allowed" && said.team !== false) return { run: "up", takes: said.takes ?? [] }; // anything else is another program or another team, which got the port after ours ended
    } catch (e) { if ((e as Error).name === "TimeoutError" && holds(dir)) return { run: "quiet" }; } // busy is not gone. But the port of one that crashed can be another program's by now
  }
  return { run: isStarting(dir) ? "starting" : port === null ? "stopped" : "crashed" };
}
export const runs = async (dir: string): Promise<Run> => (await stateOf(dir)).run;
