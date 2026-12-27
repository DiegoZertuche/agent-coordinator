// Keeps T3 quiet about threads whose turns end, by snoozing them while they work. A snooze only ever runs out: T3 could send its alert after all if one were ended or cut short.
import type { Link } from "./link.ts";
import type { Push } from "./push.ts";
import type { Store } from "./store.ts";

const MINUTE = 60_000;
/** Long enough for the end of a turn to fall into it. T3 has its voice back this long after the last one at most. */
export const QUIET_FOR = 5 * MINUTE;
/** With less than this left it's set again. */
const RENEW = 2.5 * MINUTE;
/** After something changed. A message ends a snooze, and a short turn may be over soon. */
const SOON = 300;

export class Quiet {
  #o: { store: Store; link: Link; push: Push; now: () => number; every: number };
  #timer: NodeJS.Timeout | undefined;
  #soon: NodeJS.Timeout | undefined;
  #looking: Promise<void> | null = null;

  constructor({ now = Date.now, every = 10_000, ...rest }: { store: Store; link: Link; push: Push; now?: () => number; every?: number }) {
    this.#o = { ...rest, now, every };
  }

  start() {
    this.#timer = setInterval(() => void this.look(), this.#o.every).unref();
    this.#o.link.on("change", this.#changed);
  }
  async stop() {
    clearInterval(this.#timer);
    clearTimeout(this.#soon);
    this.#o.link.off("change", this.#changed);
    await this.#looking;
  }

  #changed = () => { this.#soon ??= setTimeout(() => { this.#soon = undefined; void this.look(); }, SOON).unref(); };

  /** Done once T3 has answered. What it refuses is tried again at the next look. */
  look(): Promise<void> {
    return this.#looking ??= this.#look().catch(() => {}).finally(() => { this.#looking = null; });
  }

  async #look() {
    const { store, link, push, now } = this.#o;
    // Without a phone that gets the app's alerts, T3's own are the only ones that reach the user away from the Mac.
    if (!store.devices.list(now()).some(({ id, door }) => door === "phone" && push.reaches(id))) return;
    const due = store.projects().flatMap(({ id }) => [null, ...store.board.links(id).map((entry) => entry.id)].filter((linkId) => this.#isDue(id, linkId)).map((linkId) => [id, linkId] as const));
    await Promise.all(due.map(([id, linkId]) => link.gate.snooze(id, linkId, now() + QUIET_FOR).catch(() => {})));
  }

  #isDue(projectId: string, linkId: number | null): boolean {
    const { link, now } = this.#o;
    try {
      if (!link.ready(projectId, linkId)) return false;
      const { working, waits, snoozedUntil } = link.rest(projectId, linkId);
      return working && !waits && snoozedUntil - now() < RENEW;
    } catch { return false; } // one that makes no sense holds no other up
  }
}
