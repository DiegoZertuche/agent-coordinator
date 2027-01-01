// The app's only way to teams. Everything about a team goes through here, by the app's own ID, and is checked against the list first.
// A team keeps its state in its own files, which only agent-team can read. So this asks a small program of agent-team's that shows them: a hung or
// broken team can then only hold up that program and never the app.
// What the user says to a team goes straight to the team's own program, with the key of its person. That key is read here for one call at a time. It's never
// kept, and never in what a call gives back.
// Setting a team up, starting it and changing its settings work without its program, so another small program of agent-team's does those: once for each thing the
// user asked for, and never by itself.
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { NotAllowed } from "./gate.ts";
import type { Store } from "./store.ts";

/** How a team's own program is. `quiet`: whatever has its port takes calls and doesn't answer, so nobody can be sure that it runs. `crashed` ended without being told to. */
export type Run = "up" | "starting" | "stopped" | "crashed" | "quiet";
/** Why a team can't be read. `gone`: it isn't there any more. `version`: kept by another version. `long`: more than a page can show. */
export type Why = "gone" | "version" | "long" | "unreadable";
type Doing = "arriving" | "working" | "idle" | "review" | "awaiting-fix" | "asking-lead" | "broke-off" | "waiting" | "asking" | "stuck" | "reporting";
export type Member = { name: string; role: string; watches: string | null; doing: Doing; /** In the middle of a turn, also while something of it waits for the user. */ busy?: boolean; /** Without an open brief. */ free?: boolean; question: string; waits: { why: string; until: number } | null; steps: { at: number; text: string }[]; task: { id: number; title: string; state: string } | null };
export type Work = { id: number; title: string; role: string; state: string; holder: string | null; reviewer: string | null; verify: boolean; needs: number[]; files: string[]; body: string; note: string };
export type Planned = { key: string; role: string; title: string; body?: string; done: string; files?: string[]; needs?: string[]; verify?: boolean; reviewer?: string; branch?: string };
/** Where the work for a goal that comes with its plan would begin right now. `yours`: at what the user has. `without`: there too, but the last result isn't in that. `on`: at the last result, together with what they have.
 * `clash`: as `on`, but git can't put them together, so the first piece of work does. `with` says what it puts together with that result. */
export type Start = { is: "yours" | "without" | "on" | "clash"; last: string[]; with?: "yours" | "parts" | "both"; files?: string[]; look?: true };
/** What agent-team says about a team. All text in it was written by agents. */
export type TeamState = {
  goal: string | null; goal_state: string; paused: boolean; branch: string; asks: { id: number; /** When it was asked. Its number alone could be another one's, if the team was started over. */ at: number; /** Where it stands on the board. */ thread?: string | null; who: string; kind: string; about: string; text: string; answers: string[] }[];
  done: number; total: number; report: string; agents: Member[]; briefs: Work[]; plan: { /** What its yes sets too. Only one that the team’s own words showed with it. */ goal?: string; start?: Start; roles?: { name: string; text: string }[]; briefs: Planned[] } | null; /** Since when the coordinator writes a plan, or null. */ planning?: number | null;
  notes: { id: number; by: string; to: string; text: string }[]; topics: number; /** How many posts the team's board has. It goes up when there's something new to read there. */ board?: number; problems: string[];
  /** Which team it is. One that's started over in the same folder is another one. Empty if its program is from before that was said. */
  self: string;
  /** Goes up with each goal. 0 before the first. */
  goal_id: number;
  /** What the user said to the team, and the latest results it reported. */
  said: Said[]; /** When the user last wrote to the coordinator in T3 itself. */ typed?: number | null; reports: { id: number; at: number; text: string }[];
  /** Each agent's own thread in T3, and since when it's at work there. */
  talks: Record<string, { session: string; since: number }>;
  /** What the team has for the user, until it's dealt with. `told` is who said it: `here` agent-team itself, `there` a program such as this app, `off` nobody, null nobody yet. `due` is until when agent-team leaves it to this app. Not there if its program is from before that. */
  alerts?: { id: number; at: number; about: string; told: "here" | "there" | "off" | null; when: number | null; due: number; text?: string }[];
  /** What the user set for the team, and what its coordinator picked. Null if its folder isn't there any more. */
  set?: Settings | null;
};
export type Model = { name: string; label?: string; efforts?: string[]; usual?: string; old?: boolean };
type On = { model: string; effort?: string };
/** `fits` is how many can work at once with these limits. For each role, `by` is whose choice counts, and `else` what it would be without the user's. `problem`: the file with them has a mistake. */
export type Settings = { limits: Record<string, number>; fits: number; prs: boolean; models: { all: Model[]; roles: { role: string; by: "you" | "coordinator" | "usual" | null; on: On | null; else: On | null }[]; may: string[] | null }; problem: string | null };
/** The access to T3 that all teams share. `half`: connecting or disconnecting broke off, so T3 may still have one. */
export type Access = { is: "on" | "ended" | "none" | "no-t3"; until: number | null; half: boolean };
/** What a team in a folder would mean. `adds` are the files that would be committed, `open` how many of the user's own changes aren't, and `no` what's in the way. */
/** `inside` is the repo that a folder which isn't there yet would be in. */
export type Seen = { there: boolean; missing: string[]; t3: boolean; name?: boolean; inside?: string | null; repo?: string; part?: boolean; git?: boolean; begun?: boolean; branch?: string | null; adds?: string[]; open?: number;
  no?: { why: string; what?: string[] } | null; place?: string | null; team?: { goal: string | null; goal_id: number; state: string } | null; run?: Run };
/** What the small program that acts can be asked. */
export type Act = { do: "look"; folder: string } | ({ do: "setup"; folder: string } & Told) | (ForOne & { repo: string }) | { do: "connect" | "disconnect" };
/** Where the user was told that a team's files go: in which repo and on which branch. Without a branch, the folder was no repo then. They go nowhere else. */
export type Told = { repo: string; branch: string | null };
/** About one team. `of` is the team that was on the screen, and nothing is done to one that was started over in the same folder since. `stop` is for a program that's too old to be told, and `off` only writes down that the user stopped it, for one that doesn't answer. */
export type ForOne = { of?: string } & ({ do: "start" | "stop" | "off" | "github" } | { do: "limit"; name: string; value: number } | { do: "model"; role: string; model?: string; effort?: string } | { do: "may"; models: string[] | null } | { do: "prs"; on: boolean });
/** Why it didn't. `session`: the app runs in an agent's session, where the user's commands are refused. `over`: another team is in that folder now. `unsure`: nobody can tell whether it runs. `lost`: it ended without a word, or took too long. */
export type No = "session" | "missing" | "no-t3" | "t3" | "other" | "not-set-up" | "gone" | "in-the-way" | "over" | "refused" | "unsure" | "failed" | "lost";
export type Acted = { ok?: true; no?: No; said?: string; what?: string[]; why?: { why: string; what?: string[] }; access?: Access; repo?: string; place?: string; remote?: boolean; gh?: "ready" | "missing" | "signed-out"; account?: string | null; key?: { name: string; host: string | null } };
export type Looked = { no: No; what?: string[]; said?: string } | ({ ok: true } & Seen);
/** `read` is when the agent got it, or null while it waits. `once` is the ID the call came with, `about` what it answers, and `unmerged` the branches of the result before it, if those aren't merged. */
export type Said = { id: number; kind: "goal" | "tell" | "answer" | "changes" | "approved" | "passed" | "sent-back" | "stopped" | "started"; to: string; text: string; at: number; about: string | null; read: number | null; once: string | null; unmerged: string[] };
/** Something on a team's board, as the team has read it there. `by` is "you" for the user and "runner" for the team's own program, and `once` the ID it came with from this app. */
export type Post = { id: string; by: string; text: string; at: number; once: string | null };
/** The newest threads of the board, each with how it begins and how much came after that. `of` is how many there are. */
export type Threads = { of: number; threads: (Post & { more: number })[] };
/** The latest of one thread, how it begins, and how much was said before these. */
export type Thread = { id: string; first: Post; older: number; posts: Post[] };
/** What the user can say to a team. `write` puts it on the team's board. */
export type Cmd = "write" | "tell" | "answer" | "goal" | "retry" | "pause" | "resume" | "down";
/**
 * How a call ended. `down`: the team isn't running, so it got nothing. `old`: neither did one whose program doesn't understand all of a call.
 * `refused`: `gone` if it was dealt with elsewhere. `failed`: the team couldn't do it, and nothing changed, unless it says `stays`. `unknown`: it may have it, so only the same call may go again.
 */
export type Reply = { is: "done" } | { is: "down" } | { is: "old" } | { is: "refused"; why: string; gone: boolean } | { is: "failed"; why: string; stays?: true } | { is: "unknown" };
/** What's known about a team. `run` is null before the first look, and `team` is what was last read, also when there's a problem now. `old`: its program runs from before this version, so nothing can be said to it.
 * `since` is when one that crashed was started, and `shares` whether its program can leave it to this app to tell the user.
 * `brings`: whether a plan can bring its goal along. In a team whose program is from before that, the user sets the goal first. Null while nobody can tell.
 * `writes`: whether the user can write on its board from here. Null while nobody can tell, because its program doesn't run or hasn't answered yet. */
export type Known = { run: Run | null; problem: Why | null; team: TeamState | null; old: boolean; since?: number | null; shares?: boolean; writes?: boolean | null; brings?: boolean | null };
/** What a team's program has to understand in a call. One that ignores a part of it could take "ok" for a yes, or the same message twice. */
const NEEDS = ["once", "of", "at", "yes", "after", "reads", "down"];
/** This part is no more than a comfort, so a team without it is told everything else. */
const shares = (takes: string[] = []) => takes.includes("told");
/** A team from before this can be told everything else too. Its own board would take a message for an answer, so nothing goes there another way. */
const writes = (takes: string[] = []) => takes.includes("board");
/** Nor does this make a program too old. Without it a goal is set as before, and a plan that brings one gets no yes: it would start, and the goal would be left out without a word. */
const brings = (takes: string[] = []) => takes.includes("goal");
const isOld = (run: Run | undefined, takes: string[] = []) => run === "up" && !NEEDS.every((word) => takes.includes(word));

const PROGRAM = fileURLToPath(new URL("../team/src/show.ts", import.meta.url));
const ACTS = fileURLToPath(new URL("../team/src/act.ts", import.meta.url));
/** How long one thing may take. A start waits for a team that is still ending, and git can take its time in a big folder. */
const TAKES = 240_000;
/** Someone can also connect teams or end their access outside of this app. */
const T3_EVERY = 15_000;
/** So many times longer between two looks while only alerts are waited for. */
const CALM = 5;
const PROBLEMS = new Set<string>(["gone", "version", "long", "unreadable"]);
/** A team that couldn't be read is tried again less and less often, up to this. */
const SELDOM = 60_000;

type Where = { place: string; repo: string };
/** As `team` itself tells it. An agent's session has the user's files at hand, so it could take the user's place by accident. */
export const inSession = () => Boolean(process.env.TEAM_KEY || (process.env.CLAUDECODE && !process.env.TEAM_AS_PERSON));
export const SESSION = "This app was started by an agent, so it can’t do anything for you in a team. Stop it, and start it yourself in Terminal: npm start";
type Entry = Required<Known> & { stamp: string | undefined; said: string; asking: Promise<void> | null; next: number; failed: number };
/** The program ended or was ended. `mine` says whether that was because of this question. */
class Broken extends Error {
  mine: boolean;
  constructor(mine: boolean) {
    super("couldn't be read");
    this.mine = mine;
  }
}

type Options = {
  store: Pick<Store, "teams">;
  /** Where agent-team keeps its teams, if not in its usual place. */
  home?: string;
  /** How often a team is looked at, and how long one look may take. */
  every?: number; patience?: number; program?: string;
  /** The data folder of the T3 that teams use, if one was named. */
  t3Home?: string | null;
  /** Whether this app runs in an agent's session. Agents can't speak for the user, so it says nothing to a team then. */
  session?: boolean;
  /** What acts for the user. Tests and the demo have one of their own, so nothing real is started. */
  act?: (what: Act) => Promise<Acted | Looked>;
};

/** Says "change" when something about a team on the list is new. */
export class Teams extends EventEmitter<{ change: []; asked: [place: string] }> {
  #o: Required<Pick<Options, "store" | "every" | "patience" | "act" | "session">>;
  #reader: Reader;
  #known = new Map<string, Entry>();
  /** Who looks right now, and how often each wants to. */
  #lookers = new Set<{ every: number }>();
  #timer: NodeJS.Timeout | undefined;

  constructor({ store, home, every = 1_000, patience = 10_000, program = PROGRAM, t3Home, act, session }: Options) {
    super();
    this.setMaxListeners(100);
    this.#o = { store, every, patience, session: session ?? (!act && inSession()), act: act ?? ((what) => acts(what, { home, t3Home })) };
    this.#reader = new Reader(program, { home, t3Home });
  }

  #find(id: string) {
    const team = this.#o.store.teams().find((entry) => entry.id === id);
    if (team === undefined) throw new NotAllowed("This team isn't on the list.");
    return team;
  }

  /** Its folder's name among what agent-team keeps. */
  placeOf(id: string): string { return this.#find(id).place; }
  of(id: string): Known {
    const { run, problem, team, old, since, shares, writes, brings } = this.#known.get(this.#find(id).id) ?? fresh();
    return { run, problem, team, old, since, shares, writes, brings };
  }

  /** Teams are read only while someone looks: a page, or the app itself for its alerts, which can take its time. Gives a way to stop looking. */
  watch({ calmly = false } = {}): () => void {
    const looker = { every: this.#o.every * (calmly ? CALM : 1) };
    this.#lookers.add(looker);
    this.#pace();
    return () => { if (this.#lookers.delete(looker)) this.#pace(); };
  }
  #every = 0;
  #pace() {
    const every = this.#lookers.size ? Math.min(...[...this.#lookers].map((one) => one.every)) : 0, sooner = every > 0 && (this.#every === 0 || every < this.#every);
    if (every === this.#every) return;
    clearInterval(this.#timer);
    this.#every = every;
    if (every > 0) this.#timer = setInterval(() => { try { this.#look(); } catch {} }, every).unref(); // a locked database can be read at the next look
    if (!sooner) return;
    for (const entry of this.#known.values()) entry.next = 0;
    this.#look();
  }

  /** The team of a folder that someone wants to add, or null if git knows of nothing there. Says only where it is. */
  async find(folder: string): Promise<{ repo: string; place: string; there: boolean } | null> {
    const { repo, place, there, problem } = await this.#reader.ask({ ask: "which", folder }, this.#o.patience);
    return problem ? null : { repo, place, there };
  }

  /** Whether teams may use T3, and until when, as last seen. Null before the first look. */
  t3: Access | null = null;
  async lookAtT3(): Promise<void> {
    this.#t3At = performance.now() + T3_EVERY;
    const before = JSON.stringify(this.t3);
    try { this.t3 = (await this.#reader.ask({ ask: "access" }, this.#o.patience)).access ?? this.t3; } catch {} // the next look can say it
    if (JSON.stringify(this.t3) !== before) this.emit("change");
  }
  #t3At = 0;
  /** The user's yes to it, or their no. T3 is asked, so this takes a moment. */
  connect = (on: boolean): Promise<Acted> => this.#o.act({ do: on ? "connect" : "disconnect" }) as Promise<Acted>;

  /** What a team in this folder would mean. Changes nothing. */
  look = (folder: string) => this.#o.act({ do: "look", folder }) as Promise<Looked>;
  /** Makes a folder ready for a team, and says which team it is. It's on nobody's list by that. */
  setUp = (folder: string, told: Told): Promise<Acted> => this.#o.act({ do: "setup", folder, ...told }) as Promise<Acted>;

  /** Starts a team on the list, changes what the user set for it, or looks whether its pull requests can work. One that runs an older program is stopped first when it's started, also if all it can't do is take what's for its board, or a goal with its plan. */
  async act(id: string, what: ForOne): Promise<Acted> {
    const { repo, place } = this.#find(id);
    let at: { place?: string };
    try { at = await this.#reader.ask({ ask: "which", folder: repo }, this.#o.patience); } catch { return { no: "lost" }; }
    if (at.place !== place) return { no: "gone" }; // something else is in that folder now
    this.#find(id);
    if (what.do === "start") {
      await this.refresh(id);
      const { old, writes, brings } = this.of(id), ended = old || writes === false || brings === false ? ((await this.#o.act({ do: "stop", repo, of: what.of })) as Acted) : null;
      if (ended?.no) return ended;
    }
    const done = (await this.#o.act({ ...what, repo })) as Acted;
    if (what.do !== "github") await this.refresh(id).catch(() => {});
    return done;
  }

  /**
   * Says something to a team as its person. `args.once` is the call's ID, and the team takes each one only once.
   * The team is read again afterwards, so what it's about is up to date once this ends.
   */
  async call(id: string, cmd: Cmd, args: { once: string; [name: string]: unknown }): Promise<Reply> {
    const { place } = this.#find(id);
    if (this.#o.session) return { is: "refused", why: SESSION, gone: false };
    let where: { run?: Run; takes?: string[]; dir?: string; port?: number | null; problem?: string };
    try {
      where = await this.#reader.ask({ ask: "where", place }, this.#o.patience);
    } catch {
      return { is: "unknown" };
    }
    if (where.problem !== undefined || where.run === "stopped" || where.run === "crashed") {
      await this.refresh(id);
      return { is: "down" };
    }
    if (isOld(where.run, where.takes) || (cmd === "write" && where.run === "up" && !writes(where.takes)) || (args.start !== undefined && where.run === "up" && !brings(where.takes))) return { is: "old" };
    if (where.run !== "up" || !where.port || !where.dir) return { is: "unknown" };
    const reply = await this.#post(id, where.dir, where.port, JSON.stringify([cmd, args]));
    if (reply.is !== "unknown") await this.refresh(id);
    return reply;
  }

  /**
   * Tells a team that this app tells the user what it has for them, for so many seconds from now, and which of that they know by now. Then its own notifications
   * wait. Nothing is asked again: the time runs out by itself, and it speaks up. `of` is the team that this is about. False if it didn't take it.
   */
  async told(id: string, args: { of: string; for: number; ids: number[]; phone: boolean }): Promise<boolean> {
    const { place } = this.#find(id);
    if (this.#o.session) return false;
    try {
      const where = await this.#reader.ask({ ask: "where", place }, this.#o.patience);
      if (where.problem !== undefined || where.run !== "up" || !shares(where.takes) || !where.port || !where.dir) return false;
      return (await this.#post(id, where.dir, where.port, JSON.stringify(["told", args]))).is === "done";
    } catch (error) {
      if (error instanceof NotAllowed) throw error;
      return false;
    }
  }

  /** What's on the team's board: its threads, or with `thread` or `once` a single one. It's read only when someone asks, also while the team is stopped. */
  async board(id: string, which: { most: number }): Promise<Threads | Why>;
  async board(id: string, which: { thread: string; most: number } | { once: string }): Promise<Thread | Why>;
  async board(id: string, which: { thread?: string; once?: string; most?: number }): Promise<Threads | Thread | Why> {
    const { place } = this.#find(id);
    try {
      const { board, thread, problem } = await this.#reader.ask({ ask: "board", place, ...which }, this.#o.patience);
      this.#find(id);
      return board ?? thread ?? (PROBLEMS.has(problem) ? problem : "unreadable");
    } catch (error) {
      if (error instanceof NotAllowed) throw error;
      return "unreadable";
    }
  }

  /** Whether nothing of it runs, for sure. Its program says that without what the team keeps, so it's known also when that can't be read. Null while nobody can tell. */
  async isOff(id: string): Promise<boolean | null> {
    const { place } = this.#find(id);
    try {
      const { run, problem } = await this.#reader.ask({ ask: "where", place }, this.#o.patience);
      return problem === "gone" || run === "stopped" || run === "crashed" || (run === "quiet" ? null : false);
    } catch {
      return null;
    }
  }

  /** Whether the team has the call with this ID. Null while nobody can say: it may still be taking it. */
  async has(id: string, once: string): Promise<boolean | null> {
    const { place } = this.#find(id);
    try {
      const { run, has, problem } = await this.#reader.ask({ ask: "where", place, once }, this.#o.patience);
      return problem === "gone" ? false : has === true || (run !== "quiet" && has === false ? false : null);
    } catch {
      return null;
    }
  }

  async #post(id: string, dir: string, port: number, call: string): Promise<Reply> {
    try {
      const key = (await readFile(join(dir, "person.key"), "utf8")).trim(), [cmd, args] = JSON.parse(call);
      this.#find(id); // another program can take it off the list at any moment
      const response = await fetch(`http://127.0.0.1:${port}/rpc`, { method: "POST", headers: { "x-agent-team": "1" }, body: JSON.stringify({ key, cmd, args }), redirect: "error", signal: AbortSignal.timeout(this.#o.patience) });
      const { text, error, gone, stays } = (await response.json()) as { text?: string; error?: string; gone?: boolean; stays?: boolean };
      if (response.status === 200 && typeof text === "string") return { is: "done" };
      const why = String(error).replaceAll(key, "…");
      if (response.status === 409) return { is: "refused", why, gone: gone === true };
      if (response.status === 500) return { is: "failed", why: why.split("\n")[0].slice(0, 300), ...(stays === true && { stays }) };
    } catch (error) {
      if (error instanceof NotAllowed) throw error;
    }
    return { is: "unknown" };
  }

  /** Reads a team right now, also when nobody looks. */
  async refresh(id: string): Promise<void> {
    const team = this.#find(id), entry = this.#entry(id);
    // A look that is under way may have begun before what's asked about.
    await entry.asking;
    await this.#read(team, entry);
  }

  async stop() {
    this.#lookers.clear();
    this.#every = 0;
    clearInterval(this.#timer);
    await this.#reader.stop();
  }

  #look() {
    const teams = this.#o.store.teams(), now = performance.now();
    for (const id of this.#known.keys()) if (!teams.some((team) => team.id === id)) this.#known.delete(id);
    if (teams.length > 0 && this.#t3At <= now) void this.lookAtT3();
    for (const team of teams) {
      const entry = this.#entry(team.id);
      if (!entry.asking && entry.next <= now) void this.#read(team, entry);
    }
  }

  #entry(id: string): Entry {
    let entry = this.#known.get(id);
    if (!entry) this.#known.set(id, (entry = fresh()));
    return entry;
  }

  async #read(team: Where, entry: Entry) {
    // Two that waited for the same look would otherwise both begin.
    while (entry.asking) await entry.asking;
    entry.asking = this.#ask(team, entry);
    await entry.asking;
  }
  async #ask({ place, repo }: Where, entry: Entry) {
    this.emit("asked", place);
    const before = entry.said, had = entry.problem;
    try {
      const { run, takes, team, stamp, same, problem, since } = await this.#reader.ask({ ask: "team", place, repo, since: entry.stamp }, this.#o.patience);
      entry.problem = problem === undefined ? null : PROBLEMS.has(problem) ? problem : "unreadable";
      if (entry.problem) entry.stamp = undefined;
      else {
        entry.run = run;
        entry.old = isOld(run, takes);
        entry.since = since ?? null;
        entry.shares = run === "up" && shares(takes);
        if (run !== "quiet") [entry.writes, entry.brings] = run === "up" ? [writes(takes), brings(takes)] : [null, null]; // one that's only busy can still do what it could
        if (!same) [entry.team, entry.stamp] = [team, stamp];
      }
    } catch (error) {
      if (!(error instanceof Broken) || error.mine) [entry.problem, entry.stamp] = ["unreadable", undefined];
    } finally {
      entry.asking = null;
    }
    entry.failed = entry.problem ? entry.failed + 1 : 0;
    entry.next = entry.problem ? performance.now() + Math.min(SELDOM, this.#o.every * 2 ** Math.min(entry.failed, 10)) : 0;
    entry.said = JSON.stringify([entry.run, entry.old, entry.problem, entry.stamp, entry.since, entry.shares, entry.writes, entry.brings]);
    if (entry.said !== before || entry.problem !== had) this.emit("change");
  }
}
const fresh = (): Entry => ({ run: null, problem: null, team: null, old: false, since: null, shares: false, writes: null, brings: null, stamp: undefined, said: "", asking: null, next: 0, failed: 0 });

export type Homes = { home?: string; t3Home?: string | null };
/** Where teams and their T3 are, as agent-team wants to know it. */
function namesOf({ home = process.env.AGENT_TEAM_HOME, t3Home }: Homes): NodeJS.ProcessEnv {
  return { ...(home && { AGENT_TEAM_HOME: home }), ...(t3Home && { AGENT_TEAM_T3_HOME: t3Home }) };
}

/** Runs the program that acts, for one thing. It gets what this app was started with, so in an agent's session it refuses as `team` does. It has a group of its own: Ctrl+C on the app doesn't break it off. */
export function acts(what: Act, homes: Homes): Promise<Acted | Looked> {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("COORDINATOR_"))), ...namesOf(homes) };
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--no-warnings", ACTS], { stdio: ["pipe", "pipe", "ignore"], env, detached: true });
    let all = "";
    const end = () => { clearTimeout(timer); let said: Acted | Looked = { no: "lost" }; try { said = JSON.parse(all); } catch {} done(said); };
    const timer = setTimeout(() => child.kill("SIGKILL"), TAKES);
    child.once("error", end).once("close", end);
    child.stdout.setEncoding("utf8").on("data", (part) => { all += part; });
    child.stdin.on("error", () => {}).end(JSON.stringify(what));
  });
}

type Question = { place?: string; done: (answer: any) => void; failed: (error: Error) => void; timer: NodeJS.Timeout };

/** Keeps the program that shows teams, and starts it again if it ended. */
class Reader {
  #program: string;
  #homes: Homes;
  #child: ChildProcess | null = null;
  #open = new Map<number, Question>();
  #last = 0;
  /** The question whose team it's reading now. Whatever hangs or breaks then is because of that one. */
  #reading: number | null = null;
  #stopped = false;

  constructor(program: string, homes: Homes) {
    this.#program = program;
    this.#homes = homes;
  }

  async ask(question: object, patience: number): Promise<any> {
    if (this.#stopped) throw new Broken(false); // a call may still be under way when the app stops
    const child = (this.#child ??= this.#start()), id = ++this.#last;
    return new Promise((done, failed) => {
      this.#open.set(id, { done, failed, timer: setTimeout(() => this.#broken(child, id), patience) });
      child.stdin!.write(`${JSON.stringify({ id, ...question })}\n`);
    });
  }

  async stop() {
    this.#stopped = true;
    const child = this.#child;
    if (child === null) return;
    const ended = new Promise((resolve) => child.once("close", resolve));
    this.#broken(child, null);
    await ended;
  }

  #start(): ChildProcess {
    // It gets no more than it needs. It ends by itself when this app does, because its input ends then.
    const { PATH, HOME } = process.env;
    const child = spawn(process.execPath, ["--no-warnings", this.#program], { stdio: ["pipe", "pipe", "ignore"], env: { PATH, HOME, ...namesOf(this.#homes) } });
    child.once("error", () => this.#broken(child, null));
    child.once("close", () => this.#broken(child, null));
    child.stdin!.on("error", () => {});
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (child !== this.#child) return;
      const { id, now, ...answer } = JSON.parse(line), question = this.#open.get(id);
      if (now) return void (this.#reading = id);
      if (this.#reading === id) this.#reading = null;
      if (!question) return;
      clearTimeout(question.timer);
      this.#open.delete(id);
      question.done(answer);
    });
    return child;
  }

  /** `late` is a question that took too long. All open ones fail, and those that had nothing to do with it are asked again. */
  #broken(child: ChildProcess, late: number | null) {
    if (child !== this.#child) return;
    const open = [...this.#open], blamed = this.#open.has(this.#reading ?? NaN) ? this.#reading : late;
    this.#child = null;
    this.#reading = null;
    this.#open.clear();
    child.kill("SIGKILL");
    for (const [id, { failed, timer }] of open) {
      clearTimeout(timer);
      failed(new Broken(blamed === null || id === blamed));
    }
  }
}
