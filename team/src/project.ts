import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { FOLDER } from "./copy.ts";
import type { Limits } from "./core/types.ts";
import { limitsOf } from "./limits.ts";

/** Names that lead git to another repo than the folder it is given. A program that was started from a git hook has them. */
const ELSEWHERE = /^GIT_(DIR|WORK_TREE|IMPLICIT_WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX|SHALLOW_FILE|GRAFT_FILE|REPLACE_REF_BASE|CEILING_DIRECTORIES)$/;
export const gitEnv = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => !ELSEWHERE.test(name)));
export const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 << 20, env: gitEnv() });
/** What git itself said when it failed. */
export const gitSaid = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).trim();
export const inRepo = (dir: string): boolean => existsSync(join(dir, ".git")) || (dirname(dir) !== dir && inRepo(dirname(dir)));
/** A folder that someone named in a variable. The command, the program that runs a team and the agents all work in different places, so a part of a path would mean a different folder in each. */
export function named(variable: string): string | undefined {
  const at = process.env[variable]; if (!at) return;
  if (!isAbsolute(at)) throw new Error(`${variable} has to be a full path, one that starts with "/". It is "${at}" now`);
  return resolve(at);
}
/** Where everything of the teams is, also the command that their hooks call. */
export const home = () => named("AGENT_TEAM_HOME") ?? join(homedir(), FOLDER);
/** The same as a person would write it: from the home folder, if it is in there. */
export const homeFrom = (start: string) => { const at = relative(homedir(), home()); return at.startsWith("..") ? home() : `${start}/${at}`; };

export type Config = {
  messages: Record<string, any>; engine: Record<string, any>; limits: Limits;
  /** The command that decides whether work is good, for example `./check.sh` or `npm test`. */
  check: string;
  /** auto: the engine starts sessions. manual: you start them and run `team adopt`. */
  start: "auto" | "manual";
  /** A notification on this Mac when something waits for you, or when the goal is met. */
  alerts: boolean;
  tick_ms: number;
};

/** The project a folder belongs to, also from inside an agent's worktree. All its state lives outside the repo. */
export function project(cwd: string) {
  let common: string;
  try { common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir").trim(); }
  catch (e) { throw new Error(inRepo(resolve(cwd)) ? `git cannot read this repo. It said: ${gitSaid(e)}` : "there is no team in this folder. Run `team up` to start one"); }
  return placeOf(realpathSync(dirname(common)));
}
/** The name and the folder of a repo's team, for whoever knows the repo already. */
export function placeOf(repo: string) {
  const name = basename(repo).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
  return { repo, name, dir: join(home(), "projects", `${name}-${createHash("sha256").update(repo).digest("hex").slice(0, 8)}`) };
}
/** What is in the team's settings file, as it is. */
export function settings(repo: string): Record<string, any> {
  const file = join(repo, ".team/config.json");
  if (!existsSync(file)) throw new Error("this repo has no team yet. Run `team up`");
  return JSON.parse(readFileSync(file, "utf8"));
}
/** In one step, because a team that runs reads it all the time. */
export function saveSettings(repo: string, to: Record<string, any>) {
  const file = realpathSync(join(repo, ".team/config.json")), next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(to, null, 2) + "\n", { mode: statSync(file).mode }); renameSync(next, file);
}
export function config(repo: string): Config {
  const c: any = settings(repo);
  return { check: "", start: "auto", alerts: true, tick_ms: 3000, ...c, limits: limitsOf(c.limits) };
}
