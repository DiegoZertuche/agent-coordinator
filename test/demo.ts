// The real app with made-up projects, to try by hand. T3 is the stand-in, so nothing real can be touched.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tell } from "../src/changes.ts";
import { Messages } from "../src/messages.ts";
import { parts } from "../src/parts.ts";
import { quoted, writeStarter } from "../src/starter.ts";
import { Store } from "../src/store.ts";
import { Declined } from "../src/t3.ts";
import { suggest } from "../src/suggest.ts";
import { realPhone, wantsPhone } from "./demo-phone.ts";
import { goesOn, madeTeams } from "./made-teams.ts";
import { NAMES, homes, months, team, words } from "./samples.ts";
import { proxy } from "./proxy.ts";
import { StandTeams } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { TeamLife } from "./team-life.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";

const withPhone = await wantsPhone(process.argv.slice(2));
const dir = realpathSync(temp(null, { name: "coordinator-demo-" }));
const user = join(dir, "user"), places = join(user, "Coordinators"), work = join(user, "Projects", "work");
mkdirSync(work, { recursive: true });
copyFileSync(new URL("./picture.png", import.meta.url), join(work, "the new page.png"));
const standin = new Standin(), store = new Store(join(dir, "data"));
const { threads, board } = team({ two: true });
for (const [id, thread] of Object.entries({ ...threads, "long history": months(join(user, "Projects")) })) store.addProject({ ...standin.add(id, thread), name: NAMES[id] ?? id });
store.addProject({ ...standin.add("harbor", new Thread().ask("The market is over. Thank you!").says("Glad it went well. The page says so now, and nothing else is planned.").end()), name: "Harbor Market" });
store.archive("harbor");
board(store.board, standin);
/** How full each coordinator's session is. Harbor Market's hasn't said it. */
for (const [id, used] of Object.entries({ juniper: 142_000, postcard: 386_000, lantern: 61_500, "coordinator-ui": 8_400, "long history": 912_000 })) standin.threads.get(`thread-${id}`)?.uses(used);
/** A reply fills it a little further. Codex has less room than Claude. */
const fuller = (thread: Thread, by: number) => { const isCodex = thread.model.instanceId === "codex", last = thread.usages.at(-1)?.tokenUsage.usedTokens ?? 14_000; thread.uses(Math.min(last + by, isCodex ? 258_000 : 1_000_000), isCodex ? 258_400 : 1_000_000); };
for (const name of ["layout", "old"]) standin.threads.get(`thread-${name}`)!.recent();
homes(store, places);
tell(store, "long history", { stuck: "1" });
suggest(store, "lantern", "ways", { new: "When something is ready, start with how I can try it.", under: "Talking to me", question: "Add a rule about trying things?", why: "Twice this week you had to ask me how to open what was ready." });
standin.folders = store.projects().flatMap((project) => [{ id: project.t3ProjectId, workspaceRoot: work }, { id: project.threadProjectId!, workspaceRoot: join(places, project.id) }]);

/** Teams as agent-team keeps them. A small server takes calls with agent-team's own rules, and made-up words answer. One of them is at work, and one can't be read. */
const stand = await new StandTeams(dir).listen(), teams = madeTeams(stand);
for (const team of Object.values(teams)) if (team.keeps.one("select 1 from asks")) team.asksOnBoard();
teams["Night Bus"] = stand.make("Night Bus", { goal: "Tell people when the last bus leaves." });
const life = new TeamLife(stand, standin);
for (const [name, team] of Object.entries(teams)) {
  store.addTeam({ name, repo: team.repo, place: team.place });
  life.begin(team, name);
}
teams["Night Bus"].spoil();
// A new team has a coordinator with a thread of its own, which then makes a plan for its goal. One with "fail" in its folder's name doesn't start the first time.
const tried = new Set<string>();
stand.onStart = (team, isNew) => { if (isNew) life.begin(team); };
const act: typeof stand.act = async (what) => {
  await new Promise((done) => setTimeout(done, { look: 200, github: 200, setup: 1200, start: 2500, connect: 1200, disconnect: 1200 }[what.do as string] ?? 100));
  if (what.do === "start" && /fail/i.test(what.repo) && !tried.has(what.repo)) return tried.add(what.repo), { no: "failed" };
  return stand.act(what);
};
/** Folders to put a team into: one with changes that aren't committed, one without git, and one that's empty. */
for (const [name, git] of [["garden-plan", true], ["old-letters", false]] as const) {
  const folder = join(user, "Projects", name), run = (...args: string[]) => execFileSync("git", ["-C", folder, "-c", "user.name=You", "-c", "user.email=you@example.com", ...args], { stdio: "ignore" });
  mkdirSync(folder);
  writeFileSync(join(folder, "README.md"), `# ${name}\n`);
  if (!git) continue;
  run("init", "-q");
  run("add", ".");
  run("commit", "-qm", "The first page");
  writeFileSync(join(folder, "beds.md"), "Tomatoes, beans\n");
}
mkdirSync(join(user, "Projects", "empty-one"));
const rest = goesOn(teams["Weather Desk"]);

/** A new project with "fail" in its name isn't started the first time. */
const failed = new Set<string>();
standin.before = (what) => {
  const setup = store.pages.setups().find((setup) => /fail/i.test(setup.name) && !failed.has(setup.id));
  if (what !== "thread.create" || !setup) return;
  failed.add(setup.id);
  throw new Declined("no");
};

const later = (ms: number, act: () => void) => setTimeout(act, ms);
const arrive = standin.onCommand;
/** Every message gets an answer that grows for some seconds. A few words do more. */
standin.onCommand = (command) => {
  arrive(command);
  const thread = standin.threads.get(command.threadId)!;
  if (command.type === "runtime-request.respond") return void later(1500, () => { if (thread.runs.at(-1).status === "running") thread.says("Thanks, going on.").end(); standin.push(command.threadId.replace("thread-", "")); });
  if (command.type !== "message.dispatch") return;
  if (command.messageId.endsWith(":hello")) {
    const { name } = store.pages.setups().find((setup) => setup.threadId === command.threadId)!;
    return void later(2000, () => { thread.says(`Hi, I’m looking after ${name}.\n\nWhat should we start with?`).end(); standin.push(command.threadId); });
  }
  const id = command.threadId.replace("thread-", ""), run = thread.runs.at(-1);
  const word = command.text.trim().toLowerCase(), change = (act: () => void) => { if (run.status === "running") { act(); standin.push(id); } };
  if (word === "cut") {
    later(2000, () => { standin.problem = new Error("cut"); standin.drop(); });
    later(8000, () => { standin.problem = null; });
  }
  if (run.answered) return;
  run.answered = true;
  if (word === "ask") {
    return void later(1000, () => change(() => thread.wonders("Which size?", [{ label: "Small", description: "Fits next to the text." }, { label: "Large", description: "Fills the page." }])));
  }
  if (word === "allow") {
    return void later(1000, () => change(() => thread.wants({ input: `npm install \\\n  --save-exact \\\n  ${"a-package-with-a-long-name ".repeat(8)}\nnpm test` }, { reason: "This command requires approval" })));
  }
  if (word === "compact") return void later(3000, () => change(() => thread.compacts(12_000).uses(12_000, thread.usages.at(-1)?.tokenUsage.maxTokens).end()));
  if (word === "fail") return void later(1500, () => change(() => thread.says("I got this far.").end("failed")));
  const other = store.projects().find((project) => project.id === (id === "juniper" ? "lantern" : "juniper")); // Postcard is always at work here, so what it's told waits
  if (word === "talk" && other) {
    return void later(1500, () => change(() => { messages.send(id, other.id, "Which day does the January issue go out? I need it for the banner."); thread.says(`I’ve asked ${other.name}. I’ll tell you when they answer.`).end(); }));
  }
  const steps = word === "long" ? 20 : 6;
  // Its own row, because a message sent meanwhile comes after it.
  let reply: any;
  for (let i = 1; i <= steps; i++) later(1000 + i * 500, () => change(() => { reply ??= thread.says("", { streaming: true }).items.at(-1)!.item; reply.text = words(i); if (i % 2 === 1) fuller(thread, 9_000); }));
  later(1500 + steps * 500, () => change(() => { reply.streaming = false; thread.end(); }));
};

/** A coordinator reads a note and has nothing to say. If another one asks it something, it answers, and that one tells the user. */
standin.afterNote = () => {
  const [threadId, text] = standin.notes.at(-1)!, thread = standin.threads.get(threadId)!, id = store.idFor(threadId)!, asker = messages.of(id).findLast((one) => one.toId === id)?.fromId;
  later(2500, () => {
    if (thread.runs.at(-1).status !== "running") return;
    if (text.includes("Which day") && asker) { messages.send(id, asker, "The January issue goes out on Friday, January 8."); thread.says("Nothing for you."); }
    if (text.includes("Friday, January 8")) thread.says("The January issue goes out on Friday, January 8. I’ll put that on the banner.");
    thread.end();
    standin.push(threadId.replace("thread-", ""));
  });
};

const coord = quoted(writeStarter(join(dir, "data")));
const messages = new Messages(store);
/** Brings a second window in as a phone. Only with --phone does the demo touch Tailscale, and then a real phone gets in too. */
const between = await proxy(() => web.phonePort, () => (real && real.door.address()));
const real = withPhone ? realPhone(store, () => web, () => between.address) : null;
const { web, ...app } = parts({ phone: real?.door ?? { port: 0, address: () => between.address }, store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: places, user, coord, teamHome: stand.home, act, t3Home: stand.t3Home, agentSession: false, // its teams are made up, so an agent can try it too
  post: async () => new Response(null, { status: 201 }) }); // no alert leaves the demo
await web.listen();
if (!real) await web.openPhone();
app.start();
const unwatch = store.board.watch();
later(2000, () => { const file = join(places, "postcard", "checklists.md"); writeFileSync(file, readFileSync(file, "utf8").replace("Run it, or see proof that it ran", "Run it yourself. A summary is not proof")); });
// Ctrl+C reaches it twice, from the terminal and from npm. A second one that nobody takes would end it before its folder is gone.
let stopping = false;
const stop = async (code: number) => {
  if (stopping) return;
  stopping = true;
  await real?.close();
  unwatch();
  rest();
  life.stop();
  await between.close();
  await app.stop();
  await stand.close();
  store.close();
  process.exit(code);
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop(0));
// Whatever ends it, its entry in Tailscale goes first.
if (real) process.on("SIGHUP", () => stop(0)).on("uncaughtException", (error) => { console.error(error); void stop(1); });
console.log(`Made-up projects. Each link signs in one window, for 10 minutes:
${[1, 2, 3, 4].map(() => web.signInLink()).join("\n")}
${real ? "The code for your phone comes at the end." : `This one opens as a phone, best in a narrow window:
${web.phoneCode()!.link}
"Add a phone" in the "…" menu makes another. Its QR code leads to this Mac only, so a real phone can't use it.`}
Alerts can be turned on, but none is ever sent from here.
Send "long" for a long answer, "ask" for a question in T3, "allow" for a permission request, "fail" for a turn that ends
with an error, "cut" to lose T3 for 6 seconds during the answer, "talk" to have the coordinator ask another project, "compact" to
have it compact its chat.
A new project with "fail" in its name fails once. One coordinator suggests a change, and one file was changed outside the app.
The teams answer with made-up words. Trail Map has a plan to approve or change, Recipe Box a question, and Choir Site met its goal, so it takes the
next one. Weather Desk is at work, so what it shows changes every few seconds, and whoever is busy there reads a message after 5 seconds.
Bike Shop is stopped, and Night Bus can't be read. To break one, change its files in ${stand.home}.
New project can make a team too: garden-plan has changes that aren't committed, old-letters has no git, and one with "fail" in its folder's name fails once.
Harbor Market is archived, at the end of the list. The "…" menu archives the open project, and a team that runs is stopped first.
The coordinators' files are in ${places}.
The coordinators' command: ${coord} --project Juniper
As Juniper's coordinator: T3CODE_THREAD_ID=thread-juniper ${coord} tell Lantern "Hello"
Ctrl+C stops it.`);
await real?.invite();
