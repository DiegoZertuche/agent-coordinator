// Finds the commands of other programs.
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

/** Where Tailscale puts its command on a Mac. */
export const TAILSCALE_PLACES = ["/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/tailscale"];

/** The full path of a command, or null. A start at login has only a short PATH, so the usual places count too. */
export function findCommand(name: string, env: NodeJS.ProcessEnv, places: string[]): string | null {
  const paths = [...(env.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, name)), ...places];
  return paths.find((path) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } }) ?? null;
}
