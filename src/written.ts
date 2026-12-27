// What the user wrote to linked threads in the app, for their coordinator: it's told with whatever it does next, so this never starts a turn.
import type { Link } from "./link.ts";
import type { Pages } from "./pages.ts";

/** `threadId` is the thread's ID in T3, `at` when the user wrote. */
export type Wrote = { id: string; linkId: number; threadId: string; text: string; at: number };

/** `there`: T3 has it. Until then nobody is told of it. `told`: its coordinator has seen it. */
export const WRITTEN_TABLES = `
CREATE TABLE IF NOT EXISTS written (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, linkId INTEGER NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, there INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0) STRICT;`;

/** How long a thread is followed for the answer, also if its task is done and the app was started again since. */
const DAY = 24 * 3600_000;
const FROM = "SELECT written.id, linkId, threadId, text, at FROM written JOIN links ON links.id = linkId AND links.projectId = written.projectId WHERE written.projectId = ?";

export class Written {
  #pages: Pages;
  #looking: NodeJS.Timeout | undefined;
  #look: () => void = () => {};
  constructor(pages: Pages) {
    this.#pages = pages;
  }

  /** From now on it notes what arrived although T3's answer got lost. */
  start(link: Link) {
    this.#look = () => {
      this.#looking ??= setTimeout(() => {
        this.#looking = undefined;
        try {
          for (const { id, projectId, linkId } of this.#pages.all("SELECT id, projectId, linkId FROM written WHERE there = 0")) if (link.has(projectId, linkId, id)) this.arrived(id);
        } catch {} // a locked database can be read after the next change
      }, 50);
    };
    link.on("change", this.#look);
  }
  stop(link: Link) {
    link.off("change", this.#look);
    clearTimeout(this.#looking);
  }

  /** Before it's sent, so that it isn't forgotten if T3's answer gets lost. False for one that was noted before. */
  begin({ id, projectId, linkId, text }: { id: string; projectId: string; linkId: number; text: string }): boolean {
    return this.#pages.write(() => this.#pages.run("INSERT OR IGNORE INTO written (id, projectId, linkId, text, at) VALUES (?, ?, ?, ?, ?)", id, projectId, linkId, text, Date.now())) > 0;
  }
  /** It wasn't sent, and won't be. */
  drop(id: string) {
    this.#pages.write(() => this.#pages.run("DELETE FROM written WHERE id = ? AND there = 0", id));
  }
  arrived(id: string) {
    this.#pages.write(() => this.#pages.run("UPDATE written SET there = 1 WHERE id = ? AND there = 0", id));
  }
  /** What reached the threads that are still linked, the oldest first. */
  of(projectId: string): Wrote[] {
    return this.#pages.all(`${FROM} AND there = 1 ORDER BY at, written.rowid`, projectId);
  }
  /** What the coordinator hasn't seen yet. */
  news(projectId: string): Wrote[] {
    return this.#pages.all(`${FROM} AND there = 1 AND told = 0 ORDER BY at, written.rowid`, projectId);
  }
  /** It sees these now. Gives those that it hadn't seen until then, because another command may have shown them meanwhile. */
  tell(news: Wrote[]): Wrote[] {
    return news.length === 0 ? [] : this.#pages.write(() => news.filter(({ id }) => this.#pages.run("UPDATE written SET told = 1 WHERE id = ? AND told = 0", id) > 0));
  }
  /** The threads the user has written to lately. */
  lately(projectId: string): number[] {
    return this.#pages.all("SELECT DISTINCT linkId FROM written WHERE projectId = ? AND at > ?", projectId, Date.now() - DAY).map((row) => row.linkId);
  }
}
