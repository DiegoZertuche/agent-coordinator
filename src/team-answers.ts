// What the user taps on a team's cards: held for some seconds, so that Undo can take it back, and then given to the team once.
import { randomUUID } from "node:crypto";
import { HOLD, NOTE } from "./answers.ts";
import { NotAllowed } from "./gate.ts";
import type { Store, TeamTap } from "./store.ts";
import type { Cmd, TeamState, Teams } from "./teams.ts";

type Ask = TeamState["asks"][number];
/** `said` is what stands there after the tap. */
type Choice = { label: string; said: string; cmd: Cmd; args: Record<string, unknown> };

/** What can be tapped on a card. Whether a yes is one is said here, and never read out of a text. */
export function choicesOf({ id, kind, about, answers }: Ask): Choice[] {
  const yes = (label: string, said: string): Choice[] => [{ label, said, cmd: "answer", args: { id, yes: true } }];
  if (kind === "plan") return yes("Approve the plan", "You approved the plan");
  if (kind === "review") return yes("Approve it", "You approved it");
  if (kind === "restart") return yes("Start it again", "It starts again");
  if (kind === "resume") return yes("Let the team go on", "The team goes on");
  if (kind === "board") return yes("Let them go on", "They go on");
  if (about === "limit") return yes("OK", "Seen");
  return kind === "question" ? answers.map((text) => ({ label: text, said: text, cmd: "answer", args: { id, text, yes: false } })) : [];
}
/** What the user's own words are on a card, if it takes any. */
export const wordsFor = ({ kind, about }: Ask): "answer" | "changes" | null => (kind === "plan" || kind === "review" ? "changes" : kind === "question" || about === "quiet" ? "answer" : null);
/** Agents that can't go on although nothing asks about it. Each can be started again from its own page. */
export const stuckOf = ({ agents, asks }: TeamState) => agents.filter(({ name, role, doing }) => doing === "stuck" && role !== "checker" && !asks.some((ask) => ask.about.endsWith(`:${name}`))).map(({ name }) => name);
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

  constructor({ store, teams, hold = HOLD, every = 200, again = 1000 }: { store: Store; teams: Teams; hold?: number; every?: number; again?: number }) {
    this.#store = store;
    this.#teams = teams;
    this.#hold = hold;
    this.#every = every;
    this.#again = again;
  }

  start() {
    this.#timer = setInterval(() => this.#look(), this.#every).unref();
  }
  stop() {
    clearInterval(this.#timer);
  }

  /** `changed` means that the card on the screen isn't there any more, `down` that the team can't take it. */
  tap(teamId: string, card: string, pick: number): "held" | "same" | "other" | "changed" | "down" {
    const { run, team } = this.#teams.of(teamId), before = this.#store.teamTaps(teamId).find((one) => one.target === card && this.#counts(one));
    if (before) return before.pick === pick ? "same" : "other";
    const ask = team?.asks.find((one) => `a${one.id}` === card), stuck = card.startsWith("r-") && team ? stuckOf(team).find((name) => `r-${name}` === card) : undefined;
    const choice = (ask ? choicesOf(ask) : stuck === undefined ? [] : again(stuck))[pick];
    if (!choice) return "changed";
    if (run === "stopped" || run === "crashed") return "down";
    this.#store.holdTeamTap({ id: randomUUID(), teamId, target: card, pick, call: { cmd: choice.cmd, args: choice.args }, label: choice.said, due: Date.now() + this.#hold });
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
    let taps: TeamTap[];
    try { taps = this.#store.teamTaps(); } catch { return; } // a locked database can say so at the next look
    for (const tap of taps) {
      if ((tap.state !== "held" && tap.state !== "sending") || (tap.state === "held" && tap.due > now)) continue;
      if (this.#busy.has(tap.id) || (this.#next.get(tap.id) ?? 0) > now) continue;
      const first = tap.state === "held";
      if (first && !this.#store.moveTeamTap(tap.id, "held", "sending")) continue;
      this.#busy.add(tap.id);
      void this.#send(tap, first).catch(() => {}).finally(() => {
        this.#busy.delete(tap.id);
        this.#next.set(tap.id, Date.now() + this.#again);
      });
    }
  }

  /** `first` is false if the team may have it already. The team knows it by its ID and takes it once. */
  async #send({ id, teamId, target, call: { cmd, args } }: TeamTap, first: boolean) {
    const drop = (why: string) => {
      if (this.#store.moveTeamTap(id, "sending", "dropped", why)) setTimeout(() => this.#store.board.emit("change"), NOTE + 100).unref();
    };
    try {
      const reply = await this.#teams.call(teamId, cmd, { ...args, once: id });
      if (reply.is === "done") this.#store.moveTeamTap(id, "sending", "sent");
      else if (reply.is === "refused") drop(reply.gone ? "This was dealt with elsewhere, so nothing was sent." : `Not sent. The team said no: ${reply.why}`);
      else if (reply.is === "down") {
        if (!first) await this.#teams.refresh(teamId);
        const { team } = this.#teams.of(teamId);
        if (first) drop("The team isn’t running, so nothing was sent.");
        else if (team?.said.some(({ once }) => once === id)) this.#store.moveTeamTap(id, "sending", "sent");
        else drop(team?.asks.some((ask) => `a${ask.id}` === target) ? "The team isn’t running, so nothing was sent." : "The team stopped just then. It may have your answer.");
      }
      // Anything else is the connection. It stays on its way.
    } catch (error) {
      if (!(error instanceof NotAllowed)) throw error;
      drop("The team isn’t on the list any more, so nothing was sent.");
    }
  }
}
