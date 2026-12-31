import { execFile } from "node:child_process";

const says = (cmd: string, ...a: string[]) => new Promise<string[]>((ok) => execFile(cmd, a, (_e, o) => ok(o.trim().split("\n").filter(Boolean))));
/** The process IDs of the programs whose command line has these words. On Linux a program that starts another one is there twice for a moment, because the other has the same command line until it begins with its own.
 *  Such a copy of one of them isn't counted, or a test would find two, or end one that is gone by then. */
export async function pidsOf(words: string): Promise<string[]> {
  const found = await says("pgrep", "-f", words); if (!found.length) return [];
  const all = (await says("ps", "-o", "pid=,ppid=", "-p", found.join(","))).map((l) => l.trim().split(/\s+/)); return all.filter(([, by]) => !found.includes(by)).map(([pid]) => pid);
}
