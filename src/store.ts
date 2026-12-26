import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Board, DONE_TABLES, TABLES } from "./board.ts";
import { DEVICE_TABLES, Devices } from "./devices.ts";
import { PAGE_TABLES, Pages, seed } from "./pages.ts";

/** `threadId` is the coordinator's thread. It can sit in another T3 project than the one its workers use. */
export type Project = { id: string; name: string; t3ProjectId: string; threadId: string; threadProjectId: string };

/** Shown on the page and by `npm start` as long as the list is empty. */
export const NO_PROJECTS = "There are no projects yet. Make one with New project on the page. For a coordinator that T3 already has: npm run add -- --name <name> --thread <its thread ID or link>";

/** Makes the app's folder readable only by this user, also when it already exists. */
export function privateFolder(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Stays 2 as long as a change only adds tables, so that an earlier version of the app can still open the data. */
const VERSION = 2;

/** The app's own data: which projects are allowed, which browsers are signed in, and each project's board. */
export class Store {
  readonly board: Board;
  readonly pages: Pages;
  readonly devices: Devices;
  #db: DatabaseSync;

  constructor(dir: string) {
    privateFolder(dir);
    const file = join(dir, "coordinator.db");
    // `npm run add` writes while the app reads. Waiting a moment is enough.
    this.#db = new DatabaseSync(file, { timeout: 5_000 });
    chmodSync(file, 0o600);
    this.#upgrade();
    this.board = new Board(this.#db);
    this.pages = new Pages(this.#db, () => this.board.emit("change"));
    this.devices = new Devices(this.#db);
  }

  /** Brings the file to this version in one step. Another program may be doing the same, so it looks again once it has the file. */
  #upgrade() {
    const version = () => (this.#db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (version() > VERSION) throw new Error("This data belongs to a newer version of this app. Use that version.");
      if (version() < 1) {
        this.#db.exec(`
          CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, t3ProjectId TEXT NOT NULL,
            threadId TEXT NOT NULL UNIQUE, threadProjectId TEXT NOT NULL) STRICT;
          CREATE TABLE signins (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;`);
      }
      if (version() < 2) this.#db.exec(TABLES);
      this.#db.exec(PAGE_TABLES + DEVICE_TABLES + DONE_TABLES);
      seed(this.#db);
      this.#db.exec(`INSERT OR IGNORE INTO known (projectId, threadId) SELECT id, threadId FROM projects; PRAGMA user_version = ${VERSION}; COMMIT;`);
    } catch (error) {
      this.#db.exec("ROLLBACK");
      this.#db.close();
      throw error;
    }
  }

  projects(): Project[] {
    const rows = this.#db.prepare("SELECT id, name, t3ProjectId, threadId, threadProjectId FROM projects ORDER BY rowid").all();
    return rows.map((row) => ({ ...row })) as Project[];
  }

  /** A thread that is or was on the list keeps its ID, and with it its board. It gets the new name and T3 projects. */
  addProject(p: Project) {
    const id = this.idFor(p.threadId) ?? p.id;
    this.#db.prepare("INSERT OR IGNORE INTO known (projectId, threadId) VALUES (?, ?)").run(id, p.threadId);
    this.#db.prepare(`INSERT INTO projects VALUES (?, ?, ?, ?, ?) ON CONFLICT (threadId) DO UPDATE
      SET name = excluded.name, t3ProjectId = excluded.t3ProjectId, threadProjectId = excluded.threadProjectId`)
      .run(id, p.name, p.t3ProjectId, p.threadId, p.threadProjectId);
  }

  /** Also one that is still being set up. */
  removeProject(name: string): boolean {
    const ids = this.#db.prepare("SELECT id FROM setups WHERE name = ? AND step != 'done' UNION SELECT id FROM projects WHERE name = ?").all(name, name) as { id: string }[];
    for (const { id } of ids) this.takeOff(id);
    return ids.length > 0;
  }
  /** Takes it off this app's list. Its board stays, and so does everything in T3 and on the disk. */
  takeOff(id: string) {
    this.pages.write(() => {
      this.pages.run("DELETE FROM setups WHERE id = ? AND step != 'done'", id);
      this.pages.run("DELETE FROM projects WHERE id = ?", id);
      this.pages.run("DELETE FROM answers WHERE projectId = ? AND state IN ('held', 'sending')", id);
      this.pages.run("UPDATE messages SET state = 'dropped', endedAt = ? WHERE state = 'waiting' AND (fromId = ? OR toId = ?)", Date.now(), id, id);
    });
  }

  /** The ID a coordinator's thread has here, also after its project was taken off the list. */
  idFor(threadId: string): string | undefined {
    return (this.#db.prepare("SELECT projectId FROM known WHERE threadId = ?").get(threadId) as { projectId: string } | undefined)?.projectId;
  }

  /** `folder` is where the project's work happens, `home` where its coordinator runs. T3 says so on each connection. */
  folders(projectId: string): { folder: string | null; home: string | null } {
    return { folder: null, home: null, ...this.#db.prepare("SELECT folder, home FROM known WHERE projectId = ?").get(projectId) };
  }

  /** Null is one T3 doesn't list now, such as one just made, so what's known stays. */
  setFolders(projectId: string, roots: { folder: string | null; home: string | null }) {
    const known = this.folders(projectId), folder = roots.folder ?? known.folder, home = roots.home ?? known.home;
    this.#db.prepare("UPDATE known SET folder = ?, home = ? WHERE projectId = ? AND (folder IS NOT ? OR home IS NOT ?)").run(folder, home, projectId, folder, home);
  }

  /** Only a hash of the browser's token is kept. */
  addSignIn(hash: string, expires: number) {
    this.#db.prepare("DELETE FROM signins WHERE expires <= ?").run(Date.now());
    this.#db.prepare("INSERT INTO signins VALUES (?, ?)").run(hash, expires);
  }

  isSignedIn(hash: string, now = Date.now()): boolean {
    return this.#db.prepare("SELECT 1 FROM signins WHERE hash = ? AND expires > ?").get(hash, now) !== undefined;
  }

  /** Something small the app has to remember, such as its port in Tailscale. */
  setting(name: string): string | null {
    return (this.#db.prepare("SELECT value FROM settings WHERE name = ?").get(name) as { value: string } | undefined)?.value ?? null;
  }
  set(name: string, value: string | null) {
    if (value === null) this.#db.prepare("DELETE FROM settings WHERE name = ?").run(name);
    else this.#db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(name, value);
  }

  close() {
    this.#db.close();
  }
}
