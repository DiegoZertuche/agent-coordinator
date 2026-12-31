// Starts a T3 server of its own, with its own data folder and port. Never touches the real one.
// It runs the installed `t3`, or the one named in T3_UNDER_TEST. PORTS_UP=60 moves all ports, so two versions can be checked at the same time.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, openSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import "../../team/test/apart.mjs"; // nothing in this program gets through to the real ones
import { COPY, names } from "../../src/copy.ts";
import { Device } from "../../src/device.ts";
import type { Connection } from "../../src/t3.ts";
import { temp } from "../temp.ts";

// What says where the user's own app, teams and T3 are. A check says itself where its own are.
for (const name of Object.keys(process.env)) if (/^(COORDINATOR|AGENT_TEAM|TEAM|T3CODE)_/.test(name)) delete process.env[name];
const REAL = [3773, ...["", COPY].flatMap((copy) => [names(copy).port, names(copy).phonePort])];
const given = process.argv.slice(2), is = given[0] && statSync(given[0], { throwIfNoEntry: false });
const named = is ? is.isDirectory() : given[0]?.includes("/") === true;
/** What a check was asked for on the command line, without the folder. */
export const words = named ? given.slice(1) : given;
/** The check's own folder, in the one it was given or else in the temp folder. It goes once everything passed, and stays after a failure. */
export function ownFolder(): string {
  if (named) mkdirSync(given[0], { recursive: true });
  return realpathSync(named ? temp(null, { name: "c-", within: realpathSync(given[0]) }) : temp(null, { name: "coordinator-live-" }));
}
/** The T3 command to check. */
export const T3 = process.env.T3_UNDER_TEST ?? "t3";
/** A port of this run, never one of the real T3 or the real app. */
export function portOf(port: number) {
  const moved = port + Number(process.env.PORTS_UP ?? 0);
  if (REAL.includes(moved)) throw new Error("Refusing to use a port of the real T3 or the real app.");
  return moved;
}
const run = promisify(execFile);

/** Replaces the agent's command. `config` is the folder where that keeps its settings and chats. */
export type Claude = { command: string; config?: string; codex?: { command: string; config: string } };
/** `base` holds T3's data, the agents' working folder and the log. `patience` is how long T3 may take to answer after its start. */
export async function throwaway(base: string, port = 3799, claude?: Claude, patience = 30_000) {
  port = portOf(port);
  mkdirSync(base, { recursive: true });
  base = realpathSync(base);
  if (base.includes("/.t3/")) throw new Error("Refusing to use a folder of the real T3.");
  const data = join(base, "t3"), work = join(base, "work");
  for (const folder of [data, work]) mkdirSync(folder, { recursive: true });
  if (claude) {
    mkdirSync(join(data, "userdata"), { recursive: true });
    writeFileSync(join(data, "userdata", "settings.json"), JSON.stringify({ providers: { claudeAgent: { binaryPath: claude.command, homePath: claude.config }, ...(claude.codex && { codex: { binaryPath: claude.codex.command, homePath: claude.codex.config } }) } }));
  }
  // Whatever a check doesn't say itself is in its own folder too, and never where the user's things are. The home folder stays, because Claude's sign-in is there.
  Object.assign(process.env, { COORDINATOR_DIR: join(base, "app"), COORDINATOR_HOMES: join(base, "Coordinators"), COORDINATOR_PHONE_PORT: "0", COORDINATOR_LAUNCHCTL: "/usr/bin/false", COORDINATOR_LAUNCH_AGENTS: join(base, "LaunchAgents"),
    COORDINATOR_TAILSCALE: "/nowhere/tailscale", COORDINATOR_NO_BROWSER: "1", COORDINATOR_PUSHES: "off", AGENT_TEAM_HOME: join(base, "teams"), TEAM_TAILSCALE: "/nowhere/tailscale" });
  const env = { ...process.env, T3CODE_HOME: data, T3CODE_PORT: String(port) };
  for (const name of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC|T3_|T3CODE_(?!HOME|PORT))/.test(name)) delete (env as any)[name];
  // Claude Code keeps some files outside its settings folder. They go with the rest.
  const scratch = join(base, "tmp");
  mkdirSync(scratch, { recursive: true });
  Object.assign(env, { CLAUDE_CODE_TMPDIR: scratch });
  const url = `http://127.0.0.1:${port}`;

  let child: ReturnType<typeof spawn> | null = null;
  process.once("exit", () => child?.kill()); // also when the check crashes, or the next one finds the port taken
  const up = (ms: number) => fetch(`${url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(ms) }).then((response) => (response.ok ? (response.json() as Promise<any>) : null)).catch(() => null);
  /** `command` is another T3 on the same data, as after an update. */
  let command = T3;
  const start = async (next = command) => {
    command = next;
    const taken = new Error(`Port ${port} is in use by something else.`);
    // What listens on all addresses would still let T3 have this one, and could answer in its place.
    await new Promise<void>((resolve, reject) => {
      const caller = connect(port, "127.0.0.1", () => { caller.destroy(); reject(taken); }).once("error", () => resolve());
    });
    await new Promise<void>((resolve, reject) => {
      const probe = createServer().once("error", () => reject(taken)).listen(port, "127.0.0.1", () => probe.close(() => resolve()));
    });
    const log = openSync(join(base, "t3.log"), "a");
    child = spawn(command, ["serve", "--port", String(port), "--host", "127.0.0.1", "--base-dir", data, "--no-browser"], { env, cwd: work, stdio: ["ignore", log, log] });
    const { pid } = child;
    for (const end = Date.now() + patience; Date.now() < end; await sleep(100)) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`T3 ended at once. See ${join(base, "t3.log")}.`);
      const about = await up(Math.min(5_000, Math.max(1, end - Date.now())));
      if (about) return { pid, version: about.serverVersion as string };
    }
    await stop();
    throw new Error(`T3 didn't answer in ${patience / 1000} seconds, so it was stopped. See ${join(base, "t3.log")}.`);
  };
  /** Ends only the process started here. */
  const stop = async () => {
    const mine = child;
    child = null;
    if (!mine || mine.exitCode !== null || mine.signalCode !== null) return;
    const ended = new Promise((resolve) => mine.once("exit", resolve));
    mine.kill("SIGTERM");
    const timer = setTimeout(() => mine.kill("SIGKILL"), 8_000);
    await ended;
    clearTimeout(timer);
  };
  /** Runs T3's own command against this server. */
  const t3 = async (...args: string[]) => (await run(command, [...args, "--base-dir", data], { env })).stdout;
  /** Pairs an app that keeps its data in `dir`. */
  const pair = async (dir: string) => {
    const { credential } = JSON.parse(await t3("auth", "pairing", "create", "--json", "--ttl", "5m", "--label", "Coordinator", "--scope", "orchestration:read", "--scope", "orchestration:operate"));
    await Device.pair(credential, url, dir);
  };
  return { url, data, work, env, start, stop, t3, pair };
}
export type Throwaway = Awaited<ReturnType<typeof throwaway>>;

/** Makes a T3 project for a folder and gives its ID. */
export async function newProject(server: Throwaway, title: string, folder = join(server.work, title)): Promise<string> {
  mkdirSync(folder, { recursive: true });
  const said = await server.t3("project", "add", "--title", title, folder);
  return /Added project (\S+)/.exec(said)![1];
}

export async function newThread(connection: Connection, projectId: string, title: string, more: object = {}) {
  const threadId = `thread-${randomUUID()}`;
  await connection.t3.dispatch({
    type: "thread.create", commandId: `test-${randomUUID()}`, createdBy: "user", creationSource: "web", threadId, projectId, title,
    modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "low" }] },
    runtimeMode: "full-access", interactionMode: "default", branch: null, worktreePath: null, ...more,
  });
  return threadId;
}

/** T3 says this for a moment after a turn. It's the only answer after which a move is tried again. */
export const SAVING = "This thread is still saving a checkpoint. Try again after it finishes.";
export async function onceSaved(ask: () => Promise<any>, ms = 20_000) {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const exit = await ask(), said = JSON.stringify(exit);
    if (exit._tag === "Success") return;
    if (!said.includes(JSON.stringify(SAVING)) || Date.now() > end) throw new Error(`T3 didn't move the thread: ${said}`);
  }
}

/** Moves a thread to another T3 project, as T3's own window does. The app's client has no such call. */
export async function moveThread(server: Throwaway, dir: string, threadId: string, projectId: string) {
  await onceSaved(async () => {
    const socket = new WebSocket(await Device.load(server.url, dir)!.socketUrl());
    try {
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("T3 refused the connection.")); });
      const answer = new Promise<any>((resolve, reject) => {
        socket.onmessage = ({ data }) => { for (const message of [JSON.parse(data)].flat()) if (message._tag === "Exit") resolve(message.exit); };
        setTimeout(() => reject(new Error("T3 didn't answer.")), 10_000).unref();
      });
      socket.send(JSON.stringify({ _tag: "Request", id: "1", tag: "threads.moveWorkspace", payload: { threadId, target: { type: "project", projectId } }, headers: [] }));
      return await answer;
    } finally {
      socket.close();
    }
  });
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function until<T>(what: string, check: () => T | Promise<T>, ms = 90_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; await sleep(50)) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
  }
}
/** Prints results as they come, and ends with the right exit code. */
export function report() {
  const start = Date.now();
  let failed = 0;
  const line = (text: string) => console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(7)}s  ${text}`);
  return {
    note: line,
    check(name: string, ok: boolean, detail = "") {
      if (!ok) failed++;
      line(`${ok ? "PASS" : "FAIL"}  ${name}${detail && `  (${detail})`}`);
    },
    end() {
      line(failed ? `${failed} check(s) FAILED` : "all checks passed");
      process.exitCode = failed ? 1 : 0;
    },
  };
}
