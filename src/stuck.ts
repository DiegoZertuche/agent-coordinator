// Tells a coordinator about threads it would otherwise not hear of: one that failed, waits, went silent, or ended without a report.
import type { Link } from "./link.ts";
import type { Note, Source } from "./notes.ts";
import type { Store } from "./store.ts";

const SECOND = 1000, MINUTE = 60 * SECOND;
/** Time for T3 or the thread to tell it, and for the user to answer. */
const WAIT = 2 * MINUTE;
const SILENT = 30 * MINUTE;
/** Between two looks further apart than this the Mac was asleep, or T3 wasn't there. */
const GAP = MINUTE;
/** What had ended this long before a thread was looked at for the first time isn't news. */
const OLD = 10 * MINUTE;
/** The row that says that a thread has been looked at before. */
const START = "start";

export class Stuck implements Source {
  readonly kind = "stuck";
  #store: Store;
  #link: Link;
  #now: () => number;
  /** Since when each reason is there, and how long each thread has been still. Counted anew after a restart. */
  #since = new Map<string, number>();
  #still = new Map<string, { mark: string; for: number; at: number }>();
  #reachAgain = new Map<string, number>();

  constructor({ store, link, now = Date.now }: { store: Store; link: Link; now?: () => number }) {
    this.#store = store;
    this.#link = link;
    this.#now = now;
  }

  next(projectId: string): Note | "soon" | null {
    const now = this.#now(), told = this.#told(projectId), lines: string[] = [], keys: [number, string][] = [], open = new Set<string>();
    for (const linkId of this.#store.board.active(projectId).toSorted((a, b) => a - b)) {
      if (!this.#link.ready(projectId, linkId)) continue;
      const found = this.#reason(projectId, linkId, told.get(linkId));
      if (found === null || told.get(linkId)?.has(found.key)) continue;
      const at = `${projectId} ${linkId} ${found.key}`;
      open.add(at);
      if (!this.#since.has(at)) this.#since.set(at, now);
      if (now - this.#since.get(at)! < found.after) continue;
      const heard = found.ended ? this.#link.heardOf(projectId, linkId) : false;
      if (heard) this.#tell(projectId, [[linkId, found.key]]);
      else if (heard === null) this.#reach(projectId, linkId);
      else {
        const { threadId } = this.#store.board.links(projectId).find((entry) => entry.id === linkId)!;
        lines.push(`- “${this.#link.worker(projectId, linkId)!.title}” (${threadId}) ${found.says}`);
        keys.push([linkId, found.key]);
      }
    }
    for (const at of this.#since.keys()) if (at.startsWith(`${projectId} `) && !open.has(at)) this.#since.delete(at);
    if (lines.length === 0) return open.size > 0 ? "soon" : null;
    return { text: `Some of your threads need a look:\n${lines.join("\n")}\n\nLook into it and update the list with \`coord\`. If nothing needs the user, end this turn with exactly \`Nothing for you.\``, about: { keys: JSON.stringify(keys) } };
  }
  arrived(projectId: string, { keys }: Note["about"]) {
    this.#tell(projectId, JSON.parse(keys));
  }

  /** What's worth telling about a thread right now, and how long it has to stay so. */
  #reason(projectId: string, linkId: number, told: Set<string> | undefined): { key: string; says: string; after: number; ended?: true } | null {
    const now = this.#now(), latest = this.#link.latest(projectId, linkId), asked = this.#link.requests(projectId, linkId), id = `${projectId} ${linkId}`;
    const ended = latest?.state === "failed" ? `failed:${latest.runId}` : latest?.state === "ended" ? `finished:${latest.runId}` : null;
    if (told === undefined) this.#tell(projectId, [[linkId, START], ...(ended && now - latest!.endedAt > OLD ? [[linkId, ended] as [number, string]] : [])]);
    const last = this.#still.get(id), request = asked.cards[0]?.requestId ?? asked.lineId;
    if (latest?.state !== "working" || request) this.#still.delete(id);
    if (request) return { key: `waits:${request}`, says: "waits for an answer. The user sees the request too.", after: WAIT };
    if (latest === null) return null;
    if (ended) return { key: ended, says: latest.state === "failed" ? "failed." : "finished, and you haven't heard from it.", after: WAIT, ended: true };
    const still = last?.mark === latest.mark ? { ...last, for: last.for + (now - last.at <= GAP ? now - last.at : 0), at: now } : { mark: latest.mark, for: 0, at: now };
    this.#still.set(id, still);
    return still.for < SILENT ? null : { key: [`silent:${latest.runId}:${latest.changedAt}`, ...latest.awaits].join(" "), says: "is working, but nothing has changed for 30 minutes.", after: 0 };
  }

  /** T3 sends only the latest part of the coordinator's chat. A report may be further back. */
  #reach(projectId: string, linkId: number) {
    if ((this.#reachAgain.get(projectId) ?? 0) > this.#now()) return;
    this.#reachAgain.set(projectId, this.#now() + 30 * SECOND);
    void this.#link.reach(projectId, this.#link.latest(projectId, linkId)!.startedAt).catch(() => {});
  }

  #told(projectId: string): Map<number, Set<string>> {
    const all = new Map<number, Set<string>>();
    for (const { linkId, key } of this.#store.pages.all("SELECT linkId, key FROM stuck WHERE projectId = ?", projectId)) all.set(linkId, (all.get(linkId) ?? new Set()).add(key));
    return all;
  }
  #tell(projectId: string, keys: [number, string][]) {
    const { pages } = this.#store;
    pages.write(() => { for (const [linkId, key] of keys) pages.run("INSERT OR IGNORE INTO stuck VALUES (?, ?, ?, ?)", projectId, linkId, key, this.#now()); });
  }
}
