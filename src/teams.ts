// The app's only way to teams. Everything about a team goes through here, by the app's own ID, and is checked against the list first.
// A team keeps its state in its own files, which only agent-team can read. So this asks a small program of agent-team's that shows them: a hung or
// broken team can then only hold up that program and never the app.
// What the user says to a team goes straight to the team's own program, with the key of its person. That key is read here for one call at a time. It's never
// kept, and never in what a call gives back.
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { NotAllowed } from "./gate.ts";
import type { Store } from "./store.ts";

/** How a team's own program is. `quiet` takes calls and doesn't answer, `crashed` ended without being told to. */
export type Run = "up" | "starting" | "stopped" | "crashed" | "quiet";
/** Why a team can't be read. `gone`: it isn't there any more. `version`: kept by another version. `long`: more than a page can show. */
export type Why = "gone" | "version" | "long" | "unreadable";
type Doing = "arriving" | "working" | "idle" | "review" | "awaiting-fix" | "asking-lead" | "broke-off" | "waiting" | "asking" | "stuck" | "reporting";
export type Member = { name: string; role: string; watches: string | null; doing: Doing; question: string; waits: { why: string; until: number } | null; steps: { at: number; text: string }[]; task: { id: number; title: string; state: string } | null };
export type Work = { id: number; title: string; role: string; state: string; holder: string | null; reviewer: string | null; verify: boolean; needs: number[]; files: string[]; body: string; note: string };
export type Planned = { key: string; role: string; title: string; body?: string; done: string; files?: string[]; needs?: string[]; verify?: boolean; reviewer?: string; branch?: string };
/** What agent-team says about a team. All text in it was written by agents. */
export type TeamState = {
  goal: string | null; goal_state: string; paused: boolean; branch: string; asks: { id: number; /** When it was asked. Its number alone could be another one's, if the team was started over. */ at: number; who: string; kind: string; about: string; text: string; answers: string[] }[];
  done: number; total: number; report: string; agents: Member[]; briefs: Work[]; plan: { roles?: { name: string; text: string }[]; briefs: Planned[] } | null;
  notes: { id: number; by: string; to: string; text: string }[]; topics: number; problems: string[];
  /** Which team it is. One that's started over in the same folder is another one. Empty if its program is from before that was said. */
  self: string;
  /** Goes up with each goal. 0 before the first. */
  goal_id: number;
  /** What the user said to the team, and the latest results it reported. */
  said: Said[]; reports: { id: number; at: number; text: string }[];
  /** Each agent's own thread in T3, and since when it's at work there. */
  talks: Record<string, { session: string; since: number }>;
};
/** `read` is when the agent got it, or null while it waits. `once` is the ID the call came with, `about` what it answers, and `unmerged` the branches of the result before it, if those aren't merged. */
export type Said = { id: number; kind: "goal" | "tell" | "answer" | "changes" | "approved" | "passed" | "sent-back"; to: string; text: string; at: number; about: string | null; read: number | null; once: string | null; unmerged: string[] };
/** What the user can say to a team. */
export type Cmd = "tell" | "answer" | "goal" | "retry";
/**
 * How a call ended. `down`: the team isn't running, so it got nothing. `old`: neither did one whose program doesn't understand all of a call.
 * `refused`: `gone` if it was dealt with elsewhere. `failed`: the team couldn't do it, and nothing changed, unless it says `stays`. `unknown`: it may have it, so only the same call may go again.
 */
export type Reply = { is: "done" } | { is: "down" } | { is: "old" } | { is: "refused"; why: string; gone: boolean } | { is: "failed"; why: string; stays?: true } | { is: "unknown" };
/** What's known about a team. `run` is null before the first look, and `team` is what was last read, also when there's a problem now. `old`: its program runs from before this version, so nothing can be said to it. */
export type Known = { run: Run | null; problem: Why | null; team: TeamState | null; old: boolean };
/** What a team's program has to understand in a call. One that ignores a part of it could take "ok" for a yes, or the same message twice. */
const NEEDS = ["once", "of", "at", "yes", "after", "reads"];
const isOld = (run: Run | undefined, takes: string[] = []) => run === "up" && !NEEDS.every((word) => takes.includes(word));

const PROGRAM = fileURLToPath(new URL("../team/src/show.ts", import.meta.url));
const PROBLEMS = new Set<string>(["gone", "version", "long", "unreadable"]);
/** A team that couldn't be read is tried again less and less often, up to this. */
const SELDOM = 60_000;

type Entry = Known & { stamp: string | undefined; said: string; asking: Promise<void> | null; next: number; failed: number };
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
};

/** Says "change" when something about a team on the list is new. */
export class Teams extends EventEmitter<{ change: []; asked: [place: string] }> {
  #o: Required<Omit<Options, "home">>;
  #reader: Reader;
  #known = new Map<string, Entry>();
  #watching = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor({ store, home, every = 1_000, patience = 10_000, program = PROGRAM }: Options) {
    super();
    this.setMaxListeners(100);
    this.#o = { store, every, patience, program };
    this.#reader = new Reader(program, home);
  }

  #find(id: string) {
    const team = this.#o.store.teams().find((entry) => entry.id === id);
    if (team === undefined) throw new NotAllowed("This team isn't on the list.");
    return team;
  }

  of(id: string): Known {
    const { run, problem, team, old } = this.#known.get(this.#find(id).id) ?? fresh();
    return { run, problem, team, old };
  }

  /** Teams are read only while someone looks. Gives a way to stop looking. */
  watch(): () => void {
    let looks = true;
    if (++this.#watching === 1) {
      this.#timer = setInterval(() => this.#look(), this.#o.every).unref();
      for (const entry of this.#known.values()) entry.next = 0;
      this.#look();
    }
    return () => {
      if (!looks) return;
      looks = false;
      if (--this.#watching === 0) clearInterval(this.#timer);
    };
  }

  /** The team of a folder that someone wants to add, or null if git knows of nothing there. Says only where it is. */
  async find(folder: string): Promise<{ repo: string; place: string; there: boolean } | null> {
    const { repo, place, there, problem } = await this.#reader.ask({ ask: "which", folder }, this.#o.patience);
    return problem ? null : { repo, place, there };
  }

  /**
   * Says something to a team as its person. `args.once` is the call's ID, and the team takes each one only once.
   * The team is read again afterwards, so what it's about is up to date once this ends.
   */
  async call(id: string, cmd: Cmd, args: { once: string; [name: string]: unknown }): Promise<Reply> {
    const { place } = this.#find(id);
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
    if (isOld(where.run, where.takes)) return { is: "old" };
    if (where.run !== "up" || !where.port || !where.dir) return { is: "unknown" };
    const reply = await this.#post(id, where.dir, where.port, JSON.stringify([cmd, args]));
    if (reply.is !== "unknown") await this.refresh(id);
    return reply;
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
    const { place } = this.#find(id), entry = this.#entry(id);
    // A look that is under way may have begun before what's asked about.
    await entry.asking;
    await this.#read(place, entry);
  }

  async stop() {
    this.#watching = 0;
    clearInterval(this.#timer);
    await this.#reader.stop();
  }

  #look() {
    const teams = this.#o.store.teams(), now = performance.now();
    for (const id of this.#known.keys()) if (!teams.some((team) => team.id === id)) this.#known.delete(id);
    for (const { id, place } of teams) {
      const entry = this.#entry(id);
      if (!entry.asking && entry.next <= now) void this.#read(place, entry);
    }
  }

  #entry(id: string): Entry {
    let entry = this.#known.get(id);
    if (!entry) this.#known.set(id, (entry = fresh()));
    return entry;
  }

  async #read(place: string, entry: Entry) {
    // Two that waited for the same look would otherwise both begin.
    while (entry.asking) await entry.asking;
    entry.asking = this.#ask(place, entry);
    await entry.asking;
  }
  async #ask(place: string, entry: Entry) {
    this.emit("asked", place);
    const before = entry.said, had = entry.problem;
    try {
      const { run, takes, team, stamp, same, problem } = await this.#reader.ask({ ask: "team", place, since: entry.stamp }, this.#o.patience);
      entry.problem = problem === undefined ? null : PROBLEMS.has(problem) ? problem : "unreadable";
      if (entry.problem) entry.stamp = undefined;
      else {
        entry.run = run;
        entry.old = isOld(run, takes);
        if (!same) [entry.team, entry.stamp] = [team, stamp];
      }
    } catch (error) {
      if (!(error instanceof Broken) || error.mine) [entry.problem, entry.stamp] = ["unreadable", undefined];
    } finally {
      entry.asking = null;
    }
    entry.failed = entry.problem ? entry.failed + 1 : 0;
    entry.next = entry.problem ? performance.now() + Math.min(SELDOM, this.#o.every * 2 ** Math.min(entry.failed, 10)) : 0;
    entry.said = JSON.stringify([entry.run, entry.old, entry.problem, entry.stamp]);
    if (entry.said !== before || entry.problem !== had) this.emit("change");
  }
}
const fresh = (): Entry => ({ run: null, problem: null, team: null, old: false, stamp: undefined, said: "", asking: null, next: 0, failed: 0 });

type Question = { place?: string; done: (answer: any) => void; failed: (error: Error) => void; timer: NodeJS.Timeout };

/** Keeps the program that shows teams, and starts it again if it ended. */
class Reader {
  #program: string;
  #home: string | undefined;
  #child: ChildProcess | null = null;
  #open = new Map<number, Question>();
  #last = 0;
  /** The question whose team it's reading now. Whatever hangs or breaks then is because of that one. */
  #reading: number | null = null;
  #stopped = false;

  constructor(program: string, home: string | undefined) {
    this.#program = program;
    this.#home = home;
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
    const { PATH, HOME, AGENT_TEAM_HOME } = process.env, home = this.#home ?? AGENT_TEAM_HOME;
    const child = spawn(process.execPath, ["--no-warnings", this.#program], { stdio: ["pipe", "pipe", "ignore"], env: { PATH, HOME, ...(home ? { AGENT_TEAM_HOME: home } : {}) } });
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
