import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { isatty } from "node:tty";
import { call } from "./client.ts";
import { t3Home } from "./connectors/engine/t3-home.ts";
import { BUTTONS } from "./core/page.ts";
import { Store } from "./core/store.ts";
import { hookReply, readHook } from "./guardrails/claude-code.ts";
import { closeOffice, openOffice } from "./office/open.ts";
import { phoneOff, phoneOn, tailnet } from "./office/phone.ts";
import { qr } from "./office/qr.ts";
import { record } from "./office/record.ts";
import { setLimit, showLimits } from "./limits.ts";
import { allowPrs, mayOpenPrs, openPr } from "./pr.ts";
import { config, git, home, project } from "./project.ts";
import { keepOn, running, runs, turnOff } from "./runs.ts";
import { engineOf, onlyOurs, placeCommand, ready, repoOf, setup } from "./setup.ts";
import { byAgent, hadTeam, inSession, prepare, SESSION, sessionOnPage, start } from "./start.ts";

const HELP = `team: a coordinator and the agents it briefs, on one repo

You
  up / down                               start or stop the team. The first \`up\` in a folder does the setup too
  setup [--check CMD] [--protect GLOB,…] [--remote URL]
                                          only get this folder ready: git, the team's files, and the engine
  goal TEXT                               say what you want done. You can also just tell the coordinator
  office [stop]                           see all your teams at work, answer them and talk to them, in your browser
  office --phone [off]                    the same on your phone, through Tailscale
  board                                   a link to sign in to the team's board
  status                                  goal, agents, tasks, and what waits for you
  approve                                 accept the coordinator's plan, and the goal that it brings
  answer N TEXT · tell AGENT TEXT         answer a question, or talk to one agent
  pause / resume                          stop or restart waking agents
  open AGENT                              link to an agent's session
  limits [NAME NUMBER]                    see how big the team can get and when it stops to ask you, or change one of these
  prs [on|off]                            let the team put its own branches online and open pull requests
  connect                                 let the team keep its agents out of your list of sessions
  adopt AGENT SESSION · retry AGENT       hand over a session, or start a new one
  log [N] · where                         what happened, and where it is kept

Everyone
  tasks · show N · read [--thread ID]
  search WORDS                            find posts on the board that have all of these words
  branches                                the branches that finished work goes into, and what is in each
  memory                                  what the team wrote down for later
  roles · role NAME                       the roles that were made for this project, or all of what one does
  models                                  what each role runs on, and which models there are
  remember TEXT · forget N WHY            write down one fact, or take one out
  post TEXT [--thread ID]                 post on the board; mention with @name

Everyone who does the work, and the coordinator
  brief ROLE TITLE --done TEXT --files A,B [--body TEXT] [--needs N,N] [--branch NAME] [--verify]
                                          ask a researcher, an engineer, a verifier, a role made for this project, or one agent by name, for work
  edit N [--add TEXT] [--title …] [--body …] [--done …] [--files …] [--needs …] [--verify]
                                          change a brief that is not finished; whoever works on it hears what is new
  done N TEXT [--verify]                  bring your work into its branch, or have a new verifier check it first
  branch N NAME                           have the work of a task go into another branch, or a new one
  pr BRANCH TITLE [--body TEXT] [--base BRANCH]
                                          open a pull request for a branch, or bring it up to date, once you allowed that
  wait MINUTES TEXT                       say what you wait for, and be woken when the time is over
  block N TEXT · unblock N TEXT · cancel N [TEXT]
  files N A,B                             let your task change more files
  ask TEXT [--answer A --answer B]        goes to whoever briefed you, and from the coordinator to you. Two to four short answers can go along
  role NAME TEXT                          (coordinator, or you) make a role for this project, or describe one anew
  model ROLE MODEL [--effort LEVEL]       (coordinator, or you) choose what new agents of a role run on. What you choose stays,
                                          and "default" as the model takes a choice back
  plan --begin · plan JSON · report TEXT  (coordinator)

Verifiers and checkers
  pass N TEXT · fail N TEXT               a verifier's verdict on finished work
  note TEXT                               a checker's advice to the agent it follows

TEXT can be "-" to read it from standard input.`;

const argv = process.argv.slice(2), cmd = argv.some((a) => a === "--help" || a === "-h") ? "help" : argv.shift() ?? "help";
const flags: Record<string, string | true> = {}, words: string[] = [], answers: string[] = [];
const VALUE = ["base", "branch", "check", "effort", "protect", "remote", "thread", "title", "body", "add", "needs", "reviewer", "files", "done"], SWITCH = ["json", "verify", "phone", "begin"];
for (let i = 0; i < argv.length; i++) {
  const m = argv[i].match(/^--([a-z]+)$/);
  if (m?.[1] === "answer") answers.push(argv[++i] ?? fail("--answer needs a value"));
  else if (m && VALUE.includes(m[1])) flags[m[1]] = argv[++i] ?? fail(`--${m[1]} needs a value`);
  else if (m && SWITCH.includes(m[1])) flags[m[1]] = true;
  else words.push(argv[i]);
}
function fail(m: string): never { console.error(`team: ${m}`); process.exit(1); }
const text = (from: number) => { const w = words.slice(from).join(" "); return w && w !== "-" ? w : w === "-" ? readFileSync(0, "utf8") : ""; };

/** Reads that are harmless anywhere. Everything else done with the person's key needs the person. */
const READS = ["status", "tasks", "show", "log", "read", "search", "memory", "roles", "models", "branches", "whoami"];

/** An agent's session has the person's files at hand, so it could take the person's place by accident. */
function personOnly() { if (inSession()) throw new Error(onPage() ? sessionOnPage(({ prs: `"${BUTTONS.prs}"`, limits: `"${BUTTONS.limits}"`, office: "\"Office\"" } as Record<string, string>)[cmd] ?? `"${BUTTONS.power}"`) : SESSION); }
/** Whether the person uses an app for this team. Only an agent has to know. */
const onPage = () => { if (!inSession()) return false; try { const s = new Store(join(where(), "team.db"), true); try { return s.get("page") === "1"; } finally { s.close(); } } catch { return false; } };
/** The team's own folder. An agent's command names it together with the key. On its own the name may only have come along: what an agent runs, such as the tests of this very program, must not reach its team. */
const where = () => (process.env.TEAM_KEY && process.env.TEAM_DIR) || project(process.cwd()).dir;
async function rpc(c: string, args: object = {}, ms?: number) {
  const dir = where();
  let key = process.env.TEAM_KEY;
  if (!key) {
    if (!READS.includes(c)) personOnly();
    if (!existsSync(join(dir, "person.key"))) throw new Error("the team is not running here. Run `team up`");
    key = readFileSync(join(dir, "person.key"), "utf8").trim();
  }
  return call("/rpc", dir, { key, cmd: c, args }, ms);
}

async function office() {
  personOnly();
  if (words[0] === "stop") return (await closeOffice()) ? "the office is closed. Your teams go on without it" : "the office was not open";
  if (flags.phone) return onPhone();
  const link = await openOffice(), { phone, port } = record();
  if (phone && phone.to !== port) await phoneOn(port!, phone.host.replace(/:\d+$/, ""), () => {}).catch((e) => console.error(`team: the office is open, but not on your phone. ${e.message}\n`));
  if (process.platform === "darwin" && process.stdout.isTTY) execFile("open", [link], () => {});
  return `${link}\n\nThis link works once, for five minutes. After that, this browser stays signed in at ${new URL(link).origin}`;
}
async function onPhone() {
  if (words[0] === "off") return (await phoneOff()) ? "your phone cannot reach the office any more. It is still open on this computer" : "the office has no address for your phone";
  const net = await tailnet(), link = new URL(await openOffice()), { host } = await phoneOn(Number(link.port), net.name, (t) => process.stderr.write(t)), there = `https://${host}/${link.hash}`;
  return lines(process.stdout.isTTY ? `Point your phone's camera at this:\n\n${qr(there) ?? ""}\n` : undefined, `${there}\n`, `This link works once, for five minutes. After that, your phone stays signed in at https://${host}`,
    net.phones ? "Tailscale has to be on, here and on your phone" : "There is no phone in your Tailscale network yet. Install the Tailscale app on it, sign in with the account you use here, and turn it on", "`team office --phone off` takes this address away");
}
/** Asks for a remote, but only when there is a person at the keyboard. `process.stdin` would also say so, but once it was asked, what is read from the input fails if it comes a moment late. */
const ask = isatty(0) && isatty(1) ? async (why?: string) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout }); rl.on("SIGINT", () => { console.log(); process.exit(130); });
  try { return (await Promise.race([rl.question(`${why ? `${why}\n\n` : ""}Should this repo track one that is online, for example on GitHub?\nPaste its address, or press Enter for none: `), new Promise<string>((ok) => rl.once("close", () => ok("")))])).trim(); }
  finally { rl.close(); }
} : undefined;
const setUp = () => setup(process.cwd(), { check: flags.check as string, protect: String(flags.protect ?? "").split(",").filter(Boolean), remote: flags.remote as string, ask });
function limits() {
  const { repo } = project(process.cwd()), [name, n] = words, now = config(repo).limits;
  if (!name) return showLimits(now, onPage());
  personOnly();
  onlyOurs(process.cwd());
  if (n === undefined) throw new Error(`which number? For example \`team limits ${name} 40\``);
  return setLimit(repo, name, n);
}
function prs() {
  const { repo } = project(process.cwd()), now = mayOpenPrs(repo);
  if (!words[0] && onPage()) return `The team ${now ? "can put its own branches online and open pull requests" : "opens no pull requests here"}. Your person changes that on the app's page, under "${BUTTONS.prs}".`;
  if (!words[0]) return now ? "The team can put its own branches online and open pull requests. `team prs off` takes that back." : "The team opens no pull requests here. `team prs on` lets it.";
  personOnly();
  if (!["on", "off"].includes(words[0])) throw new Error("`team prs on` or `team prs off`?");
  onlyOurs(process.cwd());
  return allowPrs(repo, words[0] === "on");
}
/** The team says whether this may go online, before anything does, and keeps where it is. */
async function pr() {
  const ask = { name: words[0] ?? "", title: words.slice(1).join(" ") }, body = long(flags.body) ?? "", branch = await rpc("pr", ask);
  return rpc("pr", { ...ask, url: openPr(git(process.cwd(), "rev-parse", "--show-toplevel").trim(), { branch, title: ask.title, body: String(body), base: flags.base as string }) });
}
const lines = (...l: (string | undefined)[]) => l.filter(Boolean).join("\n");

/** Said before anything is changed. */
function mayStartHere() { home(); onlyOurs(process.cwd()); if (engineOf(process.cwd()) === "t3") t3Home(); }
async function setupOnly() {
  mayStartHere();
  const did = await setUp(), hooks = placeCommand(byAgent());
  return lines(did || "This folder was already set up.", hooks, ...await prepare(project(process.cwd()).repo), "Next: `team up` starts the team.");
}
async function up() {
  mayStartHere();
  const wishes = flags.check !== undefined || flags.protect !== undefined || flags.remote !== undefined, first = !ready(process.cwd());
  // The branch that is checked out can be one from before the team, so neither of these asks whether the rules are there.
  const here = repoOf(process.cwd());
  if (here && hadTeam(here)) personOnly(); // so no agent starts a team again that its person stopped
  if (here && await running(project(here).dir)) { if (wishes) throw new Error("the team is already running. Run `team down` first, and then this again"); keepOn(project(here).dir); return "already running"; }
  if (process.env.TEAM_KEY) personOnly();
  if (wishes || first) console.log(await setUp());
  const hooks = placeCommand(byAgent()), { repo } = project(process.cwd()); await start(repo);
  return lines("running", hooks, ...await prepare(repo), JSON.parse(await rpc("status", { json: true })).goal ? "" : 'Next: `team goal "what you want done"`. `team office` shows your teams in the browser.');
}
/** The person's stop counts from the moment they give it, also for a team that hangs or that ended by itself. */
async function down() {
  if (process.env.TEAM_KEY) return rpc("down");
  personOnly();
  const dir = where(), is = await runs(dir);
  if (is === "crashed") { turnOff(dir); return "the team is stopped. Nothing is lost: `team up` goes on where it was"; }
  if (is === "quiet") turnOff(dir);
  try { return await rpc("down", {}, is === "quiet" ? 5000 : undefined); }
  catch (e) {
    if (is !== "quiet" && (is !== "up" || (await runs(dir)) === "up")) throw e;
    turnOff(dir); return "the team does not answer. It counts as stopped, and its program ends as soon as it can";
  }
}
/** Called by the repo's hooks. It must never get in an agent's way, so every problem is ignored. */
async function hook() {
  try { const h = readHook(JSON.parse(readFileSync(0, "utf8"))); return hookReply(h.event, await call("/hook", project(h.cwd).dir, h, 4000)); }
  catch { return ""; }
}
/** Handing in may wait for a checker to read along, as long as the team's limits say. */
const HAND_IN = 290_000;
/** Hand something in. The project's check runs here, so "it passes" is never only something an agent says. */
async function handIn(args: { id?: number; text: string; verify?: boolean }) {
  const check = await rpc("check", { id: args.id });
  if (!check) return rpc(cmd, args, HAND_IN);
  const top = git(process.cwd(), "rev-parse", "--show-toplevel").trim(), commit = git(top, "rev-parse", "HEAD").trim();
  const { TEAM_KEY, TEAM_DIR, ...env } = process.env; // the check may print its environment, or be the tests of this very program
  const r = spawnSync("sh", ["-c", check], { cwd: top, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  return rpc(cmd, { ...args, ran: { commit, ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`.trim().slice(-6000) || `exit code ${r.status}` } }, HAND_IN);
}

/** What the team wrote down goes in as the last commit, so the person sees it with the rest of the result. */
async function report() {
  await rpc("check"); // refuses unless the finished work is what is checked out here
  const notes = await rpc("memory", { save: true });
  if (notes) {
    const top = git(process.cwd(), "rev-parse", "--show-toplevel").trim(), file = ".team/memory.md";
    mkdirSync(join(top, ".team"), { recursive: true }); writeFileSync(join(top, file), notes); git(top, "add", "--", file);
    if (git(top, "status", "--porcelain", "--", file).trim()) git(top, "commit", "-qm", "Update what the team wrote down", "--", file);
  }
  return handIn({ text: text(0) });
}

/** An earlier program takes `plan --begin` for a plan without any words. */
const EARLIER = "this team still runs an earlier program, which takes no goal with a plan. If a goal is set, send the plan without one. If not, your person has to set it first: with \"Set the next goal\" at the end of the chat in their app, or with `team goal` if they use none. They can also start the team again, and it then runs the new program";
const num = (s?: string) => (s === undefined ? undefined : Number(s));
const list = (v: string | true | undefined) => (v === undefined ? undefined : String(v).split(",").filter((f) => f && f !== "none"));
const long = (v: string | true | undefined) => (v === "-" ? readFileSync(0, "utf8") : v);
/** The parts of a brief that were given. */
const parts = () => ({ body: long(flags.body), done: flags.done, files: list(flags.files), needs: list(flags.needs)?.map(Number), verify: flags.verify });
const run: Record<string, () => Promise<string> | string> = {
  help: () => HELP, setup: setupOnly, init: setupOnly, up, down, office, hook, limits, prs, pr,
  branch: () => rpc(words.length ? cmd : "branches", { id: num(words[0]), name: words[1] }),
  role: () => (words.length > 1 ? rpc(cmd, { name: words[0], text: text(1) }) : rpc("roles", { name: words[0] })),
  model: () => rpc(cmd, { name: words[0], model: words[1], effort: flags.effort }),
  where,
  brief: () => rpc(cmd, { to: words[0] ?? "", title: words.slice(1).join(" "), ...parts(), reviewer: flags.reviewer, branch: flags.branch }),
  edit: () => rpc(cmd, { id: num(words[0]), title: flags.title, add: long(flags.add), ...parts() }),
  files: () => rpc(cmd, { id: num(words[0]), files: words.slice(1).join(",").split(",").filter(Boolean) }),
  done: () => handIn({ id: num(words[0]), text: text(1), verify: !!flags.verify }), report,
  answer: () => rpc(cmd, { id: num(words[0]), text: text(1) }), tell: () => rpc(cmd, { agent: words[0], text: text(1) }),
  adopt: () => rpc(cmd, { agent: words[0], session: words[1] }), log: () => rpc(cmd, { limit: num(words[0]) }),
  wait: () => rpc(cmd, { minutes: num(words[0]), text: text(1) }),
  read: () => rpc(cmd, { thread: flags.thread }),
  post: () => rpc(cmd, { text: text(0), thread: flags.thread }), status: () => rpc(cmd, { json: flags.json }),
};
for (const c of ["open", "retry"]) run[c] = () => rpc(c, { agent: words[0] });
for (const c of ["show"]) run[c] = () => rpc(c, { id: num(words[0]) });
for (const c of ["pass", "fail", "block", "unblock", "cancel", "forget"]) run[c] = () => rpc(c, { id: num(words[0]), text: text(1) });
run.ask = () => rpc("ask", { text: text(0), ...(answers.length && { answers }) });
run.plan = () => (flags.begin ? rpc("plan", { begin: true }).catch((e) => fail(/not valid JSON/.test(e.message) ? EARLIER : e.message)) : rpc("plan", { text: text(0) }));
for (const c of ["goal", "note", "remember", "search"]) run[c] = () => rpc(c, { text: text(0) });
for (const c of ["tasks", "branches", "memory", "roles", "models", "whoami", "approve", "pause", "resume", "board", "connect"]) run[c] = () => rpc(c);

try { const out = await (run[cmd] ?? (() => fail(`there is no command "${cmd}". Try \`team help\``)))(); if (out) console.log(out); }
catch (e) { fail((e as Error).message); }
