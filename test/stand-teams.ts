// Made-up teams for tests and the demo. What they keep is written with agent-team's own code, and a small server answers in place of their program.
import { createServer, type Server } from "node:http";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Store as Keeps } from "../team/src/core/store.ts";

export type Brief = { title: string; role?: string; who?: string; state?: "ready" | "working" | "blocked" | "review" | "done"; done: string; body?: string; reviewer?: string; verify?: boolean; needs?: number[]; files?: string[]; note?: string; evidence?: string };
export type Agent = { name: string; busy?: boolean; state?: string; steps?: string[]; watches?: string; note?: string };
export type Plan = { roles?: { name: string; text: string }[]; briefs: { key: string; role: string; title: string; done: string; body?: string; files: string[]; needs?: string[]; verify?: boolean; reviewer?: "you"; branch?: string }[] };
export type Made = { goal?: string | null; state?: "none" | "active" | "finished"; report?: string; briefs?: Brief[]; agents?: Agent[]; topics?: string[]; plan?: Plan; question?: string; run?: "up" | "stopped" | "crashed" };

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
const roleOf = (name: string) => (name === "coordinator" ? name : name.endsWith("-checker") ? "checker" : name.replace(/-\d+$/, ""));
/** The words agent-team itself puts around a plan. */
export function planText({ roles = [], briefs }: Plan, models = "") {
  const after = (needs: string[]) => needs.map((key) => briefs.findIndex((brief) => brief.key === key) + 1).join(" and ");
  return [`here is the plan. Reply "approve" in this thread, or say what to change.`, "", ...roles.flatMap((role) => [`New role: **${role.name}**`, role.text.split("\n").map((line) => `> ${line}`).join("\n"), ""]), ...(models ? [`Models: ${models}.`, ""] : []),
    ...briefs.map((brief, i) => `${i + 1}. **${brief.role}**: ${brief.title}${brief.needs?.length ? `, after ${after(brief.needs)}` : ""}. Done when: ${brief.done}${brief.files.length ? ` _(${brief.files.join(", ")})_` : ""}${brief.reviewer ? " **You check this one.**" : brief.verify ? " **A verifier checks this one.**" : ""}`), "",
    "Everything goes into one branch, `team/result`.", "", `It starts with ${briefs.filter((brief) => !brief.needs?.length).length} agents.`].join("\n");
}

/** One made-up team. `keeps` is its database, for whatever else a test wants to change. */
export class StandTeam {
  readonly repo: string;
  readonly place: string;
  readonly dir: string;
  readonly keeps: Keeps;
  #port: () => number;

  constructor(home: string, folders: string, name: string, port: () => number) {
    mkdirSync(join(folders, name), { recursive: true });
    this.repo = realpathSync(join(folders, name));
    execFileSync("git", ["init", "-q", this.repo]);
    this.place = `${slug(name)}-${createHash("sha256").update(this.repo).digest("hex").slice(0, 8)}`;
    this.dir = join(home, "projects", this.place);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.dir, "person.key"), "THE-KEY-OF-THE-PERSON", { mode: 0o600 });
    this.keeps = new Keeps(join(this.dir, "team.db"));
    this.#port = port;
  }
  up() { writeFileSync(join(this.dir, "port"), String(this.#port())); return this; }
  stop() { rmSync(join(this.dir, "port"), { force: true }); return this; }
  /** Its program is gone, and what it wrote down about itself is still there. */
  crash() { writeFileSync(join(this.dir, "port"), "1"); return this; }

  fill({ goal = null, state = goal === null ? "none" : "active", report, briefs = [], agents = [], topics = [], plan, question, run = "up" }: Made) {
    const s = this.keeps;
    s.tx(() => {
      s.set("goal", goal);
      s.set("goal_state", state);
      if (report !== undefined) s.log("coordinator", "report", { text: report });
      for (const agent of agents) this.agent(agent);
      for (const brief of briefs) this.brief(brief);
      for (const text of topics) this.post("engineer-1", text);
    });
    if (plan) this.plan(plan);
    if (question !== undefined) this.ask(question);
    return run === "up" ? this.up() : run === "crashed" ? this.crash() : this;
  }
  agent({ name, busy = false, state = "active", steps = [], watches, note }: Agent) {
    const s = this.keeps;
    if (!s.agent(name)) s.run("insert into agents(name,role,watches,key_hash,session,workdir,state) values(?,?,?,?,?,?,?)", name, roleOf(name), watches ?? null, "HASH-OF-A-KEY", `session-${name}`, null, state);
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
  post(by: string, text: string) { const n = this.keeps.one("select count(*) n from posts")!.n + 1; this.keeps.run("insert into posts values(?,?,?,?,?)", `p${n}`, `t${n}`, by, text, Date.now()); }
  ask(text: string, kind = "question", agent = "coordinator"): number { return Number(this.keeps.run("insert into asks(agent,text,thread,kind,at) values(?,?,?,?,?)", agent, text, "t1", kind, Date.now()).lastInsertRowid); }
  plan(plan: Plan, models?: string) { this.keeps.run("update asks set answer='replaced by a new plan' where kind='plan' and answer is null"); this.keeps.set("plan", JSON.stringify(plan)); return this.ask(planText(plan, models), "plan"); }
  answered(id: number) { this.keeps.run("update asks set answer='yes' where id=?", id); }
  close() { if (!this.#spoiled) this.keeps.close(); }
  #spoiled = false;
  /** What it keeps can't be read any more. */
  spoil() {
    this.keeps.close();
    this.#spoiled = true;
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
  silent = false;

  constructor(dir: string) {
    this.home = join(dir, "teams");
    this.#folders = join(dir, "repos");
    mkdirSync(this.home, { recursive: true });
  }
  async listen() {
    this.#server = createServer((_req, res) => { if (!this.silent) res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "not allowed" })); });
    await new Promise<void>((resolve) => this.#server!.listen(0, "127.0.0.1", resolve));
    return this;
  }
  make(name: string, made: Made = {}): StandTeam {
    const team = new StandTeam(this.home, this.#folders, name, () => (this.#server!.address() as AddressInfo).port).fill(made);
    this.all.push(team);
    return team;
  }
  async close() {
    for (const team of this.all) team.close();
    this.#server?.closeAllConnections();
    await new Promise((resolve) => (this.#server ? this.#server.close(resolve) : resolve(null)));
  }
}
