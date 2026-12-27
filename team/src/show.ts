import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Store } from "./core/store.ts";
import { look } from "./office/look.ts";
import { home, project } from "./project.ts";

/** Shows teams to another program on this computer. That one starts it and asks over its input, one JSON line for each question, and gets one back.
 *  It only reads: it never opens a key, asks a team for nothing, and ends when whoever started it does.
 *    {"id":1,"ask":"which","folder":"/a/repo"}         the team of a folder, and whether there is one
 *    {"id":2,"ask":"team","place":"demo-0123abcd"}     what that team keeps now, and how its program is
 *  With "since", the stamp of the last answer, it says only "same" when nothing was written in between. Before it opens what a team keeps it says {"id":2,"now":"reading"}, so the other program knows which one it hangs on. */

/** up: it answers. starting: it was started a moment ago. stopped: its person stopped it. crashed: it ended without being told to. quiet: it takes calls and does not answer in time. */
export type Run = "up" | "starting" | "stopped" | "crashed" | "quiet";
/** gone: there is no such team. version: kept by another version of agent-team. long: more than anyone could show. */
export type Problem = "gone" | "version" | "long" | "unreadable" | "no-repo" | "unknown";

/** A team is named by its folder's name, so nothing outside of the folder of all teams can be asked for. */
const PLACE = /^[a-z0-9-]+-[0-9a-f]{8}$/, MOST = 4 << 20, START = 60_000;
const read = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return null; } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

async function runs(dir: string): Promise<Run> {
  const port = read(join(dir, "port")), pid = Number(read(join(dir, "starting")));
  if (port !== null && /^\d+$/.test(port)) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000), redirect: "manual" });
      if (r.status === 403 && (await r.text()).includes('"not allowed"')) return "up"; // anything else is another program, which got the port after ours ended
      void r.body?.cancel().catch(() => {});
    } catch (e) { if ((e as Error).name === "TimeoutError") return "quiet"; } // busy is not gone
  }
  if (Number.isSafeInteger(pid) && pid > 0 && alive(pid) && Date.now() - (statSync(join(dir, "starting"), { throwIfNoEntry: false })?.mtimeMs ?? 0) < START) return "starting";
  return port === null ? "stopped" : "crashed";
}

/** Changes with everything that a team writes down. An empty log is there as soon as someone reads. */
const stampOf = (file: string) => [file, `${file}-wal`].map((f) => { const s = statSync(f, { throwIfNoEntry: false, bigint: true }); return s?.size ? `${s.mtimeNs}-${s.size}` : ""; }).join();

async function team({ place, since }: { place: unknown; since?: unknown }, reading: () => void) {
  const dir = typeof place === "string" && PLACE.test(place) ? join(home(), "projects", place) : null, file = dir && join(dir, "team.db");
  if (!file || !existsSync(file)) return { problem: "gone" as Problem };
  const run = await runs(dir), stamp = stampOf(file);
  if (stamp === since) return { same: true, run };
  reading();
  let s: Store; try { s = new Store(file, true); } catch (e) { return { problem: (/earlier version/.test((e as Error).message) ? "version" : "unreadable") as Problem }; }
  try {
    s.db.exec("begin"); // all of it from one moment
    const seen = look(s), ids = new Set(seen.tasks.map((t) => t.id)), about = new Map(s.all("select id, kind from asks where answer is null").map((a) => [a.id as number, a.kind as string]));
    const briefs = s.tasks().filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, title: t.title, role: t.role, state: t.state, holder: t.holder ?? t.assignee, reviewer: t.reviewer, verify: t.verify, needs: t.needs, files: t.files, body: t.body, note: t.note }));
    const { posts: _posts, tasks: _tasks, notes, ...rest } = seen, topics = s.one("select count(distinct thread) n from posts")!.n as number;
    return { run, stamp, team: { ...rest, asks: rest.asks.map((a) => ({ ...a, about: about.get(a.id)! })), notes, topics, briefs, plan: JSON.parse(s.get("plan") ?? "null") } };
  } catch { return { problem: "unreadable" as Problem }; } finally { s.close(); }
}
export type Team = Extract<Awaited<ReturnType<typeof team>>, { team: unknown }>["team"];

function which(folder: unknown) {
  try { const p = project(resolve(String(folder))), place = basename(p.dir); return { repo: p.repo, name: p.name, place, there: existsSync(join(p.dir, "team.db")) }; }
  catch { return { problem: "no-repo" as Problem }; }
}

const say = (id: number, what: object) => process.stdout.write(`${JSON.stringify({ id, ...what })}\n`);
async function answer(q: any): Promise<object> {
  try { return q.ask === "team" ? await team(q, () => say(q.id, { now: "reading" })) : q.ask === "which" ? which(q.folder) : { problem: "unknown" }; }
  catch { return { problem: "unreadable" }; }
}
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  let q: any; try { q = JSON.parse(line); } catch { return; }
  if (typeof q?.id !== "number") return;
  void answer(q).then((a) => say(q.id, JSON.stringify(a).length > MOST ? { problem: "long" } : a));
});
lines.on("close", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
