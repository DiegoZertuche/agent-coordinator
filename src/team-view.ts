// Puts a team together for the page: what it does in plain words, and all text from agents as safe HTML or as text that the page escapes.
import { render } from "./markdown.ts";
import { NOTE } from "./answers.ts";
import type { TeamEntry, TeamTap } from "./store.ts";
import { cardOf, choicesOf, isHidden, isPutAway, NOT_NEEDED, passed, planOf, saysOf, stuckOf, wordsFor } from "./team-answers.ts";
import { questionOf, type TalkItem } from "./team-chat.ts";
import type { Talk } from "./talks.ts";
import { LIMITS, type Care } from "./team-care.ts";
import type { Known, Member, Planned, Said, Settings, Start, TeamState, Work } from "./teams.ts";

export type Mark = "needs" | "working" | "review" | "asks" | "next" | "done";
/** `line` is everything about a brief in one go, `more` its own words, files and branch. */
export type ShownPlan = { /** What the work is for: the goal that the yes sets, or the one that is set already. */ goal: string | null; /** Says so if the yes puts that goal in place of one that the user set. */ replaces: string | null; /** What the user has to know about where that work begins. */ start: string | null; briefs: { title: string; line: string; more: string | null }[]; roles: { name: string; html: string }[]; foot: string };
/**
 * What waits for the user. `q` is one line, `short` the same for a bubble, and `html` the rest. `picks` can be tapped, and `words` says what the user's
 * own words would be. `agent` is who it's about, if it's not the whole team, `t3` leads to where only T3 can take the answer, and `note`
 * says why a tap on it wasn't sent. One that's `away` has left the chat, and waits above the briefs.
 * `says` goes back with a tap, so that it only counts for what the card said.
 */
export type ShownAsk = { id: string; kind: "plan" | "question" | "other"; q: string; short: string; html: string | null; plan: ShownPlan | null; picks: string[]; words: "answer" | "changes" | null; agent: string | null; t3: string | null; note: string; away: boolean; says?: string | null };
/** A tap that Undo can still take back. `undo` is null for a line that only says something: it's on its way, or nothing was sent. */
export type ShownTap = { id: string; card: string; text: string; undo: true | null; away: boolean };
export type ShownBrief = { id: string; title: string; state: Mark; html: string; done: string; who: string[]; by: string | null; note: string };
/** `slot` is the desk someone has for good, or null for who has none. `checker` is the face of whoever reads along, and whether that one is at work. */
export type ShownAgent = { id: string; name: string; role: "coordinator" | "verifier" | "worker"; job: string; seat: number; slot: number | null; at: "desk" | "rest" | "review" | "asks" | "you" | "met"; words: string; mark: Mark; brief: string | null; steps: string[]; note: string; says: string; checker: { seat: number; busy: boolean } | null };
/** `by` is whose choice counts for a kind of work, and `else` what it would be without the user's. A model's name is only for the page to send back. */
export type ShownSet = { limits: Record<string, number>; fits: number; prs: boolean; models: { name: string; label: string; efforts: string[]; usual: string | null; old: boolean }[]; roles: { role: string; name: string; by: "you" | "coordinator" | "usual" | null; on: { model: string; effort?: string } | null; else: { model: string; effort?: string } | null }[]; may: string[] | null; broken: boolean };
export type ShownTeam = {
  id: string; name: string; seat: number; /** Which team it is, for whatever is done to it. */ self: string; mood: "needs" | "working" | "resting" | "paused" | "met" | "stopped" | "unsure"; state: string; /** Who works meanwhile, if something waits for the user or the goal is met. */ works: string | null; /** Its goal is met and the user has to set the next one, whatever else waits. Only in a team whose program is from before a plan could bring its goal. */ next: boolean; /** The same for the first goal: the first words to the coordinator are it. */ first: boolean;
  /** Nobody is there, or nobody knows. */
  off: boolean; /** It isn't there any more. */ gone: boolean; /** Its program is from before this version, so it can't be told anything. */ old: boolean; goal: string | null; line: string; trouble: string[]; asks: ShownAsk[]; settled: ShownTap[]; /** What only stands on an agent's own page: that it can't go on although nothing asks about it, or that its session waits and holds nothing up. */ restarts: ShownAsk[];
  /** Whether it runs, and why the last start or stop didn't work. */
  /** `sure`: not while its program doesn't answer, because then nobody can tell whether it runs. */
  power: { is: "up" | "stopped" | "starting" | "stopping" | "unsure"; sure: boolean; paused: boolean; problem: string | null };
  /** What the user set for it. Null if that can't be told. */
  set: ShownSet | null;
  /** The goal on the screen, so that the next one can't replace another, or go to a team that was started over. */ goalId: string; briefs: ShownBrief[]; agents: ShownAgent[]; topics: number;
  /** How many posts its board has, whether the user can write there (null while nobody can tell), and in which threads something waits for them. */ board: { posts: number; writes: boolean | null; waits: string[] };
};

type ShownItem = { of: TalkItem; json: string };
const blank = { html: null, plan: null, picks: [], words: null, agent: null, t3: null, note: "", away: false };
/** What stands where a card was, until the team has it. Only what Undo can still take back says that it's done. A note stays for a while, if its card is gone. What was put away was under Briefs, also when the team has nothing of it any more. */
const settledOf = (taps: TeamTap[], down: boolean, away: Set<string>): ShownTap[] => taps.flatMap(({ id, target, pick, state, label, why, endedAt }) => (
  state === "held" ? [{ id, card: target, text: down ? `${label}. The team gets it once it runs again` : label, undo: true }] : state === "sending" ? [{ id, card: target, text: why ?? "Your answer is on its way to the team.", undo: null }]
    : state === "dropped" && endedAt! + NOTE > Date.now() ? [{ id, card: target, text: why ?? "", undo: null }] : []).map((one) => ({ ...one, away: pick === NOT_NEEDED || away.has(one.card) })));

const FACES = 9;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const job = (role: string) => capital(role.replaceAll("-", " "));
const ended = (text: string) => (/[.!?…:]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
/** "engineer-1" as a name. A team's first verifier has no number, because there's often only that one. */
export function nameOf(name: string): string {
  const [, role, n] = /^(.+?)-(\d+)$/.exec(name) ?? [, name, ""];
  return role === "verifier" && n === "1" ? "Verifier" : `${job(role!)}${n && ` ${n}`}`;
}
/** What agent-team says to the user, without what only works elsewhere: its commands, and a word on the board. It leaves them out by itself once it knows that an app speaks for it, but not what it said before, nor if its program is from an earlier version. */
export const inApp = (text: string) => text.replace(/ Post here to let them go on now\.$/, "").replace(/ (?:Run `team resume` to give it another ([\d.]+)\.|`team retry [\w-]+` starts a new one\.)/, (_, hours) => (hours ? ` If they go on, they have another ${hours}.` : "")).replace(/When that is fixed, run `team retry [\w-]+`\./, "When that is fixed, start it again here.").replace(/Run `team connect` again/, "Connect your teams again under Team settings → T3").replace(/(?:^| )Reply "approve"(?: in this thread)?, or say what to change\./, "").replace(/\b(?:t3code:\/\/threads|t3-thread:\/\/v2)\/([\w.:-]+)\/([\w.:-]+)/g, "[open it in T3](t3-thread://v2/$1/$2)").trim();
/** Always the same face for the same name, and different ones for numbers that follow each other. */
export const faceOf = (name: string) => { const n = Number(/-(\d+)/.exec(name)?.[1] ?? 0); return ([...name.replace(/\d/g, "")].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) + n * 4) % FACES; };

const PLACES = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
function after(needs: number[]): string {
  const said = needs.map((n) => (PLACES[n] ? `the ${PLACES[n]}` : `number ${n + 1}`)), last = said.pop()!;
  return `, after ${said.length ? `${said.join(", ")} and ` : ""}${last}${needs.every((n) => PLACES[n]) ? " one" : ""}`;
}

export class TeamView {
  #environment: () => string;
  #made = new Map<string, { of: unknown[]; shown: ShownTeam }>();
  #talks = new Map<string, { items: TalkItem[]; environment: string; shown: ShownItem[] }>();
  /** Each team's desks, by who sits there. */
  #desks = new Map<string, (string | null)[]>();

  #when: (teamId: string, taps: TeamTap[]) => (one: Pick<Said, "once" | "at">) => number;

  /** `when` says when the user sent something that a team got. */
  constructor(environment: () => string, when: (teamId: string, taps: TeamTap[]) => (one: Pick<Said, "once" | "at">) => number = () => ({ at }) => at) {
    this.#environment = environment;
    this.#when = when;
  }

  /** The same object as long as nothing changed. */
  of(entry: TeamEntry, { run, problem, team, old, writes = null, brings = null }: Known, taps: TeamTap[] = [], care: Care = { doing: null, problem: null }): ShownTeam {
    const away = team ? passed(team, taps, this.#when(entry.id, taps)) : new Set<string>(), settled = settledOf(taps, run === "stopped" || run === "crashed" || run === "starting", away), taken = taps.filter(({ state }) => ["held", "sending", "sent"].includes(state)).map(({ target }) => target), notes = new Map(taps.flatMap(({ target, state, why }) => (state === "dropped" ? [[target, why ?? ""]] : [])));
    const of = [entry.name, entry.seat, run, old, writes, brings, problem, team, this.#environment(), JSON.stringify([settled, taken, [...notes], [...away], care])], last = this.#made.get(entry.id);
    if (last && last.of.every((value, i) => value === of[i])) return last.shown;
    const shown = this.#make(entry, { run, problem, team, old, writes, brings }, settled, taken, notes, away, care);
    this.#made.set(entry.id, { of, shown });
    return shown;
  }

  /** What isn't on the list any more. */
  keepOnly(ids: string[]) {
    for (const id of [...this.#made.keys(), ...this.#desks.keys()]) if (!ids.includes(id)) { this.#made.delete(id); this.#desks.delete(id); }
    for (const id of this.#talks.keys()) if (!ids.includes(id.split("/")[0])) this.#talks.delete(id);
  }

  /** A conversation for the page. Only the link to T3 has the thread's ID. */
  talk(team: string, agent: string, { items, loaded, lost, replying, hasOlder, t3 }: Talk) {
    const id = `${team}/${agent}`, environment = this.#environment(), last = this.#talks.get(id);
    if (last?.items !== items || last.environment !== environment) {
      const old = new Map(last?.environment === environment ? last.shown.map((one) => [one.of.id, one]) : []);
      this.#talks.set(id, { items, environment, shown: items.map((of) => { const before = old.get(of.id); return before && JSON.stringify(before.of) === JSON.stringify(of) ? before : { of, json: this.#item(of) }; }) });
    }
    return { id, team, agent, loaded, lost, replying, hasOlder, t3, items: this.#talks.get(id)!.shown };
  }
  /** What the user wrote stays plain text. Everything else becomes safe HTML. */
  #item(item: TalkItem): string {
    const { text, ...rest } = item;
    return JSON.stringify(item.who === "them" || item.who === "report" ? { ...rest, html: this.#html(text) } : item);
  }

  #html(text: string) { return render(text, { environmentId: this.#environment(), noPictures: true }).html; }

  #make({ id, name, seat }: TeamEntry, { run, problem, team: kept, old, writes, brings }: Known, settled: ShownTap[], taken: string[], notes: Map<string, string>, away: Set<string>, care: Care): ShownTeam {
    // A coordinator can be at work while something of it waits for the user. Then it looks like it, and its cards say the rest.
    // And a session that waits although its agent has no open brief holds nothing up. It's only on that agent's own page.
    const idle = (kept?.asks ?? []).filter(({ kind, about }) => kind === "session" && kept!.agents.some(({ name, role, free }) => free && role !== "coordinator" && role !== "checker" && about === `session:${name}`));
    const team = kept && { ...kept, asks: kept.asks.filter((ask) => !idle.includes(ask)), agents: kept.agents.map((agent): Member => (agent.doing === "asking" && agent.busy ? { ...agent, doing: "working" } : idle.some(({ about }) => about === `session:${agent.name}`) ? { ...agent, doing: "idle" } : agent)) };
    const off = problem !== null || run === null || run === "stopped" || run === "crashed", sure = problem === null && run !== null, up = run === "up" || run === "quiet";
    const asks = team?.asks.filter((ask) => !taken.includes(cardOf(ask))).map((ask) => ({ ...this.#ask(ask, team), note: notes.get(cardOf(ask)) ?? "", away: away.has(cardOf(ask)) })) ?? [], first = asks.find((ask) => !ask.away) ?? asks[0], met = team?.goal_state === "finished", crew = team?.agents ?? [], lead = crew.find((agent) => agent.role === "coordinator");
    const busy = crew.filter((agent) => agent.role !== "coordinator" && agent.role !== "checker" && isAtWork(agent)).length, leads = lead?.doing === "working";
    const is = (mood: ShownTeam["mood"], state: string) => ({ mood, state });
    const { mood, state } =
      care.doing === "stopping" && !problem ? is("stopped", "Stopping")
      : care.doing === "starting" && !problem ? is("resting", "Starting")
      : problem ? is("unsure", problem === "gone" ? "Can’t be found" : "Can’t be read")
      : run === null ? is("unsure", "Looking…")
      : run === "stopped" ? is("stopped", "Stopped")
      : run === "crashed" ? is("stopped", "Stopped by itself")
      : run === "starting" ? is("resting", "Starting")
      : first ? is("needs", first.kind === "plan" ? "Has a plan for you" : first.kind === "question" ? "Asks you" : "Needs you")
      : run === "quiet" ? is("unsure", "Doesn’t answer")
      : team!.paused ? is("paused", "Paused")
      : leads && plans(team!) ? is("working", "Making a plan")
      : met ? is("met", "Goal met")
      : busy ? is("working", `${busy} at work`)
      : leads ? is("working", team!.briefs.length || team!.goal === null ? "Working" : "Making a plan")
      : team!.goal === null ? is("resting", "No goal yet")
      : lead?.doing === "arriving" || begins(team!) ? is("resting", "Getting ready")
      : is("resting", "Resting");
    const briefs = team?.briefs.map((brief) => this.#brief(brief, crew)) ?? [];
    const restarts: ShownAsk[] = team ? [...idle.map((ask) => this.#ask(ask, team)), ...stuckOf(team).filter((agent) => !taken.includes(`r-${agent}`)).map((agent) => ({ ...blank, id: `r-${agent}`, kind: "other", q: `${nameOf(agent)} can’t go on`, short: "", picks: ["Start it again"], agent, note: notes.get(`r-${agent}`) ?? "" }))] : [];
    return {
      id, name, seat, self: team?.self ?? "", mood, state, works: !["needs", "met"].includes(mood) || run !== "up" || team!.paused ? null : busy ? `${busy} at work` : leads ? "Working" : null, next: met && run === "up" && sure && !old && !team!.paused && brings === false, first: team?.goal === null && brings === false, off, gone: problem === "gone", old, goal: team?.goal ?? null, line: lineOf({ run, old, problem, team, busy, met, leads, asks: asks.length > 0, care, wish: brings === true }), trouble: (team?.problems ?? []).map(inApp), asks, briefs, topics: team?.topics ?? 0, goalId: `${team?.goal_id ?? 0}-${team?.self ?? ""}`,
      settled: settled.filter(({ card }) => ![...asks, ...restarts].some(({ id }) => id === card)), restarts,
      power: { is: care.doing ?? (off ? (problem || run === null ? "unsure" : "stopped") : run === "starting" ? "starting" : "up"), sure: sure && run !== "quiet", paused: team?.paused ?? false, problem: care.problem }, set: team?.set ? setOf(team.set) : null,
      board: { posts: team?.board ?? 0, writes: writes ?? null, waits: [...new Set((team?.asks ?? []).flatMap(({ thread }) => (typeof thread === "string" ? thread : [])))] },
      agents: team ? this.#agents(id, team, { off, sure, up, asks: up && asks.length > 0, met }) : [],
    };
  }

  #ask(ask: TeamState["asks"][number], team: TeamState): ShownAsk {
    const { talks } = team, plan = planOf(team), hidden = isHidden(ask, team), { who, kind, about, text } = ask, agent = kind === "session" || kind === "restart" ? (about.split(":")[1] ?? who) : null, session = agent !== null && kind === "session" && Object.hasOwn(talks, agent) ? talks[agent].session : null;
    const how = { ...blank, picks: hidden ? [] : choicesOf(ask).map(({ label }) => label), words: wordsFor(ask), agent, says: saysOf(ask, team), t3: session === null || this.#environment() === "" ? null : `t3code://threads/${this.#environment()}/${encodeURIComponent(session)}` };
    if (kind === "plan" && plan) return { ...how, id: cardOf(ask), kind: "plan", q: "Here’s the plan. Shall we start?", short: "I have a plan. Shall we start?", plan: this.#plan(plan, text, team) };
    // How to answer in the team's own way doesn't belong here, and a thread in T3 gets a link.
    const said = inApp(text.replace(/^here is the plan\. (?=Reply "approve")/, ""));
    if (hidden) return { ...how, id: cardOf(ask), kind: "plan", q: "This plan can’t be shown, so it can’t start. Ask for changes, and the coordinator writes it again.", short: "My plan can’t be shown. Ask me to write it again.", html: this.#html(said) };
    const heading = headingOf(kind, about, nameOf(about.split(":")[1] ?? who));
    if (heading) return { ...how, id: cardOf(ask), kind: kind === "plan" ? "plan" : "other", q: heading, short: heading, html: this.#html(said) };
    const { q, rest } = questionOf(said), line = q ?? "A question for you";
    return { ...how, id: cardOf(ask), kind: "question", q: line, short: line, html: rest ? this.#html(rest) : null };
  }

  /** From the plan itself, because only that is what a yes would start. Around it the team's own words, about its branches and models. */
  #plan({ goal, start, briefs, roles }: NonNullable<ReturnType<typeof planOf>>, text: string, team: TeamState): ShownPlan {
    const place = (key: string) => briefs.findIndex((brief) => brief.key === key), lines = text.split("\n"), last = lines.findLastIndex((line) => /^\d+\. \*\*/.test(line)), models = lines.slice(0, last).find((line) => line.startsWith("Models: "));
    // The goal and where its work begins come last there, and the card has them in a place of their own.
    const ends = goal === null ? -1 : lines.indexOf(SETS, last + 1);
    const check = (brief: Planned) => (brief.reviewer === "you" ? " You check it." : brief.verify ? " A verifier checks it too." : "");
    const files = (brief: Planned) => [brief.files?.length ? `Files: ${brief.files.map(code).join(", ")}` : "", brief.branch ? `Branch: ${code(brief.branch)}` : ""];
    return {
      goal: goal ?? (team.goal_state === "active" ? team.goal : null), replaces: goal !== null && replaces(goal, team) ? "This replaces the goal you set." : null, start: start && beginning(start),
      briefs: briefs.map((brief) => {
        const more = [brief.body?.trim() ?? "", ...files(brief)].filter(Boolean).join("\n\n");
        return { title: brief.title, line: `${job(brief.role)}${brief.needs?.length ? after(brief.needs.map(place)) : ""}. ${ended(brief.done)}${check(brief)}`, more: more ? this.#html(more) : null };
      }),
      roles: roles.map((role) => ({ name: job(role.name), html: this.#html(role.text) })),
      foot: this.#html([...lines.slice(last + 1, ends < 0 ? undefined : ends), "", models ?? ""].join("\n")),
    };
  }

  #brief({ id, title, state, holder, reviewer, verify, body, note }: Work, crew: Member[]): ShownBrief {
    for (const text of [title, body, note]) if (typeof text !== "string") throw new TypeError(`Something in piece of work ${id} isn't text.`);
    const at = body.lastIndexOf("Done when: "), here = (name: string | null) => (name && crew.some((agent) => agent.name === name) ? [name] : []), mark = ({ ready: "next", working: "working", blocked: "asks", review: "review", done: "done" } as Record<string, Mark>)[state] ?? "next";
    const who = [...here(holder), ...(state === "review" ? here(reviewer) : [])];
    return {
      id: `b${id}`, title, state: mark, html: this.#html(at < 0 ? body : body.slice(0, at).trim()), done: at < 0 ? "" : body.slice(at + "Done when: ".length).trim(), who,
      by: state === "review" && reviewer === "you" ? "You check it." : who.length === 0 && holder && state !== "ready" ? nameOf(holder) : null, note: state === "blocked" ? note : "",
    };
  }

  #agents(id: string, team: TeamState, how: { off: boolean; sure: boolean; up: boolean; asks: boolean; met: boolean }): ShownAgent[] {
    const crew = team.agents.filter((agent) => agent.role !== "checker"), desks = this.#desks.get(id) ?? [];
    for (const [i, owner] of desks.entries()) if (owner && !crew.some((agent) => agent.name === owner)) desks[i] = null;
    const deskOf = (name: string) => {
      let i = desks.indexOf(name);
      if (i < 0) { i = desks.indexOf(null); if (i < 0) i = desks.length; desks[i] = name; }
      return i;
    };
    this.#desks.set(id, desks);
    return crew.map((agent) => {
      const role = agent.role === "coordinator" || agent.role === "verifier" ? agent.role : "worker", { words, mark } = wordsOf(agent, team, how);
      const last = team.briefs.findLast((brief) => brief.holder === agent.name && brief.state === "done"), watcher = team.agents.find((other) => other.watches === agent.name), seat = role === "coordinator" ? -1 : faceOf(agent.name);
      const waits = agent.doing === "waiting" && agent.waits ? `Waits for: ${agent.waits.why}` : agent.doing === "asking-lead" ? agent.question : "";
      return {
        id: agent.name, name: nameOf(agent.name), role, job: job(agent.role), seat, slot: role === "worker" ? deskOf(agent.name) : null, at: placeOf(agent, how), words, mark,
        brief: agent.task ? `b${agent.task.id}` : last ? `b${last.id}` : null, steps: agent.steps.map((step) => step.text), note: team.notes.findLast((note) => note.to === agent.name)?.text ?? "", says: waits,
        checker: watcher && role === "worker" ? { seat: (seat + 4) % FACES, busy: !how.off && watcher.doing === "working" } : null,
      };
    });
  }
}
const code = (text: string) => { const mark = "`".repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length)) + 1); return mark.length > 1 ? `${mark} ${text} ${mark}` : `${mark}${text}${mark}`; };

/** The line with which agent-team begins what it says about a plan's goal. A test there keeps the two alike. */
const SETS = "A yes also sets this goal:";
/** Whether a plan's goal is another one than the user set. Once work for that has begun, no plan can change it. In other spacing it's still the same. */
function replaces(brought: string, { goal, goal_state, briefs }: TeamState): boolean {
  const words = (text: string) => text.trim().replace(/\s+/g, " ");
  return goal !== null && goal_state === "active" && briefs.length === 0 && words(brought) !== words(goal);
}
/** Where the work for a goal begins, if it isn't simply what the user has. */
function beginning({ is, with: what }: Start): string | null {
  if (is === "without") return "The last result isn’t merged, so this starts without it. If it should build on that, ask for changes.";
  const on = "This builds on the last result, which isn’t merged yet.", both = what === "parts" ? "Its parts change" : what === "both" ? "Its parts and your own newest version change" : "It and your own newest version change";
  return is === "on" ? on : is === "clash" ? `${on} ${both} the same lines, so the first piece of work puts them together. Your own branch stays as it is.` : null;
}

const isAtWork = ({ doing }: Member) => ["working", "review", "awaiting-fix", "asking-lead", "broke-off", "waiting"].includes(doing);

/** The coordinator has the goal, or what you want changed in its plan, and hasn't done anything about it yet. In T3 its first step takes some seconds. */
function begins({ agents, briefs, asks, goal_state, said }: TeamState): "goal" | "changes" | null {
  const lead = agents.find((agent) => agent.role === "coordinator"), last = said.findLast(({ kind }) => kind === "goal" || kind === "changes");
  return goal_state === "active" && last !== undefined && lead?.doing === "idle" && briefs.length === 0 && asks.length === 0 && !lead.steps.some(({ at }) => at >= last.at) ? last.kind as "goal" | "changes" : null;
}

/** The coordinator says itself that it writes a plan, and that ends with the plan or its turn. */
const plans = ({ planning }: TeamState) => typeof planning === "number";
/** No goal is active, and the coordinator has the user's words or is about to get them. They can be a wish or a question, and only it can tell. */
function reads({ goal_state, said, agents, reports }: TeamState, leads: boolean): boolean {
  const lead = agents.find(({ role }) => role === "coordinator"), all = said.filter(({ kind, to }) => to === lead?.name && ["tell", "answer", "changes"].includes(kind)), last = all.findLast((one) => !isPutAway(one));
  // Once it has read the last words, it's at work on them until something else came. A question that was put away is no message.
  return goal_state !== "active" && last !== undefined && last.at > (reports.at(-1)?.at ?? 0) && (last.read === null || (leads && last === all.at(-1)));
}

/** What asks for the user that isn't a question of the coordinator. */
function headingOf(kind: string, about: string, name: string): string | null {
  return kind === "plan" ? "Here’s the plan. Shall we start?" : kind === "review" ? "Something is ready for you to look at" : kind === "session" ? `${name} waits for you in T3` : kind === "restart" ? `${name} can’t go on`
    : kind === "resume" ? "The team reached its time limit" : kind === "board" ? "A talk on the team’s board rests" : about === "limit" ? "Someone rests for an hour" : about === "quiet" ? "The team has gone quiet" : null;
}

function wordsOf({ doing, role }: Member, team: TeamState, { off, sure, up, met }: { off: boolean; sure: boolean; up: boolean; met: boolean }): { words: string; mark: Mark } {
  const { paused, goal } = team;
  if (off || !up) return { words: !sure ? "not known" : off ? "stopped" : "getting ready", mark: "next" };
  if (doing === "asking" || doing === "stuck") return { words: "needs you", mark: "needs" };
  if (doing === "working") return { words: "working", mark: "working" };
  if (paused) return { words: "paused", mark: "next" };
  if (goal === null) return { words: "resting", mark: "next" }; // nobody starts before there is one
  if (role === "coordinator" && met) return { words: "goal met", mark: "done" };
  if (role === "coordinator" && begins(team)) return { words: "getting ready", mark: "next" };
  return ({
    review: { words: "being checked", mark: "review" }, "awaiting-fix": { words: "waits for a fix", mark: "asks" }, "asking-lead": { words: "asks a colleague", mark: "asks" },
    "broke-off": { words: "will try again", mark: "asks" }, waiting: { words: "waiting", mark: "asks" }, arriving: { words: "getting ready", mark: "next" },
  } as Record<string, { words: string; mark: Mark }>)[doing] ?? { words: "resting", mark: "next" };
}

/** Where someone is in the room. It comes only from what the team keeps. */
function placeOf({ doing, role }: Member, { asks, met, off }: { asks: boolean; met: boolean; off: boolean }): ShownAgent["at"] {
  if (role === "coordinator") return off || (asks && doing === "working") ? "desk" : asks ? "you" : met && doing !== "working" ? "met" : "desk";
  if (doing === "idle" || doing === "arriving") return "rest";
  if (role === "verifier" || doing === "review") return "review";
  return doing === "asking-lead" ? "asks" : "desk";
}

function setOf({ limits, fits, prs, models: { all, roles, may }, problem }: Settings): ShownSet {
  return {
    limits: Object.fromEntries(Object.keys(LIMITS).map((name) => [name, limits[name]])), fits, prs, may, broken: problem !== null,
    models: all.map(({ name, label, efforts, usual, old }) => ({ name, label: label ?? name, efforts: efforts ?? [], usual: usual ?? null, old: old === true })),
    roles: roles.map((one) => ({ ...one, name: one.role === "coordinator" ? "Coordinator" : `${job(one.role)}s` })),
  };
}
/** `wish`: the program takes a goal with a plan, so the user's words bring one. */
function lineOf({ run, old, problem, team, busy, met, leads, asks, care, wish }: { run: Known["run"]; old: boolean; problem: Known["problem"]; team: TeamState | null; busy: number; met: boolean; leads: boolean; asks: boolean; care: Care; wish: boolean }): string {
  const last = team ? " This is how it was." : "";
  if (care.problem) return care.problem;
  if (problem === "gone") return `The team isn’t there any more.${last}`;
  if (problem === "version") return `This team was kept by another version of agent-team, which this app can’t read.${last}`;
  if (problem === "long") return `This team keeps more than fits on a page.${last}`;
  if (problem) return `What this team keeps can’t be read right now. The app tries again by itself.${last}`;
  if (run === null) return "Looking…";
  if (care.doing === "stopping") return "The team is stopping.";
  if (run === "starting" || care.doing === "starting") return "The team is starting. That can take a minute.";
  if (run === "stopped") return "Nothing is lost. The team goes on where it was.";
  if (run === "crashed") return "The team stopped without being told to. Nothing is lost.";
  if (old) return "The team works, but it can’t hear you yet: its program is from an earlier version. Start it again, and it can. Nothing is lost.";
  const { briefs, paused, goal } = team!, done = briefs.filter((brief) => brief.state === "done").length, far = briefs.length === 0 ? "" : briefs.length === 1 ? ` The one brief ${done ? "is" : "isn’t"} done${done ? "" : " yet"}.` : ` ${done || "None"} of ${briefs.length} briefs ${done > 1 ? "are" : "is"} done.`;
  if (run === "quiet") return `The team’s program doesn’t answer right now. This is what it wrote down last.${far}`;
  if (paused) return `Paused. Whoever is in the middle of something finishes that first.${far}`;
  // Only where that's what comes of it, and not while the coordinator is at something or in trouble.
  const invites = wish && !leads && stuckOf(team!).length === 0 && team!.problems.length === 0;
  const reading = reads(team!, leads) ? "The coordinator is reading your message." : "";
  if (leads && plans(team!)) return `The coordinator is writing a plan.${goal === null || met ? "" : far}`;
  if (met) return reading ? reading : leads ? "The coordinator is at work." : busy ? `${busy} at work.` : "";
  // What it asks says for itself what it waits for.
  if (asks) return `${busy ? `${busy} at work.` : leads ? "The coordinator is at work." : ""}${far}`.trim();
  return `${busy ? `${busy} at work.` : goal === null ? reading || `The team has no goal yet.${invites ? " Write what you want, and you get a plan." : ""}` : leads ? (briefs.length ? "The coordinator is at work." : "The coordinator is writing a plan.") : team!.agents.some((agent) => agent.role === "coordinator" && agent.doing === "arriving") ? "The coordinator is starting." : begins(team!) ? `The coordinator is reading your ${begins(team!)}.` : "Nobody is at work right now."}${far}`;
}
