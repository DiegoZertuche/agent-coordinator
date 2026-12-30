import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Board, CHAT_TABLES, CHECK_TABLES, DONE_TABLES, TABLES } from "./board.ts";
import { DEVICE_TABLES, Devices } from "./devices.ts";
import { PAGE_TABLES, Pages, seed } from "./pages.ts";
import type { Cmd } from "./teams.ts";
import { WRITTEN_TABLES, Written } from "./written.ts";

/** `threadId` is the coordinator's thread. It can sit in another T3 project than the one its workers use. */
export type Project = { id: string; name: string; t3ProjectId: string; threadId: string; threadProjectId: string };

/** A team someone added. `repo` is where it works, `place` its folder's name among what agent-team keeps, and `seat` its coordinator's face. */
export type TeamEntry = { id: string; name: string; repo: string; place: string; seat: number };

/** A tap on a team's card. `call` is what the team gets, and `why` says why it got nothing. */
export type TeamTap = { id: string; teamId: string; target: string; pick: number; call: { cmd: Cmd; args: Record<string, unknown> }; label: string; state: "held" | "sending" | "sent" | "undone" | "dropped"; why: string | null; due: number; endedAt: number | null };

const TEAM_TABLES = `
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL, place TEXT NOT NULL UNIQUE, seat INTEGER NOT NULL, addedAt INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS teamTaps (id TEXT PRIMARY KEY, teamId TEXT NOT NULL, target TEXT NOT NULL, pick INTEGER NOT NULL, call TEXT NOT NULL, label TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('held', 'sending', 'sent', 'undone', 'dropped')), why TEXT, due INTEGER NOT NULL, endedAt INTEGER) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_tap ON teamTaps (teamId, target) WHERE state IN ('held', 'sending');`;
/** A team that is being made. `at` is when it began, `repo` and `place` which team it is once its folder is ready. `branch` is where the user was told that its files go, if the folder was a repo already. */
const SETUP_TABLES = `
CREATE TABLE IF NOT EXISTS teamSetups (id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL, folder TEXT NOT NULL, isNew INTEGER NOT NULL, step TEXT NOT NULL CHECK (step IN ('folder', 'rules', 'coordinator', 'done')),
  problem TEXT, repo TEXT, place TEXT, at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS teamSetupBranches (id TEXT PRIMARY KEY, branch TEXT NOT NULL) STRICT;`;
export type TeamSetup = { id: string; name: string; goal: string; folder: string; isNew: boolean; step: "folder" | "rules" | "coordinator" | "done"; problem: string | null; repo: string | null; place: string | null; at: number; branch: string | null };
/** What the user put away, projects and teams alike. It stays on the list with all that's its own. An earlier version knows nothing of this, and shows them as before. */
const ARCHIVE_TABLES = `
CREATE TABLE IF NOT EXISTS archived (id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;`;
const FACES = 9;

/** Shown on the page and by `npm start` as long as the list is empty. */
export const NO_PROJECTS = "There are no projects yet. Make one with New project on the page. For a coordinator that T3 already has: npm run add -- --name <name> --thread <its thread ID or link>. For a team that you started: npm run add -- --name <name> --team <its folder>";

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
  readonly written: Written;
  #db: DatabaseSync;

  /** `patience`: how long it waits, in milliseconds, while another program has the data. The app can't do anything else meanwhile, so it doesn't wait long and tries again later. */
  constructor(dir: string, { patience = 5_000 } = {}) {
    privateFolder(dir);
    const file = join(dir, "coordinator.db");
    // `npm run add` writes while the app reads. Waiting a moment is enough.
    this.#db = new DatabaseSync(file, { timeout: patience });
    chmodSync(file, 0o600);
    this.#upgrade();
    this.board = new Board(this.#db);
    this.pages = new Pages(this.#db, () => this.board.emit("change"));
    this.devices = new Devices(this.#db);
    this.written = new Written(this.pages);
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
      this.#db.exec(PAGE_TABLES + DEVICE_TABLES + DONE_TABLES + CHAT_TABLES + CHECK_TABLES + TEAM_TABLES + SETUP_TABLES + ARCHIVE_TABLES + WRITTEN_TABLES);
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
    // An earlier version may have taken it off the list, and left this behind.
    this.#db.prepare("DELETE FROM archived WHERE id = ?1 AND id NOT IN (SELECT id FROM projects)").run(id);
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
      this.pages.run("DELETE FROM modelPicks WHERE projectId = ?", id);
      this.pages.run("DELETE FROM setupModels WHERE id NOT IN (SELECT id FROM setups)");
      this.pages.run("DELETE FROM archived WHERE id = ?", id);
      this.pages.run("DELETE FROM answers WHERE projectId = ? AND state IN ('held', 'sending')", id);
      this.pages.run("UPDATE messages SET state = 'dropped', endedAt = ? WHERE state = 'waiting' AND (fromId = ? OR toId = ?)", Date.now(), id, id);
    });
  }

  teams(): TeamEntry[] {
    return this.#db.prepare("SELECT id, name, repo, place, seat FROM teams ORDER BY rowid").all().map((row) => ({ ...row })) as TeamEntry[];
  }
  /** One that is on the list keeps its ID and gets the new name. Faces are given out from the other end than those of coordinators, whose face is their place in the list. */
  addTeam({ id = randomUUID(), name, repo, place }: { id?: string; name: string; repo: string; place: string }): TeamEntry {
    this.pages.write(() => {
      this.pages.run("INSERT INTO teams VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (place) DO UPDATE SET name = excluded.name, repo = excluded.repo", id, name, repo, place, this.nextSeat(), Date.now());
    });
    return this.teams().find((team) => team.place === place)!;
  }
  /** The face that the next team gets. */
  nextSeat(): number {
    const uses = this.teams().map(({ seat }) => seat), count = (seat: number) => uses.filter((used) => used === seat).length;
    return Array.from({ length: FACES }, (_, i) => FACES - 1 - i).reduce((best, next) => (count(next) < count(best) ? next : best));
  }
  /** Only from this app's list. The team goes on as it is. */
  removeTeam(name: string): boolean {
    return this.pages.write(() => {
      this.pages.run("DELETE FROM teamSetups WHERE id IN (SELECT id FROM teams WHERE name = ?)", name);
      this.pages.run("DELETE FROM teamTaps WHERE teamId IN (SELECT id FROM teams WHERE name = ?)", name);
      this.pages.run("DELETE FROM archived WHERE id IN (SELECT id FROM teams WHERE name = ?)", name);
      return this.pages.run("DELETE FROM teams WHERE name = ?", name);
    }) > 0;
  }

  /** What the user put away. Only their tap on the page does that or takes it back. */
  archived(): Set<string> {
    return new Set(this.pages.all("SELECT id FROM archived JOIN (SELECT id FROM projects UNION ALL SELECT id FROM teams) USING (id)").map((row) => row.id));
  }
  isArchived(id: string): boolean { return this.archived().has(id); }
  /** Its name where another project can't have what's its own, because it isn't in the list where the user would look. */
  named({ id, name }: { id: string; name: string }): string { return this.isArchived(id) ? `${name}, which is archived,` : name; }
  archive(id: string) {
    this.pages.write(() => this.pages.run("INSERT OR IGNORE INTO archived SELECT id, ?2 FROM (SELECT id FROM projects UNION ALL SELECT id FROM teams) WHERE id = ?1", id, Date.now()));
  }
  /** `undone`: it was archived by a slip, so its alerts go on as if nothing had happened. Otherwise what came up meanwhile isn't news: they begin anew. */
  bringBack(id: string, { undone = false } = {}) {
    this.pages.write(() => {
      if (this.pages.run("DELETE FROM archived WHERE id = ?", id) === 0 || undone) return;
      this.pages.run("UPDATE alerts SET state = 'over' WHERE projectId = ? AND state IN ('waiting', 'sent')", id);
      this.pages.run("DELETE FROM alerts WHERE projectId = ? AND key = 'start'", id);
    });
  }

  /** The teams that are being made. */
  teamSetups(): TeamSetup[] {
    return this.pages.all("SELECT teamSetups.*, branch FROM teamSetups LEFT JOIN teamSetupBranches USING (id) WHERE step != 'done' ORDER BY teamSetups.rowid").map((row) => ({ ...row, isNew: row.isNew === 1 }));
  }
  teamTaps(teamId?: string): TeamTap[] {
    return this.#db.prepare("SELECT * FROM teamTaps WHERE teamId = coalesce(?, teamId) ORDER BY due, id").all(teamId ?? null).map((row) => ({ ...row, call: JSON.parse(row.call as string) })) as TeamTap[];
  }
  /** Stored before anything is sent. It takes the place of an earlier one on the same card. */
  holdTeamTap({ id, teamId, target, pick, call, label, due }: Omit<TeamTap, "state" | "why" | "endedAt">) {
    this.pages.write(() => {
      this.pages.run("DELETE FROM teamTaps WHERE teamId = ? AND target = ? AND state NOT IN ('held', 'sending')", teamId, target);
      this.pages.run("INSERT INTO teamTaps (id, teamId, target, pick, call, label, state, due) VALUES (?, ?, ?, ?, ?, ?, 'held', ?)", id, teamId, target, pick, JSON.stringify(call), label, due);
    });
  }
  /** The team stopped before it got this. It waits again, and Undo takes it back until `due`. */
  keepTeamTap(id: string, due: number) {
    this.pages.write(() => this.pages.run("UPDATE teamTaps SET state = 'held', due = ?, endedAt = NULL WHERE id = ? AND state IN ('held', 'sending')", due, id));
  }
  /** False if it isn't in that state any more. */
  moveTeamTap(id: string, from: TeamTap["state"], to: TeamTap["state"], why: string | null = null): boolean {
    return this.pages.write(() => this.pages.run("UPDATE teamTaps SET state = ?, why = ?, endedAt = ? WHERE id = ? AND state = ?", to, why, to === "sending" ? null : Date.now(), id, from)) > 0;
  }

  /** A clock that was set back would hold it for longer than it should be. */
  hastenTeamTap(id: string, due: number) { this.pages.write(() => this.pages.run("UPDATE teamTaps SET due = ? WHERE id = ? AND state = 'held'", due, id)); }

  /** Whether a thread belongs to a coordinator: its own, now or before, or one linked to a task. An agent of a team never sits in one of those. */
  isTaken(threadId: string): boolean {
    return this.#db.prepare("SELECT 1 FROM known WHERE threadId = ? UNION SELECT 1 FROM links WHERE threadId = ?").get(threadId, threadId) !== undefined;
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
