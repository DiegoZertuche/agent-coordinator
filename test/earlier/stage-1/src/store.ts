import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** `threadId` is the coordinator's thread. It can sit in another T3 project than the one its workers use. */
export type Project = { id: string; name: string; t3ProjectId: string; threadId: string; threadProjectId: string };

/** Shown on the page and by `npm start` as long as the list is empty. */
export const NO_PROJECTS = "There are no projects yet. Add one with: npm run add -- --name <name> --thread <the coordinator's thread ID or link>";

/** Makes the app's folder readable only by this user, also when it already exists. */
export function privateFolder(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** The app's own data: which projects are allowed, and which browsers are signed in. */
export class Store {
  #db: DatabaseSync;

  constructor(dir: string) {
    privateFolder(dir);
    const file = join(dir, "coordinator.db");
    // `npm run add` writes while the app reads. Waiting a moment is enough.
    this.#db = new DatabaseSync(file, { timeout: 5_000 });
    chmodSync(file, 0o600);
    const { user_version } = this.#db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (user_version === 0) {
      this.#db.exec(`
        BEGIN;
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, t3ProjectId TEXT NOT NULL,
          threadId TEXT NOT NULL UNIQUE, threadProjectId TEXT NOT NULL) STRICT;
        CREATE TABLE signins (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
        PRAGMA user_version = 1;
        COMMIT;`);
    }
  }

  projects(): Project[] {
    const rows = this.#db.prepare("SELECT id, name, t3ProjectId, threadId, threadProjectId FROM projects ORDER BY rowid").all();
    return rows.map((row) => ({ ...row })) as Project[];
  }

  /** A thread that is on the list keeps its ID, and gets the new name and T3 projects. */
  addProject(p: Project) {
    this.#db.prepare(`INSERT INTO projects VALUES (?, ?, ?, ?, ?) ON CONFLICT (threadId) DO UPDATE
      SET name = excluded.name, t3ProjectId = excluded.t3ProjectId, threadProjectId = excluded.threadProjectId`)
      .run(p.id, p.name, p.t3ProjectId, p.threadId, p.threadProjectId);
  }

  removeProject(name: string): boolean {
    return this.#db.prepare("DELETE FROM projects WHERE name = ?").run(name).changes > 0;
  }

  /** Only a hash of the browser's token is kept. */
  addSignIn(hash: string, expires: number) {
    this.#db.prepare("DELETE FROM signins WHERE expires <= ?").run(Date.now());
    this.#db.prepare("INSERT INTO signins VALUES (?, ?)").run(hash, expires);
  }

  isSignedIn(hash: string, now = Date.now()): boolean {
    return this.#db.prepare("SELECT 1 FROM signins WHERE hash = ? AND expires > ?").get(hash, now) !== undefined;
  }

  close() {
    this.#db.close();
  }
}
