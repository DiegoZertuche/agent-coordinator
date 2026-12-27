// Gives a coordinator that was there before the app its files from the app, and can take them back.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Config } from "./config.ts";
import { COPY, names } from "./copy.ts";
import { Files } from "./files.ts";
import { FILES, Home, idOf } from "./home.ts";
import type { Io } from "./main.ts";
import type { Home as Known } from "./pages.ts";
import { day, projectBody } from "./render.ts";
import { isIn, settled } from "./setup.ts";
import { quoted, writeStarter } from "./starter.ts";
import { Store, type Project } from "./store.ts";
import { connect, Unreachable, type Connection } from "./t3.ts";

const USAGE = `Use it like this: npm run instructions -- --name <name> --for "<what the project is for, in one sentence>"\nTo go back: npm run instructions -- --name <name> --undo`;
/** A folder that is being changed is noted under this name, so that a running app leaves it alone. */
const moving = (projectId: string) => `moving:${projectId}`;

type Given = Pick<Config, "dir"> & Partial<Config> & { user?: string };

export async function instructions(config: Given, args: string[], io: Io, open: (config: Config) => Promise<Connection> = connect, reached: () => void = () => {}): Promise<boolean> {
  const refuse = (line: string) => { io.print(line); return false; };
  let given: { name?: string; for?: string; undo?: boolean };
  try {
    given = parseArgs({ args, options: { name: { type: "string" }, for: { type: "string" }, undo: { type: "boolean" } } }).values;
  } catch {
    return refuse(USAGE);
  }
  const name = given.name?.trim().normalize().toLowerCase();
  if (!name) return refuse(USAGE);
  const store = new Store(config.dir), { pages } = store;
  try {
    const project = store.projects().find((entry) => entry.name.normalize().toLowerCase() === name);
    if (!project) return refuse(`There is no project called ${given.name!.trim()}.`);
    const begun: Known | undefined = pages.get("SELECT * FROM homes WHERE projectId = ?", moving(project.id));
    if (given.undo) return await undo(store, project, begun, io, reached);

    const has = pages.home(project.id), files = new Files({ store, coord: quoted(writeStarter(config.dir)) });
    if (has) {
      files.write(project.id);
      io.print(`${project.name}'s coordinator already has its files from the app, in ${has.folder}.`);
      return true;
    }
    if (!given.for?.trim() && pages.current("project", project.id) === null) return refuse(`Say what the project is for, with --for.\n${USAGE}`);
    const where = await placesOf(config, project, open);
    if (typeof where === "string") return refuse(where);
    const problem = problemWith(store, project, where, config.user ?? homedir());
    if (problem) return refuse(problem);

    const home = Home.open({ folder: where.home, folderId: idOf(where.home) })!, old = FILES.filter((file) => home.mark(file) !== "missing");
    if (!begun) {
      io.print(`${project.name}'s coordinator runs in ${where.home}.\nThe app will write these files there and keep them up to date: ${FILES.join(", ")}.${old.length ? `\nWhat's there under these names moves into kept/: ${old.join(", ")}.` : ""}`);
      if (!/^y(es)?$/i.test((await io.ask("Go on? (yes/no) ")).trim())) return refuse("Nothing was changed.");
    }
    const kept = begun?.kept ?? newName(home);
    if (!begun) pages.setHome({ projectId: moving(project.id), folder: where.home, folderId: idOf(where.home), kept });
    reached();
    for (const file of FILES) if (home.move(file, kept)) reached();
    pages.write(() => {
      store.setFolders(project.id, where);
      if (pages.current("project", project.id) === null) pages.addVersion({ page: "project", projectId: project.id, name: project.name, body: projectBody(given.for!), by: "start", suggestedBy: null, label: "The text it started with" });
      pages.run("DELETE FROM files WHERE projectId = ?", project.id);
      pages.setHome({ projectId: project.id, folder: where.home, folderId: idOf(where.home), kept });
      pages.run("DELETE FROM homes WHERE projectId = ?", moving(project.id));
    });
    reached();
    files.write(project.id);
    const were = home.names(kept);
    io.print([
      `${project.name}'s coordinator now has its files from the app, in ${where.home}.`,
      ...(were.length ? [`Kept as they were, in ${where.home}/kept/${kept}:\n  ${were.join(", ")}`] : []),
      `Its coordinator gets a note while the app runs.${were.includes("status.md") ? " Ask it to bring what's still open in the old status.md into coord." : ""}`,
      `To go back: npm run instructions -- --name ${quoted(project.name)} --undo`,
    ].join("\n"));
    return true;
  } finally {
    store.close();
  }
}

async function undo(store: Store, project: Project, begun: Known | undefined, io: Io, reached: () => void): Promise<boolean> {
  const { pages } = store, known = begun ?? pages.home(project.id), kept = known?.kept ?? null;
  // A coordinator the app made has nothing to go back to.
  if (!known || kept === null) { io.print(`${project.name}'s coordinator has no files from before the app.`); return false; }
  const home = Home.open(known), ours = fromApp(kept);
  if (home === null) { io.print(`${known.folder} isn't there any more, or is another folder now.`); return false; }
  if (!begun) {
    io.print(`In ${known.folder}, the app's files move into kept/, and the ones from before come back.`);
    if (!/^y(es)?$/i.test((await io.ask("Go on? (yes/no) ")).trim())) { io.print("Nothing was changed."); return false; }
    pages.write(() => {
      pages.run("DELETE FROM homes WHERE projectId = ?", project.id);
      pages.setHome({ ...known, projectId: moving(project.id) });
    });
  }
  reached();
  for (const file of FILES) {
    // Once the app's own is in kept/, what stands here is the one from before.
    if (!home.names(ours).includes(file) && home.move(file, ours)) reached();
    if (home.moveBack(file, kept)) reached();
  }
  pages.write(() => {
    for (const table of ["files", "told", "notes"]) pages.run(`DELETE FROM ${table} WHERE projectId = ?`, project.id);
    pages.run("UPDATE kept SET doneAt = ? WHERE projectId = ? AND doneAt IS NULL", Date.now(), project.id);
    pages.run("UPDATE outside SET state = 'left' WHERE projectId = ? AND state = 'open'", project.id);
    pages.run("DELETE FROM homes WHERE projectId = ?", moving(project.id));
  });
  io.print(`${known.folder} is as it was before. The app's files are in ${known.folder}/kept/${ours}.\nAn open chat still knows the app's texts until it's compacted or restarted.`);
  return true;
}

/** Where the coordinator runs and where its project's work happens, as T3 has it now. */
async function placesOf(config: Given, project: Project, open: (config: Config) => Promise<Connection>): Promise<{ folder: string; home: string } | string> {
  let connection: Connection;
  try {
    connection = await open(config as Config);
  } catch (error) {
    return error instanceof Unreachable ? "T3 isn't running. Open T3 Code, then run this again." : (error as Error).message;
  }
  try {
    const [projects, threads] = await Promise.all([connection.t3.projects(), connection.t3.threads()]);
    const root = (id: string) => projects.find((entry) => entry.id === id)?.workspaceRoot, thread = threads.find((entry) => entry.id === project.threadId);
    const home = thread?.worktreePath ?? root(project.threadProjectId), folder = root(project.t3ProjectId);
    return home && folder && thread ? { home: settled(home), folder: settled(folder) } : "T3 doesn't have this coordinator's thread or its projects any more.";
  } finally {
    await connection.close();
  }
}

/** Claude Code also loads the files of the folders around the one it runs in, so workers must never run in or below this one. */
function problemWith(store: Store, project: Project, { home, folder }: { home: string; folder: string }, user: string): string | null {
  try { if (!statSync(home).isDirectory()) throw new Error(); } catch { return `${home} isn't a folder that's there.`; }
  if (isIn(settled(user), home)) return `This coordinator runs in ${home}. That's the home folder or one around it, so everything there would read the coordinator's files. Move it to a folder of its own first.`;
  if (names().theirs.some((name) => isIn(home, settled(join(user, name)))) || (COPY && namesTheirs(home))) return `${home} belongs to the real app, and this is a copy of it. Nothing was changed.`;
  const others = store.projects().filter((entry) => entry.id !== project.id);
  const near = [folder, ...others.map((entry) => store.folders(entry.id).folder)].find((path) => path !== null && (isIn(settled(path), home) || isIn(home, settled(path))));
  if (near) return `This coordinator runs in ${home}. That's ${near === folder ? "the project's own folder" : "another project's own folder"}, or in or around it, so workers would read the coordinator's files. Move it to a folder of its own first.`;
  const theirs = store.pages.homes().find((entry) => entry.projectId !== project.id && idOf(home) === entry.folderId);
  return theirs ? `${others.find((entry) => entry.id === theirs.projectId)!.name}'s coordinator already uses ${home}.` : null;
}

/** Whether a file there names the real app's own `coord`, as it writes in each status.md. */
function namesTheirs(folder: string): boolean {
  const home = Home.open({ folder, folderId: idOf(folder) });
  return home !== null && FILES.some((file) => { const is = home.read(file); return typeof is === "object" && is.text.includes(`/${names("").data}/coord`); });
}

function stamp(): string {
  const now = new Date(), two = (n: number) => String(n).padStart(2, "0");
  return `${day(now.getTime())} ${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join(".")}`;
}
/** Never a folder from an earlier time. */
function newName(home: Home): string {
  for (let n = 1; ; n++) {
    const name = `${stamp()}${n > 1 ? ` ${n}` : ""} before the app`;
    if (![name, fromApp(name)].some((folder) => home.hasKept(folder))) return name;
  }
}
const fromApp = (kept: string) => kept.replace(/before the app$/, "from the app");
