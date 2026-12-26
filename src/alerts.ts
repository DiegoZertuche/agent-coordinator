// Decides what's worth an alert, and sends it once to each device that has alerts on. Each reason has a key that's used once.
import type { Link } from "./link.ts";
import { topicOf, type Push } from "./push.ts";
import { titleOf } from "./render.ts";
import type { Project, Store } from "./store.ts";
import type { View } from "./view.ts";

const SECOND = 1000, HOUR = 3600 * SECOND, DAY = 24 * HOUR;
/** Time to answer it, or to be there anyway. */
const WAIT = 5 * SECOND;
/** A page says this often that someone looks at it, and a little more. */
const HERE = 45 * SECOND;
/** A push service that doesn't answer is asked again after these. */
const AGAIN = [5 * SECOND, 30 * SECOND, 120 * SECOND];
/** A question that's still open is worth more tries, at this pace and for so long. The Mac may be without network. */
const PACE = 10 * 60 * SECOND, TRIED = 12 * HOUR;
/** An answer that's older when the app gets to know it isn't news any more. */
const OLD = HOUR, KEPT = 30 * DAY;
/** The row that says from when on a project has alerts. */
const START = "start";
/** Where a phone shows the cards of its project. */
const IN_PROJECT = new Set(["chat", "list", "task", "thread"]);

type Kind = "card" | "failed" | "reply";
type Row = { id: number; projectId: string; key: string; kind: Kind; body: string; at: number; state: "waiting" | "sent" | "seen" | "over" };
type Reason = {
  kind: Kind; body: string;
  /** What a tap opens in the project. */
  open: string;
  /** Since when it's there, and in which thread T3 shows it. Null is the coordinator's own. */
  since: number; thread: number | null;
  /** Not worth one of its own, because a question came with it. */
  quiet?: true;
};
/** What a page shows. `project` is the one that's open. */
export type Here = { page: string; view: string; project: string | null; active: boolean };
type Options = { store: Store; link: Link; view: View; push: Push; now?: () => number; wait?: number; every?: number };

export class Alerts {
  #o: Required<Options>;
  #pages = new Map<string, { deviceId: string; view: string; project: string | null; until: number }>();
  #sending = new Map<string, Promise<void>>();
  #timer: NodeJS.Timeout | undefined;
  #soon: NodeJS.Timeout | undefined;

  constructor(options: Options) {
    const { now = Date.now, wait = WAIT, every = SECOND } = options;
    this.#o = { ...options, now, wait, every };
  }

  start() {
    this.#timer = setInterval(() => void this.look(), this.#o.every).unref();
    this.#o.link.on("change", this.#changed);
    this.#o.store.board.on("change", this.#changed);
  }
  async stop() {
    clearInterval(this.#timer);
    clearTimeout(this.#soon);
    this.#o.link.off("change", this.#changed);
    this.#o.store.board.off("change", this.#changed);
    await Promise.allSettled(this.#sending.values());
  }
  #changed = () => { this.#soon ??= setTimeout(() => { this.#soon = undefined; void this.look(); }, 100); };

  /** What a page shows right now. Each window reports for itself. */
  here(deviceId: string, { page, view, project, active }: Here) {
    const now = this.#o.now(), key = `${deviceId} ${page}`;
    for (const [other, { until }] of this.#pages) if (until <= now) this.#pages.delete(other);
    if (active) this.#pages.set(key, { deviceId, view, project, until: now + HERE });
    else this.#pages.delete(key);
    this.#changed();
  }
  /**
   * This app itself is about to tell T3 that a chat is open, which doesn't say that someone looks at it. T3 may still
   * show an earlier one of these, also after a restart, so the last ones are kept.
   */
  visited(projectId: string, at: string) {
    this.#write(() => {
      this.#run("INSERT OR IGNORE INTO visits VALUES (?, ?)", projectId, Date.parse(at));
      this.#run("DELETE FROM visits WHERE projectId = ? AND at NOT IN (SELECT at FROM visits WHERE projectId = ? ORDER BY at DESC LIMIT 100)", projectId, projectId);
    });
  }
  #isOwn(projectId: string, at: number): boolean {
    return this.#all("SELECT 1 FROM visits WHERE projectId = ? AND at = ?", projectId, at).length > 0;
  }

  /** Which of this device's alerts nobody has dealt with yet, as the browser calls them. Also one that's still on its way, which may be shown before the service has answered. */
  open(deviceId: string): string[] {
    const rows: Row[] = this.#all("SELECT alerts.* FROM alerts JOIN deliveries ON alertId = alerts.id WHERE deviceId = ? AND alerts.state = 'sent' ORDER BY alerts.id", deviceId);
    // A question that steps aside doesn't need the user right now.
    return rows.filter(({ projectId, key }) => ![...this.#o.view.aside(projectId)].some((one) => key === `q${one}`)).map((row) => topicOf(topic(row)));
  }

  /** Looks at what has changed, and sends what is due. Done once that is sent, or couldn't be. If the database is locked, the next look does it. */
  look(): Promise<void> {
    return this.#look().catch(() => {});
  }
  async #look() {
    const { store, link, push, now } = this.#o, devices = store.devices.list(now()).filter(({ id }) => push.has(id)).map(({ id }) => id);
    if (devices.length === 0) this.#off();
    // What T3 can't confirm right now stays as it is.
    else for (const project of store.projects()) if (link.ready(project.id, null)) this.#decide(project, devices);
    this.#deliver();
    await Promise.all(this.#sending.values());
  }

  /** Nobody has alerts on. What comes up until someone does is old then. */
  #off() {
    if (this.#all("SELECT 1 FROM alerts WHERE key = ? OR state IN ('waiting', 'sent') LIMIT 1", START).length === 0) return;
    this.#write(() => {
      this.#run("DELETE FROM alerts WHERE key = ?", START);
      this.#run("UPDATE alerts SET state = 'over' WHERE state IN ('waiting', 'sent')");
    });
  }

  #decide(project: Project, devices: string[]) {
    const { now, wait } = this.#o, { id } = project, at = now(), reasons = this.#reasons(project);
    const rows = new Map(this.#all("SELECT * FROM alerts WHERE projectId = ?", id).map((row: Row) => [row.key, row])), start = rows.get(START)?.at;
    const add = (key: string, kind: Kind, body: string, state: Row["state"]) => this.#run("INSERT INTO alerts (projectId, key, kind, body, at, state) VALUES (?, ?, ?, ?, ?, ?)", id, key, kind, body, at, state);
    const work: (() => void)[] = [], aside = this.#o.view.aside(id);
    if (start === undefined) work.push(() => add(START, "reply", "", "over"));
    for (const [key, { kind, body, since, quiet }] of reasons) {
      if (rows.has(key) || (kind !== "card" && (at - since > OLD || since <= (start ?? at)))) continue;
      work.push(() => add(key, kind, body, start === undefined || quiet ? "over" : "waiting"));
    }
    for (const row of rows.values()) {
      const reason = reasons.get(row.key), move = (state: Row["state"]) => work.push(() => this.#run("UPDATE alerts SET state = ? WHERE id = ?", state, row.id));
      const isOld = at - row.at > KEPT && row.kind !== "card" && row.key !== START;
      if (!isOld && (row.state === "waiting" || row.state === "sent")) {
        // A question that only steps aside for now still alerts once it's back, where its alert hasn't got to yet.
        if (!reason) { if (this.#isGone(id, row.key) && !([...aside].some((one) => row.key === `q${one}`) && this.#isDue(row))) move("over"); }
        else if (this.#isSeen(id, row, reason)) move("seen");
        else if (row.state === "waiting" && row.kind !== "card" && at - reason.since > OLD) move("over");
        else if (row.state === "waiting" && at - row.at >= wait) {
          move("sent");
          work.push(() => { for (const device of devices) this.#run("INSERT OR IGNORE INTO deliveries (alertId, deviceId, state, nextAt) VALUES (?, ?, 'waiting', ?)", row.id, device, at); });
        }
      } else if ((!reason || row.kind !== "card") && row.key !== START && at - row.at > KEPT) work.push(() => { this.#run("DELETE FROM deliveries WHERE alertId = ?", row.id); this.#run("DELETE FROM alerts WHERE id = ?", row.id); });
    }
    if (work.length > 0) this.#write(() => { for (const one of work) one(); });
  }

  /** Everything in a project that the user should hear about, by key. */
  #reasons(project: Project): Map<string, Reason> {
    const { store: { board, pages }, link, view } = this.#o, { id } = project, all = new Map<string, Reason>();
    const { cards, items } = view.of(project), shown = new Set(cards.map((card) => card.id)), card = (key: string, reason: Omit<Reason, "kind">) => all.set(key, { kind: "card", ...reason });
    /** When the coordinator asked the open ones. */
    const asks: number[] = [], aside = view.aside(id);
    for (const one of board.questions(id)) if (aside.has(one.id)) asks.push(one.askedAt);
      else if (shown.has(`q${one.id}`)) asks.push(one.askedAt), card(`q${one.id}`, { body: one.text, open: `q${one.id}`, since: one.askedAt, thread: null });
    for (const one of pages.suggestions(id)) {
      const open = cards.find((entry) => entry.id.startsWith(`s${one.id}-`))?.id;
      if (open) asks.push(one.askedAt), card(`s${one.id}`, { body: one.question, open, since: one.askedAt, thread: null });
    }
    for (const one of pages.outside(id)) card(`o${one.id}`, { body: `${titleOf(one.page, project.name)} was changed outside the app.`, open: `o${one.id}`, since: one.seenAt, thread: null });
    // A request keeps its ID in T3, while its card can become another one when more of it is known.
    for (const thread of [null, ...board.links(id).map((entry) => entry.id)]) {
      const asked = link.requests(id, thread), since = this.#o.now(), key = (request: string) => `r${thread ?? ""}:${request}`;
      for (const one of asked.cards) if (shown.has(one.id)) card(key(one.requestId), { body: one.question, open: one.id, since, thread });
      if (asked.line !== null) card(key(asked.lineId!), { body: asked.line, open: `line-${thread === null ? "own" : `h${thread}`}`, since, thread });
    }
    for (const { key, reply, startedAt, endedAt, read } of link.ended(id)) {
      if (reply === null) all.set(key, { kind: "failed", body: "This turn ended with an error.", open: "", since: endedAt, thread: null });
      // As it stands on the page, which leaves out the lines of open questions.
      const text = items.find((item) => item.of.id === reply)?.of.text;
      // A question from the same turn stands for it, unless it's about what the user wrote after that one.
      const isAsked = asks.some((at) => at >= startedAt && at <= endedAt && !read.some((one) => one.at > at && !board.isAnswer(id, one.id)));
      if (text) all.set(key, { kind: "reply", body: plain(text), open: "", since: endedAt, thread: null, ...(isAsked ? { quiet: true } : {}) });
    }
    return all;
  }

  /** Whether an alert still has to get to someone. */
  #isDue({ id, state }: Row): boolean {
    return state === "waiting" || this.#all("SELECT 1 FROM deliveries WHERE alertId = ? AND state = 'waiting'", id).length > 0;
  }
  /** Whether a reason that isn't there any more has ended, or T3 just can't say. */
  #isGone(projectId: string, key: string): boolean {
    const thread = /^r(\d+):/.exec(key)?.[1];
    if (thread === undefined) return true;
    const { link } = this.#o, linkId = Number(thread);
    return !link.belongs(projectId, linkId) || link.ready(projectId, linkId) || link.worker(projectId, linkId)?.state === "done";
  }

  #isSeen(projectId: string, row: Row, { kind, since, thread }: Reason): boolean {
    const { store, link, now } = this.#o, doors = new Map(store.devices.list(now()).map(({ id, door }) => [id, door]));
    for (const { deviceId, view, project, until } of this.#pages.values()) {
      if (until <= now() || !doors.has(deviceId)) continue;
      if (kind === "card" ? doors.get(deviceId) === "mac" || view === "home" || (project === projectId && IN_PROJECT.has(view)) : project === projectId && view === "chat") return true;
    }
    const seenAt = link.seenAt(projectId, thread), after = kind === "card" && thread !== null ? row.at : Math.min(row.at, since);
    if (seenAt >= after && !(thread === null && this.#isOwn(projectId, seenAt))) return true;
    return kind !== "card" && link.chat(projectId).items.some((item) => item.who === "me" && Date.parse(item.at) > since);
  }

  #deliver() {
    const { store, link, push, now } = this.#o, at = now();
    const due: (Row & { alertId: number; deviceId: string; tries: number })[] = this.#all(
      "SELECT alerts.*, alertId, deviceId, tries FROM deliveries JOIN alerts ON alerts.id = alertId WHERE deliveries.state = 'waiting' AND (nextAt <= ? OR alerts.state <> 'sent') ORDER BY alertId", at);
    for (const row of due) {
      const key = `${row.alertId} ${row.deviceId}`, project = store.projects().find(({ id }) => id === row.projectId);
      const end = (state: "sent" | "failed") => this.#write(() => this.#run("UPDATE deliveries SET state = ? WHERE alertId = ? AND deviceId = ?", state, row.alertId, row.deviceId));
      if (this.#sending.has(key)) continue;
      if (!project || row.state !== "sent") { end("failed"); continue; }
      const reason = link.ready(project.id, null) ? this.#reasons(project).get(row.key) : undefined;
      if (!reason) continue;
      if (reason.kind !== "card" && at - reason.since > OLD) { end("failed"); continue; }
      this.#sending.set(key, push.send(row.deviceId, { topic: topic(row), title: project.name, body: row.body, open: `#open=${encodeURIComponent(project.id)}.${encodeURIComponent(reason.open)}` }).then((how) => {
        const wait = AGAIN[row.tries] ?? (row.kind === "card" && now() - row.at < TRIED ? PACE : null);
        if (how !== "later" || wait === null) end(how === "sent" ? "sent" : "failed");
        else this.#write(() => this.#run("UPDATE deliveries SET tries = tries + 1, nextAt = ? WHERE alertId = ? AND deviceId = ?", now() + wait, row.alertId, row.deviceId));
      }).finally(() => this.#sending.delete(key)));
    }
  }

  #all = (sql: string, ...values: any[]): any[] => this.#o.store.pages.all(sql, ...values);
  #run = (sql: string, ...values: any[]) => this.#o.store.pages.run(sql, ...values);
  #write = (act: () => void) => this.#o.store.pages.write(act);
}

const topic = ({ projectId, key }: Pick<Row, "projectId" | "key">) => `${projectId} ${key}`;

/** The beginning of a text as a lock screen can show it: one line, without the marks of Markdown. */
export function plain(text: string, most = 120): string {
  const line = text.replace(/^\s*(```|~~~).*$/gm, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "").replace(/(\*\*|__|`)/g, "").replace(/\s+/g, " ").trim();
  const letters = [...new Intl.Segmenter("en").segment(line)].map(({ segment }) => segment);
  return letters.length <= most ? line : `${letters.slice(0, most - 1).join("").trimEnd()}…`;
}
