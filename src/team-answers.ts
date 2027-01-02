// What the user taps on a team's cards: held for some seconds, so that Undo can take it back, and then given to the team once.
// If the team is stopped before it got it, it waits here until the team runs again.
import { createHash, randomUUID } from "node:crypto";
import { HOLD, NOTE } from "./answers.ts";
import { NotAllowed } from "./gate.ts";
import type { Store, TeamTap } from "./store.ts";
import { OVER } from "./team-words.ts";
import type { Cmd, Planned, Start, Said, TeamState, Teams } from "./teams.ts";

type Ask = TeamState["asks"][number];
/** The name of a question's card. With the moment it was asked, so that a team that's started over never has the same one again. */
export const cardOf = ({ id, at }: Pick<Ask, "id" | "at">) => `a${id}-${at.toString(36)}`;
/** What a card's name says of its question, for the team. Null if it isn't one. */
export function askOf(card: string): { id: number; at: number } | null {
  const [, id, at] = /^a(\d{1,15})-([0-9a-z]{1,10})$/.exec(card) ?? [];
  return id === undefined ? null : { id: Number(id), at: parseInt(at, 36) };
}
/** A tap that didn't get to the team this long after its time isn't sent any more: the app was away, and the user may have moved on. */
const LATE = 60_000, TOO_LATE = "This waited too long, so nothing was sent.", ELSEWHERE = "This was dealt with elsewhere, so nothing was sent.";
/** After this many tries without an answer the page says so, and after this many that failed the app gives up. */
const TRIES = 3;
/** `said` is what stands there after the tap. */
type Choice = { label: string; said: string; cmd: Cmd; args: Record<string, unknown> };

const isText = (value: unknown): value is string => typeof value === "string", isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const orNone = (is: (value: unknown) => boolean) => (value: unknown) => value === undefined || value === null || is(value), listOf = (is: (value: unknown) => boolean) => (value: unknown) => Array.isArray(value) && value.every(is);
const isPiece = (one: unknown) => isObject(one) && [one.key, one.role, one.title, one.done].every(isText) && [one.body, one.branch, one.reviewer].every(orNone(isText)) && [one.files, one.needs].every(orNone(listOf(isText)));
/** What waits for the user's yes, if all of it can be shown. An agent wrote it, so it can be anything: agent-team refuses an odd one, and an earlier version of it kept some. */
export function planOf({ plan }: TeamState): { goal: string | null; start: Start | null; roles: { name: string; text: string }[]; briefs: Planned[] } | null {
  if (!isObject(plan) || !listOf(isPiece)(plan.briefs) || plan.briefs.length === 0 || !orNone(listOf((role) => isObject(role) && isText(role.name) && isText(role.text)))(plan.roles)) return null;
  if (!orNone(isText)(plan.goal) || !orNone((start) => isObject(start) && isText(start.is))(plan.start)) return null;
  return { goal: plan.goal ?? null, start: plan.goal ? plan.start ?? null : null, roles: plan.roles ?? [], briefs: plan.briefs };
}
/**
 * What a card says besides its question, for the page to send back with a tap. While a plan waits, the place where its work would begin can change: the user
 * merges the last result, or takes that back. The card stays, and says so. A tap on what it said before does nothing.
 */
export const saysOf = ({ kind }: Pick<Ask, "kind">, team: TeamState): string | null => { const start = kind === "plan" ? planOf(team)?.start : null; return start ? createHash("sha256").update(JSON.stringify(start)).digest("hex").slice(0, 12) : null; };
/** Whether a card is about a plan that can't be shown. Nobody approves what they can't see, but they can still say what to change. */
export const isHidden = ({ kind }: Pick<Ask, "kind">, team: TeamState) => kind === "plan" && team.plan !== null && planOf(team) === null;

/** What can be tapped on a card. Whether a yes is one is said here, and never read out of a text. */
export function choicesOf({ id, at, kind, about, answers }: Ask, start: Start | null = null): Choice[] {
  const yes = (label: string, said: string): Choice[] => [{ label, said, cmd: "answer", args: { id, at, yes: true } }];
  if (kind === "plan") return [{ label: "Start", said: "You approved the plan", cmd: "answer", args: { id, at, yes: true, ...(start && { start }) } }]; // the team says no if it isn't like that any more
  if (kind === "review") return yes("Approve it", "You approved it");
  if (kind === "restart") return yes("Start it again", "It starts again");
  if (kind === "resume") return yes("Let the team go on", "The team goes on");
  if (kind === "board") return yes("Let them go on", "They go on");
  if (about === "limit") return yes("OK", "Seen");
  return kind === "question" ? answers.map((text) => ({ label: text, said: text, cmd: "answer", args: { id, at, text, yes: false } })) : [];
}
/** In place of a button's number: the one under a question that has left the chat, which puts it away. The page has the same number (`answersHTML` in teams.js). */
export const NOT_NEEDED = -1;
/** What the team gets then. It's an ordinary answer, so a team from before this takes it too, and its words keep the agent from reading a yes into it. The chat knows it by these words (`isPutAway`), so with others the ones from before would show as the user's own message. */
export const PUT_AWAY = "I put this question away without an answer, because I don’t need it any more. Nothing was decided and nothing was approved, so this is not a yes to anything in it, nor to what you suggested. Go on with what doesn’t depend on it. If you can’t go on without an answer, ask me again in a new question.";
const putAway = ({ id, at }: Ask): Choice => ({ label: "Not needed any more", said: "You put this question away", cmd: "answer", args: { id, at, text: PUT_AWAY, yes: false, reads: true } });
/** Whether the user put a question away with that, and so wrote nothing. */
export const isPutAway = ({ kind, text }: Pick<Said, "kind" | "text">) => kind === "answer" && text === PUT_AWAY;
/** What the user's own words are on a card, if it takes any. */
export const wordsFor = ({ kind, about }: Ask): "answer" | "changes" | null => (kind === "plan" || kind === "review" ? "changes" : kind === "question" || about === "quiet" ? "answer" : null);
/** Agents that can't go on although nothing asks about it. Each can be started again from its own page. */
export const stuckOf = ({ agents, asks }: TeamState) => agents.filter(({ name, role, doing }) => doing === "stuck" && role !== "checker" && !asks.some((ask) => ask.about.endsWith(`:${name}`))).map(({ name }) => name);
/** When the user wrote or tapped what a team got. The team only knows when it got there. */
export const whenSent = (store: Store, teamId: string, taps: TeamTap[] = store.teamTaps(teamId)) => ({ once, at }: Pick<Said, "once" | "at">): number =>
  Math.min(store.board.sentWhen(teamId, { id: once ?? "", at }), (taps.find(({ id }) => id === once)?.due ?? Infinity) - HOLD);
/** The user's own words to an agent. Everything else they said was a button. */
const WORDS = new Set<Said["kind"]>(["goal", "tell", "answer", "changes", "sent-back"]);
/**
 * The questions of a team's coordinator that have left the chat, by their cards: the user has written or answered another one since, or a newer one came. It's the
 * rule for a coordinator alone (`away` in board.ts), read from what the team keeps. Nothing else that waits ever leaves: a plan, a check, a limit and the like.
 * Putting an old one away only tidies up, so the newest one stays where it is.
 */
export function passed({ agents, asks, said, typed }: TeamState, taps: TeamTap[], when: (one: Pick<Said, "once" | "at">) => number): Set<string> {
  const questions = asks.filter(({ kind, about }) => kind === "question" && about === "question"), lead = agents.find(({ role }) => role === "coordinator")?.name;
  if (questions.length === 0) return new Set();
  const tappedAt = ({ id, due }: TeamTap) => when({ once: id, at: due - HOLD }), flies = ({ state }: TeamTap) => state === "held" || state === "sending";
  // A team's page asks this all the time, and there can be many words since an old question. The last ones nearly always settle it, so the others are left alone.
  const oldest = Math.min(...questions.map(({ at }) => at)), words = said.filter((one) => WORDS.has(one.kind) && one.to === lead && one.at > oldest && !isPutAway(one)).reverse();
  const tapped = taps.filter((tap) => tap.pick !== NOT_NEEDED && (flies(tap) || tap.state === "sent") && questions.some((one) => cardOf(one) === tap.target));
  return new Set(questions.filter((one) => {
    // What the user does while an answer to this one is on its way says nothing about it, if that comes to nothing.
    const card = cardOf(one), own = taps.findLast(({ target }) => target === card), from = own ? tappedAt(own) : Infinity, until = own?.endedAt ?? Infinity;
    const isPast = (at: number) => at > one.at && !(at >= from && at <= until);
    return isPast(typed ?? 0) || words.some((one) => isPast(when(one))) || tapped.some((tap) => tap !== own && isPast(tappedAt(tap))) || questions.some((other) => other.id > one.id && !(own && flies(own) && other.at >= from));
  }).map(cardOf));
}
const again = (agent: string): Choice[] => [{ label: "Start it again", said: "It starts again", cmd: "retry", args: { agent } }];

export class TeamAnswers {
  #store: Store;
  #teams: Teams;
  #hold: number;
  #every: number;
  #again: number;
  #timer: NodeJS.Timeout | undefined;
  /** On their way right now, and when to try the others again. */
  #busy = new Set<string>();
  #next = new Map<string, number>();
  /** How often one was tried without an answer, or failed. */
  #tries = new Map<string, number>();
  /** When one was last sent. */
  #sent = new Map<string, number>();
  /** These wait for their team to run again. Once it does, Undo has its few seconds again. */
  #waits = new Set<string>();
  /** When the last look was. After a long time without one the app or the Mac was away, and then nothing waits any more. */
  #looked = 0;

  constructor({ store, teams, hold = HOLD, every = 200, again = 1000 }: { store: Store; teams: Teams; hold?: number; every?: number; again?: number }) {
    this.#store = store;
    this.#teams = teams;
    this.#hold = hold;
    this.#every = every;
    this.#again = again;
  }

  start() {
    this.#timer = setInterval(() => { try { this.#look(); } catch {} }, this.#every).unref(); // a locked database can be read at the next look
  }
  stop() {
    clearInterval(this.#timer);
  }

  /** `changed` means that the card on the screen isn't there any more, `down` that the team can't take it, and `old` that it can't before it's started again. The page had shown what was there until `saw`, and `says` is what the card said then. */
  tap(teamId: string, card: string, pick: number, saw = Infinity, says: string | null = null): "held" | "same" | "other" | "changed" | "down" | "old" {
    const { run, team, old, brings } = this.#teams.of(teamId), taps = this.#store.teamTaps(teamId), before = taps.find((one) => one.target === card && this.#counts(one));
    if (before) return before.pick === pick ? "same" : "other";
    const ask = team?.asks.find((one) => cardOf(one) === card), stuck = card.startsWith("r-") && team ? stuckOf(team).find((name) => `r-${name}` === card) : undefined;
    const isOld = () => passed(team!, taps, whenSent(this.#store, teamId, taps)).has(card);
    const choice = pick === NOT_NEEDED ? (ask && isOld() ? putAway(ask) : undefined) : (ask ? (isHidden(ask, team!) ? [] : choicesOf(ask, planOf(team!)?.start)) : stuck === undefined ? [] : again(stuck))[pick];
    if (!choice || (ask && saysOf(ask, team!) !== says)) return "changed";
    if (run === "stopped" || run === "crashed") return "down";
    if (old || (choice.args.start && brings === false)) return "old";
    const id = randomUUID();
    this.#store.holdTeamTap({ id, teamId, target: card, pick, call: { cmd: choice.cmd, args: { ...choice.args, of: team!.self } }, label: choice.said, due: Date.now() + this.#hold });
    if (saw < Infinity) try { this.#store.board.sending(teamId, id, saw); } catch {} // the tap itself is stored
    return "held";
  }

  /** Only while it waits. */
  undo(teamId: string, id: string): boolean {
    return this.#store.teamTaps(teamId).some((one) => one.id === id) && this.#store.moveTeamTap(id, "held", "undone");
  }

  /** What stands on the page for a tap: on its way, or a note that it wasn't sent. */
  of(teamId: string): TeamTap[] {
    return this.#store.teamTaps(teamId).filter(({ state, endedAt }) => state === "held" || state === "sending" || (state === "dropped" && endedAt! + NOTE > Date.now()));
  }
  /** The cards that a tap has dealt with, also while the team still shows them. */
  taken(teamId: string): string[] {
    return this.#store.teamTaps(teamId).filter((one) => this.#counts(one)).map(({ target }) => target);
  }

  /** A question is asked once, so an answer to it counts for good. An agent can fail again. */
  #counts = ({ state, target }: TeamTap) => state === "held" || state === "sending" || (state === "sent" && target.startsWith("a"));

  #look() {
    const now = Date.now();
    if (this.#looked + LATE < now) this.#waits.clear();
    this.#looked = now;
    // One that makes no sense holds no other up.
    for (const tap of this.#store.teamTaps()) try { this.#move(tap, now); } catch {}
  }
  #move(tap: TeamTap, now: number) {
    if (tap.state === "dropped") this.#forget(tap);
    if (tap.state !== "held" && tap.state !== "sending") return;
    const first = tap.state === "held";
    if (first && tap.due > now + this.#hold) this.#store.hastenTeamTap(tap.id, now + this.#hold);
    if ((first && tap.due > now) || this.#busy.has(tap.id) || (this.#next.get(tap.id) ?? 0) > performance.now()) return;
    if (first && tap.due + LATE < now && !this.#waits.has(tap.id)) { this.#drop(tap.id, TOO_LATE, "held"); return; }
    if (first && this.#isDown(tap.teamId)) {
      this.#waits.add(tap.id);
      this.#next.set(tap.id, performance.now() + this.#again);
      void this.#teams.refresh(tap.teamId).catch(() => {}); // nobody else may be looking
      return;
    }
    if (first && this.#waits.delete(tap.id)) {
      const not = this.#stale(tap);
      if (not) this.#drop(tap.id, not, "held");
      else this.#store.keepTeamTap(tap.id, now + this.#hold);
      return;
    }
    if (first && !this.#store.moveTeamTap(tap.id, "held", "sending")) return;
    this.#busy.add(tap.id);
    // One that was on its way when the app ended or the Mac fell asleep. While the app is there, it tries again all the time.
    const late = !first && tap.due + LATE < now && (this.#sent.get(tap.id) ?? 0) + LATE < now;
    void this.#send(tap, first, late).catch(() => {}).finally(() => {
      this.#busy.delete(tap.id);
      this.#next.set(tap.id, performance.now() + this.#again);
    });
  }

  #drop(id: string, why: string, from: "held" | "sending" = "sending") {
    if (this.#store.moveTeamTap(id, from, "dropped", why)) setTimeout(() => this.#store.board.emit("change"), NOTE + 100).unref();
  }
  /** An agent that went on and fails again later has the same card, so what was said about the last time goes first. */
  #forget({ id, teamId, target, endedAt }: TeamTap) {
    if (!target.startsWith("r-") || endedAt! + NOTE > Date.now() || !this.#store.teams().some((team) => team.id === teamId)) return;
    const { team } = this.#teams.of(teamId);
    if (team && !stuckOf(team).includes(target.slice(2))) this.#store.moveTeamTap(id, "dropped", "undone");
  }
  #isDown(teamId: string): boolean {
    try { return ["stopped", "crashed", "starting"].includes(this.#teams.of(teamId).run ?? ""); } catch { return false; } // not on the list any more
  }

  /** Why one that waited for its team has nowhere to go any more. The team itself refuses it too. */
  #stale({ teamId, target, call: { args } }: TeamTap): string | null {
    const { team } = this.#teams.of(teamId);
    if (!team) return null;
    if (team.self !== args.of) return OVER;
    return target.startsWith("r-") || team.asks.some((ask) => cardOf(ask) === target) ? null : ELSEWHERE;
  }

  /** `first` is false if the team may have it already. The team knows it by its ID and takes it once. If it's `late`, the app only looks whether the team has it. */
  async #send({ id, teamId, target, why, call: { cmd, args } }: TeamTap, first: boolean, late: boolean) {
    const drop = (why: string) => this.#drop(id, why), again = () => { const tries = (this.#tries.get(id) ?? 0) + 1; this.#tries.set(id, tries); return tries >= TRIES; };
    const waits = () => { if (again() && !why) this.#store.moveTeamTap(id, "sending", "sending", "The team doesn’t answer. The app keeps trying, and your answer counts once."); };
    try {
      if (late) {
        const has = await this.#teams.has(teamId, id);
        return void (has ? this.#store.moveTeamTap(id, "sending", "sent") : has === false ? drop(TOO_LATE) : waits());
      }
      this.#sent.set(id, Date.now());
      const reply = await this.#teams.call(teamId, cmd, { ...args, once: id });
      if (reply.is === "done") this.#store.moveTeamTap(id, "sending", "sent");
      else if (reply.is === "refused") drop(reply.gone ? ELSEWHERE : `Not sent. The team said no: ${reply.why}`);
      else if (reply.is === "failed") { if (again()) drop(`${reply.stays ? "The team couldn’t finish it." : "The team couldn’t do it, so nothing changed."} It said: ${reply.why}`); }
      else if (reply.is === "down" || reply.is === "old") {
        // If the team may have it from the try before, it's looked for by its ID. Nothing waits before that's clear.
        const has = first ? false : await this.#teams.has(teamId, id);
        if (has) this.#store.moveTeamTap(id, "sending", "sent");
        else if (has === null) waits();
        else if (reply.is === "old") drop("The team has to be started again first, so nothing was sent.");
        else {
          this.#waits.add(id);
          this.#store.keepTeamTap(id, Date.now() + this.#hold);
        }
      }
      // Anything else is the connection. It stays on its way, and after a while the page says so.
      else waits();
    } catch (error) {
      if (!(error instanceof NotAllowed)) throw error;
      drop("The team isn’t on the list any more, so nothing was sent.");
    }
  }
}
