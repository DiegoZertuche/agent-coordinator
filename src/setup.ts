// New project: a folder, its T3 project, and a coordinator that knows its job. Every step can be repeated, so it goes on after anything that stops it.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fit, Problem } from "./board.ts";
import { names } from "./copy.ts";
import type { Files } from "./files.ts";
import { NotAllowed, type Gate } from "./gate.ts";
import { idOf } from "./home.ts";
import { nameTaken } from "./instructions.ts";
import type { Setup } from "./pages.ts";
import { tell } from "./changes.ts";
import { chosen, defaultOf, type Catalog, type Choice } from "./models.ts";
import { projectBody } from "./render.ts";
import type { Store } from "./store.ts";
import { Declined } from "./t3.ts";

export type Field = "name" | "purpose" | "folder" | "goal" | "model";
/** Why a project can't be made like this, and which field says so. */
export class Refusal extends Problem {
  readonly field: Field;
  constructor(field: Field, message: string) {
    super(message);
    this.field = field;
  }
}

const WAITS = [1000, 2000, 4000];
const run = promisify(execFile);
const about = (path: string) => { try { return lstatSync(path); } catch { return null; } };

/** A folder's name for a project's name. */
export const slug = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || "project";

/** Where a path really leads, also if its last parts aren't there yet. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error;
    return join(real(dirname(path)), basename(path));
  }
}
const same = (path: string) => path.normalize().toLowerCase();
/** Also when capitals or é are written in another way, as most Macs' disks don't tell them apart. */
export const isIn = (inner: string, outer: string) => `${same(inner)}/`.startsWith(same(outer) === "/" ? "/" : `${same(outer)}/`);

type Options = {
  store: Store; gate: Gate; files: Files; dir: string;
  /** What T3 offers, or null as long as it hasn't said. */
  catalog?: () => Catalog | null;
  /** Where coordinators' folders go, and the user's home folder. */
  homes: string; user: string;
  /** Where agent-team keeps its teams, if not in its usual place. */
  teamHome?: string;
  delay?: (ms: number) => Promise<void>;
  /** For tests, which stop it here. */
  reached?: (point: string) => void;
};

export class Setups {
  #o: Options;
  #running = new Map<string, Promise<void>>();
  #stopped = false;

  constructor(options: Options) {
    this.#o = options;
  }

  /** Goes on with what was under way. One that failed waits for the user. */
  resume() {
    for (const setup of this.#o.store.pages.setups()) if (setup.problem === null) this.#start(setup.id);
  }
  stop() {
    this.#stopped = true;
  }
  /** Once nothing runs any more. */
  async idle() {
    await Promise.all(this.#running.values());
  }

  /** What the Folder field starts with: where the last project was made. */
  startsWith(): string {
    const { user } = this.#o, parent = this.parent();
    return parent === "/" ? parent : `${short(parent, user)}/`;
  }

  /** The folder that the last project's is in. */
  parent(): string {
    const { store, user } = this.#o, folder = store.projects().map(({ id }) => store.folders(id).folder).findLast((path) => path !== null) ?? store.teams().at(-1)?.repo;
    return folder ? dirname(folder) : join(user, "Projects");
  }

  /** What a new coordinator runs with if the user picks nothing else. */
  usual() {
    return defaultOf(this.#o.store.pages.current("ways")!.body, this.#catalog());
  }
  #catalog = () => this.#o.catalog?.() ?? null;

  /** Checks everything first. The same `id` is the same project, so a repeated tap makes nothing twice. `model` is what the user picked in the form, for this coordinator only. */
  begin({ id, name, purpose, folder, model = null }: { id: string; name: string; purpose: string; folder: string; model?: Choice | null }) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Problem("That isn’t an ID for a project.");
    const { pages } = this.#o.store;
    pages.write(() => {
      if (pages.get("SELECT 1 FROM setups WHERE id = ?", id)) return;
      const called = check("name", () => fit(name, "name", 40).normalize()), taken = nameTaken(this.#o.store, called);
      if (taken) throw new Refusal("name", taken);
      if (purpose.trim() === "") throw new Refusal("purpose", "Say in one sentence what it’s for.");
      const why = check("purpose", () => fit(purpose, "purpose", 500)), where = this.#where(folder), use = model ? chosen(this.#catalog(), model, null) : this.usual();
      if (use === null) throw new Refusal("model", this.#catalog() === null ? "T3 hasn’t said yet which models there are. Open T3 Code, then try again." : model ? "T3 doesn’t offer this model any more. Choose another one." : "Choose a model for the coordinator.");
      pages.run("INSERT INTO setups VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'folder', 0, NULL, ?)",
        id, called, why, where.folder, this.#freeHome(called), use.model, String(use.options?.at(-1)?.value ?? ""), where.isNew ? 1 : 0, randomUUID(), Date.now());
      pages.run("INSERT INTO setupModels VALUES (?, ?)", id, JSON.stringify(use));
    });
    this.#start(id);
  }

  /** The user tries a failed one again. */
  again(id: string) {
    const { pages } = this.#o.store;
    if (this.#running.has(id) || pages.write(() => pages.run("UPDATE setups SET problem = NULL WHERE id = ? AND step != 'done'", id)) === 0) return;
    this.#start(id);
  }

  /** The user gives a failed one up. What was made for it stays. False if it hasn't failed, or not any more. */
  takeOff(id: string): boolean {
    const { store } = this.#o;
    return store.pages.write(() => {
      const failed = store.pages.setups().some((setup) => setup.id === id && setup.problem !== null);
      if (failed) store.takeOff(id);
      return failed;
    });
  }

  #where(typed: string) {
    const { store } = this.#o, where = placeOf(this.#o, typed), team = [...store.teams(), ...store.teamSetups().map(({ id, name, folder, repo }) => ({ id, name, repo: repo ?? folder }))].find(({ repo }) => isIn(where.folder, settled(repo)));
    // Its agents and this coordinator would change the same files, and both would tidy the same threads.
    if (team) throw new Refusal("folder", `${store.named(team)} works in that folder, and it’s a team. A project has either a team or just a coordinator.`);
    return where;
  }

  /** A folder for the coordinator that nothing uses yet. */
  #freeHome(name: string): string {
    const root = settled(this.#o.homes), taken = new Set(this.#o.store.pages.all("SELECT home FROM setups").map((row) => row.home));
    for (let n = 1; ; n++) {
      const home = join(root, `${slug(name)}${n > 1 ? `-${n}` : ""}`);
      if (about(home) === null && !taken.has(home)) return home;
    }
  }

  #start(id: string) {
    if (this.#stopped || this.#running.has(id)) return;
    const work = this.#run(id).catch(() => {}).finally(() => this.#running.delete(id));
    this.#running.set(id, work);
  }

  async #run(id: string) {
    const { store, reached = () => {} } = this.#o, { pages } = store;
    const now = () => pages.setups().find((entry) => entry.id === id);
    try {
      reached("begun");
      // Each round does the step the setup is at, so a stopped one goes on where it was.
      for (let setup = now(); setup && !this.#stopped; setup = now()) await this.#step(setup);
    } catch (error) {
      if (this.#stopped) return;
      const no = error instanceof Declined ? 1 : 0;
      // T3 remembers that it said no to an ID, so the next try needs another one.
      pages.write(() => pages.run("UPDATE setups SET problem = ?, attempt = attempt + ? WHERE id = ?", problemOf(error, now()?.step), no, id));
    }
  }

  async #step(setup: Setup) {
    const { store, gate, files, reached = () => {} } = this.#o, { pages } = store, { id } = setup;
    const note = (point: string, sql: string, ...values: any[]) => {
      if (this.#stopped) throw new Error("The app is stopping.");
      pages.write(() => pages.run(`UPDATE setups SET ${sql} WHERE id = ?`, ...values, id));
      reached(point);
    };
    if (setup.step === "folder") {
      if (setup.isNew) await this.#makeFolder(setup);
      else if (!about(setup.folder)?.isDirectory()) throw new Problem("This folder isn’t there any more.");
      return note("folder noted", "step = 't3'");
    }
    if (setup.step === "t3") {
      const project = await this.#ask(() => gate.t3Project(id, "folder"));
      reached("project made");
      return note("project noted", "t3ProjectId = ?, step = 'coordinator'", project);
    }
    if (setup.homeT3ProjectId === null) {
      this.#makeHome(setup);
      const project = await this.#ask(() => gate.t3Project(id, "home"));
      reached("coordinator's project made");
      return note("coordinator's project noted", "homeT3ProjectId = ?", project);
    }
    if (!store.projects().some((project) => project.id === id)) {
      await this.#ask(() => gate.makeThread(id));
      reached("thread made");
      if (this.#stopped) return;
      pages.write(() => {
        store.addProject({ id, name: setup.name, t3ProjectId: setup.t3ProjectId!, threadId: setup.threadId, threadProjectId: setup.homeT3ProjectId! });
        store.setFolders(id, { folder: setup.folder, home: setup.home });
        if (pages.current("project", id) === null) pages.addVersion({ page: "project", projectId: id, name: setup.name, body: projectBody(setup.purpose), by: "start", suggestedBy: null, label: "The text it started with" });
        tell(store, id);
      });
      reached("on the list");
    }
    // It reads its files when its first turn starts, so they have to be there by then.
    files.write(id);
    reached("files written");
    await this.#ask(() => gate.hello(id));
    reached("hello sent");
    note("done", "step = 'done'");
  }

  /** Made beside its place and then moved there, so a folder in that place is either finished or someone else's. */
  async #makeFolder({ id, folder }: Setup) {
    const { reached = () => {} } = this.#o, parent = dirname(folder), draft = join(parent, `.coordinator-ui-${id}`);
    if (about(folder) === null) {
      mkdirSync(parent, { recursive: true });
      mkdirSync(draft, { recursive: true });
      reached("folder drafted");
      await git(draft, "init", "-q");
      reached("repo made");
      // T3 can't make a worktree from a repo without a commit.
      if (!(await git(draft, "rev-parse", "-q", "--verify", "HEAD").then(() => true, () => false))) {
        const known = await git(draft, "config", "user.name").then(() => git(draft, "config", "user.email")).then(() => true, () => false);
        const who = known ? [] : ["-c", "user.name=Coordinator", "-c", "user.email=coordinator@localhost"];
        await git(draft, ...who, "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "Start");
      }
      reached("commit made");
    }
    if (about(folder) === null) {
      renameSync(draft, folder);
      reached("folder made");
    } else {
      if (!statSync(folder).isDirectory()) throw new Problem("There’s a file in this folder’s place.");
      // Only the app's own draft, with nothing in it but its empty repo.
      rmSync(draft, { recursive: true, force: true });
    }
  }

  /** The folder's own ID is noted before it gets its name, so the app only ever writes in the one it made. */
  #makeHome(setup: Setup) {
    const { store: { pages }, homes, reached = () => {} } = this.#o, root = settled(homes), draft = join(root, `.coordinator-ui-${setup.id}`);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const known = pages.get("SELECT * FROM homes WHERE projectId = ?", setup.id), folderAt = (path: string) => about(path)?.isDirectory() ? idOf(path) : null;
    if (known && folderAt(known.folder) === known.folderId) return;
    mkdirSync(draft, { recursive: true, mode: 0o700 });
    reached("coordinator's folder drafted");
    const home = about(setup.home) === null ? setup.home : this.#freeHome(setup.name);
    pages.write(() => {
      pages.run("UPDATE setups SET home = ? WHERE id = ?", home, setup.id);
      pages.setHome({ projectId: setup.id, folder: home, folderId: idOf(draft), kept: null });
    });
    reached("coordinator's folder noted");
    renameSync(draft, home);
    reached("coordinator's folder made");
  }

  /** Lost answers are normal, and asking again is safe, so a few tries come before the user hears of it. */
  async #ask<T>(work: () => Promise<T>): Promise<T> {
    const { delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()) } = this.#o;
    for (const wait of [...WAITS, null]) {
      try {
        return await work();
      } catch (error) {
        if (error instanceof Declined || this.#stopped || isHere(error)) throw error;
        if (wait === null) throw new Problem("T3 can’t be reached. Open T3 Code, then try again.");
        await delay(wait);
      }
    }
    throw new Error("unreachable");
  }
}

/** Where a typed folder really is. Throws if no project can go there. */
export function placeOf({ store, user, dir, homes, teamHome }: Pick<Options, "store" | "user" | "dir" | "homes" | "teamHome">, typed: string): { folder: string; isNew: boolean } {
  const no = (message: string) => new Refusal("folder", message), text = typed.trim();
  if (!/^(~?\/|~$)/.test(text) || text.includes("\0")) throw no("Start the folder with / or ~/.");
  let folder: string, is: ReturnType<typeof statSync> | null = null;
  try {
    folder = real(resolve(text.startsWith("~") ? join(user, text.slice(1)) : text));
    try { is = statSync(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  } catch (error) {
    throw no((error as NodeJS.ErrnoException).code === "ENOTDIR" ? "That’s a file, not a folder." : "This app can’t write there.");
  }
  if (is && !is.isDirectory()) throw no("That’s a file, not a folder.");
  if (isIn(real(user), folder)) throw no("Choose a folder inside your home folder, not the whole of it.");
  const { pages } = store, others = [...store.projects().map((project) => ({ id: project.id, name: project.name, ...store.folders(project.id) })), ...pages.setups()];
  const theirs = [dir, homes, ...names().theirs.map((name) => join(user, name)), ...pages.homes().map((home) => home.folder), ...others.map((other) => other.home)].filter((path) => path !== null).map(settled);
  if (theirs.some((path) => isIn(folder, path) || isIn(path, folder))) throw no("That folder belongs to a coordinator. Choose another one.");
  if ([teamHome ?? join(user, names().teams)].map(settled).some((path) => isIn(folder, path))) throw no("That’s where the teams keep their own things. Choose another folder.");
  const at = others.find((other) => other.folder !== null && same(settled(other.folder)) === same(folder));
  if (at) throw no(`${store.named(at)} already works in that folder.`);
  let there = folder;
  while (about(there) === null) there = dirname(there);
  try { accessSync(there, constants.W_OK | constants.X_OK); } catch { throw no("This app can’t write there."); }
  return { folder, isNew: is === null };
}

export function check<T>(field: Field, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw error instanceof Problem ? new Refusal(field, error.message) : error;
  }
}
/** A folder as the user would write it. */
export const short = (path: string, user: string) => (path === user ? "~" : isIn(path, user) ? `~${path.slice(user.length)}` : path);
export const settled = (path: string) => { try { return real(path); } catch { return path; } };

/** Git works on the folder it's given, whatever the app was started from. */
function git(folder: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") || key.startsWith("GIT_CONFIG")));
  return run("git", args, { cwd: folder, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, timeout: 30_000 });
}

/** Trouble with a file or with the app itself, which T3 has no part in. */
const isHere = (error: any) => typeof error.path === "string" || error.code === "ERR_SQLITE_ERROR" || error instanceof NotAllowed;

function problemOf(error: unknown, step?: Setup["step"]): string {
  if (error instanceof Problem) return error.message;
  if (error instanceof Declined) return step === "t3" ? "T3 didn’t make a project for this folder." : "T3 didn’t start the coordinator.";
  const { code, syscall, cmd } = error as { code?: string | number; syscall?: string; cmd?: string };
  if (syscall?.startsWith("spawn") || cmd?.startsWith("git")) return "Git couldn’t make a repo here. Check that git works in Terminal.";
  if (syscall === "stat" && (code === "ENOENT" || code === "ENOTDIR")) return step === "coordinator" ? "The coordinator’s folder isn’t there any more." : "This folder isn’t there any more.";
  if (syscall === "stat" && step === "t3") return "This app can’t open this folder.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "This app can’t write there.";
  if (code === "ENOSPC") return "This Mac’s disk is full.";
  if (step === "folder") return "This folder couldn’t be made.";
  return step === "coordinator" ? "The coordinator’s files couldn’t be written." : "Something went wrong in this app.";
}
