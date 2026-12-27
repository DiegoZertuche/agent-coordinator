// Starts the app at each login and again after a crash, with macOS's own launchd. This is the only code that writes in
// ~/Library/LaunchAgents: one file, under one name.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findCommand } from "./command.ts";
import { NO_T3, type Config } from "./config.ts";
import { names } from "./copy.ts";
import { Device } from "./device.ts";
import { askRunning, awaitRunning } from "./running.ts";
import { appStarter, quoted, replaceFile } from "./starter.ts";

export const LABEL = names().label;
/** The folder of this app. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
/** Folders that macOS keeps from programs started by themselves. */
const PROTECTED = ["Desktop", "Documents", "Downloads"];
const CRASHES = 5, WITHIN = 10 * 60_000;

type Io = { print(text: string): void };
type Options = { root?: string; node?: string; env?: NodeJS.ProcessEnv; home?: string; patience?: number };

/** The app's service in launchd. */
export class Service {
  #command: string;
  readonly file: string;
  readonly script: string;
  readonly target: string;

  constructor(config: Pick<Config, "dir" | "launchctl" | "launchAgents">) {
    this.#command = config.launchctl;
    this.file = join(config.launchAgents, `${LABEL}.plist`);
    this.script = join(config.dir, "app");
    this.target = `gui/${process.getuid!()}/${LABEL}`;
  }

  async loaded(): Promise<boolean> { return (await this.#run("print", this.target)) !== null; }
  /** For this data folder. Another copy of the app can have its own. */
  async isOn(): Promise<boolean> { return existsSync(this.file) && readFileSync(this.file, "utf8") === plistOf(this.script) && (await this.loaded()); }
  /** Whether it starts the app in this folder. After a move it still points to the old one. */
  startsHere(root: string): boolean { return existsSync(this.script) && readFileSync(this.script, "utf8").includes(quoted(join(root, "src", "main.ts"))); }
  /** Turned off by the user in System Settings. */
  async turnedOff(): Promise<boolean> { return new RegExp(`"${LABEL}" => (disabled|true)`).test((await this.#run("print-disabled", dirname(this.target))) ?? ""); }
  async load(): Promise<boolean> { return (await this.#run("bootstrap", dirname(this.target), this.file)) !== null; }
  /** Stops it too. */
  async unload(): Promise<boolean> {
    await this.#run("bootout", this.target);
    for (let i = 0; i < 50; i++) {
      if (!(await this.loaded())) return true;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return false;
  }
  async start(again: boolean): Promise<boolean> { return (await this.#run("kickstart", ...(again ? ["-k"] : []), this.target)) !== null; }

  /** What it printed, or null if it failed. */
  #run(...args: string[]): Promise<string | null> {
    return new Promise((resolve) => execFile(this.#command, args, { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (error, out) => resolve(error ? null : out)));
  }
}

export async function autostart(config: Config, args: string[], { print }: Io, { root = ROOT, node = process.execPath, env = process.env, home = homedir(), patience = 20_000 }: Options = {}): Promise<boolean> {
  const say = (text: string, done = false) => { print(text); return done; };
  const service = new Service(config), { file, script } = service, what = args.join(" ");
  if (what === "off") {
    const loaded = await service.loaded();
    if (!loaded && !existsSync(file) && !existsSync(script)) return say("The app doesn't start with the Mac.", true);
    if (loaded && !(await service.unload())) return say("macOS didn't stop it, so nothing has changed. Try again in a moment.");
    rmSync(file, { force: true });
    rmSync(script, { force: true });
    clearStarts(config.dir);
    return say(`The app no longer starts with the Mac${loaded ? ", and it has stopped" : ""}. To run it: npm start`, true);
  }
  if (what !== "on") return say("Use it like this: npm run autostart -- on, or: npm run autostart -- off");

  if (config.t3Url === null) return say(NO_T3);
  const kept = PROTECTED.find((name) => `${root}/`.startsWith(`${join(home, name)}/`));
  if (kept) return say(`macOS doesn't let an app in ${kept} start by itself. Move this folder to another place, such as Developer, and run this again there.`);
  if (Device.load(config.t3Url, config.dir) === null) return say("Run npm start first. It connects the app to T3.");
  const socket = join(config.dir, "app.sock"), running = await askRunning(socket);
  if (running && !running.background) return say("The app is running in a terminal. Stop it there with Ctrl+C, then run this again.");
  if (await service.turnedOff()) return say("macOS has this turned off. Turn it on in System Settings → General → Login Items & Extensions, then run this again.");

  const texts: [path: string, text: string, mode: number][] = [[script, appStarter({ main: join(root, "src", "main.ts"), node, env: envOf(config, env, node) }), 0o700], [file, plistOf(script), 0o600]];
  const loaded = await service.loaded(), same = texts.every(([path, text]) => existsSync(path) && readFileSync(path, "utf8") === text);
  if (loaded && same) return say("The app already starts with the Mac.", true);
  if (loaded && !(await service.unload())) return say("macOS didn't stop the one from before, so nothing has changed. Try again in a moment.");
  mkdirSync(dirname(file), { recursive: true });
  for (const [path, text, mode] of texts) replaceFile(path, text, mode);
  clearStarts(config.dir);
  if (!(await service.load())) {
    rmSync(file, { force: true });
    rmSync(script, { force: true });
    return say(`macOS didn't take it, so ${loaded ? "the app doesn't start with the Mac any more" : "nothing has changed"}.`);
  }
  const answers = await awaitRunning(socket, ({ background }) => background, patience);
  return say(answers ? "The app now starts with the Mac, and it's running. Open it with npm start." : `The app now starts with the Mac, but it isn't running yet. What went wrong is in ${join(config.dir, "app.log")}.`, true);
}

/** What the terminal knew when it was turned on. At login there's almost nothing: no PATH to node, t3 or tailscale, and no settings. */
function envOf(config: Config, env: NodeJS.ProcessEnv, node: string): Record<string, string> {
  // The last ones are for teams, which are started by the app and then work with what it had.
  const teams = ["git", "openboard", "gh", "claude"].map((name) => findCommand(name, env, []));
  const found = [node, findCommand(config.t3Command, env, ["/opt/homebrew/bin/t3", "/usr/local/bin/t3"]), config.tailscale, ...teams].filter((path) => path?.startsWith("/")).map((path) => dirname(path!));
  const own = Object.entries(env).filter(([name, value]) => name.startsWith("COORDINATOR_") && name !== "COORDINATOR_DIR" && value !== undefined) as [string, string][];
  // It starts in another folder then, so these are saved in full.
  for (const one of own) if (one[0] === "COORDINATOR_HOMES") one[1] = config.homes; else if (one[0] === "COORDINATOR_T3_HOME" && config.t3Home) one[1] = config.t3Home;
  // At login T3 may not have said yet where it listens.
  if (config.t3Home && config.t3Url && !env.COORDINATOR_T3_URL) own.push(["COORDINATOR_T3_URL", config.t3Url]);
  if (env.AGENT_TEAM_T3_HOME) own.push(["AGENT_TEAM_T3_HOME", config.teamT3Home!]);
  if (config.teamHome) own.push(["AGENT_TEAM_HOME", config.teamHome]);
  return { ...Object.fromEntries(own.sort(([a], [b]) => (a < b ? -1 : 1))), PATH: [...new Set([...found, "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":"), COORDINATOR_NO_BROWSER: "1" };
}

const plistOf = (script: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${script.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
</dict>
</plist>
`;

// ---------- how often it started ----------
const startsFile = (dir: string) => join(dir, "app.starts");

/** Notes a start in the background. False after 5 that all ended in a crash within 10 minutes, and then the next one may try again. */
export function mayStart(dir: string, now = Date.now()): boolean {
  let before: number[] = [];
  try {
    before = readFileSync(startsFile(dir), "utf8").split("\n").map(Number).filter((at) => at > now - WITHIN && at <= now);
  } catch {}
  if (before.length >= CRASHES) {
    clearStarts(dir);
    return false;
  }
  writeFileSync(startsFile(dir), [...before, now].join("\n"), { mode: 0o600 });
  return true;
}
/** It ended as it should, or someone wants it to start now. */
export function clearStarts(dir: string) {
  rmSync(startsFile(dir), { force: true });
}
