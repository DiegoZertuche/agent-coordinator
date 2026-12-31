import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { isDeepStrictEqual, parseArgs, promisify } from "node:util";
import { instructions } from "./adopt.ts";
import { ROOT, Service, autostart, clearStarts, mayStart } from "./autostart.ts";
import { build } from "./build.ts";
import { NO_T3, config as readConfig, t3Env, type Config } from "./config.ts";
import { names } from "./copy.ts";
import { Device, SCOPES, SignedOut } from "./device.ts";
import { nameTaken, taken as takenBy } from "./instructions.ts";
import { isIn, settled } from "./setup.ts";
import { Log } from "./log.ts";
import tooOld from "./node-version.cjs";
import { parts } from "./parts.ts";
import { askRunning, awaitRunning } from "./running.ts";
import { newerNode, ownerOf, quoted, writeStarter } from "./starter.ts";
import { NO_PROJECTS, Store, privateFolder } from "./store.ts";
import { connect, Unreachable, type Connection } from "./t3.ts";
import { Teams, inSession } from "./teams.ts";
import { Tailscale } from "./tailscale.ts";
import { readThreadId } from "./thread-id.ts";

export type Io = { print(text: string): void; open(url: string): void; ask(question: string): Promise<string> };

const EXPLAIN = `This app needs a connection to T3 Code. You only do this once.
With it, the app can read every thread in T3 and send messages to it, so it can run commands on this Mac.
The app itself only uses the projects on its own list. You can end the connection in T3 under Settings → Sharing & access.`;

/** Gets a code from T3's own command and trades it at once for a sign-in of this app's own. */
export async function pair(config: Config, { print }: Io): Promise<boolean> {
  if (config.t3Url === null) { print(NO_T3); return false; }
  let code: string;
  try {
    const args = ["auth", "pairing", "create", "--json", "--ttl", "5m", "--label", names().inT3, ...SCOPES.flatMap((scope) => ["--scope", scope])];
    const { stdout } = await promisify(execFile)(config.t3Command, args, { timeout: 60_000, env: t3Env(config.t3Home) });
    code = JSON.parse(stdout).credential;
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    print(missing ? "The t3 command isn't installed, so this app can't pair with T3." : "The t3 command couldn't make a pairing code. Is T3 Code up to date?");
    return false;
  }
  try {
    await Device.pair(code, config.t3Url, config.dir);
  } catch (error) {
    const off = /can't be reached/.test((error as Error).message);
    print(off ? "T3 isn't running. Open T3 Code, then run this again." : (error as Error).message);
    return false;
  }
  print("Paired with T3.");
  return true;
}

/** Pairs with T3 if that hasn't happened, after asking. */
async function paired(config: Config, io: Io): Promise<boolean> {
  privateFolder(config.dir);
  if (config.t3Url === null) { io.print(NO_T3); return false; }
  if (Device.load(config.t3Url, config.dir) !== null) return true;
  io.print(EXPLAIN);
  const answer = await io.ask("Connect to T3 now? (yes/no) ");
  if (/^y(es)?$/i.test(answer.trim())) return pair(config, io);
  io.print("Nothing was connected.");
  return false;
}

const USAGE = "Use it like this: npm run add -- --name <name> --thread <the coordinator's thread ID or link> [--project <the T3 project ID its builders use>]\nFor a team that you started: npm run add -- --name <name> --team <its folder>";

/** Only the user's tap in the app brings one back. */
const AWAY = " It's archived, and you can bring it back in the app.";

/** Puts a project on the list, once T3 has confirmed that its thread and T3 project exist. A running app shows it at once. */
export async function add(config: Config, args: string[], io: Io, open: (config: Config) => Promise<Connection> = connect): Promise<boolean> {
  const refuse = (line: string) => {
    io.print(line);
    return false;
  };
  let given: { name?: string; thread?: string; project?: string; team?: string };
  try {
    given = parseArgs({ args, options: { name: { type: "string" }, thread: { type: "string" }, project: { type: "string" }, team: { type: "string" } } }).values;
  } catch {
    return refuse(USAGE);
  }
  const name = given.name?.trim();
  if (name && given.team?.trim() && given.thread === undefined && given.project === undefined) return addTeam(config, name, given.team.trim(), io);
  if (!name || !given.thread?.trim() || given.team !== undefined) return refuse(USAGE);
  const found = readThreadId(given.thread);
  if (found === null) return refuse("That isn't a thread ID or a link to a thread in T3.");
  const { threadId, environmentId } = found;
  if (!(await paired(config, io))) return false;

  let connection: Connection;
  try {
    connection = await open(config);
  } catch (error) {
    return refuse(
      error instanceof Unreachable ? "T3 isn't running. Open T3 Code, then run this again."
      : error instanceof SignedOut ? "T3 signed this app out. Run npm run pair, then run this again."
      : (error as Error).message);
  }
  try {
    if (environmentId !== undefined && environmentId !== connection.environmentId) return refuse("That thread is in the T3 of another computer.");
    const [projects, threads] = await Promise.all([connection.t3.projects(), connection.t3.threads()]);
    const thread = threads.find((entry) => entry.id === threadId);
    if (thread === undefined) return refuse("T3 has no thread with that ID.");
    const t3ProjectId = given.project?.trim() ?? thread.projectId;
    if (!projects.some((entry) => entry.id === t3ProjectId)) return refuse("T3 has no project with that ID.");

    const store = new Store(config.dir);
    const list = store.projects(), before = list.find((entry) => entry.threadId === threadId);
    const after = { id: before?.id ?? randomUUID(), name, t3ProjectId, threadId, threadProjectId: thread.projectId };
    const other = [...list, ...store.teams()].find((entry) => entry.name === name && entry !== before), taken = other && takenBy(store, other), away = before && store.isArchived(before.id) ? AWAY : "";
    const root = (id: string) => projects.find((entry) => entry.id === id)?.workspaceRoot ?? null, folder = root(t3ProjectId);
    const team = folder === null ? undefined : store.teams().find(({ repo }) => isIn(settled(folder), settled(repo))), theirs = team && store.named(team);
    if (!taken && !team) {
      store.addProject(after);
      store.setFolders(store.idFor(threadId)!, { folder, home: root(thread.projectId) });
    }
    store.close();
    if (theirs) return refuse(`${theirs} works in that project's folder, and it's a team. A project has either a team or just a coordinator.`);
    if (taken) return refuse(taken);
    const coord = quoted(writeStarter(config.dir));
    io.print(before === undefined ? `Added ${name}. Start the app with npm start, if it isn't running.\nIts coordinator keeps the list with this command. Tell it to run it once, and it explains itself:\n${coord}` : isDeepStrictEqual(before, after) ? `${name} is already on the list.${away}` : `Changed ${name}.${away}`);
    return true;
  } finally {
    await connection.close();
  }
}

/** Puts a team on the list that someone started with agent-team. It has to be there, and nothing about it changes. */
async function addTeam(config: Config, given: string, folder: string, { print }: Io): Promise<boolean> {
  const refuse = (line: string) => {
    print(line);
    return false;
  };
  const name = given.normalize();
  if (/[\0-\x1f\x7f\u2028\u2029]/.test(name)) return refuse("A name has to fit on one line.");
  if ([...name].length > 40) return refuse("A name can have at most 40 letters.");
  if (!/^(\/|~\/|~$)/.test(folder)) return refuse("Give the team's folder in full, starting with / or ~/.");
  privateFolder(config.dir);
  const store = new Store(config.dir), door = new Teams({ store, home: config.teamHome });
  try {
    const found = await door.find(folder.startsWith("~") ? join(homedir(), folder.slice(1)) : folder).catch(() => null);
    if (!found?.there) return refuse("There is no team in that folder. New project in the app makes one there.");
    const solo = store.projects().find(({ id }) => { const at = store.folders(id).folder; return at !== null && isIn(settled(at), found.repo); });
    if (solo) return refuse(`${store.named(solo)} works in that folder, and it's just a coordinator. A project has either a team or just a coordinator.`);
    const before = store.teams().find((team) => team.place === found.place), taken = nameTaken(store, name, before?.id);
    if (taken) return refuse(taken);
    store.addTeam({ name, repo: found.repo, place: found.place });
    print(before === undefined ? `Added ${name}. Start the app with npm start, if it isn't running.` : `${before.name === name ? `${name} is already on the list.` : `Changed ${name}.`}${store.isArchived(before.id) ? AWAY : ""}`);
    return true;
  } finally {
    await door.stop();
    store.close();
  }
}

/** Takes a project off this app's list, also when its thread no longer exists. T3 isn't asked or changed. */
export function remove(config: Config, args: string[], { print }: Io): boolean {
  let name: string | undefined;
  try {
    name = parseArgs({ args, options: { name: { type: "string" } } }).values.name?.trim();
  } catch {}
  if (!name) {
    print("Use it like this: npm run remove -- --name <name>");
    return false;
  }
  const store = new Store(config.dir), removed = store.removeProject(name), team = store.removeTeam(name);
  store.close();
  print(removed ? `Removed ${name} from this app's list. Its thread in T3 stays as it is.` : team ? `Removed ${name} from this app's list. The team itself goes on as it is.` : `There is no project called ${name}.`);
  return removed || team;
}

const WHY: Record<string, string> = { missing: "the tailscale command isn't there", stopped: "Tailscale is off", "no-https": "Tailscale has no secure addresses" };

/** Signs out all phones and takes the app's address away, also while the app isn't running. A running one notices by itself. */
export async function phone(config: Config, args: string[], { print }: Io): Promise<boolean> {
  if (args.join(" ") !== "off") {
    print("To add a phone, choose “Add a phone” in the app. To sign out all phones and take the app's address out of Tailscale: npm run phone -- off");
    return false;
  }
  const store = new Store(config.dir), port = store.setting("httpsPort");
  try {
    const phones = store.devices.list().filter(({ door }) => door === "phone");
    for (const { id } of phones) store.devices.out(id);
    const said = phones.length === 0 ? "No phone is signed in" : `Signed out ${phones.length} phone${phones.length === 1 ? "" : "s"}`;
    if (port === null) {
      print(`${said}${phones.length === 0 ? ", and" : "."} Tailscale has no address of this app.`);
      return true;
    }
    const tailscale = new Tailscale({ command: config.tailscale, store, port: config.phonePort, needed: () => false, door: { open: async () => true, close: async () => {} } });
    const reach = await tailscale.withdraw();
    if (reach.state !== "trouble") {
      print(`${said}. The app's address is gone from Tailscale.`);
      return true;
    }
    print(`${said}. The app's address couldn't be removed, because ${WHY[reach.why] ?? "Tailscale didn't do it"}. ${reach.why === "stopped" ? "Turn it on and run" : "Run"} this again, or run: tailscale serve --yes --https=${port} --set-path=/ off`);
    return false;
  } finally {
    store.close();
  }
}

/** With `background`, macOS started it: nobody sees what it says, so it asks nothing and makes no link. Gives null when there is nothing left to run. */
export async function start(config: Config, io: Io, { background = false, root = ROOT, patience = 20_000 }: { background?: boolean; root?: string; patience?: number } = {}): Promise<{ stop(): Promise<void> } | null> {
  const show = (link: string) => {
    io.print(`Open this link to sign in. It works once, for 10 minutes:\n${link}`);
    io.open(link);
  };
  privateFolder(config.dir);
  const socket = join(config.dir, "app.sock");
  const service = background || config.launchAgents === undefined ? null : new Service(config), now = build(root);
  /** Lets macOS start it, and opens a link as soon as it answers. */
  const inBackground = async (again: boolean) => {
    clearStarts(config.dir);
    const next = (await service!.start(again)) ? await awaitRunning(socket, (running) => running.build === now, patience) : null;
    if (next) show(next.link);
    else io.print(`The app didn't start. What went wrong is in ${join(config.dir, "app.log")}.`);
    return null;
  };
  const running = await askRunning(socket);
  if (running !== null) {
    const old = running.build !== now, can = old && running.background && service !== null && service.startsHere(root) && (await service.isOn());
    if (background || !can) io.print(`The app is already running.${old && !background ? running.background ? " It's in another folder, or an older version. To set it right: npm run autostart -- on" : " It's an older version. To get the new one, stop it there with Ctrl+C and run npm start again." : ""}`);
    if (background) return null;
    if (can) {
      io.print("The app was updated, so it starts again.");
      return inBackground(true);
    }
    show(running.link);
    return null;
  }
  if (background && (config.t3Url === null || Device.load(config.t3Url, config.dir) === null)) {
    io.print(`The app isn't connected to T3. Run npm start in ${root}.`);
    return null;
  }
  if (!(await paired(config, io))) return null;
  if (service && (await service.isOn())) {
    if (service.startsHere(root)) return inBackground(false);
    io.print("The app has moved, so it doesn't start with the Mac any more. To set it right, stop it and run: npm run autostart -- on");
  }

  const store = new Store(config.dir);
  // Each problem is said once, and again only after it was solved.
  const said = new Map<string, string>();
  const onProblem = (what: string) => (id: string, error: Error | null) => {
    const key = `${what} ${id}`;
    // The log is kept, so what an error says stays out of it.
    if (error && said.get(key) !== error.message) io.print(`${what} ${store.projects().find((project) => project.id === id)?.name ?? "a project"}'s coordinator${background ? "." : `: ${error.message}`}`);
    if (error) said.set(key, error.message);
    else said.delete(key);
  };
  const { web, ...app } = parts({ store, connect: () => connect(config), port: config.port, phone: { port: config.phonePort, tailscale: config.tailscale ?? null }, dir: config.dir, homes: config.homes, teamHome: config.teamHome, t3Home: config.teamT3Home, user: homedir(), coord: quoted(writeStarter(config.dir)), onProblem, log: background ? io.print : undefined, post: config.pushes ? fetch : undefined });
  try {
    await web.listen();
  } catch (error) {
    store.close();
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    io.print(`Port ${config.port} is in use by another program.`);
    if (background) throw error; // macOS tries again
    return null;
  }
  const unwatch = store.board.watch();
  app.start();

  // A second start asks here for a new sign-in link. Only this user can open the file.
  rmSync(socket, { force: true });
  const door = createServer((client) => client.on("error", () => {}).end(`${web.signInLink()}\n${JSON.stringify({ build: now, background })}\n`));
  await new Promise<void>((resolve, reject) => door.once("error", reject).listen(socket, resolve));
  chmodSync(socket, 0o600);

  if (!background) {
    show(web.signInLink());
    if (store.projects().length + store.teams().length === 0) io.print(NO_PROJECTS);
  }
  return {
    async stop() {
      door.close();
      unwatch();
      await app.stop();
      store.close();
    },
  };
}

const COMMANDS = `In the app's folder:
  npm start                  starts the app and opens it
  npm run add                puts a coordinator or a team you already have on the list
  npm run instructions       gives that coordinator its files from the app
  npm run remove             takes a project off the list
  npm run phone -- off       signs out all phones
  npm run autostart -- on    starts the app with the Mac, and off ends that
  npm run pair               connects the app to T3 again
  npm run demo               shows the app with made-up projects
More about each one: docs/using-it.md`;
const NAMES = ["start", "add", "instructions", "remove", "phone", "autostart", "pair"];

/** What to say instead of doing anything: for a call for help, and for a word that nothing here knows. Commands with options of their own check those themselves. */
function instead([command = "start", ...rest]: string[]): { text: string; code: number } | null {
  if ([command, ...rest].some((word) => word === "--help" || word === "-h") || command === "help" || rest[0] === "help") return { text: COMMANDS, code: 0 };
  const unknown = !NAMES.includes(command) ? command : command === "start" ? rest.find((word) => word !== "--background") : command === "pair" ? rest[0] : undefined;
  return unknown === undefined ? null : { text: `The app doesn't know "${unknown}", so it did nothing.\n${COMMANDS}`, code: 1 };
}

/** An agent that tries something in a checkout or a worktree would take the user's data along, and bring it to that version. Whoever names a folder means it, and the user may have moved the app. */
function notHere({ dir }: Config, env = process.env): string | null {
  const owner = env.COORDINATOR_DIR || !(inSession() || env.T3CODE_THREAD_ID) ? null : ownerOf(dir);
  return owner === null ? null : `An agent started this in ${ROOT}, and the data in ${dir} belongs to ${owner ? `the app in ${owner}` : "an app that isn't this one"}. So it did nothing.
To try the app with made-up projects: npm run demo. Or name an empty folder for its data: COORDINATOR_DIR=<folder>`;
}

/** With npm start one Ctrl+C arrives twice: from the terminal, and a few milliseconds later from npm, which passes it on. */
const SAME_PRESS = 500;

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const other = instead(process.argv.slice(2));
  if (other) {
    console.log(other.text);
    process.exit(other.code);
  }
  const config = readConfig(), no = notHere(config);
  if (no) {
    console.log(no);
    process.exit(1);
  }
  const io: Io = {
    print: (text) => console.log(text),
    open: (url) => void (process.env.COORDINATOR_NO_BROWSER || execFile("open", [url], () => {})),
    ask: async (question) => {
      const input = createInterface({ input: process.stdin, output: process.stdout });
      return input.question(question).finally(() => input.close());
    },
  };
  if (process.argv[2] === "pair") {
    process.exitCode = (await pair(config, io)) ? 0 : 1;
  } else if (process.argv[2] === "add") {
    process.exitCode = (await add(config, process.argv.slice(3), io)) ? 0 : 1;
  } else if (process.argv[2] === "phone") {
    process.exitCode = (await phone(config, process.argv.slice(3), io)) ? 0 : 1;
  } else if (process.argv[2] === "autostart") {
    process.exitCode = (await autostart(config, process.argv.slice(3), io)) ? 0 : 1;
  } else if (process.argv[2] === "instructions") {
    process.exitCode = (await instructions(config, process.argv.slice(3), io)) ? 0 : 1;
  } else if (process.argv[2] === "remove") {
    process.exitCode = remove(config, process.argv.slice(3), io) ? 0 : 1;
  } else {
    const background = process.argv.includes("--background"), log = new Log(join(config.dir, "app.log"));
    if (background) {
      // A start script from before it checked the Node itself. Trying again wouldn't help.
      const old = tooOld(process.versions.node, newerNode(ROOT));
      if (old) {
        log.line(old);
        process.exit(0);
      }
      // A crash ends it with a failure, and macOS starts it again.
      process.on("uncaughtException", (error) => { log.crash(error); process.exit(1); });
      if (!mayStart(config.dir)) {
        log.line("The app stopped unexpectedly 5 times in 10 minutes, so it stays off until the next login. To start it now: npm start");
        process.exit(0);
      }
    }
    const app = await start(config, background ? { print: (text) => log.line(text), open: () => {}, ask: async () => "no" } : io, { background });
    if (app) {
      io.print("The app is running. Press Ctrl+C to stop it.");
      let stopping: number | null = null;
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        process.on(signal, () => {
          if (stopping !== null) {
            if (performance.now() - stopping > SAME_PRESS) process.exit(1);
            return;
          }
          stopping = performance.now();
          void app.stop().finally(() => {
            if (background) clearStarts(config.dir);
            process.exit(0);
          });
        });
      }
    } else if (background) clearStarts(config.dir);
  }
}
