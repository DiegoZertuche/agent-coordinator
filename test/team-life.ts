// Brings the made-up teams to life in the stand-in T3: every agent has a thread there, reads what it gets, and answers with made-up words. No model.
import { PUT_AWAY } from "../src/team-answers.ts";
import type { Standin } from "./standin.ts";
import type { Plan, StandTeam, StandTeams } from "./stand-teams.ts";
import { Thread } from "./threads.ts";

const MINUTE = 60_000;
/** What was said so far, after the goal, by whom, and how many minutes after it. */
const CHATS: Record<string, [who: "me" | "them", text: string, after: number][]> = {
  "Trail Map": [["them", "I’ve read the project. One thing first: do you want the work in one branch, or in several?", 4], ["me", "One is fine.", 9], ["them", "Good. Then this is how I’d do it.", 14]],
  "Recipe Box": [["me", "Go ahead with the plan. Keep the photo next to the recipe.", 20], ["them", "Will do. Reading a photo works for printed recipes now. Handwriting is next.", 24]],
  "Weather Desk": [["them", "You get it in two branches: the page, and the numbers behind it.", 6], ["me", "Good. How far are we?", 100], ["them", "The numbers are in, and a verifier is checking them now. The page is half done. It should all be ready to look at tonight.", 102]],
  "Choir Site": [["them", "We’ve started. It’s one page, and it’ll be in one branch.", 5]],
  "Bike Shop": [["them", "The list is sorted. Next is the reminder for bikes that are late.", 40]],
};
const AGENT: [who: "me" | "them", text: string, after: number][] = [["them", "I’ve read the brief and what’s there already. Starting now.", 30]];

const nameOf = (agent: string) => { const [, role, n] = /^(.+?)-(\d+)$/.exec(agent) ?? [, agent, ""]; return `${role!.charAt(0).toUpperCase()}${role!.slice(1)} ${n}`.trim(); };
const planFor = (goal: string): Plan => ({ briefs: [
  { key: "find", role: "researcher", title: "Find out what it needs", done: "There’s a short list, with the reason for each point.", files: [], body: `The goal: ${goal}` },
  { key: "build", role: "engineer", title: "Build the first part", done: "You can open it and try it.", files: ["src/**"] },
  { key: "finish", role: "engineer", title: "Finish it and try all of it", done: "A verifier goes through it from start to end.", files: ["src/**"], needs: ["find", "build"], verify: true },
] });

export class TeamLife {
  #standin: Standin;
  /** How long an agent takes: `reads` until it gets a message at rest, `busy` in the middle of its work, and `says` for its answer. */
  #pace: { reads: number; busy: number; says: number };
  #threads = new Map<string, Thread>();
  #timers = new Set<NodeJS.Timeout>();

  constructor(stand: StandTeams, standin: Standin, pace = { reads: 700, busy: 5000, says: 1800 }) {
    this.#standin = standin;
    this.#pace = pace;
    stand.onCall = (team, cmd, args) => this.#called(team, cmd, args);
  }

  /** Puts its agents' threads where T3 has those of its folder, with what was said so far. */
  begin(team: StandTeam, name = "") {
    const projectId = `t3-${team.place}`, start = (team.keeps.one("select at from log where kind='goal'")?.at as number | undefined) ?? Date.now() - 3 * 60 * MINUTE;
    if (!this.#standin.folders.some(({ id }) => id === projectId)) this.#standin.folders.push({ id: projectId, workspaceRoot: team.repo });
    for (const { name: agent, role } of team.keeps.agents()) {
      if (role === "checker") continue;
      const thread = this.thread(team, agent);
      for (const [who, text, after] of role === "coordinator" ? (CHATS[name] ?? []) : AGENT) {
        const at = start + after * MINUTE;
        if (who === "me") team.told(agent, text, at);
        else { thread.now = at - 2 * MINUTE; thread.ask("[team runner] What this one is for.", { from: "note" }); thread.now = at - MINUTE; thread.says(text).end(); }
      }
      if (team.keeps.get(`activity:${agent}`) === "busy") { thread.now = start + 110 * MINUTE; thread.ask("[team runner] The next step.", { from: "note" }).tool(); }
    }
  }
  thread(team: StandTeam, agent: string): Thread {
    const id = team.session(agent);
    let thread = this.#threads.get(id);
    if (!thread) {
      this.#threads.set(id, (thread = new Thread()));
      Object.assign(thread, { projectId: `t3-${team.place}`, title: agent });
      this.#standin.threads.set(id, thread);
    }
    return thread;
  }

  /** It gets what waits for it: in the middle of its turn, or as the start of the next one. */
  reads(team: StandTeam, agent: string): string[] {
    const all = team.hears(agent), thread = this.thread(team, agent), works = thread.runs.at(-1)?.status === "running";
    for (const text of all) {
      thread.now = Date.now() - (works ? MINUTE : 0);
      works || thread.runs.at(-1)?.status === "running" ? thread.steer(`[team runner] ${text}`, { from: "note" }) : thread.ask(`[team runner] ${text}`, { from: "note" });
    }
    if (all.length) this.#push(team, agent);
    return all;
  }
  /** It says this, and goes back to its work or rests. */
  says(team: StandTeam, agent: string, text: string) {
    const thread = this.thread(team, agent), works = team.keeps.get(`activity:${agent}`) === "busy";
    thread.now = Date.now() - MINUTE;
    if (thread.runs.at(-1)?.status !== "running") thread.ask("[team runner] Go on.", { from: "note" });
    thread.now = Date.now() - MINUTE;
    thread.says(text);
    works ? thread.tool() : thread.end();
    this.#push(team, agent);
  }
  #push(team: StandTeam, agent: string) { this.#standin.push(team.session(agent)); }
  #later(ms: number, act: () => void) {
    const timer = setTimeout(() => { this.#timers.delete(timer); act(); }, ms);
    this.#timers.add(timer);
  }
  stop() { for (const timer of this.#timers) clearTimeout(timer); }

  /** Whoever it's about reads what the user wrote on the board, and answers there. */
  #onBoard(team: StandTeam) {
    const { keeps, board } = team, { thread, id, text } = board.posts.findLast((post) => post.person)!, root = board.posts.find((post) => post.id === thread)!, isAgent = (name: string) => keeps.agents().some((agent) => agent.name === name);
    const who = /@([a-z][\w-]*)/.exec(text)?.[1] ?? "", agent = isAgent(who) ? who : isAgent(root.author) ? root.author : "coordinator", wait = keeps.get(`activity:${agent}`) === "busy" ? this.#pace.busy : this.#pace.reads;
    const waits = keeps.one("select 1 from asks where answer is null") && /\b(approve|approved|yes|go ahead|ok|okay)\b/i.test(text);
    this.#later(wait, () => this.reads(team, agent));
    this.#later(wait + this.#pace.says, () => { team.post(agent, waits ? "A message here doesn’t count as your yes. What waits for you is still there, with the coordinator." : id === thread ? "I’ve read it, and everyone at work sees it at their next step." : "Thanks, that helps. I’ll go with that.", thread); });
  }

  #called(team: StandTeam, cmd: string, args: any) {
    if (this.#pace.says === Infinity) return;
    if (cmd === "write") return this.#onBoard(team);
    const lead = "coordinator", agent = cmd === "tell" || cmd === "retry" ? String(args.agent) : lead, busy = team.keeps.get(`activity:${agent}`) === "busy", { reads, busy: later, says } = this.#pace, wait = busy ? later : reads;
    const { keeps } = team, plan = keeps.one("select id from asks where kind='plan' and answer is null"), asks = keeps.one("select id from asks where answer is null"), answered = cmd === "answer" ? keeps.one("select kind, text from asks where id=?", args.id) : undefined;
    const then = (text: string, more = () => {}) => {
      this.#later(wait, () => this.reads(team, agent));
      this.#later(wait + says, () => { this.says(team, agent, text); more(); });
    };
    if (cmd === "tell" && agent !== lead) return then(busy ? "Got it. I’ll take that in before I hand in my work." : "Got it. I’m free right now, so I’ll look at it straight away.");
    if (cmd === "tell" && !asks && keeps.get("goal_state") !== "active" && !/\?\s*$|^(thanks|thank you|nice|great|good)\b/i.test(args.text)) return this.#plans(team, args.text, planFor(args.text));
    if (cmd === "tell") return then(plan && /\b(approve|approved|yes|go ahead|start|ok|okay)\b/i.test(args.text) ? "A message doesn’t count as your yes, so nobody has started. Tap “Start” below, and we begin."
      : asks ? `Got it. My ${plan ? "plan still waits for you below" : "question still waits for you under Briefs"}.` : keeps.get("goal_state") !== "active" ? "Glad to hear from you. Tell me what you want next whenever you like, and I’ll make a plan for it." : "Got it. I’ll pass it on to whoever it’s about, and tell you here when there’s news.");
    if (cmd === "goal") return then("Good. I’ve read what’s there, and this is how I’d do it.", () => { team.plan(planFor(args.text)); });
    if (cmd === "retry" || answered?.kind.startsWith("agent:")) {
      const name = cmd === "retry" ? agent : answered!.kind.split(":")[1];
      return this.#later(wait, () => { team.agent({ name, busy: true, steps: ["Reading where it was"] }); });
    }
    if (answered?.kind === "plan" && args.yes) return this.#starts(team, then);
    if (answered?.kind === "plan") return then("That makes sense. I’ve changed the plan.", () => { const { briefs } = planFor(""), goal = keeps.get("goal_state") === "active" ? undefined : `${this.#goals.get(team) ?? "What you asked for."} ${args.text}`; team.plan({ goal, briefs: [{ ...briefs[0], title: "What you asked for", done: args.text, body: undefined }, ...briefs.slice(1).map((brief) => ({ ...brief, needs: brief.needs?.filter((key) => key !== "build") }))] }); });
    if (answered?.kind === "question" && args.text === PUT_AWAY) return then("All right. I’ll go on without it, and nothing changes there.");
    if (answered?.kind === "question") return then(`Good, thanks. I’ve told everyone at work: “${args.text}”.`);
  }

  /** What the user wrote is a wish, so the coordinator plans, and brings its goal along. */
  #plans(team: StandTeam, text: string, plan: Plan) {
    const { reads, says } = this.#pace, goal = /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
    this.#goals.set(team, goal);
    this.#later(reads, () => { this.reads(team, "coordinator"); team.agent({ name: "coordinator", busy: true }); team.keeps.set("planning", String(Date.now())); });
    this.#later(reads + says * 2, () => { team.agent({ name: "coordinator" }); this.says(team, "coordinator", "I’ve read what’s there, and this is how I’d do it."); team.plan({ ...plan, goal }); });
  }
  #goals = new Map<StandTeam, string>();
  /** The plan is approved: its first briefs get someone, and those begin. */
  #starts(team: StandTeam, then: (text: string, more?: () => void) => void) {
    const { keeps } = team, first = keeps.tasks().filter((task: any) => task.state === "ready" && task.needs.length === 0), count = new Map<string, number>();
    const who = first.map((task: any) => { const n = (count.get(task.role) ?? 0) + 1; count.set(task.role, n); return { id: task.id as number, name: `${task.role}-${n}` }; });
    then(`Thanks. ${who.map(({ name }) => nameOf(name)).join(" and ")} ${who.length === 1 ? "is" : "are"} starting now. I’ll come to you when something needs you.`);
    for (const [i, { id, name }] of who.entries()) this.#later(this.#pace.reads + i * 900, () => {
      team.agent({ name, busy: true, steps: ["Reading the project"] });
      team.move(id, "working", name);
      const thread = this.thread(team, name);
      thread.now = Date.now();
      thread.ask("[team runner] A brief for you.", { from: "note" });
      thread.now = Date.now() - MINUTE;
      thread.tool();
    });
  }
}
