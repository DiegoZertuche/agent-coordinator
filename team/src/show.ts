import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Store } from "./core/store.ts";
import { pickedOf } from "./core/models.ts";
import { answersOf, briefsOf, EVERY_TEAM, goalOf, planOf } from "./core/team.ts";
import { mostOf, type Model, type Wishes } from "./core/types.ts";
import { isPost, look } from "./office/look.ts";
import { t3Access } from "./connectors/engine/t3-access.ts";
import { limitsOf } from "./limits.ts";
import { wishesOf } from "./models.ts";
import { home, placeOf, project, settings } from "./project.ts";
import { readIn, stateOf } from "./runs.ts";

/** Shows teams to another program on this computer. That one starts it and asks over its input, one JSON line for each question, and gets one back.
 *  It only reads: it never opens the person's key and never says what T3's is, asks a team for nothing, and ends when whoever started it does.
 *    {"id":1,"ask":"which","folder":"/a/repo"}         the team of a folder, and whether there is one
 *    {"id":2,"ask":"team","place":"demo-0123abcd"}     what that team keeps now, and how its program is
 *    {"id":3,"ask":"where","place":"demo-0123abcd"}    where that is, the port its program takes calls on, and what a call can say to it, for whoever speaks for the person. With "once", also whether the team has the call with that ID
 *    {"id":4,"ask":"access"}                           whether the person gave teams access to T3, and until when
 *    {"id":5,"ask":"board","place":"demo-0123abcd"}    the threads on its board, the newest first, each with how it begins. With "thread", the latest that was said in that one. With "once", the one that holds what the person wrote with that ID. "most" says how many of them
 *  With "repo", the repo of that team, "team" says too what the person set for it. With "since", the stamp of the last answer, it says only "same" when nothing was written in between. Before it opens what a team keeps it says {"id":2,"now":"reading"}, so the other program knows which one it hangs on.
 *  A program that tells the person itself what is in "alerts" says so to the team with the call `told`: {"for":180,"ids":[3],"phone":true}. Until then the team's own notifications wait for it. */

/** gone: there is no such team. version: kept by another version of agent-team. long: more than anyone could show. */
export type Problem = "gone" | "version" | "long" | "unreadable" | "no-repo" | "unknown";

/** A team is named by its folder's name, so nothing outside of the folder of all teams can be asked for. */
const PLACE = /^[a-z0-9-]+-[0-9a-f]{8}$/, MOST = 4 << 20;

/** Changes with everything that a team writes down. An empty log is there as soon as someone reads. */
const stampOf = (file: string) => [file, `${file}-wal`].map((f) => { const s = statSync(f, { throwIfNoEntry: false, bigint: true }); return s?.size ? `${s.mtimeNs}-${s.size}` : ""; }).join();
/** SQLite writes a change into its log first, and it only counts once the first bytes of this file say so. Without them, someone who looks in between would take what was there before for the newest. While the log has no change, there may be no such file.
 *  Closing this file lets go of every lock that this program has on it, so it is only read while no team is open here. */
function countsOf(file: string) {
  let at: number; try { at = openSync(`${file}-shm`, "r"); } catch { return ""; }
  try { const b = Buffer.alloc(48); readSync(at, b, 0, 48, 0); return b.readUInt32LE(16) ? b.toString("base64") : ""; } finally { closeSync(at); }
}

/** What the person set for a team, and what its coordinator chose itself. `problem`: what is in the file does not work, so a team that runs goes on with what it had. */
function set(repo: string, s: Store) {
  let c: Record<string, any> = {}, problem: string | null = null, limits = limitsOf(), wishes: Wishes = { roles: {} };
  const all: Model[] = JSON.parse(s.get("engine-models") ?? "[]"), check = (f: () => void) => { try { f(); } catch (e) { problem ??= (e as Error).message; } };
  check(() => { c = settings(repo); }); check(() => { limits = limitsOf(c.limits); }); check(() => { wishes = wishesOf(c.engine ?? {}, all); });
  const picked = pickedOf(s.all("select * from models order by rowid"), wishes), names = [...EVERY_TEAM, ...s.all("select name from roles order by rowid").map((r) => r.name as string)];
  const roles = names.map((role) => {
    const mine = Object.hasOwn(wishes.roles, role) ? wishes.roles[role] : undefined, theirs = picked.find((p) => p.role === role)?.on;
    return { role, by: mine ? "you" : theirs ? "coordinator" : wishes.all ? "usual" : null, on: mine ?? theirs ?? wishes.all ?? null, else: theirs ?? wishes.all ?? null };
  });
  return { limits, fits: mostOf(limits), prs: c.pull_requests === true, models: { all: all.map(({ aka: _, ...m }) => m), roles, may: wishes.may ?? null }, problem };
}

async function team({ place, since, repo }: { place: unknown; since?: unknown; repo?: unknown }, reading: () => void) {
  const dir = typeof place === "string" && PLACE.test(place) ? join(home(), "projects", place) : null, file = dir && join(dir, "team.db");
  if (!file || !existsSync(file)) return { problem: "gone" as Problem };
  const own = typeof repo === "string" && placeOf(repo).dir === dir ? repo : null, now = await stateOf(dir), stamp = [stampOf(file), countsOf(file), own && stampOf(join(own, ".team/config.json"))].join();
  if (stamp === since) return { same: true, ...now };
  reading();
  let s: Store; try { s = new Store(file, true); } catch (e) { return { problem: (/earlier version/.test((e as Error).message) ? "version" : "unreadable") as Problem }; }
  try {
    s.db.exec("begin"); // all of it from one moment
    const seen = look(s), ids = new Set(seen.tasks.map((t) => t.id)), open = new Map(s.all("select * from asks where answer is null").map((a) => [a.id as number, a]));
    const briefs = s.tasks().filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, title: t.title, role: t.role, state: t.state, holder: t.holder ?? t.assignee, reviewer: t.reviewer, verify: t.verify, needs: t.needs, files: t.files, body: t.body, note: t.note }));
    const { posts: _posts, tasks: _tasks, notes, ...rest } = seen, { topics, board } = sizeOf(s);
    const plan = planOf(s), asks = rest.asks.map((a) => { const row = open.get(a.id)!; return { ...a, about: row.kind as string, text: row.text as string, answers: answersOf(row) }; });
    return { ...now, stamp, team: { ...rest, self: s.get("self") ?? "", asks, notes, topics, board, briefs, plan: plan && { ...plan, briefs: briefsOf(plan) }, planning: Number(s.get("planning")) || null, goal_id: goalOf(s), said: said(s), typed: typed(s), reports: reports(s), talks: talks(s), alerts: alerts(s), set: own && set(own, s) } };
  } catch { return { problem: "unreadable" as Problem }; } finally { s.close(); }
}
/** goal, tell, answer, changes: their words, the last ones to a plan. approved: they said yes to a plan, which can have set a goal too. stopped, started: the whole team, and not its first start. passed, sent-back: they looked at a piece of work. */
export type Said = { id: number; kind: "goal" | "tell" | "answer" | "changes" | "approved" | "passed" | "sent-back" | "stopped" | "started"; to: string; text: string; at: number; about: string | null; read: number | null; once: string | null; unmerged: string[] };
const KINDS: Record<string, Said["kind"]> = { goal: "goal", tell: "tell", answer: "answer", "plan.approved": "approved", "task.passed": "passed", "task.sent_back": "sent-back", down: "stopped", up: "started" }, LATEST = 150;
/** What the person said to the team, and not what they wrote in a session itself. `read` is when the message was handed over to the agent, or null while it waits. */
function said(s: Store): Said[] {
  const lead = s.agents().find((a) => a.role === "coordinator"), known = new Map(calls(s) ? s.all("select log, id from once where log is not null").map((o) => [o.log as number, o.id as string]) : []);
  const started = s.one("select max(at) at from log where kind='agent.active' and json_extract(data,'$.name')=?", lead?.name ?? "")?.at ?? 0;
  return s.all(`select * from log where actor='you' and kind in (${Object.keys(KINDS).map(() => "?").join()}) and not (kind='goal' and json_extract(data,'$.plan') is not null) order by id desc limit ${LATEST}`, ...Object.keys(KINDS)).reverse().map((l) => {
    const d = JSON.parse(l.data), ask = l.kind === "answer" && s.one("select text, kind from asks where id=?", d.ask), task = l.kind.startsWith("task.") && s.task(d.id);
    const wake = d.wake && s.one("select delivered from wakes where id=?", d.wake);
    return { id: l.id, kind: ask && ask.kind === "plan" ? "changes" : KINDS[l.kind], to: d.to ?? lead?.name ?? "coordinator", text: l.kind === "task.passed" ? "" : d.text ?? d.note ?? "", at: l.at, about: task ? task.title : ask && ask.kind !== "plan" ? ask.text : null,
      read: wake ? wake.delivered : l.kind !== "goal" || lead?.state === "active" ? Math.max(l.at, l.kind === "goal" ? started : 0) : null, once: known.get(l.id) ?? null, unmerged: d.unmerged ?? [] };
  });
}
/** When the person last wrote in the coordinator's session itself, or null. Their words stay there, and answer nothing that is open here. */
const typed = (s: Store): number | null => s.one("select max(at) at from log where kind='direct' and json_extract(data,'$.to')=?", s.agents().find((a) => a.role === "coordinator")?.name ?? "")?.at ?? null;
/** What the person has to hear of, as long as it is open or nobody has told them. `about` is `ask:` or `report:` with the number of that, or `notice` for what needs nothing from them.
 *  `due` is until when the team waits for the program that tells the person, before it does so itself. A notice has its text here, because nothing else says it.
 *  told: here, by the team's own notification. there: by the program that said so. off: by nobody, because the person has turned those of the team off. null: not yet. `when` is when that was. */
export type Alert = { id: number; at: number; about: string; told: "here" | "there" | "off" | null; when: number | null; due: number; text?: string };
function alerts(s: Store): Alert[] {
  if (!s.one("select 1 from sqlite_master where name='alerts'")) return []; // a team from before they were written down
  return s.all("select * from alerts where told is null or about in (select 'ask:'||id from asks where answer is null) or about=(select 'report:'||max(id) from log where kind='report') order by id").map((a) => ({ id: a.id, at: a.at, about: a.about, told: a.told === null ? null : a.by === "over" ? "there" : a.by, when: a.told, due: a.due, ...(a.about === "notice" && { text: a.text }) }));
}
/** What was reported about the latest goals. */
const reports = (s: Store) => s.all("select id, at, data from log where kind='report' order by id desc limit 5").reverse().map((l) => ({ id: l.id as number, at: l.at as number, text: String(JSON.parse(l.data).text ?? "") }));
/** The session of each agent, and when it began to work there. What was said before that only set it up. */
function talks(s: Store) {
  const since = new Map(s.all("select json_extract(data,'$.name') name, max(at) at from log where kind='agent.active' group by 1").map((l) => [l.name as string, l.at as number]));
  return Object.fromEntries(s.agents().filter((a) => a.session && a.state !== "stopped").map((a) => [a.name, { session: a.session!, since: since.get(a.name) ?? null }]));
}
export type Team = Extract<Awaited<ReturnType<typeof team>>, { team: unknown }>["team"];
/** How many threads and posts its board has. A board that cannot be read costs the team nothing else. */
function sizeOf(s: Store) { try { return s.one("select count(distinct thread) topics, count(*) board from posts") as { topics: number; board: number }; } catch { return { topics: 0, board: 0 }; } }

/** `by`: who wrote it, "you" for the person and "runner" for the team's own program. `once`: the ID it came with, when the person wrote it from another program. */
export type Post = { id: string; by: string; text: string; at: number; once: string | null };
/** `of`: how many threads there are. `more`: how many posts came after the first one. */
export type Threads = { of: number; threads: (Post & { more: number })[] };
/** `first`: how it begins. `older`: how many posts come before these. */
export type Thread = { id: string; first: Post; older: number; posts: Post[] };
const PART = 50, PARTS = 300, BEGINS = 1000;
/** What was said on the board, as the team has read it there. That also works while the board is off. */
async function board({ place, thread, once, most }: { place: unknown; thread?: unknown; once?: unknown; most?: unknown }, reading: () => void) {
  const dir = typeof place === "string" && PLACE.test(place) ? join(home(), "projects", place) : null, file = dir && join(dir, "team.db"), none = { problem: "gone" as Problem };
  if (!file || !existsSync(file)) return none;
  const now = await stateOf(dir), n = Math.min(PARTS, Math.max(1, Math.floor(Number(most)) || PART));
  reading();
  let s: Store; try { s = new Store(file, true); } catch (e) { return { problem: (/earlier version/.test((e as Error).message) ? "version" : "unreadable") as Problem }; }
  try {
    s.db.exec("begin");
    const came = new Map(s.all("select json_extract(data,'$.id') id, json_extract(data,'$.once') once from log where actor='you' and kind='post' and json_extract(data,'$.once') is not null order by id desc").map((l) => [l.id as string, l.once as string]));
    // One that makes no sense is never handed on as something else, nor left out without a word.
    const post = (p: Record<string, any>, max = Infinity): Post => { if (!isPost(p)) throw new Error("a post that cannot be read"); return { id: p.id, by: p.author, text: p.text.length > max ? `${p.text.slice(0, max)}…` : p.text, at: p.at, once: came.get(p.id) ?? null }; };
    if (thread === undefined && once === undefined) {
      const rows = s.all("select p.*, n.n from (select min(rowid) first, count(*) n from posts group by thread) n join posts p on p.rowid=n.first order by p.rowid desc limit ?", n);
      return { ...now, board: { of: s.one("select count(distinct thread) n from posts")!.n, threads: rows.map((p) => ({ ...post(p, BEGINS), id: p.thread, more: p.n - 1 })) } as Threads };
    }
    const mine = typeof once === "string" ? [...came].findLast(([, o]) => o === once)?.[0] : undefined, id = mine ? s.one("select thread from posts where id=?", mine)?.thread : thread;
    const first = typeof id === "string" && s.one("select * from posts where thread=? order by rowid limit 1", id); if (!first) return none;
    const posts: Post[] = []; let room = MOST / 2;
    for (const p of s.all("select * from posts where thread=? order by rowid desc limit ?", id, n)) { const one = post(p); if ((room -= JSON.stringify(one).length) < 0 && posts.length) break; posts.unshift(one); }
    return { ...now, thread: { id, first: post(first, BEGINS), older: s.one("select count(*) n from posts where thread=?", id)!.n - posts.length, posts } as Thread };
  } catch { return { problem: "unreadable" as Problem }; } finally { s.close(); }
}

async function where({ place, once }: { place: unknown; once?: unknown }) {
  const dir = typeof place === "string" && PLACE.test(place) ? join(home(), "projects", place) : null;
  if (!dir || !existsSync(join(dir, "team.db"))) return { problem: "gone" as Problem };
  const { since: _, ...now } = await stateOf(dir);
  return { ...now, dir, port: now.run === "up" ? Number(readIn(join(dir, "port"))) : null, ...(typeof once === "string" && { has: has(join(dir, "team.db"), once) }) };
}
function has(file: string, once: string): boolean {
  const s = new Store(file, true);
  try { return calls(s) && !!s.one("select 1 from once where id=?", once); } finally { s.close(); }
}
/** A team from before calls had an ID keeps none. */
const calls = (s: Store) => !!s.one("select 1 from sqlite_master where name='once'");

function which(folder: unknown) {
  try { const p = project(resolve(String(folder))), place = basename(p.dir); return { repo: p.repo, name: p.name, place, there: existsSync(join(p.dir, "team.db")) }; }
  catch { return { problem: "no-repo" as Problem }; }
}

const say = (id: number, what: object) => process.stdout.write(`${JSON.stringify({ id, ...what })}\n`);
async function answer(q: any): Promise<object> {
  try { return q.ask === "team" ? await team(q, () => say(q.id, { now: "reading" })) : q.ask === "board" ? await board(q, () => say(q.id, { now: "reading" })) : q.ask === "where" ? await where(q) : q.ask === "which" ? which(q.folder) : q.ask === "access" ? { access: t3Access() } : { problem: "unknown" }; }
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
