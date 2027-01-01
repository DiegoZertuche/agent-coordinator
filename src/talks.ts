// Reads what the agents of the listed teams say in T3: each team's coordinator, and whoever someone has opened. It only ever reads.
import { EventEmitter } from "node:events";
import * as client from "../vendor/t3-client/client.js";
import { NotAllowed, type Crew, type Member } from "./gate.ts";
import type { Link } from "./link.ts";
import type { Store } from "./store.ts";
import { conversation, type Conversation } from "./team-chat.ts";
import type { TeamState, Teams } from "./teams.ts";

/** `lost`: T3 is there, but doesn't show this one, and it isn't only being made. */
export type Talk = Conversation & { lost: boolean; t3: string | null };
const WAITS = [1000, 2000, 4000, 8000, 10_000], OLDER = 20;
/** Until T3 has a new thread and says which project it's in. */
const GRACE = 20_000;

type Followed = {
  /** Since when, and whether it was ever there. */
  at: number; was: boolean;
  session: string; state: any; following: boolean; tries: number; again: number; lost: boolean; older: Promise<void> | null;
  /** Earlier parts are being loaded again after a break. Until then it stays as it was. */
  filling: boolean; memo: { of: unknown[]; is: Conversation } | null;
};

/**
 * Which thread is whose, for the gate. Null for everyone who isn't an agent of a team on the list. What a team keeps says which thread that is, so it's
 * believed only as far as it can be true: never a coordinator's thread or a linked one, and never one that two agents have.
 */
export const memberOf = (store: Pick<Store, "teams" | "isTaken">, teams: Teams) => (teamId: string, name: string): Member | null => {
  const all = store.teams(), entry = all.find(({ id }) => id === teamId), talks = entry && teams.of(teamId).team?.talks;
  if (!entry || !talks || !Object.hasOwn(talks, name)) return null;
  const threadId = talks[name].session, holders = all.flatMap(({ id }) => Object.values(teams.of(id).team?.talks ?? {})).filter(({ session }) => session === threadId);
  return holders.length > 1 || store.isTaken(threadId) ? null : { repo: entry.repo, threadId };
};

/** Which threads are agents' of a team on the list, archived ones too, because no app tidies those. A team that can't be read now counts as it was last seen. */
export const crewOf = (store: Pick<Store, "teams">, teams: Teams): Crew => ({
  has: (threadId) => store.teams().some(({ id }) => Object.values(teams.of(id).team?.talks ?? {}).some(({ session }) => session === threadId)),
  look: async () => { await Promise.all(store.teams().map(({ id }) => teams.refresh(id).catch(() => {}))); },
});

export class Talks extends EventEmitter<{ change: [] }> {
  #store: Store;
  #teams: Teams;
  #link: Link;
  #may: ReturnType<typeof memberOf>;
  #every: number;
  #wait: (tries: number) => number;
  #grace: number;
  #timer: NodeJS.Timeout | undefined;
  #followed = new Map<string, Followed>();
  #opened = new Set<string>();

  constructor({ store, teams, link, every = 500, wait = (tries) => WAITS[Math.min(tries, WAITS.length - 1)], grace = GRACE }: { store: Store; teams: Teams; link: Link; every?: number; wait?: (tries: number) => number; grace?: number }) {
    super();
    this.setMaxListeners(100);
    this.#store = store;
    this.#teams = teams;
    this.#link = link;
    this.#may = memberOf(store, teams);
    this.#every = every;
    this.#wait = wait;
    this.#grace = grace;
  }

  start() {
    this.#timer = setInterval(() => { try { this.#look(); } catch {} }, this.#every).unref(); // a locked database can be read at the next look
  }
  stop() {
    clearInterval(this.#timer);
  }

  /** Someone looks at an agent, so what it says is followed from now on. */
  open(teamId: string, name: string) {
    this.#member(teamId, name);
    this.#opened.add(keyOf(teamId, name));
    this.#look();
  }

  /** Null for an agent that the team doesn't have. */
  of(teamId: string, name: string): Talk | null {
    const { team, brings } = this.#teams.of(teamId);
    if (!team || !team.agents.some((agent) => agent.name === name)) return null;
    const session = Object.hasOwn(team.talks, name) ? team.talks[name].session : null, entry = this.#entry(teamId, name, session);
    return { ...this.#shown(team, name, entry, brings !== false), lost: entry !== null && entry.lost && (entry.was || Date.now() - entry.at >= this.#grace), t3: session === null ? null : this.#link.threadLink(session) };
  }
  /** Whose conversation the page gets. */
  shown(teamId: string): string[] {
    const { team } = this.#teams.of(teamId);
    return (team?.agents ?? []).filter(({ name, role }) => role === "coordinator" || this.#opened.has(keyOf(teamId, name))).map(({ name }) => name);
  }

  /** Loads earlier parts, until something more shows. */
  older(teamId: string, name: string): Promise<void> {
    const { session } = this.#member(teamId, name), entry = this.#entry(teamId, name, session);
    if (!entry || entry.state.projection === null) return Promise.resolve();
    const count = () => this.#count(teamId, name, entry), before = count();
    entry.older ??= this.#load(teamId, name, entry, () => count() >= before + OLDER).finally(() => { entry.older = null; });
    return entry.older;
  }

  #member(teamId: string, name: string) {
    const talks = this.#teams.of(teamId).team?.talks;
    if (!talks || !Object.hasOwn(talks, name)) throw new NotAllowed("This team has no such agent.");
    return talks[name];
  }
  #entry(teamId: string, name: string, session: string | null): Followed | null {
    const entry = this.#followed.get(keyOf(teamId, name));
    return entry && entry.session === session ? entry : null;
  }

  #shown(team: TeamState, name: string, entry: Followed | null, brings: boolean): Conversation {
    if (entry?.filling && entry.memo) return entry.memo.is;
    const of = [team, entry?.state, brings];
    if (entry?.memo && entry.memo.of.every((value, i) => value === of[i])) return entry.memo.is;
    const is = conversation(team, name, entry?.state ?? null, brings);
    if (entry) entry.memo = { of, is };
    return is;
  }
  #count(teamId: string, name: string, entry: Followed) {
    const { team } = this.#teams.of(teamId);
    return team ? conversation(team, name, entry.state).items.length : 0;
  }

  async #load(teamId: string, name: string, entry: Followed, enough: () => boolean) {
    while (entry.state.historyCursor !== null && !enough()) {
      const cursor = entry.state.historyCursor, page = await this.#link.gate.agentHistory(teamId, name, cursor);
      entry.state = client.applyThreadHistoryPage(entry.state, cursor, page);
    }
    this.emit("change");
  }

  #look() {
    const wanted = new Set<string>();
    const keep = (id: string) => { for (const key of [...this.#opened, ...this.#followed.keys()]) if (key.startsWith(`${id} `)) wanted.add(key); };
    // A team that makes no sense holds no other up, and loses none of its own.
    for (const { id } of this.#store.teams()) try { this.#lookAt(id, wanted, keep); } catch { keep(id); }
    for (const key of [...this.#opened, ...this.#followed.keys()]) if (!wanted.has(key)) { this.#opened.delete(key); this.#followed.delete(key); }
  }
  #lookAt(id: string, wanted: Set<string>, keep: (id: string) => void) {
    const { team } = this.#teams.of(id);
    if (!team) return keep(id); // not read yet, or for now
    for (const name of this.shown(id)) {
      const key = keyOf(id, name), session = Object.hasOwn(team.talks, name) ? team.talks[name].session : null;
      wanted.add(key);
      if (session === null) { this.#followed.delete(key); continue; }
      let entry = this.#entry(id, name, session);
      const over = entry?.state.projection && !this.#may(id, name); // it's no agent's any more, also when nothing new is said there
      if (over) entry = null;
      if (!entry) this.#followed.set(key, (entry = { at: Date.now(), was: Boolean(over), session, state: client.initialThreadStreamState, following: false, tries: 0, again: 0, lost: false, older: null, filling: false, memo: null }));
      if (over) this.emit("change");
      if (!entry.following && this.#link.status === "connected" && Date.now() >= entry.again) void this.#follow(id, name, entry);
    }
  }

  /** Always from the start, because only a full picture tells the gate again where the thread sits. */
  async #follow(teamId: string, name: string, entry: Followed) {
    entry.following = true;
    let error: unknown;
    try {
      await this.#link.gate.followAgent(teamId, name, (item) => {
        if (item.event?.type === "thread.deleted") throw new NotAllowed("This thread was deleted.");
        const had = item.kind === "snapshot" ? entry.state.projection?.visibleTurnItems[0]?.item.id : undefined;
        entry.state = client.applyThreadStreamItem(entry.state, item);
        if (item.kind === "snapshot") Object.assign(entry, { tries: 0, lost: false, was: true });
        if (had !== undefined) this.#refill(teamId, name, entry, had);
        this.emit("change");
      });
    } catch (problem) {
      error = problem;
    }
    if (error instanceof NotAllowed) Object.assign(entry, { state: client.initialThreadStreamState, filling: false, memo: null });
    // While the connection is away, nobody knows more than before.
    if (error instanceof NotAllowed || this.#link.status === "connected") entry.lost = error instanceof NotAllowed || entry.tries > 0;
    Object.assign(entry, { following: false, again: Date.now() + this.#wait(entry.tries), tries: entry.tries + 1 });
    this.emit("change");
  }

  /** After a break T3 sends only the latest part again. */
  #refill(teamId: string, name: string, entry: Followed, first: string) {
    const has = () => entry.state.projection.visibleTurnItems.some(({ item }: any) => item.id === first);
    if (entry.state.historyCursor === null || has() || !entry.memo) return;
    entry.filling = true;
    void this.#load(teamId, name, entry, has).catch(() => {}).finally(() => {
      entry.filling = false;
      this.emit("change");
    });
  }
}
const keyOf = (teamId: string, name: string) => `${teamId} ${name}`;
