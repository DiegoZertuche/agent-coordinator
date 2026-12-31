import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { t3Access, connectT3, disconnectT3 } from "./connectors/engine/t3-access.ts";
import { t3Home } from "./connectors/engine/t3-home.ts";
import { chosen } from "./core/models.ts";
import { Store } from "./core/store.ts";
import { goalOf } from "./core/team.ts";
import { setLimit } from "./limits.ts";
import { setMay, setWish } from "./models.ts";
import { allowPrs, remoteOf } from "./pr.ts";
import { git, home, project, settings } from "./project.ts";
import { isOn, runs, turnOff, Unsure } from "./runs.ts";
import { Blocked, engineOf, look, onBranch, onlyOurs, placeCommand, ready, setup, within } from "./setup.ts";
import { end, inSession, prepare, start } from "./start.ts";
import { join } from "node:path";

/** Does for another program on this computer what the person may do with a team that need not run: set one up, start it, and change its settings. That program answers
 *  for the person having asked for it. It writes one line of JSON to the input and gets one back, and then this ends. A team that it started goes on.
 *    {"do":"look","folder":"/a/folder"}                                   what a team in this folder would mean. Changes nothing
 *    {"do":"setup","folder":"/a/folder"}                                  makes it a repo if it is none, and commits the team's two files.
 *      With "repo" and "branch", as a look gave them, only if they still are the same. "branch" is null for a folder that was no repo.
 *    {"do":"start","repo":"/a/repo"}                                      starts the team, and is done when it takes calls
 *    {"do":"stop","repo":"/a/repo"}                                       stops one whose program is too old to be told so, without a key. Any other gets `down`
 *    {"do":"off","repo":"/a/repo"}                                        writes down that the person stopped it, for one that takes no calls: it hangs, or it ended by itself
 *    {"do":"limit","repo":"/a/repo","name":"max_working","value":20}
 *    {"do":"model","repo":"/a/repo","role":"engineer","model":"…","effort":"low"}    without a model, the choice is taken back
 *    {"do":"may","repo":"/a/repo","models":["…"]}                         what the coordinator can choose from. null: anything
 *    {"do":"prs","repo":"/a/repo","on":true}
 *    {"do":"github","repo":"/a/repo"}                                     whether pull requests can work from this computer, and which account they would come from.
 *      "key" if that depends on a key in the environment that nobody said is for this "host". It only has the name of the variable
 *    {"do":"connect"}, {"do":"disconnect"}                                the access to T3 that all teams share
 *  With "of", what is about one repo is only done if the team there still is that one, as `show.ts` names it in "self". Empty: it has no name yet.
 *  The answer has "ok", or "no" with a word for why. "said" is for a log or for whoever wants to know more. It never has a key in it.
 *  An agent's session can use none of this but "look", as with the command. */

type No = "session" | "missing" | "no-t3" | "t3" | "other" | "not-set-up" | "gone" | "in-the-way" | "over" | "refused" | "unsure" | "failed";
class Not extends Error { no: No; more: object; constructor(no: No, said = "", more: object = {}) { super(said); this.no = no; this.more = more; } }

const works = (bin: string, a = ["--version"], env = process.env) => { try { execFileSync(bin, a, { stdio: "ignore", timeout: 20_000, env: { ...env, GH_PROMPT_DISABLED: "1" } }); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "ETIMEDOUT"; } };
/** What such a program says. Nothing if it fails, or doesn't answer soon: someone waits for it on a page. */
const says = (bin: string, ...a: string[]) => { try { return execFileSync(bin, a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } }).trim(); } catch { return ""; } };
/** The programs that a team in this folder needs and that are not on this computer. */
function missing(folder: string) {
  const at = existsSync(folder) ? folder : "/", uses = { git: true, openboard: messagesOf(at) === "openboard", t3: engineOf(at) === "t3" };
  return Object.entries(uses).filter(([bin, needed]) => needed && !works(bin)).map(([bin]) => bin);
}
const messagesOf = (repo: string) => { try { return settings(repo).messages?.use ?? "openboard"; } catch { return "openboard"; } };
const t3Named = () => { try { t3Home(); return true; } catch { return false; } };

/** What is known about a team that was here before. */
function had(repo: string) {
  const { dir } = project(repo), file = join(dir, "team.db"); if (!existsSync(file)) return null;
  try { const s = new Store(file, true); try { return { goal: s.get("goal"), goal_id: goalOf(s), state: s.get("goal_state") ?? "none" }; } finally { s.close(); } } catch { return { goal: null, goal_id: 0, state: "none" }; }
}
async function seen(folder: string) {
  if (!works("git")) return { there: existsSync(folder), missing: ["git"], t3: t3Named() }; // nothing more can be known
  const more = { missing: missing(folder), t3: engineOf(existsSync(folder) ? folder : "/") !== "t3" || t3Named() };
  if (!existsSync(folder)) return { there: false, name: nameSet(), inside: within(folder), ...more };
  if (!statSync(folder).isDirectory()) throw new Not("gone", "not a folder");
  const s = look(folder), place = s.git ? project(s.repo) : null;
  return { there: true, ...s, ...more, place: place && place.dir.split("/").at(-1), team: place && had(s.repo), run: place ? await runs(place.dir) : "stopped" };
}
/** Git needs a name for each commit. */
const nameSet = () => { try { return ["user.name", "user.email"].every((k) => git("/", "config", k).trim()); } catch { return false; } };

/** Before anything of a team is changed or started. */
function mine({ repo, of }: { repo: unknown; of?: unknown }): string {
  if (typeof repo !== "string" || !existsSync(repo)) throw new Not("gone", "this folder is not there any more");
  try { onlyOurs(repo); } catch (e) { throw new Not("other", (e as Error).message); }
  if (!ready(repo) && !existsSync(join(repo, ".team/config.json"))) throw new Not("not-set-up");
  if (of !== undefined && of !== nameOf(repo)) throw new Not("over", "another team is in this folder now");
  return repo;
}
const nameOf = (repo: string) => kept(repo, (s) => s.get("self")) ?? "";
const refused = <T>(f: () => T): T => { try { return f(); } catch (e) { throw new Not("refused", (e as Error).message); } };

async function act(q: any): Promise<object> {
  if (q.do === "look") return seen(String(q.folder));
  if (inSession()) throw new Not("session");
  home();
  if (q.do === "setup") {
    const s = await seen(String(q.folder)); if (s.missing.length) throw new Not("missing", "", { what: s.missing });
    if (!s.t3) throw new Not("no-t3");
    if (!("repo" in s)) throw new Not("gone", "this folder is not there any more");
    if (s.no) throw new Not("in-the-way", "", { why: s.no });
    if (q.repo !== undefined && q.repo !== s.repo) throw new Blocked({ why: "moved" });
    if (s.adds.length) {
      if (q.branch === null && s.begun) throw new Blocked({ why: "moved" });
      const branch = q.branch == null ? undefined : String(q.branch); if (s.git) onBranch(s.repo, branch);
      await setup(s.repo, { alone: true, branch });
    }
    placeCommand(); const { repo, dir } = project(s.repo); return { repo, place: dir.split("/").at(-1) };
  }
  if (q.do === "start") {
    const repo = mine(q), needs = missing(repo); if (needs.length) throw new Not("missing", "", { what: needs });
    if (engineOf(repo) === "t3" && !t3Named()) throw new Not("no-t3");
    if (!ready(repo)) throw new Not("not-set-up"); // the rules are not in what agents would get
    placeCommand();
    const [said] = await prepare(repo); if (said && /could not add/.test(said)) throw new Not("t3", said);
    return { already: !(await start(repo)) };
  }
  if (q.do === "stop") return { already: !(await end(project(mine(q)).dir)) };
  if (q.do === "off") { const { dir } = project(mine(q)), already = !isOn(dir); if (!already) turnOff(dir); return { already }; }
  if (q.do === "limit") { const repo = mine(q); return { said: refused(() => setLimit(repo, String(q.name), String(q.value))) }; }
  if (q.do === "prs") { allowPrs(mine(q), q.on === true); return {}; }
  if (q.do === "github") return github(mine(q));
  if (q.do === "model") {
    const repo = mine(q), all = known(repo);
    refused(() => setWish(repo, String(q.role), q.model == null ? undefined : chosen(all, q.model, q.effort ?? undefined, (why) => { throw new Error(why); }))); return {};
  }
  if (q.do === "may") {
    const repo = mine(q), all = known(repo);
    refused(() => setMay(repo, q.models === null ? null : q.models.map((m: unknown) => chosen(all, m, undefined, (why) => { throw new Error(why); }).model))); return {};
  }
  if (q.do === "connect" || q.do === "disconnect") {
    if (!t3Named()) throw new Not("no-t3");
    if (!works("t3")) throw new Not("missing", "", { what: ["t3"] });
    try { return { access: await (q.do === "connect" ? connectT3() : disconnectT3()) }; } catch (e) { throw new Not("t3", (e as Error).message, { access: t3Access() }); }
  }
  throw new Not("refused", "there is no such thing to do");
}
/** The models that the engine had when this team last ran. */
const known = (repo: string) => JSON.parse(kept(repo, (s) => s.get("engine-models")) ?? "[]");
/** Something that the team of this repo wrote down. Null if there was none yet. */
function kept<T>(repo: string, what: (s: Store) => T): T | null { const file = join(project(repo).dir, "team.db"); if (!existsSync(file)) return null; const s = new Store(file, true); try { return what(s); } finally { s.close(); } }
/** What `openPr` would find. The name of the account goes only to whoever asks, and is asked for each time: GitHub's command can hold several, and takes the active one. */
function github(repo: string) {
  const at = remoteOf(repo), remote = !!at, host = (at && hostOf(repo, at)) || "github.com";
  if (!works("gh")) return { remote, gh: "missing" };
  // A repo can name any place. A key in the environment counts there as a sign-in, and GitHub's command would send it to that place, unless it is GitHub or the person named it as theirs.
  const keys = host.endsWith(".ghe.com") ? ["GH_TOKEN", "GITHUB_TOKEN"] : ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"], rest = Object.fromEntries(Object.entries(process.env).filter(([name]) => !keys.includes(name)));
  const theirs = host === "github.com" || host === process.env.GH_HOST;
  if (!works("gh", ["auth", "token", "--hostname", host], theirs ? process.env : rest)) return { remote, gh: "signed-out" };
  if (!theirs && keys.some((name) => process.env[name])) return { remote, gh: "ready", account: null, key: { name: keys.find((name) => process.env[name]), host: /^[\w.-]+$/.test(host) ? host : null } }; // a pull request would come from that key's account
  const name = says("gh", "api", "user", "--hostname", host, "--jq", ".login");
  return { remote, gh: "ready", account: /^[\w-]{1,60}(\[bot\])?$/.test(name) ? name : null };
}
/** Where a remote leads. A short name of the person's own, such as `git@work:a/b`, is one that only ssh knows. */
function hostOf(repo: string, remote: string): string | null {
  const at = git(repo, "remote", "get-url", remote).trim(), url = /^(\w[\w+.-]*):\/\//.test(at) && URL.canParse(at) ? new URL(at) : null, ssh = url ? url.protocol === "ssh:" && url.hostname : /^(?:[^@/\s]+@)?([\w][\w.-]*):/.exec(at)?.[1];
  return ssh ? /^hostname (\S+)$/m.exec(says("ssh", "-G", ssh))?.[1] ?? ssh : url?.hostname || null;
}

let answer: object;
try { answer = { ok: true, ...(await act(JSON.parse(readFileSync(0, "utf8")))) }; }
catch (e) { answer = e instanceof Not ? { no: e.no, said: e.message, ...e.more } : e instanceof Blocked ? { no: "in-the-way", why: e.no } : { no: e instanceof Unsure ? "unsure" : "failed", said: (e as Error).message }; }
process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0));
