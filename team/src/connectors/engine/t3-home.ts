import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { COPY } from "../../copy.ts";

/** T3's data folder. T3's own command goes by it too. A copy has no T3 until someone names one: T3 tells every agent it runs where its folder is, so that alone does not count. */
export function t3Home(): string {
  const { AGENT_TEAM_T3_HOME: named, T3CODE_HOME } = process.env;
  if (named) return resolve(named);
  if (COPY) throw new Error("this copy of agent-team has no T3 of its own. Say which one its teams should use, by that T3's data folder: AGENT_TEAM_T3_HOME=<folder> in front of the command");
  return T3CODE_HOME || join(homedir(), ".t3");
}
/** What T3's command needs to know to reach that T3, and no other. */
export const t3Env = () => ({ ...process.env, T3CODE_HOME: t3Home() });
