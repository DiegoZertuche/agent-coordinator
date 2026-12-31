// Decides what's worth an alert, and sends it once to each device that has alerts on. Each reason has a key that's used once.
import { HOLD } from "./answers.ts";
import type { DeviceRow } from "./devices.ts";
import type { Link } from "./link.ts";
import { topicOf, type Push } from "./push.ts";
import { titleOf } from "./render.ts";
import type { Project, Store } from "./store.ts";
import type { TeamAlerts } from "./team-alerts.ts";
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
export type Row = { id: number; projectId: string; key: string; kind: Kind; body: string; at: number; state: "waiting" | "sent" | "seen" | "over" };
export type Reason = {
  kind: Kind; body: string;
  /** What a tap opens in the project. */
  open: string;
  /** Since when it's there, and in which thread T3 shows it. Null is the coordinator's own. */
  since: number; thread: number | null;
  /** When it really came up, if that's known. It may be news, although nothing could be told about its subject until just now. */
  asked?: number;
  /** At this time the user's answer came to nothing, or the coordinator brought it back, or another one took its place before anyone could read it. So it's news once more. */
  back?: number;
  /** A question that isn't in the chat. Only the page knows whether it can be read somewhere else. */
  away?: boolean;
  /** Not worth one of its own, because a question came with it. */
  quiet?: true;
  /** For what agent-team can say too. It has said it on the Mac, or may do so at any moment, or nobody has yet, so it's news also when this app has only just begun to look. */
  onMac?: true; later?: true; news?: true;
};
/** Whoever may need the user: a project's coordinator, a team, or what all teams share. */
export type Subject = {
  id: string; name: string;
  /** Whose page a tap opens, if it's not its own. */
  opens?: string;
  /** Whether it can be told right now what it needs. If not, all stays as it is. */
  ready: boolean;
  reasons: () => Map<string, Reason>;
  /** Those that only step aside for now. */
  aside?: () => Set<string>;
  /** Whether the same one is news again after it was over. */
  again?: (key: string) => boolean;
  /** Whether a reason that isn't there any more has ended, or nobody can say. */
  isGone: (key: string) => boolean;
  /** Whether a page shows it, and whether the user has seen it somewhere else. */
  shows: (kind: Kind, page: { view: string; project: string | null; open: string | null }, reason: Reason) => boolean;
  isSeen: (row: Row, reason: Reason) => boolean;
};
/** What a page shows. `project` is the one that's open. `asks` are the questions that aren't in their chat but can be read there right now, as "<project> <question>". `open` is the thread that's open, such as "h7". */
export type Here = { page: string; view: string; project: string | null; active: boolean; asks?: string[]; open?: string | null };
type Options = { store: Store; link: Link; view: View; push: Push; teams?: TeamAlerts; now?: () => number; wait?: number; every?: number };

export class Alerts {
  #o: Required<Omit<Options, "teams">> & Pick<Options, "teams">;
  #leave: (() => void) | null = null;
  #pages = new Map<string, { deviceId: string; view: string; project: string | null; asks: string[]; open: string | null; until: number }>();
  /** Whom nothing was known about yet since alerts are on, and from when. What comes up from then on is news. */
  #unread = new Map<string, number>();
  /** What couldn't be made sense of at the last look. Everything else goes on. */
  #broken = new Set<string>();
  #sending = new Map<string, Promise<void>>();
  #timer: NodeJS.Timeout | undefined;
  #soon: NodeJS.Timeout | undefined;
  /** From then on nothing starts any more, also if a page goes only after that. */
  #stopped = false;

  constructor(options: Options) {
    const { now = Date.now, wait = WAIT, every = SECOND } = options;
    this.#o = { ...options, now, wait, every };
  }

  start() {
    this.#timer = setInterval(() => void this.look(), this.#o.every).unref();
    this.#o.link.on("change", this.#changed);
    this.#o.store.board.on("change", this.#changed);
    this.#o.teams?.on(this.#changed);
  }
  async stop() {
    this.#stopped = true;
    clearInterval(this.#timer);
    clearTimeout(this.#soon);
    this.#o.link.off("change", this.#changed);
    this.#o.store.board.off("change", this.#changed);
    this.#o.teams?.off(this.#changed);
    this.#leave?.();
    this.#leave = null;
    await Promise.allSettled(this.#sending.values());
    await this.#o.teams?.idle();
  }
  #changed = () => { this.#soon ??= setTimeout(() => { this.#soon = undefined; void this.look(); }, 100); };

  /** What a page shows right now. Each window reports for itself. */
  here(deviceId: string, { page, view, project, active, asks = [], open = null }: Here) {
    const now = this.#o.now(), key = `${deviceId} ${page}`;
    for (const [other, { until }] of this.#pages) if (until <= now) this.#pages.delete(other);
    if (active) this.#pages.set(key, { deviceId, view, project, asks, open, until: now + HERE });
    else this.#pages.delete(key);
    this.#changed();
  }
  /** A device has no page open any more. One that crashed or was closed can't say that itself, and what it showed would count as seen. */
  gone(deviceId: string) {
    for (const [key, page] of this.#pages) if (page.deviceId === deviceId) this.#pages.delete(key);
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
    // A question that steps aside doesn't need the user right now, and neither does anything that's archived.
    const aside = new Map(this.#subjects().map((one) => [one.id, this.#sound(one, () => one.aside?.())]));
    const away = this.#away();
    return rows.filter(({ projectId, key }) => !away.has(projectId) && !aside.get(projectId)?.has(key)).map((row) => topicOf(topic(row)));
  }

  /** Looks at what has changed, and sends what is due. Done once that is sent, or couldn't be. If the database is locked, the next look does it. */
  look(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    return this.#look().catch(() => {});
  }
  async #look() {
    const { store, push, teams, now } = this.#o, devices = store.devices.list(now()).filter(({ id }) => push.has(id));
    // Without a page teams are only read while someone could get an alert.
    if (devices.length > 0) this.#leave ??= teams?.watch() ?? null;
    else this.#leave = this.#leave?.() ?? null;
    this.#broken.clear();
    if (devices.length === 0) this.#unread.clear(), this.#off();
    else {
      const subjects = this.#subjects();
      this.#drop(subjects);
      for (const id of this.#unread.keys()) if (!subjects.some((one) => one.id === id)) this.#unread.delete(id);
      // What can't be confirmed right now stays as it is.
      for (const one of subjects) if (!one.ready || !this.#sound(one, () => { this.#decide(one, devices); return true; })) { if (!this.#unread.has(one.id)) this.#unread.set(one.id, now()); }
    }
    this.#deliver();
    const tell = () => teams?.tell(this.#known, this.#broken);
    await tell();
    await Promise.all(this.#sending.values());
    await tell();
  }

  /** Nothing if this one's data makes no sense. A locked database is about all of them. */
  #sound<T>({ id }: Subject, ask: () => T): T | undefined {
    try { return ask(); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_SQLITE_ERROR") throw error;
      this.#broken.add(id);
    }
  }

  /** Nothing of what the user archived. */
  #subjects(): Subject[] {
    const { store, teams } = this.#o, away = store.archived();
    return [...store.projects().filter(({ id }) => !away.has(id)).map((project) => this.#project(project)), ...(teams?.subjects() ?? [])];
  }

  /** Nobody has alerts on. What comes up until someone does is old then, unless nobody at all has said it. */
  #off() {
    if (this.#all("SELECT 1 FROM alerts WHERE key = ? OR state IN ('waiting', 'sent') LIMIT 1", START).length === 0) return;
    this.#write(() => {
      this.#run("DELETE FROM alerts WHERE key = ? OR state = 'waiting' OR (state = 'sent' AND id NOT IN (SELECT alertId FROM deliveries WHERE state = 'sent'))", START);
      this.#run("DELETE FROM deliveries WHERE alertId NOT IN (SELECT id FROM alerts)");
      this.#run("UPDATE alerts SET state = 'over' WHERE state = 'sent'");
    });
  }

  /** Whom the user archived, which they may undo in a moment. Its alerts stay as they are, and nothing of them goes out or shows. */
  #away(): Set<string> {
    const { store, teams } = this.#o;
    return new Set([...store.archived(), ...(teams?.away() ?? [])]);
  }
  /** What was sent about one that isn't on the list any more is taken away. */
  #drop(subjects: Subject[]) {
    const away = this.#away(), left = this.#all("SELECT DISTINCT projectId FROM alerts WHERE state IN ('waiting', 'sent')").filter(({ projectId }) => !away.has(projectId) && !subjects.some(({ id }) => id === projectId));
    if (left.length > 0) this.#write(() => { for (const { projectId } of left) this.#run("UPDATE alerts SET state = 'over' WHERE projectId = ? AND state IN ('waiting', 'sent')", projectId); });
  }

  /** What the user has seen, or some device got. One that's over without that is known to nobody: it was too old, or stepped aside for an answer that may still come to nothing. */
  #known = (id: string): Set<string> => new Set(this.#all("SELECT key FROM alerts WHERE projectId = ? AND (state = 'seen' OR id IN (SELECT alertId FROM deliveries WHERE state = 'sent'))", id).map(({ key }) => key));

  #decide(subject: Subject, devices: DeviceRow[]) {
    const { now, wait } = this.#o, { id } = subject, at = now(), reasons = subject.reasons();
    const rows = new Map(this.#all("SELECT * FROM alerts WHERE projectId = ?", id).map((row: Row) => [row.key, row])), start = rows.get(START)?.at, from = this.#unread.get(id) ?? at;
    const add = (key: string, kind: Kind, body: string, state: Row["state"], when = at) => this.#run("INSERT INTO alerts (projectId, key, kind, body, at, state) VALUES (?, ?, ?, ?, ?, ?)", id, key, kind, body, when, state);
    const forget = (row: Row) => { this.#run("DELETE FROM deliveries WHERE alertId = ?", row.id); this.#run("DELETE FROM alerts WHERE id = ?", row.id); };
    /** It's news once more since its alert. Not one from a clock that has been set back since. */
    const isBack = (row: Row | undefined, { back }: Reason) => row !== undefined && back !== undefined && row.at < back && back <= at;
    const work: (() => void)[] = [], aside = subject.aside?.() ?? new Set<string>();
    if (start === undefined) work.push(() => add(START, "reply", "", "over", from));
    for (const [key, reason] of reasons) {
      const { kind, body, since, asked, quiet, news } = reason, before = rows.get(key);
      if (before && isBack(before, reason)) {
        // It came back before its alerts began anew, as with anything else from then.
        if (start === undefined && !news && reason.back! <= from) { work.push(() => this.#run("UPDATE alerts SET at = ? WHERE id = ?", at, before.id)); continue; }
        // One that's still on its way comes after that anyway.
        if (before.state === "waiting" || (before.state === "sent" && this.#isDue(before))) work.push(() => this.#run("UPDATE alerts SET at = ? WHERE id = ?", at, before.id));
        else work.push(() => { forget(before); add(key, kind, body, "waiting"); });
        continue;
      }
      const isNew = start !== undefined || news || (asked ?? (kind === "card" ? 0 : since)) > from;
      if (rows.has(key) || (kind !== "card" && (isPast(reason, at) || (since <= (start ?? from) && !news)))) continue;
      work.push(() => add(key, kind, body, !isNew || quiet ? "over" : "waiting"));
    }
    for (const row of rows.values()) {
      const reason = reasons.get(row.key);
      if (reason && isBack(row, reason)) continue;
      const move = (state: Row["state"]) => work.push(() => this.#run("UPDATE alerts SET state = ? WHERE id = ?", state, row.id));
      const isOld = at - row.at > KEPT && row.kind !== "card" && row.key !== START;
      if (!reason && subject.again?.(row.key)) work.push(() => forget(row));
      else if (!isOld && (row.state === "waiting" || row.state === "sent")) {
        // A question that only steps aside for now still alerts once it's back, where its alert hasn't got to yet.
        if (!reason) { if (subject.isGone(row.key) && !(aside.has(row.key) && this.#isDue(row))) move("over"); }
        else if (this.#isSeen(subject, row, reason)) move("seen");
        else if (row.state === "waiting" && isPast(reason, at)) move("over");
        else if (row.state === "waiting" && Math.abs(at - row.at) >= wait && !reason.later) {
          move("sent");
          work.push(() => { for (const { id: device, door } of devices) if (!reason.onMac || door !== "mac") this.#run("INSERT OR IGNORE INTO deliveries (alertId, deviceId, state, nextAt) VALUES (?, ?, 'waiting', ?)", row.id, device, at); });
        }
      } else if ((!reason || row.kind !== "card") && row.key !== START && at - row.at > KEPT) work.push(() => forget(row));
    }
    if (work.length > 0) this.#write(() => { for (const one of work) one(); });
    this.#unread.delete(id);
  }

  /** A project with just a coordinator. */
  #project(project: Project): Subject {
    const { link, view, store: { board } } = this.#o, { id, name } = project;
    return {
      id, name, ready: link.ready(id, null), reasons: () => this.#reasons(project), aside: () => new Set([...view.aside(id)].map((one) => `q${one}`)), isGone: (key) => this.#isGone(id, key),
      shows: (kind, page, { thread, open }) => page.project === id && (kind === "card" ? IN_PROJECT.has(page.view) : thread === null ? page.view === "chat" : page.view === "thread" && page.open === open),
      isSeen: (row, { kind, since, thread }) => {
        const seenAt = link.seenAt(id, thread), after = kind === "card" && thread !== null ? row.at : Math.min(row.at, since);
        if (seenAt >= after && !(thread === null && this.#isOwn(id, seenAt))) return true;
        if (kind !== "card" && thread !== null) return link.wroteTo(id, thread, (message) => board.wroteWhen(`${id}:h${thread}`, message)) > since;
        // Both can only be earlier than what T3 says. An answer goes out some seconds after the tap.
        const wrote = (message: { id: string; at: number }) => Math.min(board.sentWhen(id, message), (board.dueAt(id, message.id) ?? Infinity) - HOLD);
        return kind !== "card" && link.chat(id).items.some((item) => { const at = Date.parse(item.at); return item.who === "me" && at > since && wrote({ id: item.id, at }) > since; });
      },
    };
  }

  /** Everything in a project that the user should hear about, by key. */
  #reasons(project: Project): Map<string, Reason> {
    const { store: { board, pages }, link, view } = this.#o, { id } = project, all = new Map<string, Reason>();
    const { cards, items } = view.of(project), shown = new Set(cards.map((card) => card.id)), away = new Set(cards.filter((card) => card.away).map((card) => card.id)), questions = board.questions(id), card = (key: string, reason: Omit<Reason, "kind">) => all.set(key, { kind: "card", ...reason });
    /** When the coordinator asked the open ones, or brought them back. */
    const asks: number[] = [], aside = view.aside(id), lost = new Map(board.answers(id).flatMap(({ target, state, endedAt }) => (state === "refused" || state === "dropped" ? [[target, endedAt!]] : [])));
    const told = new Set(this.#all("SELECT key FROM alerts WHERE projectId = ? AND id IN (SELECT alertId FROM deliveries)", id).map((row) => row.key));
    for (const one of questions) {
      const key = `q${one.id}`, again = board.backAt(one.id) ?? 0, back = Math.max(lost.get(key) ?? 0, again), since = Math.max(one.askedAt, back);
      if (!aside.has(one.id) && !shown.has(key)) continue;
      asks.push(one.askedAt, again);
      if (aside.has(one.id)) continue;
      // One that was asked or brought back so soon after it that nobody could read this one. If its alert went out, they know of it.
      const next = away.has(key) && !told.has(key) ? questions.filter((other) => other.id !== one.id).map((other) => Math.max(other.askedAt, board.backAt(other.id) ?? 0)).find((at) => at >= since && at - since < this.#o.wait) ?? 0 : 0;
      card(key, { body: one.text, open: key, since, asked: Math.max(one.askedAt, again), thread: null, back: Math.max(back, next) || undefined, away: away.has(key) });
    }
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
    // What a thread answers to the user's own words there. All else that it does is for its coordinator to tell.
    for (const { id: thread } of board.links(id)) {
      for (const { key, reply, endedAt, text } of link.answered(id, thread)) {
        const kind = reply === null ? "failed" : "reply", title = link.worker(id, thread)?.title;
        if (title !== undefined) all.set(`w${thread}:${key}`, { kind, body: plain(`${title}: ${reply === null ? "This turn ended with an error." : plain(text)}`), open: `h${thread}`, since: endedAt, thread });
      }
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
    const thread = /^[rw](\d+):/.exec(key)?.[1];
    if (thread === undefined) return true;
    const { link } = this.#o, linkId = Number(thread);
    return !link.belongs(projectId, linkId) || link.ready(projectId, linkId) || link.worker(projectId, linkId)?.state === "done";
  }

  #isSeen(subject: Subject, row: Row, reason: Reason): boolean {
    const { store, now } = this.#o, { kind } = reason, doors = new Map(store.devices.list(now()).map(({ id, door }) => [id, door]));
    for (const { deviceId, view, project, asks, open, until } of this.#pages.values()) {
      if (until <= now() || !doors.has(deviceId)) continue;
      if (reason.away) { if (asks.includes(`${subject.id} ${row.key}`)) return true; continue; }
      if ((kind === "card" && (doors.get(deviceId) === "mac" || view === "home")) || subject.shows(kind, { view, project, open }, reason)) return true;
    }
    return subject.isSeen(row, reason);
  }

  #deliver() {
    const { store, push, now } = this.#o, at = now(), subjects = this.#subjects(), away = this.#away(), macs = new Set(store.devices.list(at).filter(({ door }) => door === "mac").map(({ id }) => id));
    const due: (Row & { alertId: number; deviceId: string; tries: number })[] = this.#all(
      "SELECT alerts.*, alertId, deviceId, tries FROM deliveries JOIN alerts ON alerts.id = alertId WHERE deliveries.state = 'waiting' AND (nextAt <= ? OR nextAt > ? OR alerts.state <> 'sent') ORDER BY alertId", at, at + PACE);
    for (const row of due) {
      const key = `${row.alertId} ${row.deviceId}`, subject = subjects.find(({ id }) => id === row.projectId);
      const end = (state: "sent" | "failed") => this.#write(() => this.#run("UPDATE deliveries SET state = ? WHERE alertId = ? AND deviceId = ?", state, row.alertId, row.deviceId));
      if (this.#sending.has(key) || away.has(row.projectId)) continue;
      if (!subject || row.state !== "sent") { end("failed"); continue; }
      const reason = subject.ready ? this.#sound(subject, () => subject.reasons().get(row.key)) : undefined;
      if (!reason) continue;
      // Agent-team has said it there meanwhile, or is about to.
      if (macs.has(row.deviceId) && reason.onMac) { end("failed"); continue; }
      if (macs.has(row.deviceId) && reason.later) continue;
      if (isPast(reason, at)) { end("failed"); continue; }
      this.#sending.set(key, push.send(row.deviceId, { topic: topic(row), title: subject.name, body: row.body, open: `#open=${encodeURIComponent(subject.opens ?? subject.id)}.${encodeURIComponent(reason.open)}` }).then((how) => {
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

/** Whether it isn't worth an alert any more. What nobody has said yet still is, such as a goal that was met right before the Mac fell asleep. */
const isPast = ({ kind, since, news }: Reason, at: number) => kind !== "card" && at - since > (news ? KEPT : OLD);
const topic = ({ projectId, key }: Pick<Row, "projectId" | "key">) => `${projectId} ${key}`;

/** The beginning of a text as a lock screen can show it: one line, without the marks of Markdown. */
export function plain(text: string, most = 120): string {
  const line = text.replace(/^\s*(```|~~~).*$/gm, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "").replace(/(\*\*|__|`)/g, "").replace(/\s+/g, " ").trim();
  const letters = [...new Intl.Segmenter("en").segment(line)].map(({ segment }) => segment);
  return letters.length <= most ? line : `${letters.slice(0, most - 1).join("").trimEnd()}…`;
}
