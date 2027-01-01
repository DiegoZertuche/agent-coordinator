// A first team as in docs/using-it.md, from nothing and without a model: the app as a user starts it, a team made on the page, its access to T3, a plan, a yes, a question,
// a stop and a start, a goal that's met, the alerts all along, and all of it taken away again. The home folder is made up, so everything lands where it would for the user.
// The page is the real one in Chrome, and the team's agents run in a throwaway T3, where a stand-in answers for the model. So it costs nothing: about three minutes.
//   node test/live/first.ts [folder]    with PICTURES=<folder> it saves each screen
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { names } from "../../src/copy.ts";
import { problemsOf } from "../look.ts";
import { FCM, standPush } from "../stand-push.ts";
import { temp } from "../temp.ts";
import { ROOT } from "./app.ts";
import { model } from "./model.ts";
import { ownFolder, portOf, report, sleep, throwaway, until } from "./throwaway.ts";

const base = ownFolder(), { note, check, end } = report(), own = names(), PICTURES = process.env.PICTURES;
if (base.includes("/claude-")) throw new Error("Claude Code reads no instructions inside its own scratch folder. Use another folder, such as one made by mktemp -d.");
// macOS allows about 100 characters for the path of the app's socket, so this one is next to the rest.
const home = realpathSync(temp(null, { name: "h-" })), bin = join(base, "bin"), said = join(base, "said"), state = join(home, own.teams), made = join(home, "Projects/hello-page"), GOAL = "A page that says hello, in one file: index.html";
mkdirSync(bin);

/** What each agent does in its turn, with its own `team` command and in its own copy of the folder. */
const did = new Set<string>();
const sh = (dir: string, text: string, input = "") => new Promise<string>((done, failed) => execFile("sh", ["-c", text], { cwd: dir, encoding: "utf8" }, (error, out, err) => (error ? failed(new Error(err || out)) : done(out))).stdin!.end(input));
const agent = async (last: string, all: string) => {
  const flat = all.replaceAll("\\\\", "").replaceAll('\\"', '"').replaceAll("\\n", "\n"), [team, name] = /\/[^\s"'`]*\/agents\/([\w-]+)\/team\b/.exec(flat) ?? [], dir = /working directory: ([^\n"]+)/i.exec(flat)?.[1]?.trim();
  if (!team || !name || !dir || !flat.includes('"name":"Bash"') || did.has(name + last)) return "Fine.";
  did.add(name + last);
  const run = (args: string, input?: string) => sh(dir, `'${team}' ${args}`, input), branch = () => /`(git switch [^`]+)`/.exec(last)?.[1], task = /^(\d+)  working  /m.exec(last)?.[1];
  if (name === "coordinator") {
    if (/Every brief is done/.test(last)) {
      if (branch()) await sh(dir, branch()!);
      await run("report -", "index.html says hello. Open it in your browser to see it.");
      return "The page is ready.";
    }
    if (/approved the plan/.test(last)) return "The work begins.";
    if (last.includes(GOAL)) {
      await run("plan -", JSON.stringify({ briefs: [{ key: "page", role: "engineer", title: "The page", done: "index.html says hello", files: ["index.html"] }] }));
      return "I looked at the folder and made a plan for you.";
    }
    if (/answer/i.test(last)) return "Good, I'll pass that on.";
  } else if (name.startsWith("engineer") && !name.endsWith("-checker") && /Done: `team done \d+`/.test(last)) {
    await run(`done ${/Done: `team done (\d+)`/.exec(last)![1]} "index.html says hello"`); // it was refused while the team was stopped
    return "It's handed in now.";
  } else if (name.startsWith("engineer") && !name.endsWith("-checker") && task) {
    await sh(dir, `${branch()} && printf '<h1>Hello</h1>\\n' > index.html && git add index.html && git commit -qm 'Say hello'`);
    await asks();
    await run(`done ${task} "index.html says hello"`);
    return "It's handed in.";
  }
  return "Fine.";
};
/** Between the work and handing it in the coordinator asks something, and the team is stopped and started. */
let asks = async () => {};
const fake = await model(base, ({ last, all }) => agent(last, all).catch((error) => { if (!/has stopped/.test(error.message)) note(`an agent's command failed: ${String(error.message).slice(0, 500)}`); return "That didn't work."; }));

// The push services: what the app sends to one arrives here, and it can reach nothing else outside this Mac.
const service = standPush(), pushes = createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on("data", (part) => parts.push(part)).on("end", async () => { const { status } = await service.post(FCM + req.url!.slice(1), { headers: { topic: req.headers.topic }, body: Buffer.concat(parts) } as any); res.writeHead(status).end(); });
});
await new Promise<void>((resolve) => pushes.listen(0, "127.0.0.1", resolve));
writeFileSync(join(base, "only-here.mjs"), `const real = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const to = String(url?.url ?? url);
  if (to.startsWith(${JSON.stringify(FCM)})) return real("http://127.0.0.1:${(pushes.address() as AddressInfo).port}/" + to.slice(${FCM.length}), init);
  if (!["127.0.0.1", "localhost"].includes(new URL(to).hostname)) throw new Error("This check sends nothing outside this Mac.");
  return real(url, init);
};\n`);
writeFileSync(join(bin, "osascript"), `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$(printf %s "$last" | tr '\\n' ' ')" >> '${said}'\n`, { mode: 0o755 });
writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");

process.env.HOME = home; // T3 has the same one as the app, as for the user, because a team's hooks call their command there
const t3 = await throwaway(join(base, "server"), 3775, fake), settings = join(t3.data, "userdata/settings.json");
writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, "utf8")), defaultRuntimeMode: "auto", defaultModelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-6" } }));
const env: NodeJS.ProcessEnv = { ...t3.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, COORDINATOR_T3_HOME: t3.data, COORDINATOR_PORT: String(portOf(4775)), COORDINATOR_PHONE_PORT: String(portOf(5775)), COORDINATOR_NO_BROWSER: "1", COORDINATOR_TAILSCALE: "/nowhere/tailscale", TEAM_AS_PERSON: "1", TEAM_NODE: process.execPath };
// The app finds its own folders by itself, as for the user, and its alerts go to the stand-in.
for (const name of Object.keys(env)) if (/^(T3CODE_|AGENT_TEAM_|TEAM_KEY|TEAM_DIR|COORDINATOR_(DIR|HOMES|PUSHES)$)/.test(name)) delete env[name];
if (execFileSync("sh", ["-c", "command -v osascript"], { env, encoding: "utf8" }).trim() !== join(bin, "osascript")) throw new Error("A notification could show on this Mac.");

let app: ChildProcess | undefined, printed = "";
/** `npm start`, as the page says, and "yes" to its question. */
const start = async () => {
  const from = printed.length;
  app = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", join(base, "only-here.mjs"), join(ROOT, "src/main.ts"), "start"], { env, stdio: ["pipe", "pipe", "pipe"] });
  for (const stream of [app.stdout!, app.stderr!]) stream.on("data", (chunk) => { printed += chunk; });
  app.stdin!.end("yes\n");
  return until("the link", () => /http:\/\/127\.0\.0\.1:\d+\/#\S+/.exec(printed.slice(from))?.[0], 20_000);
};
const over = async (signal: NodeJS.Signals = "SIGINT") => { const was = app; app = undefined; if (!was || was.exitCode !== null) return; const ended = new Promise((resolve) => was.once("exit", resolve)); was.kill(signal); await ended; };
const browser = await chromium.launch({ channel: "chrome" });
let shot = 0;

const main = async () => {
  note(`T3 ${(await t3.start()).version}`);
  const link = await start(), origin = new URL(link).origin;
  check("npm start asks before it connects to T3, and opens a link", printed.includes("Connect to T3 now? (yes/no)") && printed.includes("Paired with T3."));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["notifications"], { origin });
  /** Chrome's own push service is outside this Mac, so the page gets the stand-in. */
  let sub: { endpoint: string; keys: object } | null = null, page: Page, problems: ReturnType<typeof problemsOf>;
  await context.exposeFunction("standSub", (what: string) => (what === "new" ? (sub = service.add("mac")) : what === "off" ? (sub = null) : sub));
  await context.addInitScript(() => {
    const wrap = (one: any) => one && { ...one, toJSON: () => one, unsubscribe: async () => { await (window as any).standSub("off"); return true; } };
    if (location.protocol === "about:") return;
    Object.defineProperty(Notification, "permission", { get: () => "granted", configurable: true });
    Notification.requestPermission = async () => "granted";
    PushManager.prototype.getSubscription = async () => wrap(await (window as any).standSub("get"));
    PushManager.prototype.subscribe = async () => wrap(await (window as any).standSub("new"));
  });
  const open = async (url: string) => { page = await context.newPage(); problems = problemsOf(page, origin); await page.goto(url); return page; };
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  /** The same screen on a computer and at the size of a phone. */
  const picture = async (name: string) => {
    if (!PICTURES) return;
    mkdirSync(PICTURES, { recursive: true });
    const at = String(++shot).padStart(2, "0");
    for (const [size, width, height] of [["wide", 1440, 900], ["phone", 390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await sleep(400);
      await page.screenshot({ path: join(PICTURES, `${at}-${name}-${size}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await sleep(300);
  };
  const menu = async (what: string) => { await page.locator(".dots:visible").first().click(); await page.getByRole("menuitem", { name: what }).click(); };
  const alerts = () => service.shown.map(({ title, body }) => `${title}: ${body}`), alert = async (what: RegExp, ms = 180_000) => until(`the alert ${what}`, () => service.shown.find(({ body }) => what.test(body)), ms);
  const away = async () => { await page.close(); };

  await open(link);
  await page!.getByText("New project").first().waitFor();
  await picture("nothing-yet");
  await menu("Devices and alerts");
  await button("Turn on").click();
  await page!.getByText(/^On for this/).waitFor();
  check("alerts can be turned on before there's anything", (await alert(/Alerts are on/, 10_000)) !== undefined);
  await picture("alerts-on");

  await page!.goto(origin);
  await page!.getByText("New project").first().click();
  await page!.getByRole("radio", { name: /team/i }).or(page!.getByRole("button", { name: /A team/ })).first().click();
  await page!.locator("#n-name").fill("Hello page");
  await page!.locator("#n-goal").fill(GOAL);
  await page!.locator("#n-means li").first().waitFor();
  await picture("new-team");
  note(`it says: ${(await page!.locator("#n-means li").allTextContents()).join(" | ")}`);
  await page!.locator("#n-create").click();
  await sleep(1500);
  await picture("being-made");
  const started = Date.now(), states = new Set<string>();
  const watching = setInterval(() => { void page.locator("body").innerText().then((text) => { for (const line of text.split("\n")) if (/starting|reading|can.t|nobody|resting|plan/i.test(line)) states.add(line.trim()); }).catch(() => {}); }, 200);
  await sleep(4000);
  await picture("starting");
  await away(); // everything from here on is up to the alerts
  clearInterval(watching);
  note(`in the first seconds the page said: ${[...states].join(" | ")}`);
  const plan = await alert(/plan/i);
  note(`the plan came after ${Math.round((Date.now() - started) / 1000)} s: "${plan.body}"`);
  await open(plan.navigate);
  await page!.getByRole("button", { name: "Start", exact: true }).first().waitFor();
  check("the alert about the plan opens it", true);
  await picture("plan");

  // Its access to T3, as the page advises.
  await page!.getByRole("button", { name: /Team settings/ }).first().click();
  await picture("settings");
  await page!.locator('[data-set="set-t3"]').click();
  await picture("t3-before");
  await button("Connect to T3").click();
  await page!.getByText(/^Connected\./).waitFor({ timeout: 20_000 });
  await picture("t3-after");
  check("one tap connects the team to T3", existsSync(join(state, "t3.json")) || readdirSync(state).some((name) => name.startsWith("t3")), readdirSync(state).join());

  // The question comes in the middle of the work, while no page is open.
  let go = () => {};
  const until2 = new Promise<void>((resolve) => { go = resolve; });
  asks = async () => {
    const place = readdirSync(join(state, "projects"))[0], lead = join(state, "projects", place, "agents/coordinator/team");
    await sh(home, `'${lead}' ask 'Should it greet in Spanish too?' --answer 'Only English' --answer 'Both'`);
    await until2;
  };
  await page!.goto(plan.navigate);
  await page!.getByRole("button", { name: "Start", exact: true }).first().waitFor();
  await sleep(1000);
  await page!.getByRole("button", { name: "Start", exact: true }).first().click();
  await sleep(800);
  await picture("approved");
  await sleep(5000);
  await away();
  const question = await alert(/Spanish/);
  await open(question.navigate);
  await button("Only English").waitFor();
  await picture("question");
  await sleep(1000); // a tap on a card that has just moved doesn't count
  await button("Only English").click();
  await sleep(6000);
  await picture("answered");

  // Stopped in the middle of the work, and started again.
  await page!.getByRole("button", { name: /Team settings/ }).first().click();
  await button("Stop the team").click();
  await sleep(1500);
  await picture("stopping");
  go();
  await until("it's stopped", async () => (await page.getByRole("button", { name: "Start again" }).count()) > 0, 60_000);
  await sleep(1000);
  await picture("stopped");
  await button("Start again").first().click();
  await until("it runs", async () => (await page.getByRole("button", { name: "Stop the team", exact: true }).count()) > 0, 60_000);
  await away();
  const met = await alert(/goal is met/i);
  await open(met.navigate);
  await page!.getByText("The goal is met").first().waitFor();
  await picture("goal-met");
  await page!.getByText("Office", { exact: true }).first().click();
  await sleep(1500);
  await picture("office");
  check("one alert for each thing, and nothing else", service.shown.filter(({ title }) => title === "Hello page").length === 3, alerts().join(" | "));
  check("agent-team itself stayed quiet", !existsSync(said), existsSync(said) ? readFileSync(said, "utf8") : "");
  check("the page had no problem", (problems! as unknown as string[]).length === 0, JSON.stringify(problems!));
  note(`the folder ${made.replace(home, "~")} has the branches ${execFileSync("git", ["branch", "--format=%(refname:short)"], { cwd: made, encoding: "utf8" }).trim().replaceAll("\n", ", ")}`);
  check("the work is in the team's branch", execFileSync("git", ["show", "team/result:index.html"], { cwd: made, encoding: "utf8" }).includes("Hello"));

  // And all of it away again.
  await page!.goto(origin);
  await page!.getByText("Hello page").first().click();
  await page!.getByRole("button", { name: /Team settings/ }).first().click();
  await page!.locator('[data-set="set-t3"]').click();
  await button("Disconnect").click();
  await button("Connect to T3").waitFor({ timeout: 20_000 });
  await page!.getByRole("button", { name: "Team settings" }).last().click();
  await button("Stop the team").click();
  await until("it's stopped", async () => (await page.getByRole("button", { name: "Start again" }).count()) > 0, 60_000);
  await over();
  // The page says that a team is stopped while its program still ends what it's in the middle of, and that takes long on a busy computer.
  const running = () => execFileSync("sh", ["-c", `ps -axo pid,command | grep -F '${home}' | grep -v grep || true`], { encoding: "utf8" }).trim();
  for (const end = Date.now() + 120_000; running() !== "" && Date.now() < end; ) await sleep(500);
  const left = running();
  check("after Stop and Ctrl+C nothing of it runs", left === "", left.slice(0, 600));
  note(`in the home folder: ${readdirSync(home).join(", ")}`);
};
const failed = await Promise.race([main().then(() => null, (error) => error), sleep(420_000).then(() => new Error("It took too long."))]);
if (failed) {
  check("ran to the end", false, String(failed.stack ?? failed));
  note(`alerts: ${service.shown.map(({ title, body }) => `${title}: ${body}`).join(" | ")}`);
  note(`the app said: ${printed.replace(/#\S+/g, "#…").slice(-1500)}`);
  for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: join(base, "failed.png") }).catch(() => {});
}
await browser.close();
await over();
// Only if something went wrong before the end.
if (existsSync(join(made, ".team"))) await new Promise<void>((done) => execFile(join(ROOT, "team/bin/team"), ["down"], { cwd: made, env: { ...env, AGENT_TEAM_T3_HOME: t3.data } }, () => done()).stdin!.end());
await t3.stop();
fake.close();
pushes.closeAllConnections();
pushes.close();
end();
process.exit();
