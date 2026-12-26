import { homedir } from "node:os";
import { join } from "node:path";
import { TAILSCALE_PLACES, findCommand } from "./command.ts";

/** Where things are. The variables exist for tests, which must never touch the user's real T3 or data. */
export function config(env: NodeJS.ProcessEnv = process.env) {
  return {
    dir: env.COORDINATOR_DIR ?? join(homedir(), ".coordinator"),
    homes: env.COORDINATOR_HOMES ?? join(homedir(), "Coordinators"),
    port: Number(env.COORDINATOR_PORT ?? 4747),
    t3Url: env.COORDINATOR_T3_URL ?? "http://127.0.0.1:3773",
    t3Command: env.COORDINATOR_T3_COMMAND ?? "t3",
    /** The port on this Mac that Tailscale Serve leads phones to. */
    phonePort: Number(env.COORDINATOR_PHONE_PORT ?? 4748),
    /** Null if this Mac has none. */
    tailscale: env.COORDINATOR_TAILSCALE ?? findCommand("tailscale", env, TAILSCALE_PLACES),
    /** Whether alerts may leave this Mac. The live checks turn them off. */
    pushes: env.COORDINATOR_PUSHES !== "off",
    launchctl: env.COORDINATOR_LAUNCHCTL ?? "/bin/launchctl",
    launchAgents: env.COORDINATOR_LAUNCH_AGENTS ?? join(homedir(), "Library", "LaunchAgents"),
  };
}
export type Config = ReturnType<typeof config>;
