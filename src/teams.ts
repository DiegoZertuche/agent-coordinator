// The app's only way to teams. Everything about a team goes through here, by the app's own ID, and is checked against the list first.
// A team keeps its state in its own files, which only agent-team can read. So this asks a small program of agent-team's that shows them: a hung or
// broken team can then only hold up that program and never the app.
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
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
  goal: string | null; goal_state: string; paused: boolean; branch: string; asks: { id: number; who: string; kind: string; about: string; text: string }[];
  done: number; total: number; report: string; agents: Member[]; briefs: Work[]; plan: { roles?: { name: string; text: string }[]; briefs: Planned[] } | null;
  notes: { id: number; by: string; to: string; text: string }[]; topics: number; problems: string[];
};
/** What's known about a team. `run` is null before the first look, and `team` is what was last read, also when there's a problem now. */
export type Known = { run: Run | null; problem: Why | null; team: TeamState | null };

const PROGRAM = fileURLToPath(new URL("../team/src/show.ts", import.meta.url));
const PROBLEMS = new Set<string>(["gone", "version", "long", "unreadable"]);
/** A team that couldn't be read is tried again less and less often, up to this. */
const SELDOM = 60_000;

type Entry = Known & { stamp: string | undefined; said: string; asking: boolean; next: number; failed: number };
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
    const { run, problem, team } = this.#known.get(this.#find(id).id) ?? fresh();
    return { run, problem, team };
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

  async stop() {
    this.#watching = 0;
    clearInterval(this.#timer);
    await this.#reader.stop();
  }

  #look() {
    const teams = this.#o.store.teams(), now = performance.now();
    for (const id of this.#known.keys()) if (!teams.some((team) => team.id === id)) this.#known.delete(id);
    for (const { id, place } of teams) {
      let entry = this.#known.get(id);
      if (!entry) this.#known.set(id, (entry = fresh()));
      if (!entry.asking && entry.next <= now) void this.#read(place, entry);
    }
  }

  async #read(place: string, entry: Entry) {
    entry.asking = true;
    this.emit("asked", place);
    const before = entry.said, had = entry.problem;
    try {
      const { run, team, stamp, same, problem } = await this.#reader.ask({ ask: "team", place, since: entry.stamp }, this.#o.patience);
      entry.problem = problem === undefined ? null : PROBLEMS.has(problem) ? problem : "unreadable";
      if (entry.problem) entry.stamp = undefined;
      else {
        entry.run = run;
        if (!same) [entry.team, entry.stamp] = [team, stamp];
      }
    } catch (error) {
      if (!(error instanceof Broken) || error.mine) [entry.problem, entry.stamp] = ["unreadable", undefined];
    } finally {
      entry.asking = false;
    }
    entry.failed = entry.problem ? entry.failed + 1 : 0;
    entry.next = entry.problem ? performance.now() + Math.min(SELDOM, this.#o.every * 2 ** Math.min(entry.failed, 10)) : 0;
    entry.said = JSON.stringify([entry.run, entry.problem, entry.stamp]);
    if (entry.said !== before || entry.problem !== had) this.emit("change");
  }
}
const fresh = (): Entry => ({ run: null, problem: null, team: null, stamp: undefined, said: "", asking: false, next: 0, failed: 0 });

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

  constructor(program: string, home: string | undefined) {
    this.#program = program;
    this.#home = home;
  }

  ask(question: object, patience: number): Promise<any> {
    const child = (this.#child ??= this.#start()), id = ++this.#last;
    return new Promise((done, failed) => {
      this.#open.set(id, { done, failed, timer: setTimeout(() => this.#broken(child, id), patience) });
      child.stdin!.write(`${JSON.stringify({ id, ...question })}\n`);
    });
  }

  async stop() {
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
