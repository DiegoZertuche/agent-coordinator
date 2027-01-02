// New project with a team: a folder, the team's safety rules in it, and its coordinator, with a goal if the user gave one. agent-team does the work, and every step can be repeated,
// so it goes on after anything that stops it. What goes into the folder is said before the user's tap, and has to be the same when it happens.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fit, Problem } from "./board.ts";
import { NotAllowed } from "./gate.ts";
import { nameTaken } from "./instructions.ts";
import { check, isIn, placeOf, Refusal, settled, short } from "./setup.ts";
import type { Store, TeamSetup } from "./store.ts";
import { inTheWay, missing, NO_T3, whyNot } from "./team-words.ts";
import { SESSION, type Acted, type Teams } from "./teams.ts";

/** What stands in the form about a folder. `says` is what a team there would mean, and `no` what's in the way. `team` is one that's already there, which would only come on the list. `mark` changes with all of it. */
export type Looked = { folder: string; says: string[]; no: string | null; team: { goal: string | null } | null; mark: string };

type Options = {
  store: Store; teams: Teams; user: string; dir: string; homes: string; teamHome?: string;
  /** Where the last project's folder is. */
  parent: () => string;
  delay?: (ms: number) => Promise<void>;
  /** For tests, which stop it here. */
  reached?: (point: string) => void;
};
const OWN = [".git", ".team", ".claude", ".DS_Store"], MOST = 60;
const GOAL = 100_000;
/** Something changed between the look and the tap. */
export class Changed extends Problem {}

export class TeamSetups {
  #o: Options;
  #running = new Map<string, Promise<void>>();
  #stopped = false;

  constructor(options: Options) { this.#o = options; }

  /** Goes on with what was under way. One that failed waits for the user. */
  resume() {
    for (const setup of this.#o.store.teamSetups()) if (setup.problem === null) this.#start(setup.id);
  }
  stop() { this.#stopped = true; }
  /** Once nothing runs any more. */
  async idle() { await Promise.all(this.#running.values()); }

  /** Folders beside the last project's that no project works in yet, for whoever doesn't want to type one. */
  folders(): { name: string; folder: string }[] {
    const { store, user } = this.#o, parent = this.#o.parent(), used = [...store.projects().map(({ id }) => store.folders(id).folder), ...store.teams().map(({ repo }) => repo), ...store.teamSetups().map(({ folder }) => folder)].filter((path) => path !== null).map(settled);
    let all: string[] = [];
    try { all = readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map(({ name }) => name).sort((a, b) => a.localeCompare(b)); } catch {} // there may be none yet
    return all.flatMap((name) => {
      const folder = join(parent, name);
      try { placeOf(this.#o, folder); } catch { return []; }
      if (!existsSync(join(folder, ".git")) && ["HEAD", "objects", "refs"].every((part) => existsSync(join(folder, part)))) return []; // a bare repo has no files to work on
      return used.some((path) => isIn(settled(folder), path)) ? [] : [{ name, folder: short(folder, user) }];
    }).slice(0, MOST);
  }

  /** What making a team there would mean. Changes nothing. */
  async look(typed: string): Promise<Looked> { return (await this.#look(typed)).looked; }

  async #look(typed: string): Promise<{ looked: Looked; folder: string; isNew: boolean; repo: string; place: string | null; branch: string | null }> {
    const { teams, user } = this.#o, { folder, isNew } = placeOf(this.#o, typed), seen = await teams.look(folder);
    if (typeof seen.no === "string") throw new Problem(whyNot(seen as Acted, "This folder couldn’t be looked at."));
    const repo = seen.repo ?? folder, way = seen.no;
    this.#free(repo);
    const has = Boolean(seen.team), says: string[] = [], adds = seen.adds ?? [], open = seen.open ?? 0;
    const no = has ? (way?.why === "other" ? inTheWay(way) : null) : seen.missing?.length ? missing(seen.missing) : seen.t3 === false ? NO_T3 : way ? inTheWay(way) : isNew && seen.name === false ? inTheWay({ why: "name" })
      : isNew && seen.inside ? `This new folder would be inside the repo ${short(seen.inside, user)}. Use that one, or choose a place outside of it.` : null;
    if (seen.part) says.push(`This is a part of ${basename(repo)}, so the team works in all of ${short(repo, user)}.`);
    if (has) says.push("There’s already a team in this folder. It comes on your list and goes on as it is. Nothing in the folder changes.");
    else if (isNew) says.push("This makes a git repo there, with one commit: the team’s settings and its safety rules.");
    else if (!seen.git && way) {} // it won’t become one
    else if (!seen.git) says.push("This folder becomes a git repo, with one commit: the team’s settings and its safety rules. None of your files are in it.");
    else if (adds.length) says.push(`The team’s settings and its safety rules go into the folder, in one commit${seen.branch ? ` on ${seen.branch}` : ""}: ${adds.join(" and ")}.`);
    else says.push("This folder already has a team’s safety rules, so nothing is added.");
    if (!isNew && !has && (open > 0 || !seen.git) && !no) says.push(!seen.git || !seen.begun ? "Agents only get what’s committed, so commit the files that they need. Yours stay as they are." : `${open === 1 ? "One of your changes isn’t" : `${open} of your changes aren’t`} committed. Agents only get what’s committed, so they won’t see ${open === 1 ? "it" : "those"} until you commit ${open === 1 ? "it" : "them"}. Yours stay as they are.`);
    if (!has && !no) says.push("Nothing is put online.");
    const looked = { folder: short(folder, user), says, no, team: seen.team ? { goal: seen.team.goal } : null };
    const mark = createHash("sha256").update(JSON.stringify([folder, isNew, repo, no, has, adds, seen.git, seen.begun, seen.branch, open > 0])).digest("hex").slice(0, 16);
    return { looked: { ...looked, mark }, folder, isNew, repo, place: seen.place ?? null, branch: seen.branch ?? null };
  }

  /** A project has either a team or just a coordinator, and a folder only one project. */
  #free(repo: string, except?: string) {
    const { store } = this.#o, at = settled(repo), no = (message: string) => new Refusal("folder", message);
    const team = [...store.teams(), ...store.teamSetups().map(({ id, name, folder, repo }) => ({ id, name, repo: repo ?? folder }))].find((one) => one.id !== except && isIn(settled(one.repo), at) && isIn(at, settled(one.repo)));
    if (team) throw no(`${store.named(team)} already works in that folder.`);
    const solo = [...store.projects().map(({ id, name }) => ({ id, name, folder: store.folders(id).folder })), ...store.pages.setups()].find(({ folder }) => folder !== null && isIn(settled(folder), at));
    if (solo) throw no(`${store.named(solo)} works in that folder, and it’s just a coordinator. A project has either a team or just a coordinator.`);
  }

  /** Checks everything first. The same `id` is the same team, so a repeated tap makes nothing twice. `mark` is what the user saw about the folder. */
  begin(form: { id: string; name: string; goal: string; folder: string; mark: string }): Promise<void> {
    const under = this.#beginning.get(form.id) ?? this.#begin(form).finally(() => this.#beginning.delete(form.id));
    this.#beginning.set(form.id, under);
    return under;
  }
  /** Taps whose folder is still looked at. A second one is the same, and what the first one did is no change to the folder. */
  #beginning = new Map<string, Promise<void>>();
  async #begin({ id, name, goal, folder, mark }: { id: string; name: string; goal: string; folder: string; mark: string }) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Problem("That isn’t an ID for a project.");
    const { store } = this.#o, known = () => store.teamSetups().some((setup) => setup.id === id) || store.teams().some((team) => team.id === id);
    if (known()) return this.#start(id);
    const called = check("name", () => fit(name, "name", 40).normalize()), { looked, ...where } = await this.#look(folder);
    if (looked.no) throw new Refusal("folder", looked.no);
    if (looked.mark !== mark) throw new Changed("Something about this folder has changed. Read it again, and then start the team.");
    if (goal.length > GOAL) throw new Refusal("goal", "That’s too long for a goal. Shorten it, or put it in a file in the folder.");
    store.pages.write(() => {
      if (known()) return;
      const taken = nameTaken(store, called);
      if (taken) throw new Refusal("name", taken);
      this.#free(where.repo); // another window may have been faster
      if (looked.team) return void store.addTeam({ id, name: called, repo: where.repo, place: where.place! });
      store.pages.run("INSERT INTO teamSetups VALUES (?, ?, ?, ?, ?, 'folder', NULL, NULL, NULL, ?)", id, called, goal.trim(), where.isNew ? where.folder : where.repo, where.isNew ? 1 : 0, Date.now());
      if (where.branch !== null) store.pages.run("INSERT OR REPLACE INTO teamSetupBranches VALUES (?, ?)", id, where.branch);
    });
    if (!looked.team) this.#start(id);
  }

  /** The user tries a failed one again. */
  again(id: string) {
    const { store } = this.#o;
    if (this.#running.has(id) || store.pages.write(() => store.pages.run("UPDATE teamSetups SET problem = NULL WHERE id = ? AND step != 'done'", id)) === 0) return;
    this.#start(id);
  }
  /** The user gives a failed one up. Its folder, and a team that is there by now, stay as they are. False if it hasn't failed, or not any more. */
  takeOff(id: string): boolean {
    const { store } = this.#o;
    return store.pages.write(() => {
      const failed = store.teamSetups().find((setup) => setup.id === id && setup.problem !== null);
      if (!failed) return false;
      if (store.teams().some((team) => team.id === id)) store.removeTeam(failed.name);
      store.pages.run("DELETE FROM teamSetups WHERE id = ?", id);
      store.pages.run("DELETE FROM teamSetupBranches WHERE id = ?", id);
      return true;
    });
  }

  #start(id: string) {
    if (this.#stopped || this.#running.has(id)) return;
    this.#running.set(id, this.#run(id).catch(() => {}).finally(() => this.#running.delete(id)));
  }
  async #run(id: string) {
    const { store, reached = () => {} } = this.#o, now = () => store.teamSetups().find((setup) => setup.id === id);
    try {
      reached("begun");
      for (let setup = now(); setup && !this.#stopped; setup = now()) await this.#step(setup);
    } catch (error) {
      if (!this.#stopped) store.pages.write(() => store.pages.run("UPDATE teamSetups SET problem = ? WHERE id = ?", problemOf(error), id));
    }
  }

  async #step(setup: TeamSetup) {
    const { store, teams, teamHome, reached = () => {} } = this.#o, { id } = setup;
    const note = (point: string, sql: string, ...values: any[]) => {
      if (this.#stopped) throw new Error("The app is stopping.");
      store.pages.write(() => store.pages.run(`UPDATE teamSetups SET ${sql} WHERE id = ?`, ...values, id));
      reached(point);
    };
    const well = (done: Acted, or: string, place?: string | null) => { if (done.no) throw new Problem(whyNot(done, or, { place, home: teamHome })); return done; };
    if (setup.step === "folder") {
      if (setup.isNew) {
        mkdirSync(setup.folder, { recursive: true });
        reached("folder made");
        // Someone else may have put something there meanwhile, and the user was told that it's new.
        if (readdirSync(setup.folder).some((name) => !OWN.includes(name))) throw new Problem("There’s something in this folder now, and it was meant to be a new one. Take this off the list, and make the project again with the folder as it is.");
      }
      return note("folder noted", "step = 'rules'");
    }
    if (setup.step === "rules") {
      const { repo, place } = well(await teams.setUp(setup.folder, { repo: setup.folder, branch: setup.branch }), "The team’s safety rules couldn’t be added.");
      reached("rules added");
      if (this.#stopped) return;
      this.#free(repo!, id);
      store.pages.write(() => {
        store.addTeam({ id, name: setup.name, repo: repo!, place: place! });
        store.pages.run("UPDATE teamSetups SET step = 'coordinator', repo = ?, place = ? WHERE id = ?", repo!, place!, id);
        store.pages.run("DELETE FROM teamSetupBranches WHERE id = ?", id);
      });
      return reached("on the list");
    }
    well(await teams.act(id, { do: "start" }), "The team didn’t start.", setup.place);
    reached("started");
    // Left empty, nobody is told anything: the user writes in the chat what they want.
    if (setup.goal !== "") {
      await this.#say(setup);
      reached("goal sent");
    }
    note("done", "step = 'done'");
  }

  /** The goal goes out under one ID, so the team takes it once, however often this is tried. */
  async #say({ id, goal }: TeamSetup) {
    const { teams, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()) } = this.#o;
    for (const wait of [500, 1000, 2000, 4000, null]) {
      const reply = await teams.call(id, "goal", { text: goal, after: 0, of: teams.of(id).team?.self || undefined, reads: true, once: `setup:${id}` });
      if (reply.is === "done") return;
      if (reply.is === "refused") throw new Problem(reply.why === SESSION ? SESSION : reply.gone ? "This team already has another goal, so yours wasn’t sent." : "The team didn’t take the goal.");
      if (wait === null || this.#stopped) throw new Problem(reply.is === "down" ? "The team stopped before it got the goal." : "The team runs, but it didn’t answer when it was given the goal.");
      await delay(wait);
    }
  }
}

function problemOf(error: unknown): string {
  if (error instanceof Problem) return error.message;
  if (error instanceof NotAllowed) return "This team isn’t on the list any more.";
  const { code } = error as { code?: string };
  if (code === "EEXIST" || code === "ENOTDIR") return "There’s a file in this folder’s place.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "This app can’t write there.";
  if (code === "ENOSPC") return "This Mac’s disk is full.";
  if (code === "ENOENT") return "This folder isn’t there any more.";
  return "Something went wrong in this app.";
}
