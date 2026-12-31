// What a team needs the user for, as reasons for an alert, and who tells the user: this app or agent-team itself.
// While alerts from here get to some device, each team hears that every minute or two, and its own notifications wait. The app names what the user knows by now.
// What it doesn't name in time, agent-team says after all. So if this app is closed, crashes or reaches nobody, nothing is lost and nobody has to notice.
import { names } from "./copy.ts";
import { HOLD } from "./answers.ts";
import { plain, type Reason, type Subject } from "./alerts.ts";
import { NotAllowed } from "./gate.ts";
import type { Push } from "./push.ts";
import type { Store, TeamEntry, TeamSetup } from "./store.ts";
import { cardOf } from "./team-answers.ts";
import type { TeamCare } from "./team-care.ts";
import type { TeamView } from "./team-view.ts";
import type { Said, TeamState, Teams } from "./teams.ts";

/** Whether a goal that's met sends an alert. Without it nobody says so, agent-team neither. */
const GOAL_MET = true;

const SECOND = 1000, HOUR = 3600 * SECOND, DAY = 24 * HOUR;
/** So many seconds a team leaves it to this app after each time it hears from it. With half of that left it hears again. */
const LASTS = 180;
/** After a team didn't take it. */
const AGAIN = 5 * SECOND;
/** In the last twelfth of its wait agent-team may say it at any moment. If it hasn't this long after, it's gone. */
const CLOSE = 1 / 12, GONE = 60 * SECOND;
/** Alerts that got through nowhere are left to agent-team for so long. Then the next one is tried from here again, with agent-team ready behind it. */
const REST = HOUR;
/** So long before the teams' access to T3 ends, as on the page. */
const SOON = 7 * DAY;
/** Where the cards of a team show. */
const IN_TEAM = new Set(["chat", "list", "room", "agent", "brief", "set", "setup"]);
/** What counts again each time, and doesn't say itself which time it is. */
const FAILED = "failed";

type Told = NonNullable<TeamState["alerts"]>[number];
type Options = { store: Store; teams: Teams; teamCare: TeamCare; teamView: TeamView; push: Push; now?: () => number; lasts?: number };
type Share = { self: string; until: number; phone: boolean; next: number; asking: Promise<void> | null };

const metKey = ({ id, at }: { id: number; at: number }) => `g${id}-${at.toString(36)}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export class TeamAlerts {
  #o: Required<Options>;
  /** What each team was told last. */
  #shares = new Map<string, Share>();
  /** How many tries failed on the devices that aren't reached, and since when none was added. */
  #fails = { count: 0, at: 0 };

  constructor(options: Options) { this.#o = { ...options, now: options.now ?? Date.now, lasts: options.lasts ?? LASTS }; }

  on(changed: () => void) { this.#o.teams.on("change", changed); this.#o.teamCare.on("change", changed); }
  off(changed: () => void) { this.#o.teams.off("change", changed); this.#o.teamCare.off("change", changed); }
  /** Reads the teams although no page is open. Gives a way to stop. */
  watch() { return this.#o.teams.watch({ calmly: true }); }
  async idle() { await Promise.allSettled([...this.#shares.values()].map(({ asking }) => asking)); }

  /** Those that the user hasn't archived. An archived one is stopped, and if someone starts it all the same, it speaks for itself. */
  #entries(): TeamEntry[] {
    const { store } = this.#o, away = store.archived();
    return store.teams().filter(({ id }) => !away.has(id));
  }
  /** While every team is archived, their access to T3 needs nobody either. */
  away(): string[] { return this.#entries().length === 0 && this.#o.store.teams().length > 0 ? ["t3"] : []; }
  /** Each team on the list, those that are being made, and the access to T3 that all of them share. */
  subjects(): Subject[] {
    const { store } = this.#o, teams = this.#entries(), setups = store.teamSetups();
    return [...teams.flatMap((team) => { try { return [this.#team(team, setups.find(({ id }) => id === team.id))]; } catch (error) { if (error instanceof NotAllowed) return []; throw error; } }),
      ...setups.filter(({ id }) => !teams.some((team) => team.id === id)).map((setup) => this.#setup(setup)), ...(teams.length ? [this.#t3(teams)] : [])];
  }

  #setup({ id, name, problem, step }: TeamSetup): Subject {
    return { id, name, ready: true, reasons: () => new Map(problem === null ? [] : [failed(step)]), again: isFailed, isGone: () => true, isSeen: () => false, shows: (kind, page) => kind === "card" && page.project === id && page.view === "setup" };
  }

  #team(entry: TeamEntry, setup: TeamSetup | undefined): Subject {
    const { store, teams, teamCare, teamView } = this.#o, { id, name } = entry, known = teams.of(id), care = teamCare.of(id), { team, run } = known, isRead = known.problem === null && run !== null && team !== null;
    const broke = setup ? setup.problem !== null : care.problem !== null;
    return {
      id, name, ready: isRead || broke, again: isFailed, isGone: (key) => isFailed(key) || (isRead && !(run === "quiet" && isCrash(key))), // quiet can also be a program that has its port since it ended
      shows: (kind, page) => page.project === id && (kind === "card" ? IN_TEAM.has(page.view) : page.view === "chat"),
      // Whoever has gone on with the team since then has read it. What was on its way to the team by then doesn't count.
      isSeen: (_row, { kind, since }) => {
        if (kind === "card") return false;
        const taps = store.teamTaps(id), when = ({ once, at }: Said) => Math.min(store.board.sentWhen(id, { id: once ?? "", at }), (taps.find((tap) => tap.id === once)?.due ?? Infinity) - HOLD);
        return Boolean(team?.said.some((one) => ["goal", "tell", "answer", "changes"].includes(one.kind) && one.at > since && when(one) > since));
      },
      reasons: () => {
        const all = new Map<string, Reason>();
        if (broke) all.set(...failed(setup?.step ?? (run === "up" || (run === "quiet" && care.failed === "stop") ? "stop" : "coordinator")));
        if (!isRead) return all;
        const now = this.#o.now(), taps = store.teamTaps(id), card = (key: string, body: string, asked: number | undefined, told?: Told, open = "", back?: number) => all.set(key, { kind: "card", body, open, since: now, asked, thread: null, back, ...this.#saidBy(told) });
        if (run === "crashed" && !setup && !broke && !care.doing) card(crashKey(known.since), "The team stopped by itself. Nothing is lost.", undefined);
        for (const ask of teamView.of(entry, known, taps, care).asks) {
          const of = team.asks.find((one) => cardOf(one) === ask.id), told = team.alerts?.find(({ about }) => about === `ask:${of?.id}`), back = taps.find(({ target, state }) => target === ask.id && state === "dropped")?.endedAt ?? undefined;
          // Whoever told the user did so before they answered.
          card(ask.id, plain(ask.short), of?.at, back !== undefined && told?.when != null && told.when <= back ? undefined : told, ask.id, back);
        }
        const report = team.goal_state === "finished" ? team.reports.at(-1) : undefined;
        if (report) all.set(metKey(report), { kind: "reply", body: plain(`The goal is met. ${plain(report.text, 1000)}`), open: "", since: report.at, thread: null, ...this.#saidBy(team.alerts?.find(({ about }) => about === `report:${report.id}`)), ...(!GOAL_MET && { quiet: true }) });
        for (const one of team.alerts ?? []) if (one.about === "notice" && one.told === null) all.set(noticeKey(one), { kind: "failed", body: plain(capital(one.text ?? "")), open: "", since: one.at, thread: null, ...this.#saidBy(one) });
        return all;
      },
    };
  }

  /** What agent-team has to do with it: `onMac` once it said so itself, `later` while it may do so at any moment, and `news` as long as nobody has. */
  #saidBy(told: Told | undefined): Partial<Reason> {
    if (!told) return {};
    if (told.told !== null) return told.told === "here" ? { onMac: true } : told.told === "there" ? { quiet: true } : {};
    const left = told.due - this.#o.now();
    return { news: true, ...(left < this.#o.lasts * SECOND * CLOSE && left > -GONE && { later: true }) };
  }

  /** Nothing renews it but the user, and without it T3 alerts them at each turn of each agent. */
  #t3(teams: TeamEntry[]): Subject {
    const { teamCare, now } = this.#o, t3 = teamCare.t3(), runs = () => teams.some(({ id }) => { try { return ["up", "quiet"].includes(this.#o.teams.of(id).run ?? ""); } catch { return false; } });
    return {
      id: "t3", name: names().app, opens: teams[0].id, ready: t3 !== null && t3.doing === null, isGone: () => true, isSeen: () => false, shows: (_kind, page) => page.view === "set",
      reasons: () => {
        const all = new Map<string, Reason>(), left = (t3?.until ?? Infinity) - now(), days = Math.ceil(left / DAY), at = (t3?.until ?? 0).toString(36), add = (key: string, body: string) => all.set(key, { kind: "card", body, open: "t3", since: now(), thread: null, news: true });
        if (t3?.is === "on" && left > 0 && left <= SOON) add(`soon-${at}`, `Your teams’ access to T3 ends ${days <= 1 ? "in less than a day" : `in ${days} days`}. Connect them again, so that T3 stays quiet.`);
        if ((t3?.is === "ended" || (t3?.is === "on" && left <= 0)) && runs()) add(`ended-${at}`, "Your teams’ access to T3 has ended, so T3 alerts you whenever an agent stops. Connect them again.");
        return all;
      },
    };
  }

  /** Lets each team know who tells the user. `known` gives the keys of what the user has seen, or got on some device. What a team in `broken` needs can't be told from here, so it speaks for itself. */
  async tell(known: (teamId: string) => Set<string>, broken: Set<string> = new Set()) {
    const { teams, now, lasts } = this.#o, at = now(), entries = this.#entries(), { on: reached, phone } = this.#reach(at);
    for (const id of this.#shares.keys()) if (!entries.some((team) => team.id === id)) this.#shares.delete(id);
    await Promise.all(entries.map(async ({ id }) => {
      const { team, problem, shares } = teams.of(id), last = this.#shares.get(id), on = reached && !broken.has(id);
      if (!team || problem || !shares) return;
      if (last?.asking) return last.asking;
      const holds = last !== undefined && last.self === team.self && last.until > at && last.until <= at + lasts * SECOND; // further ahead is from before the clock was set back
      if ((last && last.next > at && last.next <= at + AGAIN) || (!on && !holds)) return;
      const open = team.alerts?.filter(({ told }) => told === null) ?? [], done = open.length ? known(id) : new Set<string>(), ids = open.filter((one) => done.has(keyOf(one, team)) || (on && !GOAL_MET && one.about.startsWith("report:"))).map((one) => one.id);
      if (on && holds && last.phone === phone && last.until - at > lasts * SECOND / 2 && ids.length === 0) return;
      const share: Share = { self: team.self, until: last?.until ?? 0, phone, next: 0, asking: null };
      this.#shares.set(id, share);
      share.asking = teams.told(id, { of: team.self, for: on ? lasts : 0, ids, phone }).then(async (took) => {
        if (took) share.until = on ? at + lasts * SECOND : 0;
        else share.next = now() + AGAIN;
        if (took && ids.length) await teams.refresh(id);
      }).catch((error) => { if (!(error instanceof NotAllowed)) throw error; }).finally(() => { share.asking = null; });
      return share.asking;
    }));
  }

  /** Whether alerts from here get to someone, and to a phone. After an hour that none did, one more is worth a try: agent-team says it soon after if that fails too. */
  #reach(now: number): { on: boolean; phone: boolean } {
    const { store, push } = this.#o, devices = store.devices.list(now).filter(({ id }) => push.has(id)), reached = devices.filter(({ id }) => push.reaches(id)), count = devices.reduce((sum, { id }) => sum + store.devices.subscription(id)!.failing, 0);
    if (count !== this.#fails.count) this.#fails = { count, at: now };
    return { on: reached.length > 0 || (devices.some(({ id }) => push.state(id) === "trouble") && now - this.#fails.at > REST), phone: reached.some(({ door }) => door === "phone") };
  }
}

const isFailed = (key: string) => key === FAILED;
const crashKey = (since: number | null) => `x${(since ?? 0).toString(36)}`, isCrash = (key: string) => key.startsWith("x");
/** What broke off is on the page, where there's room for how to go on. */
function failed(step: TeamSetup["step"] | "stop"): [string, Reason] {
  const body = step === "stop" ? "The team didn’t stop, so it may still be running." : step === "coordinator" ? "The team didn’t start." : "The team couldn’t be made.";
  return [FAILED, { kind: "card", body, open: "", since: 0, thread: null }];
}
const noticeKey = ({ id, at }: Told) => `n${id}-${at.toString(36)}`;
/** The reason that one of agent-team's own alerts is here. "" if there's none any more. */
function keyOf(one: Told, { asks, reports }: TeamState): string {
  const [kind, id] = one.about.split(":"), ask = kind === "ask" && asks.find((entry) => entry.id === Number(id)), report = kind === "report" && reports.find((entry) => entry.id === Number(id));
  return ask ? cardOf(ask) : report ? metKey(report) : kind === "notice" ? noticeKey(one) : "";
}
