// Starts, stops and pauses a team, and changes what the user set for it, after their tap. Nothing here runs by itself.
// Every window sees what is under way, because it's kept here and not on the page. The last tap counts, however many there were.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { Problem } from "./board.ts";
import { NotAllowed } from "./gate.ts";
import { OVER, UNSURE, whyNot } from "./team-words.ts";
import { SESSION, type Access, type Acted, type Teams } from "./teams.ts";

/** `doing` is what's under way. `problem` is why the last start or stop didn't work, and `failed` which of them that was. */
export type Care = { doing: "starting" | "stopping" | null; problem: string | null; failed?: "start" | "stop" };
export type T3Now = Access & { doing: "connecting" | "disconnecting" | null; problem: string | null };
/** `of` is the team that the last tap was for, and `then` what a stop was for, if it's not only that. */
type Power = { want: "up" | "down"; of: string; runs: boolean; problem: string | null; then?: () => void; /** It wasn't seen running when nobody could tell. */ unseen?: boolean };

/** The upper limits that can be set on the page, and the least and most of each. */
export const LIMITS: Record<string, [least: number, most: number]> = { max_working: [1, 200], max_agents: [5, 600], hours_per_goal: [1, 1000], review_attempts: [1, 100], replies_without_you: [1, 1000], steps_per_look: [1, 100] };
const NONE: Care = { doing: null, problem: null };
const isText = (value: unknown, most = 200): value is string => typeof value === "string" && value !== "" && value.length <= most;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms).unref());

export class TeamCare extends EventEmitter<{ change: [] }> {
  #teams: Teams;
  #home: string | undefined;
  #patience: number;
  #power = new Map<string, Power>();
  /** What was changed last for each team. The next change waits for it, so none overwrites another. */
  #last = new Map<string, Promise<unknown>>();
  /** The last tap that starts, stops or archives each team. */
  #taps = new Map<string, { away: boolean }>();
  #t3: { doing: T3Now["doing"]; problem: string | null } = { doing: null, problem: null };
  #stopped = false;

  /** `patience` is how long a team may leave a stop without an answer. */
  constructor({ teams, home, patience = 30_000 }: { teams: Teams; home?: string; patience?: number }) {
    super();
    this.setMaxListeners(100);
    this.#teams = teams;
    this.#home = home;
    this.#patience = patience;
  }
  stop() { this.#stopped = true; }

  of(teamId: string): Care {
    const power = this.#power.get(teamId);
    if (!power) return NONE;
    // Once the team is seen running, it's no problem any more that it may be. If it was seen before, as an older program is, that says nothing.
    const isOver = power.want === "down" ? this.#seen(teamId, "stopped", "crashed") : power.unseen && this.#seen(teamId, "up"), problem = power.runs || isOver ? null : power.problem;
    return { doing: power.runs ? (power.want === "up" ? "starting" : "stopping") : null, problem, ...(problem !== null && { failed: power.want === "up" ? "start" as const : "stop" as const }) };
  }
  /** Whether it's seen to be so by now. It may still end after a stop that nobody answered. */
  #seen(teamId: string, ...runs: string[]): boolean {
    try { return runs.includes(this.#teams.of(teamId).run ?? ""); } catch { return false; }
  }

  /** Only a team on the list, and only if it's still the one that was on the screen. One that's started over in the same folder is another. */
  #is(teamId: string, of: unknown): string {
    if (of !== (this.#teams.of(teamId).team?.self ?? "")) throw new Problem(OVER);
    return of as string;
  }

  /**
   * Does `then` once the team is off for sure, and stops it first if it isn't. Another tap before that is the one that counts.
   * Whether it's off can take a while to hear, so a start that was under way before that counts too: the team may run by now.
   */
  async putAway(teamId: string, of: unknown, then: () => void) {
    this.#is(teamId, of);
    const starts = this.of(teamId).doing === "starting", tap = { away: true };
    this.#taps.set(teamId, tap);
    const off = await this.#teams.isOff(teamId), last = this.#taps.get(teamId);
    if (last !== tap && last?.away) return; // the same tap once more, which does it
    if (last !== tap) throw new Problem("Another tap came in between, so it isn’t archived.");
    if (off && !starts && this.of(teamId).doing === null) return then();
    this.turn(teamId, "down", of, then);
  }

  /** Is done when the last tap is. `of` is the team that was on the screen. */
  turn(teamId: string, want: "up" | "down", of: unknown, then?: () => void) {
    const team = this.#is(teamId, of);
    this.#taps.set(teamId, { away: then !== undefined });
    let power = this.#power.get(teamId);
    if (!power) this.#power.set(teamId, (power = { want, of: team, runs: false, problem: null }));
    [power.want, power.of, power.problem, power.then] = [want, team, null, then];
    if (!power.runs) void this.#go(teamId, power);
    this.emit("change");
  }
  async #go(teamId: string, power: Power) {
    power.runs = true;
    try {
      for (let did = null; did !== power.want && !this.#stopped; ) {
        did = power.want;
        let problem = await (did === "up" ? this.#start(teamId, power.of) : this.#end(teamId, power.of));
        // One that never ran, or only an older program, gets its name when it starts.
        if (did === "up" && !problem && power.of === "") power.of = this.#teams.of(teamId).team?.self ?? "";
        if (did === "down" && power.then) {
          const off = problem ? null : await this.#teams.isOff(teamId);
          problem = off ? null : off === false ? "The team still runs, so it isn’t archived. Try again in a moment." : `${problem ?? UNSURE} It isn’t archived.`;
        }
        if (power.want !== did) continue;
        power.problem = problem;
        power.unseen = problem === UNSURE && !this.#seen(teamId, "up");
        if (!problem) power.then?.();
      }
    } catch (error) {
      this.#power.delete(teamId); // it was taken off the list meanwhile
      if (!(error instanceof NotAllowed)) console.error("Couldn't start or stop a team:", (error as Error).message);
    }
    power.runs = false;
    this.emit("change");
  }
  async #start(teamId: string, of: string): Promise<string | null> {
    const done = await this.#teams.act(teamId, { do: "start", of });
    return done.no ? whyNot(done, "The team didn’t start.", { place: this.#teams.placeOf(teamId), home: this.#home }) : null;
  }
  async #end(teamId: string, of: string): Promise<string | null> {
    const once = `stop:${randomUUID()}`, until = Date.now() + this.#patience;
    let written = false;
    do {
      const reply = await this.#teams.call(teamId, "down", { once, of });
      // The user's stop counts from now on, also if the program hangs and ends later, or has ended by itself. Or it would look as if nobody had stopped it.
      if (!written && (reply.is === "unknown" || (reply.is === "down" && this.#teams.of(teamId).run === "crashed"))) written = !(await this.#teams.act(teamId, { do: "off", of })).no;
      if (reply.is === "done" || reply.is === "down") return null;
      if (reply.is === "refused") return reply.why === SESSION ? SESSION : reply.gone ? OVER : "The team didn’t take it, so it still runs.";
      if (reply.is === "old") {
        const done = await this.#teams.act(teamId, { do: "stop", of });
        return done.no ? whyNot(done, "The team didn’t stop.", { place: this.#teams.placeOf(teamId), home: this.#home }) : null;
      }
      await wait(500);
    } while (!this.#stopped && Date.now() <= until); // a computer that slept meanwhile doesn't stop a team hours later
    return UNSURE;
  }

  /** Lets everyone rest, or go on. */
  async pause(teamId: string, on: boolean, of: unknown) {
    const args = { once: `pause:${randomUUID()}`, of: this.#is(teamId, of) };
    let reply = await this.#teams.call(teamId, on ? "pause" : "resume", args);
    if (reply.is === "unknown") reply = await this.#teams.call(teamId, on ? "pause" : "resume", args);
    if (reply.is === "done") return;
    throw new Problem(reply.is === "down" ? "The team isn’t running." : reply.is === "refused" ? (reply.why === SESSION ? SESSION : reply.gone ? OVER : "The team didn’t take it.") : reply.is === "old" ? "The team can’t hear you yet. Start it again first." : "The team doesn’t answer right now. Try again in a moment.");
  }

  /** Changes one thing that the user can set. Throws what to say if it didn't work. */
  async set(teamId: string, what: { limit?: unknown; value?: unknown; role?: unknown; model?: unknown; effort?: unknown; models?: unknown; prs?: unknown; of?: unknown }): Promise<void> {
    const act = { ...this.#checked(what), of: this.#is(teamId, what.of) };
    const done = await this.#next(teamId, () => this.#teams.act(teamId, act));
    if (done.no) throw new Problem(done.no === "refused" ? "The team’s settings don’t take that." : whyNot(done, "That didn’t work."));
  }
  #checked({ limit, value, role, model, effort, models, prs }: Parameters<TeamCare["set"]>[1]): Parameters<Teams["act"]>[1] {
    if (typeof limit === "string" && Object.hasOwn(LIMITS, limit) && Number.isInteger(value) && (value as number) >= LIMITS[limit][0] && (value as number) <= LIMITS[limit][1]) return { do: "limit", name: limit, value: value as number };
    if (isText(role, 60) && model === null) return { do: "model", role };
    if (isText(role, 60) && isText(model) && (effort === undefined || isText(effort, 40))) return { do: "model", role, model, effort };
    if (models === null || (Array.isArray(models) && models.length > 0 && models.length <= 100 && models.every((one) => isText(one)))) return { do: "may", models };
    if (typeof prs === "boolean") return { do: "prs", on: prs };
    throw new Problem("That isn’t something that can be set.");
  }
  async #next<T>(teamId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.#last.get(teamId) ?? Promise.resolve()).then(work);
    this.#last.set(teamId, turn.catch(() => {}));
    return turn;
  }

  /** What pull requests need on this computer, and the account they would come from. `key`: a key in this app's environment, by its name, that may not be for the place this repo is at. It goes to the page that asked and is kept nowhere. */
  async github(teamId: string): Promise<{ remote: boolean; gh: "ready" | "missing" | "signed-out"; account: string | null; key: Acted["key"] | null }> {
    const done = await this.#teams.act(teamId, { do: "github" });
    if (done.no) throw new Problem(whyNot(done, "That couldn’t be looked up."));
    return { remote: done.remote!, gh: done.gh!, account: done.account ?? null, key: done.key ?? null };
  }

  t3(): T3Now | null { return this.#teams.t3 && { ...this.#teams.t3, ...this.#t3 }; }
  /** The user's yes to T3, or their no. It's asked for once at a time, whatever the number of windows. */
  connect(on: boolean) {
    if (this.#t3.doing) return;
    this.#t3 = { doing: on ? "connecting" : "disconnecting", problem: null };
    this.emit("change");
    void this.#teams.connect(on).catch((): Acted => ({ no: "lost" })).then(async (done) => {
      await this.#teams.lookAtT3();
      const { is, half } = this.#teams.t3 ?? {}, left = !on && (is !== "none" || half) ? " Your teams may still have it." : "", kept = is === "on" ? "nothing was renewed. Your teams still have the access from before." : null;
      this.#t3 = { doing: null, problem: !done.no ? null : done.no === "t3" ? (on ? `T3 didn’t answer as it should, so ${kept ?? "your teams aren’t connected. Open T3 Code, then try again."}` : `T3 didn’t say that it has ended.${left} Open T3 Code, then try again.`) : whyNot(done, on ? (kept ? "Nothing was renewed." : "Your teams aren’t connected.") : `It didn’t end.${left}`) };
      this.emit("change");
    });
  }
}
