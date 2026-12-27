// Takes the threads of done tasks out of T3's lists, and those whose work the coordinator has checked. A thread that ended its turn may still get more work, so that alone counts for nothing.
import type { Due } from "./board.ts";
import type { Link } from "./link.ts";
import type { Store } from "./store.ts";
import { Declined } from "./t3.ts";

/** How often T3's list is asked while a thread can't be settled yet. */
const AGAIN = 60_000;
/** How often it looks for more work in checked threads. That asks T3 nothing. */
const SOON = 1000;

export class Settle {
  #o: { store: Store; link: Link; every: number };
  #timer: NodeJS.Timeout | undefined;
  #soon: NodeJS.Timeout | undefined;
  #looking: Promise<void> | null = null;
  /** What was due at the last look, and when that was. */
  #asked = { ids: new Set<string>(), at: 0 };
  /** T3 remembers a no, so the next try has to look like another one. */
  #noes = new Map<string, number>();

  constructor({ every = 10_000, ...rest }: { store: Store; link: Link; every?: number }) {
    this.#o = { ...rest, every };
  }

  start() {
    this.#timer = setInterval(() => void this.look(), this.#o.every).unref();
    this.#soon = setInterval(() => { try { this.#uncheck(); } catch {} }, SOON).unref(); // a locked database can be read at the next look
  }
  async stop() {
    clearInterval(this.#timer);
    clearInterval(this.#soon);
    await this.#looking;
  }

  /** Done once T3 has answered. What didn't work comes again. */
  look(): Promise<void> {
    return this.#looking ??= this.#look().catch(() => {}).finally(() => { this.#looking = null; });
  }

  /** Takes back what was checked before a thread worked on, so that no coordinator goes by it. The threads of tasks that aren't done are followed anyway. */
  #uncheck() {
    const { store, link } = this.#o;
    for (const { id } of store.projects()) {
      const checks = store.board.checks(id);
      if (checks.size > 0) for (const { id: linkId, threadId } of store.board.links(id)) {
        const at = checks.get(linkId), workAt = at === undefined ? null : link.workSince(id, linkId, at);
        if (workAt !== null) store.board.worked(threadId, workAt);
      }
    }
  }

  async #look() {
    const { store, link } = this.#o;
    this.#uncheck();
    // Another version of T3 may end things that this app doesn't know of.
    if (link.status !== "connected" || link.versionNote !== null) return;
    const due = store.board.due(), now = Date.now();
    if (due.length === 0 || (now - this.#asked.at < AGAIN && due.every(({ id }) => this.#asked.ids.has(id)))) return;
    this.#asked = { ids: new Set(due.map(({ id }) => id)), at: now };
    for (const { id } of store.projects()) try { // one that makes no sense, or that T3 says nothing about, holds no other up
      const links = store.board.links(id).filter(({ threadId }) => due.some((one) => one.threadId === threadId));
      if (links.length === 0) continue;
      const standing = await link.gate.standing(id);
      for (const { id: linkId, threadId } of links) {
        const [one] = store.board.due(threadId), stands = standing.get(linkId);
        if (one && stands && stands !== "open") await this.#settle(id, linkId, one).catch(() => {});
      }
    } catch {}
  }

  /** What T3 did is seen in its list, also if its answer got lost: then the next look finds the thread settled, or taken out again. */
  async #settle(projectId: string, linkId: number, due: Due) {
    const { store, link } = this.#o;
    try {
      const now = await link.gate.settle(projectId, linkId, this.#noes.get(due.threadId) ?? 0);
      if (typeof now === "object") store.board.worked(due.threadId, now.workAt);
      else if (now !== "open") store.board.dealt(due);
    } catch (error) {
      if (error instanceof Declined) this.#noes.set(due.threadId, (this.#noes.get(due.threadId) ?? 0) + 1);
      throw error;
    }
  }
}
