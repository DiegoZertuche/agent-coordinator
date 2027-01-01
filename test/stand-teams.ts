// Made-up teams for tests and the demo. What they keep is written with agent-team's own code, and a small server answers in place of their program.
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { FakeMessages } from "../team/src/connectors/messages/fake.ts";
import type { Code } from "../team/src/core/code.ts";
import { command, TAKES } from "../team/src/core/commands.ts";
import { Store as Keeps } from "../team/src/core/store.ts";
import { quote, Refused, SETS, Stays, Team, type Start } from "../team/src/core/team.ts";
import { DEFAULT_LIMITS, type Model } from "../team/src/core/types.ts";
import { asking, greeting } from "../team/src/greeting.ts";
import { setLimit } from "../team/src/limits.ts";
import { setMay, setWish } from "../team/src/models.ts";
import { allowPrs } from "../team/src/pr.ts";
import { onFile, turnOff } from "../team/src/runs.ts";
import { silent } from "../team/test/silent.ts";
import { Blocked, look, onBranch, setup, within } from "../team/src/setup.ts";
import type { Act, Acted, Looked } from "../src/teams.ts";

export type Brief = { title: string; role?: string; who?: string; state?: "ready" | "working" | "blocked" | "review" | "done"; done: string; body?: string; reviewer?: string; verify?: boolean; needs?: number[]; files?: string[]; note?: string; evidence?: string };
export type Agent = { name: string; busy?: boolean; state?: string; steps?: string[]; watches?: string; note?: string };
export type Plan = { /** A goal that it brings, and where the work for that would begin. */ goal?: string; builds_on_last?: boolean; start?: Start; roles?: { name: string; text: string }[]; briefs: { key: string; role: string; title: string; done: string; body?: string; files: string[]; needs?: string[]; verify?: boolean; reviewer?: "you"; branch?: string }[] };
/** A thread on its board: its first post, and what was said to that. Only words are a thread that Engineer 1 began. */
export type Topic = string | { by: string; text: string; replies?: [by: string, text: string][] };
export type Made = { goal?: string | null; state?: "none" | "active" | "finished"; report?: string; briefs?: Brief[]; agents?: Agent[]; topics?: Topic[]; plan?: Plan; question?: string; answers?: string[];
  /** When its goal was set. Without it, nobody knows. */
  begun?: number;
  /** What its agents' threads in T3 are called, with the agent's name after it. */
  sessions?: string; run?: "up" | "stopped" | "crashed" };

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
const roleOf = (name: string) => (name === "coordinator" ? name : name.endsWith("-checker") ? "checker" : name.replace(/-\d+$/, ""));
/** What T3 would say that there is. */
const MODELS: Model[] = [
  { name: "claude-opus-5-6", label: "Opus 5.6", aka: ["opus"], efforts: ["low", "medium", "high"], usual: "high" }, { name: "claude-sonnet-5-6", label: "Sonnet 5.6", aka: ["sonnet"], efforts: ["low", "medium", "high"], usual: "medium" },
  { name: "claude-haiku-5-5", label: "Haiku 5.5", aka: ["haiku"], efforts: [] },
];
/** The words agent-team itself puts around a plan. */
export function planText({ goal, roles = [], briefs }: Plan, models = "") {
  const after = (needs: string[]) => needs.map((key) => briefs.findIndex((brief) => brief.key === key) + 1).join(" and "), first = briefs.filter((brief) => !brief.needs?.length).length;
  return [`here is the plan. Reply "approve" in this thread, or say what to change.`, "", ...roles.flatMap((role) => [`New role: **${role.name}**`, role.text.split("\n").map((line) => `> ${line}`).join("\n"), ""]), ...(models ? [`Models: ${models}.`, ""] : []),
    ...briefs.map((brief, i) => `${i + 1}. **${brief.role}**: ${brief.title}${brief.needs?.length ? `, after ${after(brief.needs)}` : ""}. Done when: ${brief.done}${brief.files.length ? ` _(${brief.files.join(", ")})_` : ""}${brief.reviewer ? " **You check this one.**" : brief.verify ? " **A verifier checks this one.**" : ""}`), "",
    "Everything goes into one branch, `team/result`.", "", `It starts with ${first === 1 ? "1 agent" : `${first} agents`}.`, ...(goal ? ["", SETS, "", quote(goal)] : [])].join("\n");
}

/** Stands in for git, where a made-up team's results would go. */
const noCode = { free: (name: string) => name, begin: () => "team/result", make() {}, fine: () => true, names: () => [], clash: () => [], exists: () => true, at: () => "c0ffee1234567890", dirty: () => false, has: () => true, holds: () => true, changed: () => [], own: () => [], join: (a: string) => a, since: () => [], drop() {}, land() {}, back() {}, before() {} };

/** One made-up team. `keeps` is its database, for whatever else a test wants to change. */
export class StandTeam {
  readonly repo: string;
  readonly place: string;
  readonly dir: string;
  readonly keeps: Keeps;
  /** What takes a call, with agent-team's own rules. */
  readonly team: Team;
  /** Where its agents and the user write to each other. */
  readonly board = new FakeMessages();
  /** What its person's calls have to come with. */
  readonly key: string;
  #port: () => number;

  constructor(home: string, folder: string, port: () => number) {
    mkdirSync(folder, { recursive: true });
    this.repo = realpathSync(folder);
    if (!existsSync(join(this.repo, ".git"))) execFileSync("git", ["init", "-q", this.repo]);
    const settings = join(this.repo, ".team", "config.json");
    if (!existsSync(settings)) { mkdirSync(join(settings, ".."), { recursive: true }); writeFileSync(settings, "{}\n"); }
    this.place = `${slug(basename(this.repo))}-${createHash("sha256").update(this.repo).digest("hex").slice(0, 8)}`;
    this.dir = join(home, "projects", this.place);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.key = `THE-KEY-OF-THE-PERSON-${this.place}`;
    writeFileSync(join(this.dir, "person.key"), this.key, { mode: 0o600 });
    this.keeps = new Keeps(join(this.dir, "team.db"));
    this.keeps.set("engine-models", JSON.stringify(MODELS));
    for (const name of ["runner", "coordinator"]) this.board.members.add(name);
    this.keeps.set("bookmark", "0");
    this.team = new Team(this.keeps, this.board, DEFAULT_LIMITS, { ...noCode, has: () => this.merged, holds: () => this.merged, heads: () => String(this.merged) } as unknown as Code);
    this.team.setPersonKey(this.key);
    this.#port = port;
  }
  up() { rmSync(onFile(this.dir), { force: true }); writeFileSync(join(this.dir, "port"), String(this.#port())); this.runs = true; return this; }
  stop() { rmSync(join(this.dir, "port"), { force: true }); this.runs = false; return this; }
  runs = false;
  /** Whether the user has the last result in what they have. A plan that waits says so as soon as the team looks again. */
  merged = true;
  merge(is: boolean) { this.merged = is; if (!this.keeps.get("branch")) this.keeps.set("branch", "team/result"); this.#looked++; this.keeps.set("plan", JSON.stringify(this.#begins(JSON.parse(this.keeps.get("plan") ?? "null")))); return this; }
  #looked = 0;
  #begins(plan: Plan | null) {
    if (!plan?.goal) return plan;
    const start: Start = plan.start && this.#looked === 0 ? plan.start : this.merged ? { is: "yours", last: [] } : { is: plan.builds_on_last ? "on" : "without", last: [this.keeps.get("branch")!] };
    return { ...plan, start, said: start };
  }
  /** Its program is gone, and what it wrote down about itself is still there. `off`: and what the user said about it. */
  crash({ off = false } = {}) { if (!off) rmSync(onFile(this.dir), { force: true }); writeFileSync(join(this.dir, "port"), "1"); this.runs = false; return this; }

  fill({ sessions = this.#sessions, begun, answers = [], goal = null, state = goal === null ? "none" : "active", report, briefs = [], agents = [], topics = [], plan, question, run = "up" }: Made) {
    const s = this.keeps, first = <T>(at: number | undefined, kind: string, data: object) => { s.log(kind === "goal" ? "you" : "coordinator", kind, data); if (at) s.run("update log set at=? where id=(select max(id) from log)", at); };
    this.#sessions = sessions;
    s.tx(() => {
      if (begun !== undefined && goal !== null) first(begun, "goal", { text: goal, unmerged: [] });
      s.set("goal", goal);
      s.set("goal_state", state);
      if (report !== undefined) first(begun && begun + 50 * 60_000, "report", { text: report });
      for (const agent of agents) this.agent(agent);
      for (const brief of briefs) this.brief(brief);
      for (const topic of topics) {
        if (typeof topic === "string") { this.post("engineer-1", topic); continue; }
        const thread = this.post(topic.by, topic.text);
        for (const [by, text] of topic.replies ?? []) this.post(by, text, thread);
      }
    });
    if (plan) this.plan(plan);
    if (question !== undefined) this.ask(question, "question", "coordinator", answers);
    return run === "up" ? this.up() : run === "crashed" ? this.crash() : this;
  }
  #sessions = "session";
  session(name: string) { return `${this.#sessions}-${name}`; }
  /** The user said this to one of them a while ago, and it was read at once. */
  told(agent: string, text: string, at: number) {
    const wake = Number(this.keeps.run("insert into wakes(agent,text,kind,at,delivered) values(?,?,'you',?,?)", agent, text, at, at).lastInsertRowid);
    this.keeps.log("you", "tell", { to: agent, text, wake });
    this.keeps.run("update log set at=? where id=(select max(id) from log)", at);
  }
  agent({ name, busy = false, state = "active", steps = [], watches, note }: Agent) {
    const s = this.keeps;
    if (!s.agent(name)) s.run("insert into agents(name,role,watches,key_hash,session,workdir,state) values(?,?,?,?,?,?,?)", name, roleOf(name), watches ?? null, "HASH-OF-A-KEY", this.session(name), null, state);
    else s.run("update agents set state=? where name=?", state, name);
    s.set(`activity:${name}`, busy ? "busy" : "idle");
    for (const step of steps) this.step(name, step);
    if (note) s.log(`${name}-checker`, "note", { to: name, text: note });
  }
  step(name: string, description: string) { this.keeps.log(name, "action", { tool: "Bash", input: JSON.stringify({ command: "true", description }) }); }
  brief({ title, role = "engineer", who, state = "ready", done, body = "", reviewer, verify = false, needs = [], files = [], note = "", evidence = "" }: Brief): number {
    return Number(this.keeps.run("insert into tasks(title,body,state,role,created_by,holder,reviewer,verify,needs,files,note,evidence) values(?,?,?,?,?,?,?,?,?,?,?,?)",
      title, [body, `Done when: ${done}`].filter(Boolean).join("\n\n"), state, role, "coordinator", who ?? null, reviewer ?? null, verify ? 1 : 0, JSON.stringify(needs), JSON.stringify(files), note, evidence).lastInsertRowid);
  }
  move(id: number, state: string, who?: string) { this.keeps.run("update tasks set state=?, holder=coalesce(?,holder) where id=?", state, who ?? null, id); }
  /** What waits for the user stands on the board too, each in a thread of its own, as a real team does it. */
  asksOnBoard() { for (const { id, agent, text } of this.keeps.all("select * from asks where answer is null")) this.keeps.run("update asks set thread=? where id=?", this.post(agent, `question: @you ${text}`), id); }
  /** What its agents say on the board, in a thread of its own or in one that's there. The team has read it by now. Gives the thread. */
  post(by: string, text: string, to?: string): string {
    this.board.members.add(by);
    const { id, thread } = this.board.put(by, by === "you", text, to);
    this.keeps.run("insert into posts values(?,?,?,?,?)", id, thread, by, text, Date.now());
    this.keeps.run("insert or ignore into threads(id) values(?)", thread);
    this.keeps.set("bookmark", String(this.board.posts.length));
    return thread;
  }
  /** What the user writes on the board's own page, which isn't this app's. */
  async signedIn(text: string, thread?: string) { this.board.person(text, thread); await this.team.readBoard(); }
  ask(text: string, kind = "question", agent = "coordinator", answers: string[] = [], thread = "t1"): number { return Number(this.keeps.run("insert into asks(agent,text,thread,kind,at,answers) values(?,?,?,?,?,?)", agent, text, thread, kind, Date.now(), JSON.stringify(answers)).lastInsertRowid); }
  plan(plan: Plan, models?: string) { this.keeps.run("update asks set answer='replaced by a new plan' where kind='plan' and answer is null"); this.keeps.set("plan", JSON.stringify(this.#begins(plan))); this.keeps.set("planning", null); return this.ask(planText(plan, models), "plan"); }
  /** It gets everything that waits for it, as at its next step. Gives what that was. */
  hears(name: string): string[] {
    const waits = this.keeps.all("select id, text from wakes where agent=? and delivered is null order by id", name);
    if (waits.length) this.keeps.tx(() => { for (const { id } of waits) this.keeps.run("update wakes set delivered=? where id=?", Date.now(), id); });
    return waits.map(({ text }) => text as string);
  }
  /** The name of a question's card on the page. */
  card(id: number) { return `a${id}-${(this.keeps.one("select at from asks where id=?", id)!.at as number).toString(36)}`; }
  /** Which team this is. */
  get self() { return this.keeps.get("self")!; }
  /** What it kept is deleted, and it's set up again in the same folder. So all its numbers begin again. */
  startOver() {
    this.keeps.tx(() => { for (const all of ["wakes", "asks", "alerts", "log", "tasks", "once", "sqlite_sequence"]) this.keeps.run(`delete from ${all}`); });
    this.keeps.set("plan", null);
    this.keeps.set("self", createHash("sha256").update(this.self).digest("hex").slice(0, 16));
  }
  answered(id: number) { this.keeps.run("update asks set answer='yes' where id=?", id); }
  close() { if (!this.spoiled) this.keeps.close(); }
  spoiled = false;
  /** What it keeps can't be read any more. */
  spoil() {
    this.keeps.close();
    this.spoiled = true;
    for (const end of ["-wal", "-shm"]) rmSync(join(this.dir, `team.db${end}`), { force: true });
    writeFileSync(join(this.dir, "team.db"), "This is no database. ".repeat(400));
  }
}

export class StandTeams {
  readonly home: string;
  readonly all: StandTeam[] = [];
  #folders: string;
  #server: Server | null = null;
  /** Takes calls and says nothing, as a team's program does that is very busy. */
  get silent() { return this.#silent; }
  set silent(is: boolean) {
    this.#silent = is;
    this.#says();
    if (!is) for (const answer of this.#looks.splice(0)) answer(); // whoever still waits for whether it's there hears it now
  }
  #silent = false;
  #looks: (() => void)[] = [];
  /** Here a look only gives up on a port that a test calls silent. */
  #says() { const at = this.#server?.address() as AddressInfo | null | undefined; if (at) silent(at.port, this.#silent); }
  /** Their programs are from before they said what they understand. */
  old = false;
  /** One word of what they say they understand that they leave out. */
  forgets: string | null = null;
  /** What GitHub's command would say. */
  github: Pick<Acted, "gh" | "account" | "key"> = { gh: "ready", account: "made-up-name" };
  /** Every call that came in, without its key. */
  calls: { place: string; cmd: string; args: any }[] = [];
  /** Breaks off the next calls: `before` the team has them, or `after`, so that only the answer is lost. */
  cut: ("before" | "after")[] = [];
  /** Runs when a team has taken a call. */
  onCall: (team: StandTeam, cmd: string, args: any) => void = () => {};

  /** Everything that agent-team was asked to do without its program, in order. */
  acts: Act[] = [];
  /** What the next of these gets as an answer, instead of being done. */
  says: Partial<Record<Act["do"], Acted>> = {};
  /** How long each of them takes, and what comes when a team was started. */
  slow: Partial<Record<Act["do"], number>> = {};
  onStart: (team: StandTeam, isNew: boolean) => void = () => {};
  /** A T3 that runs nowhere. Only its data folder is there. */
  readonly t3Home: string;
  #dir: string;
  static readonly T3 = "http://127.0.0.1:1";

  /** Stands in for `team/src/act.ts`: with agent-team's own code for what's in a folder, only inside this stand-in's own, and with nothing started. */
  act = async (what: Act): Promise<Acted | Looked> => {
    this.acts.push(what);
    const said = this.says[what.do], slow = this.slow[what.do];
    if (slow) await new Promise((done) => setTimeout(done, slow));
    if (said) return delete this.says[what.do], said;
    const folder = "folder" in what ? what.folder : "repo" in what ? what.repo : null;
    if (folder !== null && !`${folder}/`.startsWith(`${this.#dir}/`)) return { no: "failed" };
    const of = (repo: string) => this.all.find((team) => team.repo === repo);
    if ("of" in what && what.of !== undefined && what.of !== (of(what.repo)?.keeps.get("self") ?? "")) return { no: "over" };
    try {
      if (what.do === "look") {
        const more = { missing: [], t3: true };
        if (!existsSync(what.folder)) return { ok: true, there: false, name: true, inside: within(what.folder), ...more };
        const seen = look(what.folder), team = of(seen.repo);
        return { ok: true, there: true, ...seen, ...more, place: team?.place ?? null, team: team ? { goal: team.keeps.get("goal"), goal_id: 0, state: "active" } : null };
      }
      if (what.do === "setup") {
        const seen = look(what.folder);
        if (seen.no) return { no: "in-the-way", why: seen.no };
        if (((what.repo as string | undefined) !== undefined && what.repo !== seen.repo) || (what.branch === null && seen.begun && seen.adds.length)) throw new Blocked({ why: "moved" });
        const branch = what.branch ?? undefined;
        if (seen.adds.length && seen.git) onBranch(seen.repo, branch);
        if (seen.adds.length) await setup(seen.repo, { alone: true, branch });
        const team = of(realpathSync(seen.repo)) ?? this.#at(seen.repo);
        return { ok: true, repo: team.repo, place: team.place };
      }
      if (what.do === "start") {
        const team = of(what.repo)!, isNew = team.keeps.one("select 1 from agents") === undefined;
        if (isNew) team.agent({ name: "coordinator" });
        else team.keeps.log("you", "up");
        team.up();
        this.onStart(team, isNew);
      }
      if (what.do === "stop") {
        of(what.repo)!.stop();
        [this.old, this.forgets] = [false, null]; // whatever starts next is this version's
      }
      if (what.do === "off") turnOff(of(what.repo)!.dir);
      if (what.do === "limit") setLimit(what.repo, what.name, String(what.value));
      if (what.do === "model") setWish(what.repo, what.role, what.model === undefined ? undefined : { model: what.model, ...(what.effort && { effort: what.effort }) });
      if (what.do === "may") setMay(what.repo, what.models);
      if (what.do === "prs") allowPrs(what.repo, what.on);
      if (what.do === "github") return { ok: true, remote: true, ...this.github };
      if (what.do === "connect" || what.do === "disconnect") this.t3(what.do === "connect" ? 30 : null);
      return { ok: true };
    } catch (error) {
      return error instanceof Blocked ? { no: "in-the-way", why: error.no } : { no: "refused", said: (error as Error).message };
    }
  };
  /** Teams have access to that T3 for so many days from now, or none. */
  t3(days: number | null, origin = StandTeams.T3) {
    const file = join(this.home, "t3-access.json");
    if (days === null) rmSync(file, { force: true });
    else writeFileSync(file, JSON.stringify({ origin, client: "stand-in", token: "THE-KEY-OF-TEAMS-FOR-T3", until: Date.now() + days * 86_400_000 }));
  }

  /** Whether a team's program would be there to do anything by itself. */
  runs = (team: StandTeam) => team.runs && !team.spoiled;

  constructor(dir: string) {
    this.#dir = realpathSync(dir);
    this.t3Home = join(this.#dir, "t3-of-teams");
    mkdirSync(join(this.t3Home, "userdata"), { recursive: true });
    writeFileSync(join(this.t3Home, "userdata", "server-runtime.json"), JSON.stringify({ origin: StandTeams.T3 }));
    this.home = join(dir, "teams");
    this.#folders = join(dir, "repos");
    mkdirSync(this.home, { recursive: true });
  }
  async listen() {
    this.#server = createServer((req, res) => {
      const say = (code: number, body: object) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
      const isLook = req.method !== "POST" || req.headers["x-agent-team"] !== "1", there = () => void say(403, this.old ? { error: "not allowed" } : { ...greeting(req.url, ...this.all.filter((team) => existsSync(team.dir)).map((team) => asking(team.dir))), takes: TAKES.filter((word) => word !== this.forgets) });
      if (this.silent) return void (isLook && this.#looks.push(there));
      if (isLook) return there();
      let all = "";
      req.setEncoding("utf8").on("data", (part) => { all += part; }).on("end", async () => {
        const { key, cmd, args } = JSON.parse(all), team = this.all.find((one) => one.key === key), cut = this.cut.shift();
        if (cut === "before" || !team) return void (cut ? res.destroy() : say(409, { error: "I do not know this key" }));
        this.calls.push({ place: team.place, cmd, args });
        try {
          if (cmd === "down") {
            team.team.isMe(args.of);
            team.stop().keeps.log("you", "down");
            this.onCall(team, cmd, args);
            return void (cut ? res.destroy() : say(200, { text: "the team is stopping" }));
          }
          const text = await command(team.team, { name: "you", role: "person" }, cmd, args);
          this.onCall(team, cmd, args);
          cut ? res.destroy() : say(200, { text });
        } catch (error) {
          say(error instanceof Refused ? 409 : 500, { error: (error as Error).message, ...(error instanceof Refused && error.gone ? { gone: true } : {}), ...(error instanceof Stays ? { stays: true } : {}) });
        }
      });
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, "127.0.0.1", resolve));
    this.#says();
    return this;
  }
  make(name: string, made: Made = {}): StandTeam { return this.#at(join(this.#folders, name)).fill(made); }
  #at(folder: string): StandTeam {
    const team = new StandTeam(this.home, folder, () => (this.#server!.address() as AddressInfo).port);
    this.all.push(team);
    return team;
  }
  async close() {
    try { for (const team of this.all) team.close(); }
    finally { // a team that a test closed already says so, and a server that stays would keep the tests from ever ending
      this.#server?.closeAllConnections();
      await new Promise((resolve) => (this.#server ? this.#server.close(resolve) : resolve(null)));
    }
  }
}
