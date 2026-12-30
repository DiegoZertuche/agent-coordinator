// The app as a user runs it, next to a throwaway T3.
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { Window } from "./client.ts";
import { T3, portOf, throwaway, until, type Claude } from "./throwaway.ts";
import { temp } from "../temp.ts";

export const ROOT = join(import.meta.dirname, "../..");

/** One T3 with the app as a user runs it: its own data folder, port and process.
 *  `agentsTemp` is the temp folder that T3 and its agents get. Codex may write in its own, so without another one it could also write in the app's data here. */
export async function set(home: string, t3Port: number, appPort: number, claude?: Claude, agentsTemp?: string) {
  const t3 = await throwaway(join(home, "server"), t3Port, claude), dir = join(temp(), "app");
  if (agentsTemp) { mkdirSync(agentsTemp, { recursive: true }); t3.env.TMPDIR = agentsTemp; }
  writeFileSync(join(home, "t3"), `#!/bin/sh\nexec '${T3}' "$@" --base-dir '${t3.data}'\n`, { mode: 0o755 });
  const env = { ...t3.env, COORDINATOR_DIR: dir, COORDINATOR_PORT: String(portOf(appPort)), COORDINATOR_PHONE_PORT: String(portOf(appPort + 1000)), COORDINATOR_T3_URL: t3.url, COORDINATOR_T3_HOME: t3.data, COORDINATOR_T3_COMMAND: join(home, "t3"), COORDINATOR_NO_BROWSER: "1", COORDINATOR_TAILSCALE: "/nowhere/tailscale", COORDINATOR_PUSHES: "off", COORDINATOR_HOMES: join(home, "Coordinators") };
  /** Everything the app and coord printed. */
  const said = { text: "" };
  const run = (code: string, args: string[], more = {}) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(code, "src/main.ts"), ...args], { env: { ...env, ...more }, stdio: ["pipe", "pipe", "pipe"] }), out = { text: "" };
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { out.text += chunk; said.text += chunk; });
    child.stdin.end("yes\n");
    return { child, out, ended: new Promise<number | null>((resolve) => child.once("exit", resolve)) };
  };
  const finish = async (code: string, ...args: string[]) => { const { out, ended } = run(code, args); return { code: await ended, text: out.text }; };
  let app: ReturnType<typeof run> | undefined;
  /** `code` is another version of the app. */
  const start = async (more = {}, code = ROOT) => {
    app = run(code, ["start"], more);
    return until("the sign-in link", () => /http:\/\/127\.0\.0\.1:\d+\/#\S+/.exec(app!.out.text)?.[0], 20_000);
  };
  const stopApp = async (signal: NodeJS.Signals = "SIGINT") => { app?.child.kill(signal); await app?.ended; app = undefined; };
  /** coord as an agent runs it: from its folder, through the starter. */
  const coord = (cwd: string, ...args: string[]) => new Promise<{ code: number; text: string }>((resolve) => {
    execFile(join(dir, "coord"), args, { cwd, env: { PATH: process.env.PATH } }, (error, out, err) => { said.text += out + err; resolve({ code: error ? 1 : 0, text: out + err }); });
  });
  const key = () => JSON.parse(readFileSync(join(dir, "t3-device.json"), "utf8"));
  /** No part of the key may be in any of these texts. */
  const keyless = (...texts: string[]) => {
    const secrets = Object.values(key()).flatMap((value) => (typeof value === "object" ? Object.values(value as object) : [value])).filter((value): value is string => typeof value === "string" && value.length > 24);
    return secrets.length > 0 && secrets.every((secret) => ![said.text, ...texts].some((text) => text.includes(secret)));
  };
  await t3.start();
  await t3.pair(join(home, "window"));
  const owner = await connect({ t3Url: t3.url, dir: join(home, "window") });
  const stop = async () => { await stopApp(); await owner.close().catch(() => {}); await t3.stop(); };
  return { home, t3, dir, finish, start, stopApp, coord, keyless, said, owner, W: new Window(owner), stop };
}
