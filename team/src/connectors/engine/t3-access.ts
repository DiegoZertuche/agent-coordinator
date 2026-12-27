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
/** There from before anything is asked of T3 until all of it is done. It says since when, so what a broken try left in T3 can be found and ended, and which access was in use before.
 *  `broke`: the try is over, and T3 still has something of it. */
type Half = { pid: number; at: number; before?: string; broke?: true };
const half = () => join(home(), "t3-connecting.json");
const note = (h: Half) => writeFileSync(half(), JSON.stringify(h), { mode: 0o600 });
const read = <T>(f: string): T | undefined => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return undefined; } };
/** The code is used in the same moment. T3 lets it live for one second at least, and a busy computer needs longer than that. */
const TTL = "20s", CODE = `${NAME}: a yes`;

/** on: until then. ended: it ran out then, and nobody has renewed it. none: there is no access. no-t3: nobody has said which T3 to use, or it has not run yet.
 *  `half`: a try broke off, so T3 may still have an access that nobody uses. */
export type State = { is: "on" | "ended" | "none" | "no-t3"; until: number | null; half: boolean };
export function t3Access(now = Date.now()): State {
  const a = read<Access>(file()), was = read<Half>(half()), broke = !!was && (was.broke || !(now - was.at < 120_000 && lives(was.pid)));
  try { if (!existsSync(join(t3Home(), "userdata"))) throw 0; } catch { return { is: "no-t3", until: null, half: broke }; }
  let origin = a?.origin; try { origin = t3Tools(file()).origin(); } catch {} // T3 is closed, and what it gave is still there
  // It moved to another port. A key goes only to where it came from, so teams have no use for this one, but T3 still takes it.
  if (a && a.origin !== origin) return { is: "none", until: null, half: broke || a.until > now };
  return !a ? { is: "none", until: null, half: broke } : { is: a.until > now ? "on" : "ended", until: a.until, half: broke };
}
const lives = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Its answers can hold a code, so nothing of them gets into an error. */
const t3 = (...args: string[]) => new Promise<string>((ok, bad) => { execFile("t3", ["auth", ...args], { timeout: 30_000, env: t3Env() }, (e, out) => (e ? bad(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? "there is no `t3` command" : `\`t3 auth ${args[0]} ${args[1]}\` did not work`)) : ok(out))); });
async function told<T>(good: (said: any) => boolean, ...args: string[]): Promise<T> {
  let said: any; try { said = JSON.parse(await t3(args[0], args[1], "--json", ...args.slice(2))); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  if (said == null || !good(said)) throw new Error(`what T3's command said to \`t3 auth ${args[0]} ${args[1]}\` could not be read`);
  return said;
}

/** T3's command knows these by its data folder, so also when T3 listens somewhere else than before. */
type Session = { sessionId: string; client?: { label?: string }; issuedAt: string; expiresAt?: string };
const sessions = () => told<Session[]>(Array.isArray, "session", "list");
/** Which of them a key belongs to. The key says so itself. If it is of another kind one day, there is still when it ends. */
function idOf(a: Access | undefined, all: Session[] = []): string | undefined {
  if (!a) return;
  try { const { sid } = JSON.parse(Buffer.from(a.token.split(".")[0], "base64url").toString()); if (typeof sid === "string") return sid; } catch {}
  return all.find((s) => s.client?.label === NAME && Math.abs(Date.parse(s.expiresAt ?? "") - a.until) < 60_000)?.sessionId;
}
/** Ends those, and asks T3 whether they are gone. */
async function endAll(which: (s: Session) => boolean): Promise<boolean> {
  for (const s of (await sessions()).filter(which)) await t3("session", "revoke", s.sessionId).catch(() => {}); // it may have ended meanwhile
  return !(await sessions()).some(which);
}

/** Ends what a try left that is over: a code that nobody used, the access that was in use before, and any that T3 gave to this program since then. Never the one that is in use now. */
async function sweep() {
  const was = read<Half>(half()); if (!was) return;
  for (const c of await told<{ id: string; label?: string }[]>(Array.isArray, "pairing", "list")) if (c.label === CODE) await t3("pairing", "revoke", c.id).catch(() => {});
  const a = read<Access>(file()), now = idOf(a, await sessions());
  if (a && !now) throw new Error("T3 could not tell which access is in use");
  if (!(await endAll((s) => s.sessionId !== now && (s.sessionId === was.before || (s.client?.label === NAME && Date.parse(s.issuedAt) >= was.at - 2000))))) throw new Error("T3 did not end an access that a broken try left");
  rmSync(half(), { force: true });
}
/** The same after a try. If it fails, the note says that something is left. */
const tidy = () => sweep().catch(() => { const was = read<Half>(half()); if (was) note({ ...was, broke: true }); });

/** The person said yes to it. The one-use code for that comes from T3's own command, which works only for whoever this computer belongs to, and goes to that T3 alone. */
export async function connectT3(): Promise<State> {
  t3Home(); const tools = t3Tools(file()); await alive(tools); await sweep();
  const a = read<Access>(file()), before = a && idOf(a, await sessions());
  mkdirSync(home(), { recursive: true }); note({ pid: process.pid, at: Date.now(), before });
  let code = "";
  try {
    code = (await told<{ credential: string }>((c) => typeof c.credential === "string", "pairing", "create", "--ttl", TTL, "--label", CODE, "--scope", "orchestration:read", "--scope", "orchestration:operate")).credential;
    await tools.agree(code);
  } catch (e) {
    await tidy();
    throw code ? new Error((e as Error).message.replaceAll(code, "…")) : e;
  }
  await tidy(); // the one from before goes only now that there is another
  return t3Access();
}
/** The person takes it back. It is gone here only once T3 itself says that it does not take it any more. */
export async function disconnectT3(): Promise<State> {
  t3Home(); const tools = t3Tools(file()), a = read<Access>(file()); await alive(tools);
  if (a) {
    const id = idOf(a, await sessions()), here = a.origin === tools.origin();
    if (!(await endAll((s) => s.sessionId === id)) || (here ? !(await tools.end(a)) : !id)) throw new Error("T3 still takes the access");
    rmSync(file(), { force: true });
  }
  await sweep();
  return t3Access();
}
async function alive(tools: ReturnType<typeof t3Tools>) {
  try { await (await fetch(`${tools.origin()}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10_000) })).text(); } catch { throw new Error("T3 does not answer. Is it open?"); }
}
