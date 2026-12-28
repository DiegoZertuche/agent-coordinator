// Notes which questions the user has written past, so they stay out of the chat when T3 no longer sends that message, after a restart, and for `coord`.
import type { Link } from "./link.ts";
import type { Store } from "./store.ts";

/** Between two tries to read further back in a chat. */
const AGAIN = 30_000;

export class Left {
  #store: Store;
  #link: Link;
  #looking: NodeJS.Timeout | undefined;
  #reachAgain = new Map<string, number>();

  constructor({ store, link }: { store: Store; link: Link }) {
    this.#store = store;
    this.#link = link;
  }

  start() {
    this.#link.on("change", this.#soon);
  }
  stop() {
    this.#link.off("change", this.#soon);
    clearTimeout(this.#looking);
  }
  #soon = () => { this.#looking ??= setTimeout(() => { this.#looking = undefined; this.#look(); }, 50); };

  #look() {
    const { board } = this.#store;
    let projects: { id: string }[] = [];
    try { projects = this.#store.projects(); } catch {} // a locked database can be read after the next change
    for (const { id } of projects) try {
      if (!this.#link.ready(id, null)) continue;
      const at = this.#link.wroteAt(id, (message) => board.wroteWhen(id, message));
      board.wrote(id, at);
      const away = board.away(id), since = Math.min(...board.questions(id).filter((one) => one.state === "open" && !away.has(one.id)).map((one) => board.since(id, one)));
      if (since < Infinity) this.#reach(id, since);
    } catch {} // Another program may have taken it off the list just now. The next change looks again.
  }

  /** After a start T3 sends only the latest turns. What the user wrote there while the app was off may be further back. */
  #reach(projectId: string, since: number) {
    const now = Date.now();
    if ((this.#reachAgain.get(projectId) ?? 0) > now || this.#link.reaches(projectId, since)) return;
    this.#reachAgain.set(projectId, now + AGAIN);
    void this.#link.reach(projectId, since).catch(() => {});
  }
}
