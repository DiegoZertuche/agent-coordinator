import type { DatabaseSync } from "node:sqlite";
import type { Selection } from "./models.ts";
import { STARTING, type FileName, type Page } from "./render.ts";

/** An approved text. The newest of a page is in force. `name` is the project's, on its own page. */
export type Version = {
  id: number; page: Page; projectId: string | null; name: string | null; body: string;
  by: "start" | "user" | "suggestion" | "outside"; suggestedBy: string | null; label: string; at: number;
};
/** A coordinator's folder that the app may write in. `folderId` tells it from another one at the same path. */
export type Home = { projectId: string; folder: string; folderId: string; kept: string | null };
/** One line or paragraph. Without `old` it's added, without `new` it's taken out. */
export type Change = { old: string | null; new: string | null; heading: string | null; after: string | null };
export type Suggestion = Change & {
  id: number; projectId: string; page: Page; question: string; why: string;
  state: "open" | "held" | "applied" | "declined" | "stale" | "removed"; pick: number | null; due: number | null; versionId: number | null; askedAt: number; endedAt: number | null;
};
/** A page's text as someone else left it in a file. It never counts until the user says so. */
export type Outside = { id: number; projectId: string; page: Page; name: string | null; body: string; seenAt: number; state: "open" | "taken" | "left" };
export type Kept = { id: number; projectId: string; name: FileName; file: string; at: number; doneAt: number | null };
export type Setup = {
  id: string; name: string; purpose: string; folder: string; home: string; model: string; effort: string;
  /** What its coordinator runs with. */
  selection: Selection;
  /** The folder is one the app made or was about to make. */
  isNew: boolean; t3ProjectId: string | null; homeT3ProjectId: string | null; threadId: string;
  step: "folder" | "t3" | "coordinator" | "done"; attempt: number; problem: string | null; at: number;
};
/** The note on its way to a coordinator, and what it will have been told by it. */
export type Note = { projectId: string; text: string; marks: Record<string, string>; startedAt: number };

export const PAGE_TABLES = `
  CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT NOT NULL CHECK (page IN ('ways', 'checklists', 'project')),
    projectId TEXT, name TEXT, body TEXT NOT NULL, by TEXT NOT NULL CHECK (by IN ('start', 'user', 'suggestion', 'outside')), suggestedBy TEXT,
    label TEXT NOT NULL, at INTEGER NOT NULL, CHECK ((page = 'project') = (projectId IS NOT NULL))) STRICT;
  CREATE TABLE IF NOT EXISTS homes (projectId TEXT PRIMARY KEY, folder TEXT NOT NULL, folderId TEXT NOT NULL, kept TEXT) STRICT;
  CREATE TABLE IF NOT EXISTS files (projectId TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (projectId, name)) STRICT;
  CREATE TABLE IF NOT EXISTS outside (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, page TEXT NOT NULL, name TEXT, body TEXT NOT NULL,
    seenAt INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('open', 'taken', 'left'))) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_outside ON outside (projectId, page) WHERE state = 'open';
  CREATE TABLE IF NOT EXISTS kept (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, at INTEGER NOT NULL, doneAt INTEGER) STRICT;
  CREATE TABLE IF NOT EXISTS suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, page TEXT NOT NULL, question TEXT NOT NULL, why TEXT NOT NULL,
    old TEXT, new TEXT, heading TEXT, after TEXT, state TEXT NOT NULL CHECK (state IN ('open', 'held', 'applied', 'declined', 'stale', 'removed')),
    pick INTEGER, due INTEGER, versionId INTEGER, askedAt INTEGER NOT NULL, endedAt INTEGER) STRICT;
  CREATE TABLE IF NOT EXISTS setups (id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL, folder TEXT NOT NULL, home TEXT NOT NULL, model TEXT NOT NULL,
    effort TEXT NOT NULL, isNew INTEGER NOT NULL, t3ProjectId TEXT, homeT3ProjectId TEXT, threadId TEXT NOT NULL, step TEXT NOT NULL, attempt INTEGER NOT NULL,
    problem TEXT, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS setupModels (id TEXT PRIMARY KEY, selection TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS modelPicks (projectId TEXT PRIMARY KEY, id TEXT NOT NULL, was TEXT NOT NULL, want TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'sending', 'sent', 'refused')), tried INTEGER NOT NULL DEFAULT 0, again INTEGER NOT NULL DEFAULT 0, why TEXT, said TEXT, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS told (projectId TEXT NOT NULL, page TEXT NOT NULL, mark TEXT NOT NULL, PRIMARY KEY (projectId, page)) STRICT;
  CREATE TABLE IF NOT EXISTS notes (projectId TEXT PRIMARY KEY, text TEXT NOT NULL, marks TEXT NOT NULL, startedAt INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, fromId TEXT NOT NULL, fromName TEXT NOT NULL, toId TEXT NOT NULL, toName TEXT NOT NULL,
    text TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting', 'arrived', 'dropped')), askedAt INTEGER NOT NULL, endedAt INTEGER, messageId TEXT) STRICT;
  CREATE INDEX IF NOT EXISTS messages_to ON messages (toId, state);
  CREATE TABLE IF NOT EXISTS wrote (projectId TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;`;

const FIRST = "The text it started with";

/** Puts the starting texts in, if there are none yet. An app update never touches them again. */
export function seed(db: DatabaseSync) {
  const add = db.prepare(`INSERT INTO versions (page, body, by, label, at) SELECT ?, ?, 'start', '${FIRST}', ? WHERE NOT EXISTS (SELECT 1 FROM versions WHERE page = ?)`);
  for (const page of ["ways", "checklists"] as const) add.run(page, STARTING[page], Date.now(), page);
}

/** What coordinators are told, and where that is written. Reading and storing only: what may change is decided by whoever calls it. */
export class Pages {
  #db: DatabaseSync;
  #changed: () => void;
  #inside = false;

  constructor(db: DatabaseSync, changed: () => void) {
    this.#db = db;
    this.#changed = changed;
  }

  current(page: Page, projectId: string | null = null): Version | null {
    // A project can also be renamed with `npm run add`, so its name on the list is the one in force.
    return this.get(`SELECT versions.*, coalesce((SELECT name FROM projects WHERE id = projectId), name) AS name FROM versions
      WHERE page = ? AND projectId IS ? ORDER BY id DESC LIMIT 1`, page, projectId) ?? null;
  }
  /** Newest first. */
  versions(page: Page, projectId: string | null = null): Version[] {
    return this.all("SELECT * FROM versions WHERE page = ? AND projectId IS ? ORDER BY id DESC", page, projectId);
  }
  version(id: number): Version | null {
    return this.get("SELECT * FROM versions WHERE id = ?", id) ?? null;
  }
  addVersion(version: Omit<Version, "id" | "at">): Version {
    return this.write(() => this.get("INSERT INTO versions (page, projectId, name, body, by, suggestedBy, label, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
      version.page, version.projectId, version.name, version.body, version.by, version.suggestedBy, version.label, Date.now()));
  }

  homes(): Home[] {
    return this.all("SELECT homes.* FROM homes JOIN projects ON projects.id = homes.projectId ORDER BY projects.rowid");
  }
  home(projectId: string): Home | null {
    return this.homes().find((home) => home.projectId === projectId) ?? null;
  }
  setHome({ projectId, folder, folderId, kept }: Home) {
    this.write(() => this.run("INSERT OR REPLACE INTO homes VALUES (?, ?, ?, ?)", projectId, folder, folderId, kept));
  }

  suggestions(projectId: string): Suggestion[] {
    return this.all("SELECT * FROM suggestions WHERE projectId = ? AND state != 'removed' ORDER BY id", projectId);
  }
  outside(projectId?: string): Outside[] {
    return this.all("SELECT * FROM outside WHERE state = 'open' AND projectId = coalesce(?, projectId) ORDER BY id", projectId ?? null);
  }
  /** The copies the coordinator hasn't dealt with yet. */
  kept(projectId: string): Kept[] {
    return this.all("SELECT * FROM kept WHERE projectId = ? AND doneAt IS NULL ORDER BY id", projectId);
  }
  setups(): Setup[] {
    // One that an earlier version began has only the words of a Claude model.
    return this.all("SELECT setups.*, selection FROM setups LEFT JOIN setupModels USING (id) WHERE step != 'done' ORDER BY setups.rowid")
      .map((row) => ({ ...row, isNew: row.isNew === 1, selection: row.selection ? JSON.parse(row.selection) : { instanceId: "claudeAgent", model: row.model, options: [{ id: "effort", value: row.effort }] } }));
  }

  /** Reads and writes in one go. Another program waits, and nothing of a failed change stays. */
  write<T>(work: () => T): T {
    if (this.#inside) return work();
    this.#db.exec("BEGIN IMMEDIATE");
    this.#inside = true;
    let result: T;
    try {
      result = work();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    } finally {
      this.#inside = false;
    }
    this.#changed();
    return result;
  }
  all(sql: string, ...values: any[]): any[] {
    return this.#db.prepare(sql).all(...values).map((row) => ({ ...row }));
  }
  get(sql: string, ...values: any[]): any {
    const row = this.#db.prepare(sql).get(...values);
    return row && { ...row };
  }
  run(sql: string, ...values: any[]): number {
    return Number(this.#db.prepare(sql).run(...values).changes);
  }
}
