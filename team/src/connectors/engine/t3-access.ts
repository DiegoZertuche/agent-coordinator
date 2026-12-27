import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NAME } from "../../copy.ts";
import { home } from "../../project.ts";
import { t3Env, t3Home } from "./t3-home.ts";
import { t3Tools, type Access } from "./t3-tools.ts";

/** The access to T3 that all teams on this computer share, for a program through which the person says yes and no to it. `team connect` gets the same one, on T3's own page.
 *  Nothing here runs by itself: an access that ends is not renewed until the person asks for it again. */

const file = () => join(home(), "t3-access.json");
/** There from before anything is asked of T3 until all of it is done. It says since when, so what a broken try left in T3 can be found and ended. */
const half = () => join(home(), "t3-connecting.json");
const read = <T>(f: string): T | undefined => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return undefined; } };
/** The code is used in the same moment. T3 lets it live for one second at least, and a busy computer needs longer than that. */
const TTL = "20s", CODE = `${NAME}: a yes`;

/** on: until then. ended: it ran out then, and nobody has renewed it. none: there is no access. no-t3: nobody has said which T3 to use, or it has not run yet.
 *  `half`: a try broke off, so T3 may still have an access that nobody uses. */
export type State = { is: "on" | "ended" | "none" | "no-t3"; until: number | null; half: boolean };
export function t3Access(now = Date.now()): State {
  const a = read<Access>(file()), was = read<{ pid: number; at: number }>(half()), broke = !!was && !(now - was.at < 120_000 && lives(was.pid));
  try { if (!existsSync(join(t3Home(), "userdata"))) throw 0; } catch { return { is: "no-t3", until: null, half: broke }; }
  let origin = a?.origin; try { origin = t3Tools(file()).origin(); } catch {} // T3 is closed, and what it gave is still there
  return !a || a.origin !== origin ? { is: "none", until: null, half: broke } : { is: a.until > now ? "on" : "ended", until: a.until, half: broke };
}
const lives = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Its answers can hold a code, so nothing of them gets into an error. */
const t3 = (...args: string[]) => new Promise<string>((ok, bad) => { execFile("t3", ["auth", ...args], { timeout: 30_000, env: t3Env() }, (e, out) => (e ? bad(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? "there is no `t3` command" : `\`t3 auth ${args[0]} ${args[1]}\` did not work`)) : ok(out))); });

/** Ends what a broken try left: a code that nobody used, and accesses of this program that T3 gave since then. */
async function sweep() {
  const was = read<{ at: number }>(half()); if (!was) return;
  for (const c of JSON.parse(await t3("pairing", "list", "--json"))) if (c.label === CODE) await t3("pairing", "revoke", c.id).catch(() => {}); // it may have ended meanwhile
  const ours = (l: any[]) => l.filter((s) => s.client?.label === NAME && Date.parse(s.issuedAt) >= was.at - 2000);
  for (const s of ours(JSON.parse(await t3("session", "list", "--json")))) await t3("session", "revoke", s.sessionId).catch(() => {});
  if (ours(JSON.parse(await t3("session", "list", "--json"))).length) throw new Error("T3 did not end an access that a broken try left");
  rmSync(half(), { force: true });
}

/** The person said yes to it. The one-use code for that comes from T3's own command, which works only for whoever this computer belongs to, and goes to that T3 alone. */
export async function connectT3(): Promise<State> {
  t3Home(); await sweep();
  const tools = t3Tools(file()), before = read<Access>(file()); await alive(tools);
  mkdirSync(home(), { recursive: true }); writeFileSync(half(), JSON.stringify({ pid: process.pid, at: Date.now() }), { mode: 0o600 });
  try {
    const { credential } = JSON.parse(await t3("pairing", "create", "--json", "--ttl", TTL, "--label", CODE, "--scope", "orchestration:read", "--scope", "orchestration:operate"));
    await tools.agree(credential);
  } catch (e) {
    await sweep().catch(() => {}); // if that fails too, the note about it stays
    throw e;
  }
  rmSync(half(), { force: true });
  if (before?.origin === tools.origin()) await tools.end(before).catch(() => {}); // it was renewed early
  return t3Access();
}
/** The person takes it back. It is gone here only once T3 itself says that it does not take it any more. */
export async function disconnectT3(): Promise<State> {
  t3Home(); const tools = t3Tools(file()), a = read<Access>(file());
  await alive(tools); await sweep();
  if (a && a.origin === tools.origin() && !(await tools.end(a))) throw new Error("T3 still takes the access");
  rmSync(file(), { force: true });
  return t3Access();
}
async function alive(tools: ReturnType<typeof t3Tools>) {
  try { await (await fetch(`${tools.origin()}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10_000) })).text(); } catch { throw new Error("T3 does not answer. Is it open?"); }
}
