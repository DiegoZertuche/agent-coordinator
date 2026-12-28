import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { belongsTo, hasHooks, withGuardrails } from "./guardrails/claude-code.ts";
import { git, gitEnv, gitSaid, home, project } from "./project.ts";

const CONFIG = ".team/config.json", SETTINGS = ".claude/settings.json", FILES = [SETTINGS, CONFIG];
export type Wishes = {
  check?: string; protect?: string[]; remote?: string;
  /** Asks the person for the address of a remote. "" means none. `why` says what was wrong with the last answer. */
  ask?: (why?: string) => Promise<string>;
  /** Another program does this for the person. Nothing of theirs may run or be asked for along the way: no hooks of the repo, which could add other files, and no key to sign with. */
  alone?: boolean;
  /** The branch that the person was told the commit goes on. It goes on no other. */
  branch?: string;
};
/** Something is in the way. `no` has it in short, for another program. */
export class Blocked extends Error { no: InTheWay; constructor(no: InTheWay, said = "") { super(said); this.no = no; } }

const holdsHome = (dir: string) => !relative(dir, realpathSync(homedir())).startsWith("..");
/** The repo a folder belongs to. A home folder that is a repo, as some people have for their settings, does not count for what is inside it. */
export function repoOf(cwd: string) { const top = topOf(cwd); return top && !holdsHome(top) ? project(cwd).repo : undefined; }
/** The nearest folder from here up that has a `.git`. */
const topOf = (dir: string): string | undefined => (existsSync(join(dir, ".git")) ? dir : dirname(dir) === dir ? undefined : topOf(dirname(dir)));
/** The bare repo that a folder is, or is in: git's own files, without any to work on. */
const bareAt = (dir: string): string | undefined => (existsSync(join(dir, ".git")) || dirname(dir) === dir ? undefined : ["HEAD", "objects", "refs"].every((f) => existsSync(join(dir, f))) ? (basename(dir) === ".git" ? undefined : dir) : bareAt(dirname(dir)));
/** A folder that git knows in a way no team can work with. Its history is somewhere else, so its files would be committed there or nowhere. */
function oddOf(at: string): InTheWay | null {
  const ask = (dir: string, ...a: string[]) => { try { return git(dir, "rev-parse", "--path-format=absolute", ...a).trim(); } catch { return ""; } };
  const bare = bareAt(at), top = topOf(at); if (bare) return { why: "bare" };
  if (!top || holdsHome(top)) return null;
  const around = ask(at, "--show-superproject-working-tree"); if (around && listed(around, top)) return { why: "submodule", what: [around] }; // after `git add .` in a repo, git takes any other one inside it for that too
  const common = ask(at, "--git-common-dir"), repo = common && dirname(common); // the folder that everything here takes for the repo
  if (common && ask(repo, "--show-toplevel") === repo && ask(repo, "--git-common-dir") === common) return null;
  return common ? { why: ask(top, "--is-bare-repository") === "true" && common === join(top, ".git") ? "bare" : "apart" } : { why: "unreadable" };
}
/** Whether a repo has this folder in its list of submodules. `git submodule update` there takes it off its branch. */
const listed = (around: string, dir: string) => { try { return git(around, "config", "-z", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$").split("\0").some((l) => resolve(around, l.slice(l.indexOf("\n") + 1)) === dir); } catch { return false; } };
/** The first of the team's paths that is a link. What is written there would end up somewhere else. */
const linkOf = (repo: string) => [".claude", ".team", ...FILES].find((f) => lstatSync(join(repo, f), { throwIfNoEntry: false })?.isSymbolicLink());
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
  const odd = oddOf(realpathSync(cwd)); if (odd) throw new Blocked(odd, `${ODD[odd.why as keyof typeof ODD] ?? "git cannot read this folder"}. Nothing was changed`);
  const link = linkOf(repoOf(cwd) ?? cwd); if (link) throw new Blocked({ why: "link", what: [link] }, `${link} is a link here, so what the team writes would end up somewhere else. Nothing was changed. Put a folder or file of its own there, and then run this again`);
  const did: string[] = [], repo = repoOf(cwd) ?? begin(realpathSync(cwd), did), first = !begun(repo);
  await track(repo, wish, did);
  if (addFiles(repo, wish)) did.push(`Added the team's settings (${CONFIG}) and its safety rules (${SETTINGS}), and committed those two files.`);
  if (first && git(repo, "status", "--porcelain").split("\n").some((l) => l && !l.endsWith(".DS_Store"))) did.push("Your other files here are not committed yet. Agents only get what is committed, so commit the ones they need.");
  return did.join("\n");
}

const ODD = {
  bare: "this is a bare repo. It has no files to work on, so a team cannot work in it. Go into a clone of it",
  submodule: "this folder is a submodule, so its history belongs to the repo around it. A team cannot work in one. Go into a clone of its own",
  apart: "git keeps the history of this folder somewhere else, as for a bare repo. A team cannot work here. Go into an ordinary clone",
};
/** What is in the way of a team in a folder. `what` names the files or folders it is about, or the branch that was told and the one it is. unseen: git was told not to look at them. there: the person has a file of the team's, in a folder without git. moved, branch: it is not as the person was told, and after the two branches come the team's files that are there and not committed. */
export type InTheWay = { why: "home" | "repos" | "other" | "changed" | "there" | "json" | "ignored" | "midway" | "lock" | "detached" | "name" | "unreadable" | "bare" | "submodule" | "apart" | "link" | "sparse" | "unseen" | "moved" | "branch"; what?: string[] };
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
/** What the person has not committed here, apart from the team's two files. Without those locks git writes nothing, and runs none of the repo's hooks. */
const open = (repo: string, untracked = "normal") => git(repo, "--no-optional-locks", "status", "--porcelain", "-z", `--untracked-files=${untracked}`, "--no-renames", "--", ".", ...FILES.map((f) => `:(exclude)${f}`)).split("\0").filter((l) => l && !l.endsWith(".DS_Store"));
/** What setting up a team would do in a folder. It changes nothing. */
export function look(folder: string): Seen {
  const at = realpathSync(folder), odd = oddOf(at); if (odd) return { repo: at, part: false, git: false, begun: false, branch: null, adds: [], open: 0, no: odd };
  const own = repoOf(at), repo = own ?? at, no = (why: InTheWay["why"], what?: string[]): Seen => ({ ...seen, no: { why, ...(what && { what }) } });
  const seen: Seen = { repo, part: repo !== at, git: !!own, begun: false, branch: null, adds: [...FILES], open: 0, no: null };
  if (!own && holdsHome(at)) return no("home");
  const others = own ? [] : reposIn(at); if (others.length) return no("repos", others);
  const name = (who: string) => { try { return !!git(repo, "config", who).trim(); } catch { return false; } };
  if (own) {
    seen.begun = begun(repo); try { seen.branch = git(repo, "symbolic-ref", "--short", "-q", "HEAD").trim(); } catch {}
    seen.open = open(repo).length;
  }
  if (belongsTo(read(repo, SETTINGS))) return no("other", [belongsTo(read(repo, SETTINGS))!.replace("$HOME", "~")]);
  const link = linkOf(repo); if (link) return no("link", [link]);
  const known = name("user.name") && name("user.email"); // the agents commit too
  if (ready(repo)) return known ? { ...seen, adds: [] } : { ...no("name"), adds: [] };
  for (const f of FILES) if (existsSync(join(repo, f))) try { JSON.parse(readFileSync(join(repo, f), "utf8")); } catch { return no("json", [f]); }
  if (own) {
    const dir = join(repo, ".git"), lock = join(dir, "index.lock"); if (existsSync(lock)) return no("lock", [lock]);
    // sequencer: between two of several picks. The last one: files that clash, as after `git stash pop`.
    // A squash leaves only its message, which stays behind when the person drops it.
    if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer", "rebase-merge", "rebase-apply"].some((f) => existsSync(join(dir, f))) || git(repo, "ls-files", "-u") || (existsSync(join(dir, "SQUASH_MSG")) && open(repo, "no").length)) return no("midway");
    if (name("core.sparseCheckout") && git(repo, "config", "--type=bool", "core.sparseCheckout").trim() === "true") return no("sparse");
  }
  const unseen = own ? git(repo, "ls-files", "-v", "--", ...FILES).split("\n").filter((l) => /^[^H]/.test(l)).map((l) => l.slice(2)) : []; if (unseen.length) return no("unseen", unseen);
  const hidden = own ? ignored(repo) : []; if (hidden.length) return no("ignored", hidden); // git does not take those, so they can't be committed first either
  const changed = theirs(repo, !!own); if (changed.length) return no(own ? "changed" : "there", changed);
  if (own && !seen.branch) return no("detached");
  return known ? seen : no("name");
}
/** The repo that a folder would be in, if it was made. Null for none. */
export function within(folder: string): string | null { let at = resolve(folder); while (!existsSync(at)) at = resolve(at, ".."); at = realpathSync(at); return oddOf(at) ? bareAt(at) ?? topOf(at) ?? null : repoOf(at) ?? null; }
const reposIn = (dir: string) => readdirSync(dir).filter((f) => existsSync(join(dir, f, ".git")) || bareAt(join(dir, f)) === join(dir, f));
/** Those of the team's files that git would not take. It fails when there are none. */
const ignored = (repo: string) => { try { return git(repo, "check-ignore", "--", ...FILES).trim().split("\n").filter(Boolean); } catch { return []; } };

/** A file with only `{}` in it. */
const empty = (text: string | undefined) => { try { return isDeepStrictEqual(JSON.parse(text!), {}); } catch { return false; } };
/** What this program would put into one of its files, over what is in it. */
function wanted(file: string, was: string | undefined, { check, protect = [] }: Wishes = {}): string {
  const now = parsed(was), body = file === SETTINGS ? withGuardrails(now, protect) : { ...(was === undefined || empty(was) ? { messages: { use: "openboard" }, engine: { use: "t3" }, check: "", start: "auto", alerts: true, limits: {} } : now), ...(check !== undefined && { check }) };
  return was !== undefined && isDeepStrictEqual(now, body) ? was : JSON.stringify(body, null, 2) + "\n";
}
const inFolder = (repo: string, file: string) => (existsSync(join(repo, file)) ? readFileSync(join(repo, file), "utf8") : undefined);
const staged = (repo: string, file: string) => { try { return git(repo, "show", `:${file}`); } catch { return undefined; } };
/** Those of the team's files where the person has something of their own that is not committed. A commit would take it along, or replace it.
 *  What a try of this program left when it broke off is not theirs: that is exactly what it would write now. */
function theirs(repo: string, own: boolean): string[] {
  return FILES.filter((file) => {
    const last = own ? committed(repo, file) : undefined, ours = wanted(file, last), here = inFolder(repo, file), next = own ? staged(repo, file) : undefined;
    // git can keep a file with other line ends than the folder has it.
    const same = () => here !== undefined && last !== undefined && git(repo, "hash-object", "--", file) === git(repo, "rev-parse", `HEAD:${file}`);
    const fine = (it: string | undefined) => it === last || it === ours || (last === undefined && empty(it)); // nothing is lost with an empty one
    return !((fine(here) || same()) && fine(next));
  });
}

function begin(dir: string, did: string[]) {
  if (holdsHome(dir)) throw new Error("this is your home folder, or one above it. Make a folder for your project, go into it, and run `team up` there");
  const others = reposIn(dir);
  if (others.length) throw new Error(`there are other repos in this folder (${others.slice(0, 3).join(", ")}${others.length > 3 ? ", …" : ""}). Go into one of them, or make a new folder for your project, and run \`team up\` there`);
  git(dir, "init", "-q"); did.push("Made this folder a git repository.");
  return project(dir).repo;
}

/** Git may not ask for a password here: the question would come from nowhere, and GitHub takes none. */
const online = (repo: string, ...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...gitEnv(), GIT_TERMINAL_PROMPT: "0" } });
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
function addFiles(repo: string, wish: Wishes) {
  const valid = (text: string | undefined, file: string) => { try { return JSON.parse(text ?? "{}"); } catch (e) { throw new Error(`${file} is not valid JSON: ${(e as Error).message}`); } };
  const rules = (text: string | undefined) => withGuardrails(valid(text, SETTINGS), wish.protect ?? []);
  if (!isDeepStrictEqual(rules(inFolder(repo, SETTINGS)), rules(committed(repo, SETTINGS)))) throw new Error(`${SETTINGS} has changes that are not committed. The team adds its rules to that file and commits it, so commit or undo your changes first, and then run this again`);
  for (const file of FILES) if (![committed(repo, file), inFolder(repo, file), undefined].includes(staged(repo, file)) && !(committed(repo, file) === undefined && empty(staged(repo, file)))) throw new Error(`${file} has changes that are staged, and others that are not. The team commits that file, and the staged ones would be lost. Commit or undo your changes first, and then run this again`);
  const hidden = ignored(repo);
  if (hidden.length) throw new Error(`git ignores ${hidden.join(" and ")} here, and agents only get files that are committed. Take that out of .gitignore, and then run this again`);
  const quiet = wish.alone ? ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"] : [];
  for (const file of FILES) { const here = inFolder(repo, file); valid(here, file); const text = wanted(file, here, wish); if (text !== here) write(repo, file, text); }
  try {
    git(repo, ...quiet, "add", "--", ...FILES);
    if (!git(repo, ...quiet, "status", "--porcelain", "--", ...FILES).trim()) return false;
    onBranch(repo, wish.branch);
    git(repo, ...quiet, "commit", "-qm", "Set up the agent team", "--", ...FILES); return true;
  } catch (e) { if (e instanceof Blocked) throw e; throw new Error(`git could not commit the team's files. It said:\n${gitSaid(e)}\n\nFix that, and then run \`team up\` again`); }
}
/** The person can switch to another branch at any moment. */
export function onBranch(repo: string, told: string | undefined) {
  let now = ""; try { now = git(repo, "symbolic-ref", "--short", "-q", "HEAD").trim(); } catch {}
  if (told === undefined || now === told) return;
  const own = theirs(repo, true), left = FILES.filter((f) => !own.includes(f) && git(repo, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", f)); // from this try, or from one before the switch
  throw new Blocked({ why: "branch", what: [told, now, ...left] }, `this folder is on ${now || "no branch"} now, and not on ${told}`);
}
/** In one step, so a try that breaks off leaves all of a file or nothing. Until then it is in git's own folder, where nobody comes across it. */
function write(repo: string, file: string, text: string) {
  const to = join(repo, file), next = join(repo, ".git", `agent-team.${process.pid}`); mkdirSync(dirname(to), { recursive: true });
  writeFileSync(next, text, { mode: statSync(to, { throwIfNoEntry: false })?.mode ?? 0o644 }); renameSync(next, to);
}

/** Hooks are committed with the repo, so they call the command through one fixed place on each computer.
 *  An agent that tries a checkout or a worktree would take the hooks of all the person's teams along, and they would do nothing once that folder is gone. So what an agent runs leaves them with another program that is still there, and says so. The person moves them. */
export function placeCommand(agent = false): string | undefined {
  const bin = join(home(), "bin"), file = join(bin, "team"), q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`,
    own = resolve(import.meta.dirname, "../bin/team"), was = existsSync(file) ? readFileSync(file, "utf8") : "";
  const body = `#!/bin/sh\nAGENT_TEAM_HOME=${q(home())} TEAM_NODE=${q(realpathSync(process.execPath))} exec ${q(own)} "$@"\n`;
  if (was === body) return;
  const other = / exec '(.+)' "\$@"$/m.exec(was)?.[1].replaceAll(`'\\''`, "'");
  if (agent && other && existsSync(other) && realpathSync(other) !== realpathSync(own)) return `The hooks of the teams on this computer still call agent-team in ${resolve(other, "../..")}. Only your person can move them here, with \`team setup\` in their own terminal.`;
  const next = `${file}.${process.pid}`; mkdirSync(bin, { recursive: true }); writeFileSync(next, body); chmodSync(next, 0o755); renameSync(next, file); // in one step, because other teams may be calling it right now
}
