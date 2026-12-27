import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { belongsTo, hasHooks, withGuardrails } from "./guardrails/claude-code.ts";
import { git, gitSaid, home, inRepo, project } from "./project.ts";

const CONFIG = ".team/config.json", SETTINGS = ".claude/settings.json", FILES = [SETTINGS, CONFIG];
export type Wishes = {
  check?: string; protect?: string[]; remote?: string;
  /** Asks the person for the address of a remote. "" means none. `why` says what was wrong with the last answer. */
  ask?: (why?: string) => Promise<string>;
  /** Another program does this for the person. Nothing of theirs may run or be asked for along the way: no hooks of the repo, which could add other files, and no key to sign with. */
  alone?: boolean;
};

const holdsHome = (dir: string) => !relative(dir, realpathSync(homedir())).startsWith("..");
/** The repo a folder belongs to. A home folder that is a repo, as some people have for their settings, does not count for what is inside it. */
function repoOf(cwd: string) { if (!inRepo(cwd)) return; const { repo } = project(cwd); return holdsHome(repo) ? undefined : repo; }
const committed = (repo: string, file: string) => { try { return git(repo, "show", `HEAD:${file}`); } catch { return undefined; } };
const begun = (repo: string) => { try { git(repo, "rev-parse", "--verify", "-q", "HEAD"); return true; } catch { return false; } };

/** Agents work in fresh copies of the repo, so only rules that are committed reach them. */
export function ready(cwd: string) {
  const repo = repoOf(cwd);
  return !!repo && existsSync(join(repo, CONFIG)) && hasHooks(parsed(committed(repo, SETTINGS)));
}
const parsed = (text?: string) => { try { return JSON.parse(text ?? "{}"); } catch { return {}; } };
const read = (cwd: string, file: string) => { const f = join(repoOf(cwd) ?? cwd, file); return parsed(existsSync(f) ? readFileSync(f, "utf8") : undefined); };
/** The team's settings are in the repo, so whoever changes them there changes them for the team that is at work in it. */
export function onlyOurs(cwd: string) {
  const at = belongsTo(read(cwd, SETTINGS)); if (at) throw new Error(`this repo belongs to another agent-team, the one that keeps its teams in ${at.replace("$HOME", "~")}. Nothing was changed. Use that one here, or this one in another folder`);
}
/** Which engine a team in this folder runs on, or will. */
export const engineOf = (cwd: string): string => read(cwd, CONFIG).engine?.use ?? "t3";

/** Everything a folder needs before a team can work in it. It can run again at any time, and says what it did. */
export async function setup(cwd: string, wish: Wishes = {}): Promise<string> {
  const did: string[] = [], repo = repoOf(cwd) ?? begin(realpathSync(cwd), did), first = !begun(repo);
  await track(repo, wish, did);
  if (addFiles(repo, wish)) did.push(`Added the team's settings (${CONFIG}) and its safety rules (${SETTINGS}), and committed those two files.`);
  if (first && git(repo, "status", "--porcelain").split("\n").some((l) => l && !l.endsWith(".DS_Store"))) did.push("Your other files here are not committed yet. Agents only get what is committed, so commit the ones they need.");
  return did.join("\n");
}

/** What is in the way of a team in a folder. `what` names the files or folders it is about. */
export type InTheWay = { why: "home" | "repos" | "other" | "changed" | "json" | "ignored" | "midway" | "detached" | "name" | "unreadable"; what?: string[] };
export type Seen = {
  /** The folder that a team would work in, which is all of a repo, and whether the one that was asked for is only a part of it. */
  repo: string; part: boolean;
  /** Is it a repo, and does that have a commit? `branch` is what the commit would go on. */
  git: boolean; begun: boolean; branch: string | null;
  /** The files that a commit would add or change. Empty when a team was set up here before. */
  adds: string[];
  /** The person's own changes that are not committed, so agents would not get them. */
  open: number;
  no: InTheWay | null;
};
/** What setting up a team would do in a folder. It changes nothing. */
export function look(folder: string): Seen {
  const at = realpathSync(folder), own = repoOf(at), repo = own ?? at, no = (why: InTheWay["why"], what?: string[]): Seen => ({ ...seen, no: { why, ...(what && { what }) } });
  const seen: Seen = { repo, part: repo !== at, git: !!own, begun: false, branch: null, adds: [...FILES], open: 0, no: null };
  if (!own && holdsHome(at)) return no("home");
  const others = own ? [] : reposIn(at); if (others.length) return no("repos", others);
  const name = (who: string) => { try { return !!git(repo, "config", who).trim(); } catch { return false; } };
  if (own) {
    seen.begun = begun(repo); try { seen.branch = git(repo, "symbolic-ref", "--short", "-q", "HEAD").trim(); } catch {}
    seen.open = git(repo, "status", "--porcelain", "-z", "--untracked-files=normal", "--no-renames").split("\0").filter((l) => l && !FILES.includes(l.slice(3)) && !l.endsWith(".DS_Store")).length;
  }
  if (belongsTo(read(repo, SETTINGS))) return no("other", [belongsTo(read(repo, SETTINGS))!.replace("$HOME", "~")]);
  const known = name("user.name") && name("user.email"); // the agents commit too
  if (ready(repo)) return known ? { ...seen, adds: [] } : { ...no("name"), adds: [] };
  for (const f of FILES) if (existsSync(join(repo, f))) try { JSON.parse(readFileSync(join(repo, f), "utf8")); } catch { return no("json", [f]); }
  if (own && existsSync(join(repo, SETTINGS)) && !isDeepStrictEqual(read(repo, SETTINGS), parsed(committed(repo, SETTINGS)))) return no("changed", [SETTINGS]);
  if (own) {
    const dir = git(repo, "rev-parse", "--path-format=absolute", "--git-dir").trim();
    if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "index.lock"].some((f) => existsSync(join(dir, f)))) return no("midway");
    if (!seen.branch) return no("detached");
    const hidden = ignored(repo); if (hidden.length) return no("ignored", hidden);
  } else if (existsSync(join(repo, SETTINGS)) && Object.keys(read(repo, SETTINGS)).length) return no("changed", [SETTINGS]);
  return known ? seen : no("name");
}
/** The repo that a folder would be in, if it was made. Null for none. */
export function within(folder: string): string | null { let at = resolve(folder); while (!existsSync(at)) at = resolve(at, ".."); return repoOf(at) ?? null; }
const reposIn = (dir: string) => readdirSync(dir).filter((f) => existsSync(join(dir, f, ".git")));
/** Those of the team's files that git would not take. It fails when there are none. */
const ignored = (repo: string) => { try { return git(repo, "check-ignore", "--", ...FILES).trim().split("\n").filter(Boolean); } catch { return []; } };

function begin(dir: string, did: string[]) {
  if (holdsHome(dir)) throw new Error("this is your home folder, or one above it. Make a folder for your project, go into it, and run `team up` there");
  const others = reposIn(dir);
  if (others.length) throw new Error(`there are other repos in this folder (${others.slice(0, 3).join(", ")}${others.length > 3 ? ", …" : ""}). Go into one of them, or make a new folder for your project, and run \`team up\` there`);
  git(dir, "init", "-q"); did.push("Made this folder a git repository.");
  return project(dir).repo;
}

/** Git may not ask for a password here: the question would come from nowhere, and GitHub takes none. */
const online = (repo: string, ...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
async function track(repo: string, wish: Wishes, did: string[]) {
  if (git(repo, "remote").trim()) { if (wish.remote) throw new Error("this repo already has a remote. `git remote -v` shows it, and `git remote set-url` changes it"); return; }
  let url = wish.remote ?? await wish.ask?.(), head = "";
  for (; url; url = await wish.ask!(head)) {
    try { head = online(repo, "ls-remote", "--symref", "--", url, "HEAD"); break; }
    catch (e) { head = `git could not reach that. It said: ${gitSaid(e)}`; if (!wish.ask) throw new Error(head); }
  }
  if (!url) return;
  git(repo, "remote", "add", "origin", url);
  const theirs = head.match(/^ref: refs\/heads\/(\S+)\s/m)?.[1], fresh = !begun(repo);
  try {
    if (theirs) online(repo, "fetch", "-q", "origin");
    if (theirs && fresh) git(repo, "checkout", "-q", "-B", theirs, `origin/${theirs}`);
  } catch (e) { git(repo, "remote", "remove", "origin"); throw new Error(`what is in that repo could not be put in this folder, so nothing was changed. Git said: ${gitSaid(e)}`); }
  did.push(`${theirs && fresh ? "This repo now has what was in the remote, and tracks it" : "Added the remote as `origin`"}. Nothing was pushed: \`git push -u origin ${git(repo, "symbolic-ref", "--short", "HEAD").trim()}\` does that when you want it.`);
}

/** Write the team's two files and commit them, and nothing else that is going on in the repo. */
function addFiles(repo: string, { check, protect = [], alone }: Wishes) {
  const read = (text: string | undefined, file: string) => { try { return JSON.parse(text ?? "{}"); } catch (e) { throw new Error(`${file} is not valid JSON: ${(e as Error).message}`); } };
  const here = (file: string) => (existsSync(join(repo, file)) ? readFileSync(join(repo, file), "utf8") : undefined);
  const rules = withGuardrails(read(here(SETTINGS), SETTINGS), protect);
  if (!isDeepStrictEqual(rules, withGuardrails(read(committed(repo, SETTINGS), SETTINGS), protect))) throw new Error(`${SETTINGS} has changes that are not committed. The team adds its rules to that file and commits it, so commit or undo your changes first, and then run this again`);
  const hidden = ignored(repo);
  if (hidden.length) throw new Error(`git ignores ${hidden.join(" and ")} here, and agents only get files that are committed. Take that out of .gitignore, and then run this again`);
  const config = here(CONFIG) === undefined ? { messages: { use: "openboard" }, engine: { use: "t3" }, check: "", start: "auto", alerts: true, limits: {} } : read(here(CONFIG), CONFIG);
  for (const [file, body] of [[SETTINGS, rules], [CONFIG, check === undefined ? config : { ...config, check }]] as const) {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    if (!isDeepStrictEqual(read(here(file), file), body) || here(file) === undefined) writeFileSync(join(repo, file), JSON.stringify(body, null, 2) + "\n");
  }
  try {
    git(repo, "add", "--", ...FILES);
    if (!git(repo, "status", "--porcelain", "--", ...FILES).trim()) return false;
    git(repo, ...(alone ? ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"] : []), "commit", "-qm", "Set up the agent team", "--", ...FILES); return true;
  } catch (e) { throw new Error(`git could not commit the team's files. It said:\n${gitSaid(e)}\n\nFix that, and then run \`team up\` again`); }
}

/** Hooks are committed with the repo, so they call the command through one fixed place on each computer. */
export function placeCommand() {
  const bin = join(home(), "bin"), file = join(bin, "team"), q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
  const body = `#!/bin/sh\nAGENT_TEAM_HOME=${q(home())} TEAM_NODE=${q(realpathSync(process.execPath))} exec ${q(resolve(import.meta.dirname, "../bin/team"))} "$@"\n`;
  if (existsSync(file) && readFileSync(file, "utf8") === body) return; // other teams may be calling it right now
  mkdirSync(bin, { recursive: true }); writeFileSync(file, body); chmodSync(file, 0o755);
}
