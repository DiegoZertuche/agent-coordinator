// What coordinators tell each other. `coord` writes a message down, and the app brings it to the other one as a note.
import { fit, Problem } from "./board.ts";
import type { From, Item } from "./chat.ts";
import type { Link } from "./link.ts";
import type { Note, Source } from "./notes.ts";
import { messageText } from "./render.ts";
import type { Project, Store } from "./store.ts";

/** Between the same two, until the user writes to one of them. */
export const MOST = 6;
const LONGEST = 2_000;
/** The names are the ones at the time it was sent. `messageId` is T3's, once it has arrived. */
export type Message = {
  id: number; fromId: string; fromName: string; toId: string; toName: string; text: string;
  state: "waiting" | "arrived" | "dropped"; askedAt: number; endedAt: number | null; messageId: string | null;
};
const BETWEEN = "((fromId = ?1 AND toId = ?2) OR (fromId = ?2 AND toId = ?1))";

export class Messages implements Source {
  readonly kind = "message";
  #store: Store;
  #delivered = new Map<string, Map<string, From>>();
  #look = () => {};
  #looking: NodeJS.Timeout | undefined;

  constructor(store: Store) {
    this.#store = store;
  }

  /** Writes it down. Whoever calls this knows that it's really the first project's coordinator who speaks. */
  send(fromId: string, toId: string, given: string): Message {
    const { pages } = this.#store;
    return pages.write(() => {
      const [from, to] = [this.#project(fromId), this.#project(toId)];
      if (from.id === to.id) throw new Problem("That's your own project. This is for the coordinator of another one.");
      const away = this.#store.archived();
      if (away.has(from.id)) throw new Problem(`The user has archived ${from.name}, so its messages reach nobody until they bring it back.`);
      if (away.has(to.id)) throw new Problem(`The user has archived ${to.name}, so its coordinator gets no messages until they bring it back.`);
      const text = fit(given, "message", LONGEST, { lines: true });
      if (this.#count(from.id, to.id) >= MOST) throw new Problem(`Six messages have gone between ${from.name} and ${to.name} since the user last wrote to either of you. Ask the user in this chat whether to go on. Once they've written and the app runs, you can send more.`);
      return pages.get("INSERT INTO messages (fromId, fromName, toId, toName, text, state, askedAt) VALUES (?, ?, ?, ?, ?, 'waiting', ?) RETURNING *", from.id, from.name, to.id, to.name, text, Date.now());
    });
  }

  /** Those a project sent, and those it got, the oldest first. */
  of(projectId: string): Message[] {
    return this.#store.pages.all("SELECT * FROM messages WHERE fromId = ?1 OR toId = ?1 ORDER BY id", projectId);
  }

  /** Who wrote to a project under this name, if they're still on the list. They may be called something else now. */
  named(projectId: string, name: string): string | undefined {
    return this.of(projectId).findLast((one) => one.toId === projectId && one.fromName.toLowerCase() === name.trim().toLowerCase() && this.#isListed(one.fromId))?.fromId;
  }

  /** The user wrote in the chat of this project's coordinator. */
  wrote(projectId: string, at: number) {
    const { pages } = this.#store, last = pages.get("SELECT at FROM wrote WHERE projectId = ?", projectId)?.at ?? 0;
    if (at > last) pages.write(() => pages.run("INSERT INTO wrote VALUES (?1, ?2) ON CONFLICT (projectId) DO UPDATE SET at = max(at, ?2)", projectId, at));
  }

  /** From now on it notes when the user writes in a chat, here or in T3. */
  start(link: Link) {
    const heard = new Map<string, Item[]>();
    this.#look = () => {
      this.#looking ??= setTimeout(() => {
        this.#looking = undefined;
        let projects: { id: string }[] = [];
        try { projects = this.#store.projects(); } catch {} // a locked database can be read after the next change
        for (const { id } of projects) try {
          const { items } = link.chat(id), last = items === heard.get(id) ? undefined : items.findLast((item) => item.who === "me");
          heard.set(id, items);
          if (last) this.wrote(id, Date.parse(last.at));
        } catch {} // Another program may have taken it off the list just now. The next change looks again.
      }, 50);
    };
    link.on("change", this.#look);
  }
  stop(link: Link) {
    link.off("change", this.#look);
    clearTimeout(this.#looking);
  }

  /** What an archived project sent before waits until it's back, as what was sent to it does. */
  next(projectId: string): Note | null {
    const waiting: Message[] = this.#store.pages.all("SELECT * FROM messages WHERE toId = ? AND state = 'waiting' ORDER BY id", projectId);
    const away = this.#store.archived(), one = waiting.find((one) => this.#isListed(one.fromId) && !away.has(one.fromId) && this.#count(one.fromId, projectId, one.id) < MOST);
    return one ? { text: messageText({ project: one.fromName, message: one.text }), about: { id: String(one.id) }, from: one.fromId } : null;
  }
  /** Also one whose project went off the list while it was on its way. */
  arrived(projectId: string, { id }: Note["about"], messageId: string) {
    this.#store.pages.write(() => this.#store.pages.run("UPDATE messages SET state = 'arrived', endedAt = ?, messageId = ? WHERE id = ? AND toId = ? AND messageId IS NULL", Date.now(), messageId, Number(id), projectId));
    this.#delivered.delete(projectId);
  }

  /** What the app has brought to a project's coordinator, by the ID that T3 gave it. Another map once there's more. */
  delivered(projectId: string): ReadonlyMap<string, From> {
    let all = this.#delivered.get(projectId);
    if (!all) {
      const rows: Message[] = this.#store.pages.all("SELECT * FROM messages WHERE toId = ? AND messageId IS NOT NULL", projectId);
      this.#delivered.set(projectId, (all = new Map(rows.map((one) => [one.messageId!, { name: one.fromName, project: one.fromId, text: one.text }]))));
    }
    return all;
  }

  /** Both ways since the user last wrote to one of the two, and only those before one of them if it's given. */
  #count(a: string, b: string, before = Number.MAX_SAFE_INTEGER): number {
    return this.#store.pages.get(`SELECT count(*) AS n FROM messages WHERE ${BETWEEN} AND state != 'dropped' AND id < ?3
      AND askedAt > coalesce((SELECT max(at) FROM wrote WHERE projectId IN (?1, ?2)), 0)`, a, b, before).n;
  }
  #isListed = (id: string) => this.#store.projects().some((project) => project.id === id);
  #project(id: string): Project {
    const project = this.#store.projects().find((entry) => entry.id === id);
    if (!project) throw new Problem("This project isn't on the list.");
    return project;
  }
}
