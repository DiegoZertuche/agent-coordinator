import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { TAILSCALE_PLACES, findCommand } from "./command.ts";
import { COPY, names } from "./copy.ts";

/** Where things are. The variables exist for tests, which must never touch the user's real T3 or data.
 *  Folders are kept in full, because macOS starts the app in another place than a terminal does. */
export function config(env: NodeJS.ProcessEnv = process.env, copy = COPY) {
  const own = names(copy), t3Home = env.COORDINATOR_T3_HOME ? resolve(env.COORDINATOR_T3_HOME) : null;
  return {
    dir: resolve(env.COORDINATOR_DIR || join(homedir(), own.data)),
    homes: resolve(env.COORDINATOR_HOMES || join(homedir(), own.homes)),
    port: Number(env.COORDINATOR_PORT ?? own.port),
    /** Null if it has no T3. A copy needs the data folder too, because T3's own command goes by that and not by the address. */
    t3Url: copy && !t3Home ? null : env.COORDINATOR_T3_URL ?? (t3Home ? addressOf(t3Home) : own.t3Url),
    /** The data folder of the T3 that was named. Null for the usual one. */
    t3Home,
    /** The one that teams work in, if it was named on its own. */
    teamT3Home: env.AGENT_TEAM_T3_HOME ? resolve(env.AGENT_TEAM_T3_HOME) : t3Home,
    /** Where agent-team keeps its teams, if not in its usual place. It goes by the same variable. */
    teamHome: env.AGENT_TEAM_HOME ? resolve(env.AGENT_TEAM_HOME) : undefined,
    t3Command: env.COORDINATOR_T3_COMMAND ?? "t3",
    /** The port on this Mac that Tailscale Serve leads phones to. */
    phonePort: Number(env.COORDINATOR_PHONE_PORT ?? own.phonePort),
    /** Null if this Mac has none. */
    tailscale: env.COORDINATOR_TAILSCALE ?? findCommand("tailscale", env, TAILSCALE_PLACES),
    /** Whether alerts may leave this Mac. The live checks turn them off. */
    pushes: env.COORDINATOR_PUSHES !== "off",
    launchctl: env.COORDINATOR_LAUNCHCTL ?? "/bin/launchctl",
    launchAgents: env.COORDINATOR_LAUNCH_AGENTS ?? join(homedir(), "Library", "LaunchAgents"),
  };
}
/** What to say when there is none. */
export const NO_T3 = "This copy of the app has no T3 of its own. Say which one to use while it runs, by that T3's data folder: COORDINATOR_T3_HOME=<folder> npm start";

export type Config = ReturnType<typeof config>;

/** Where the T3 with this data folder listens. It writes that down when it starts. */
function addressOf(t3Home: string): string | null {
  try { return JSON.parse(readFileSync(join(t3Home, "userdata", "server-runtime.json"), "utf8")).origin ?? null; } catch { return null; }
}
/** What T3's own command needs to know to reach the T3 that was named. Without one a copy has nothing to call: T3 tells every agent it runs where its folder is, so the command would go to the real one. */
export function t3Env(t3Home?: string | null): NodeJS.ProcessEnv {
  if (t3Home) return { ...process.env, T3CODE_HOME: t3Home };
  if (COPY) throw new Error(NO_T3);
  return process.env;
}
