// Making, starting, stopping and setting up teams on the page. agent-team's own code does the work in made-up folders, and nothing is started.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { allowPrs } from "../team/src/pr.ts";
import { isPhone, sideways } from "./look.ts";
import { start as begin } from "./page-teams.ts";
import { LIMIT, button, open, pause, picture, scrollTo, tap, until } from "./page.ts";

const SIZES = ["wide", "phone"] as const;
type App = Awaited<ReturnType<typeof begin>>;
type Options = Parameters<typeof begin>[1];
const git = (folder: string, ...args: string[]) => execFileSync("git", ["-C", folder, "-c", "user.name=You", "-c", "user.email=you@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
/** One team at work, and nobody else. */
const lab = async (t: TestContext, options: Options = {}) => {
  const app = await begin(t, { names: [], solo: false, ...options, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1", busy: true }] }), ...options.extra?.(stand) }) });
  return { ...app, settings: () => settings(app), config: () => JSON.parse(readFileSync(join(app.made.Lab.repo, ".team", "config.json"), "utf8")), does: (what: string) => app.stand.acts.filter((act) => act.do === what) };
};
/** Opens a team's settings from wherever its row is. */
async function settings(app: App, name = "Lab") {
  await app.row(name).click();
  if (await app.page.locator("#headdots").isVisible()) { await app.page.locator("#headdots").click(); await app.page.locator("#menu [data-set]").click(); }
  else await app.page.locator("#toset").click();
  await app.view.getByRole("heading", { name: "Team settings" }).waitFor();
}
const into = (app: App, what: string) => app.view.locator(`[data-set="${what}"]`).click();
/** One step back. On a phone its history takes a moment, and only then is the screen before it there. */
async function up({ page }: App) {
  const deep = () => page.evaluate(() => (history.state?.trail.length ?? 0) as number), was = await deep();
  await page.locator("#tochat, #back").filter({ visible: true }).click();
  if (was) await until("a step back", async () => (await deep()) < was);
}
/** Whatever the app does of this kind waits until the test says go. */
function hold({ stand }: Pick<App, "stand">, kind: string) {
  const { act } = stand;
  let go = () => {};
  const first = new Promise<void>((resolve) => { go = resolve; });
  stand.act = async (what) => { if (what.do === kind) await first; return act(what); };
  return go;
}
/** The form for a team, from an app that has none yet. */
async function form(t: TestContext, options: Parameters<typeof open>[2] = {}, more: (user: string) => void = () => {}) {
  const app = await open(t, {}, { ...options, fill: (_, user) => more(user) }), { page, view } = app;
  const add = page.locator("[data-new]"), team = page.locator("[data-kind=team]");
  await add.or(team).first().waitFor();
  if (!(await team.isVisible())) await add.click();
  await team.click();
  const means = page.locator("#n-means"), go = page.locator("#n-create"), folder = page.locator("#n-folder");
  return { ...app, means, go, folder,
    /** The folders to choose from. They come once the app has looked. */
    folders: async () => { await page.locator("#n-folders .t").first().waitFor(); return page.locator("#n-folders .t").allTextContents(); },
    there: async (path: string) => { await page.locator("[data-where=have]").click(); if (!(await folder.isVisible())) await page.locator("[data-pick=other]").click(); await folder.fill(path); },
    write: async (name = "Garden Plan", goal = "Plan the beds for spring.") => { await page.getByLabel("Name").fill(name); await page.getByLabel("What should be done?").fill(goal); },
    ready: () => until("the folder was looked at", () => go.isEnabled()), goal: view.locator(".msg.me", { hasText: "Plan the beds for spring." }), acts: () => app.stand.acts.map((act) => act.do).filter((what) => what !== "look") };
}

describe("making a team and taking care of it", { concurrency: 4 }, () => {
for (const size of SIZES) test(`a team in a new folder: what goes in is said first, and then it has a goal (${size})`, async (t) => {
  const app = await form(t, { size }), { page, view, go, means, user, store } = app, home = join(user, "Projects", "garden-plan");
  assert.equal(await go.isDisabled(), true);
  await app.write();
  await app.ready();
  assert.equal(await app.folder.inputValue(), "~/Projects/garden-plan");
  assert.match((await means.textContent())!, /makes a git repo there, with one commit: the team’s settings and its safety rules\..*Nothing is put online/);
  assert.equal(existsSync(home), false, "a look makes nothing");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `new-team-${size}`);
  const goOn = hold(app, "setup");
  await go.evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
  await view.locator(".steps li", { hasText: "Safety rules" }).waitFor();
  goOn();
  await app.goal.waitFor();
  assert.deepEqual(app.acts(), ["setup", "start"]);
  assert.equal(git(home, "rev-list", "--count", "HEAD").trim(), "1");
  assert.equal(git(home, "status", "--porcelain"), "");
  assert.deepEqual(store.teams().map(({ name }) => name), ["Garden Plan"]);
  assert.equal(app.stand.calls.filter(({ cmd }) => cmd === "goal").length, 1);
  assert.equal(await page.locator("#where").textContent(), "Garden Plan");
  await until("nothing is being set up any more", () => store.teamSetups().length === 0);
});

const EMPTY = "What you want. You can also leave this empty and write it in the chat.";
for (const size of SIZES) test(`a name and a folder are enough for a new team, and what the user wants then goes into the chat (${size})`, async (t) => {
  const app = await form(t, { size }), { page, view, go, store, stand } = app, goal = page.getByLabel("What should be done?");
  assert.equal(await goal.getAttribute("placeholder"), EMPTY);
  assert.equal(await go.isDisabled(), true, "it has no name yet");
  await app.write("Garden Plan", "");
  await app.ready();
  // The whole line can be read, without scrolling in the box.
  assert.equal(await goal.evaluate((el) => el.scrollHeight <= el.clientHeight), true);
  assert.deepEqual(await sideways(page), []);
  await picture(page, `new-team-empty-${size}`);
  await goal.fill("   ");
  assert.equal(await go.isEnabled(), true);
  const goOn = hold(app, "start");
  try {
    await go.evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await view.locator(".steps li", { hasText: "Coordinator" }).waitFor();
    // A reload in the middle changes nothing.
    await page.reload();
    await view.locator(".steps li", { hasText: "Coordinator" }).waitFor();
  } finally { goOn(); }
  await app.box.waitFor();
  await view.getByText("The team has no goal yet. Write what you want, and you get a plan.").waitFor();
  assert.equal(await app.box.getAttribute("placeholder"), "Message Garden Plan");
  await until("nothing is being set up any more", () => store.teamSetups().length === 0);
  assert.deepEqual([app.acts(), stand.calls, store.teams().length], [["setup", "start"], [], 1]);
  assert.deepEqual(await sideways(page), []);
  await picture(page, `new-team-no-goal-yet-${size}`);
  await app.box.fill("Plan the beds for spring.");
  await page.locator("#send").click();
  await until("the coordinator gets it", () => stand.calls.length === 1);
  assert.deepEqual([stand.calls[0].cmd, stand.calls[0].args.text], ["tell", "Plan the beds for spring."]);
  const [made] = stand.all;
  made.plan({ goal: "The beds are planned for spring.", briefs: [{ key: "a", role: "engineer", title: "Plan the beds", done: "beds.md is there", files: ["beds.md"] }] });
  await until("one card has the goal and the plan", async () => (await view.locator(".ask .forgoal .goal").innerText()) === "The beds are planned for spring.");
  await button(view, "Start").waitFor();
  assert.equal(await view.locator(".ask").count(), 1);
});

test("an app from before says in the form that it needs a goal, and takes one", async (t) => {
  const app = await form(t), { page, go } = app;
  await page.route("**/api/new/team", async (route) => route.request().postDataJSON().goal.trim() ? route.continue() : route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Say what should be done.", field: "goal" }) }));
  await app.write("Garden Plan", "");
  await app.ready();
  await go.click();
  await page.locator("#n-wrong", { hasText: "Say what should be done." }).waitFor();
  await app.write();
  await app.ready();
  await go.click();
  await app.goal.waitFor();
  assert.equal(app.stand.calls.filter(({ cmd }) => cmd === "goal").length, 1);
});

test("a team in a folder that exists takes none of the user’s work, and says what isn’t committed", async (t) => {
  const app = await form(t, {}, (user) => {
    const folder = join(user, "Projects", "garden");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "beds.md"), "Beans\n");
    git(folder, "init", "-q"); git(folder, "add", "."); git(folder, "commit", "-qm", "First");
    writeFileSync(join(folder, "mine.md"), "Not yet\n");
    mkdirSync(join(user, "Projects", "letters"));
  }), folder = join(app.user, "Projects", "garden");
  await app.write();
  await app.page.locator("[data-where=have]").click();
  assert.deepEqual(await app.folders(), ["garden", "letters", "Another folder"]);
  assert.equal(await app.go.isDisabled(), true, "none is chosen yet");
  await app.page.locator("[data-pick]", { hasText: "garden" }).click();
  await app.ready();
  assert.match((await app.means.textContent())!, /One of your changes isn’t committed/);
  await picture(app.page, "new-team-existing");
  // It changes between the look and the tap, so nothing happens but another look.
  git(folder, "checkout", "-q", "-b", "draft");
  await app.go.click();
  await app.view.locator(".wrong.said").waitFor();
  assert.deepEqual(app.acts(), []);
  await app.means.getByText("on draft").waitFor();
  await app.ready();
  await app.go.click();
  await app.goal.waitFor();
  assert.deepEqual(git(folder, "status", "--porcelain").trim(), "?? mine.md");
  assert.equal(git(folder, "rev-list", "--count", "HEAD").trim(), "2");
  assert.doesNotMatch(git(folder, "show", "--stat", "--format=", "HEAD"), /mine|beds/);
});

test("a folder that can’t be used says why under the form, and nothing is made", async (t) => {
  const app = await form(t, {}, (user) => { mkdirSync(join(user, "Coordinators"), { recursive: true }); writeFileSync(join(user, "a-file"), ""); });
  await app.write();
  for (const [path, says] of [["~", /not the whole of it/], ["~/a-file", /a file, not a folder/], ["garden", /Start the folder with/]] as const) {
    await app.there(path);
    await until(path, async () => says.test((await app.means.textContent())!));
    assert.equal(await app.go.isDisabled(), true, path);
  }
  app.stand.says.look = { ok: true, there: false, name: true, inside: null, missing: ["openboard"], t3: true } as never;
  await app.there("~/Projects/other");
  await app.means.getByRole("alert").waitFor();
  assert.match((await app.means.textContent())!, /openboard/i);
  await button(app.means, "Look again").click();
  await app.ready();
  assert.deepEqual([app.acts(), existsSync(join(app.user, "Projects"))], [[], false]);
});

for (const size of SIZES) test(`a repo where no team can work says why, and it fits (${size})`, async (t) => {
  const deep = "a-rather-long-name-for-a-folder-that-someone-has", app = await form(t, { size }, (user) => {
    const at = (name: string) => { const folder = join(user, "Projects", name); mkdirSync(folder, { recursive: true }); return folder; };
    git(at("plain.git"), "init", "-q", "--bare");
    for (const name of [deep, "mine"]) { git(at(name), "init", "-q"); git(at(name), "commit", "-qm", "First", "--allow-empty"); }
    writeFileSync(join(at(deep), ".git", "index.lock"), "");
    for (const name of ["mine", "no-git"]) {
      mkdirSync(join(at(name), ".team"));
      writeFileSync(join(at(name), ".team", "config.json"), "{\"check\":\"mine\"}");
    }
  });
  await app.write();
  await app.page.locator("[data-where=have]").click();
  assert.deepEqual((await app.folders()).sort(), ["Another folder", deep, "mine", "no-git"].sort());
  for (const [path, says] of [["~/Projects/plain.git", /bare repo/], ["~/Projects/mine", /You have changes in \.team\/config\.json/], ["~/Projects/no-git", /already a \.team\/config\.json in this folder/], [`~/Projects/${deep}`, /index\.lock/]] as const) {
    await app.there(path);
    await until(path, async () => says.test((await app.means.textContent())!));
    assert.doesNotMatch((await app.means.textContent())!, /becomes a git repo/);
    assert.equal(await app.go.isDisabled(), true, path);
    assert.deepEqual(await sideways(app.page), [], path);
  }
  await scrollTo(app.means);
  await picture(app.page, `new-team-refused-${size}`);
  assert.deepEqual(app.acts(), []);
});

test("a team that’s already in the folder only comes on the list", async (t) => {
  const app = await form(t), team = app.stand.make("other", { goal: "Sort the seeds.", agents: [{ name: "coordinator" }] }), head = () => git(team.repo, "status", "--porcelain");
  const was = head();
  await app.write();
  await app.there(team.repo);
  await app.means.getByText("There’s already a team in this folder.").waitFor();
  await app.means.getByText("Sort the seeds.").waitFor();
  assert.equal(await app.page.getByLabel("What should be done?").isVisible(), false);
  await button(app.page, "Add the team").click();
  await app.page.locator("#side").getByText("Sort the seeds.").waitFor();
  assert.deepEqual([app.acts(), app.stand.calls, head()], [[], [], was]);
});

test("a start that fails says so, Try again makes nothing twice, and a reload in between changes nothing", async (t) => {
  const app = await form(t), { page, view, stand, store } = app;
  stand.says.start = { no: "failed" };
  await app.write();
  await app.ready();
  await app.go.click();
  await button(view, "Try again").waitFor();
  assert.match((await view.locator(".steps .red").textContent())!, /daemon\.log/);
  await page.reload();
  await page.locator("#groups .project", { hasText: "Garden Plan" }).first().click();
  await button(view, "Try again").click();
  await app.goal.waitFor();
  assert.deepEqual(app.acts().filter((what) => what === "start").length, 2);
  assert.deepEqual([store.teams().length, stand.all.length, stand.calls.filter(({ cmd }) => cmd === "goal").length], [1, 1, 1]);
  assert.deepEqual(readdirSync(join(app.user, "Projects")), ["garden-plan"]);
});

for (const size of SIZES) test(`an answer to Create that comes after the team is there opens the team (${size})`, async (t) => {
  const app = await form(t, { size }), { page, view, store } = app;
  await app.write();
  await app.ready();
  let go = () => {};
  const late = new Promise<void>((resolve) => { go = resolve; });
  await page.route("**/api/new/team", async (route) => { const response = await route.fetch({ timeout: LIMIT }); await late; await route.fulfill({ response }); });
  await app.go.click();
  await until("the team is there", () => store.teams().length === 1 && store.teamSetups().length === 0);
  await until("it has its goal", () => app.stand.calls.some(({ cmd }) => cmd === "goal"));
  await pause(300); // the app looks at a team every 100 ms, and here all of that is over before the answer comes
  await app.hears();
  go();
  await app.goal.waitFor();
  assert.equal(await view.locator(".steps").count(), 0);
});

test("a team that doesn't answer isn't said to run, neither in its settings nor by what archiving would do", async (t) => {
  const app = await lab(t), { page, view, stand } = app;
  await app.settings();
  await view.getByRole("heading", { name: "Running" }).waitFor();
  stand.silent = true;
  await view.getByRole("heading", { name: "Doesn’t answer" }).waitFor();
  assert.match((await view.locator("[data-k=power] .hint").textContent())!, /^The team’s program doesn’t answer right now\./);
  assert.equal(await button(view, "Stop the team").isEnabled(), true);
  await page.locator("#listdots").click();
  assert.match((await page.locator("#menu [data-do=archive]").textContent())!, /If the team is running, it’s stopped first/);
  await page.keyboard.press("Escape");
  stand.silent = false;
  await view.getByRole("heading", { name: "Running" }).waitFor();
});

for (const size of SIZES) test(`a team stops with one tap, Undo starts it, and a stopped one starts with one tap (${size})`, async (t) => {
  const app = await lab(t, { size }), { page, view, stand, made } = app, downs = () => stand.calls.filter(({ cmd }) => cmd === "down").length;
  await app.settings();
  await view.getByRole("heading", { name: "Running" }).waitFor();
  assert.match((await view.textContent())!, /Running.*The team goes on when this app is closed/);
  await picture(page, `team-settings-${size}`);
  await button(view, "Stop the team").click();
  await view.getByRole("heading", { name: "Stopped" }).waitFor();
  await page.locator("#note", { hasText: "Lab is stopped." }).waitFor();
  await picture(page, `team-stopped-${size}`);
  await button(page.locator("#note"), "Undo").click();
  await view.getByRole("heading", { name: "Running" }).waitFor();
  assert.deepEqual([downs(), app.does("start").length], [1, 1]);
  await button(view, "Stop the team").click();
  await view.getByRole("heading", { name: "Stopped" }).waitFor();
  await up(app);
  const bar = page.locator("#down");
  await bar.getByText("The team is stopped.").waitFor();
  assert.equal(await page.locator("#box").isVisible(), false, "a stopped team hears nobody");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-stopped-chat-${size}`);
  stand.slow.start = 300;
  await tap(button(bar, "Start again"));
  await app.box.waitFor();
  await bar.waitFor({ state: "hidden" });
  assert.deepEqual([downs(), app.does("start").length], [2, 2]);
  await until("the chat has both", async () => (await view.locator(".log").textContent())!.match(/You stopped the team\.|You started the team again\./g)?.length === 4);
  assert.equal(made.Lab.keeps.get("goal"), "Measure it.");
});

for (const size of SIZES) test(`what says that a team is stopped covers nothing, and goes once it runs again (${size})`, async (t) => {
  const app = await lab(t, { size }), { page, stand } = app, bar = page.locator("#down"), note = page.locator("#note", { hasText: "Lab is stopped." });
  await app.row("Lab").click();
  const stop = async () => {
    if (isPhone(size)) { await page.locator("#headdots").click(); await page.locator("#menu [data-power=stop]").click(); }
    else { await page.locator("#toset").click(); await button(app.view, "Stop the team").click(); await up(app); }
    await note.waitFor();
    await bar.waitFor();
  };
  const covered = () => page.evaluate(() => { const [note, ...under] = ["#note", "#down", "#box"].map((what) => document.querySelector(what)!.getBoundingClientRect()); return under.some((box) => box.height > 0 && note.bottom > box.top); });
  await stop();
  assert.equal(await covered(), false);
  await button(bar, "Start again").click();
  await app.box.waitFor();
  await note.waitFor({ state: "hidden" });
  await app.box.fill("Half a thought");
  await stop();
  assert.deepEqual([await app.box.isVisible(), await covered()], [true, false], "what was typed stays, and nothing lies over it");
  await stand.act({ do: "start", repo: app.made.Lab.repo });
  await note.waitFor({ state: "hidden" });
});

test("two windows and two taps are one stop and one start, and both show it", async (t) => {
  const app = await lab(t), other = await app.context.newPage();
  await other.goto(app.base);
  await other.locator(`[data-project="${app.ids.Lab}"]`).click();
  await app.settings();
  await button(app.view, "Stop the team").evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
  await other.locator("#down").getByText("The team is stopped.").waitFor();
  // The other window's tap waits on its way until this one's is made, because that takes its button away. And the start isn't over before both are there.
  const goOn = hold(app, "start");
  let tapped = false, go = () => {};
  const first = new Promise<void>((resolve) => { go = resolve; });
  await other.route("**/start", async (route) => { tapped = true; await first; await route.continue(); });
  await button(other.locator("#down"), "Start again").click();
  await until("the other window's tap is on its way", () => tapped);
  const [mine, others] = [app.page, other].map((page) => page.waitForResponse("**/start"));
  await button(app.view, "Start again").click();
  await mine;
  go();
  await others;
  goOn();
  await other.locator("#box").waitFor();
  await app.view.getByRole("heading", { name: "Running" }).waitFor();
  assert.deepEqual([app.stand.calls.filter(({ cmd }) => cmd === "down").length, app.does("start").length], [1, 1]);
});

test("a team that doesn’t start, or was stopped by nobody, says so, and can be started", async (t) => {
  const app = await lab(t), { page, stand, made, view } = app, bar = page.locator("#down");
  made.Lab.crash();
  await app.row("Lab").click();
  await bar.getByText("The team stopped by itself.").waitFor();
  stand.says.start = { no: "failed" };
  await button(bar, "Start again").click();
  await until("the start failed", () => stand.acts.some((act) => act.do === "start") && stand.says.start === undefined);
  await page.locator("#toset").click();
  await view.locator(".wrong", { hasText: "daemon.log" }).waitFor();
  await button(view, "Start again").click();
  await view.getByRole("heading", { name: "Running" }).waitFor();
  assert.equal(await view.locator(".wrong").count(), 0);
});

test("a team that can’t hear yet is stopped or started again from its settings, and nothing else is offered", async (t) => {
  const app = await lab(t), { stand, view } = app;
  await app.settings();
  stand.old = true;
  await view.locator(".hint", { hasText: "it can’t hear you yet" }).waitFor();
  assert.deepEqual(await view.locator("[data-power]").allTextContents(), ["Start again", "Stop the team"]);
  await button(view, "Start again").click();
  await button(view, "Pause").waitFor();
  assert.deepEqual([app.does("stop").length, app.does("start").length, stand.calls], [1, 1, []]);
});

test("a pause goes to the team, and Go on ends it", async (t) => {
  const app = await lab(t), { view, made, stand } = app;
  await app.settings();
  await button(view, "Pause").click();
  await view.getByRole("heading", { name: "Paused" }).waitFor();
  assert.equal(made.Lab.keeps.get("paused"), "1");
  await button(view, "Go on").click();
  await view.getByRole("heading", { name: "Running" }).waitFor();
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["pause", "resume"]);
});

for (const size of SIZES) test(`limits, models and pull requests, each told apart from what the coordinator chose (${size})`, async (t) => {
  const app = await lab(t, { size }), { page, view, made, config } = app;
  made.Lab.keeps.run("insert into models(role, model, effort) values('engineer','claude-sonnet-5-6','low')");
  await app.settings();
  await into(app, "set-limits");
  const more = view.getByLabel("At work at once: more"), less = view.getByLabel("Hours for one goal: less");
  // The second tap comes a moment after the first one, by the page's own clock. Two from here could be too far apart on a busy computer, and a double click comes too quickly to be two changes.
  await more.evaluate((el) => el.addEventListener("click", () => setTimeout(() => document.querySelector<HTMLElement>(`[aria-label="${el.getAttribute("aria-label")}"]`)!.click(), 200), { once: true }));
  await more.click(); await less.click();
  await until("the limits are kept", () => config().limits?.max_working === 30 && config().limits?.hours_per_goal === 20);
  assert.equal(app.does("limit").length, 2, "taps in a row are one change");
  await until("everyone together follows, as long as it isn't set", async () => (await view.locator("output").allTextContents()).join() === "30,90,20");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-limits-${size}`);
  await up(app);
  await view.getByText("30 at work, 20 hours a goal").waitFor();
  await into(app, "set-models");
  const engineers = view.locator('[data-set="set-model:engineer"]');
  assert.match((await engineers.textContent())!, /Coordinator’s pick: Sonnet 5\.6 · low/);
  await engineers.click();
  await view.getByRole("radio", { name: "Opus 5.6" }).click();
  await view.getByRole("radio", { name: "medium", exact: true }).click();
  await until("the model is kept", () => config().engine?.models?.engineer?.effort === "medium");
  await picture(page, `team-model-${size}`);
  await up(app);
  await until("it's the user's pick", async () => /Your pick: Opus 5\.6 · medium/.test((await engineers.textContent())!));
  await view.getByRole("switch", { name: "Haiku 5.5" }).click();
  await until("Haiku is off", async () => (await view.getByRole("switch", { name: "Haiku 5.5" }).getAttribute("aria-checked")) === "false");
  await picture(page, `team-models-${size}`);
  await engineers.click();
  await view.getByRole("radio", { name: /Let the coordinator pick/ }).click();
  await until("the coordinator picks again", () => config().engine?.models?.engineer === undefined);
  await up(app);
  await until("and the page says so", async () => /Coordinator’s pick/.test((await engineers.textContent())!));
  await up(app);
  await into(app, "set-prs");
  const allow = view.getByRole("switch");
  assert.equal(await allow.getAttribute("aria-checked"), "false", "off until the user allows them");
  await view.getByText("Signed in to GitHub as made-up-name. They come from this account.").waitFor();
  await allow.click();
  await until("they're allowed", () => config().pull_requests === true);
  await picture(page, `team-prs-${size}`);
  await up(app);
  await until("the settings say so", async () => /Pull requestsOn/.test((await view.textContent())!));
  await view.getByRole("heading", { name: "Team settings" }).waitFor();
  assert.equal(git(made.Lab.repo, "rev-list", "--all", "--count").trim(), "0", "changing them commits nothing");
});

for (const size of SIZES) test(`pull requests can only be allowed once the page says which account they come from (${size})`, async (t) => {
  let answer: (() => void) | null = null;
  const app = await lab(t, { size }), { page, view, stand, config, does } = app, { act } = stand, allow = view.getByRole("switch"), again = async () => { await up(app); await into(app, "set-prs"); };
  stand.act = async (what) => { if (what.do === "github") await new Promise<void>((done) => { answer = done; }); return act.call(stand, what); };
  await app.settings();
  await into(app, "set-prs");
  await view.getByText("Looking up your GitHub account").waitFor();
  await until("the look at GitHub is held back", () => answer !== null);
  await allow.click({ force: true });
  await page.waitForTimeout(300);
  await view.getByText("Looking up your GitHub account").waitFor();
  assert.deepEqual([await allow.isDisabled(), does("prs"), config().pull_requests === true], [true, [], false], "nobody knows the account yet");
  stand.act = act;
  answer!();
  await view.getByText("GitHub as made-up-name").waitFor();
  assert.equal(await allow.isDisabled(), false);
  stand.github = { gh: "ready", account: "the-other-name" };
  await again();
  await view.getByText("GitHub as the-other-name").waitFor();
  assert.equal(await page.getByText("made-up-name").count(), 0, "it's looked up each time");
  for (const [github, says] of [[{ gh: "ready", account: null }, "couldn’t be looked up"], [{ gh: "ready", account: null, key: { name: "GH_ENTERPRISE_TOKEN", host: "ghe.example.com" } }, "start this app again with GH_HOST=ghe.example.com"], [{ gh: "ready", account: null, key: { name: "GH_ENTERPRISE_TOKEN", host: null } }, "start this app again without it"], [{ gh: "missing" }, "brew install gh"], [{ gh: "signed-out" }, "gh auth login"]] as const) {
    stand.github = github;
    await again();
    await view.getByText(says).waitFor();
    assert.equal(await allow.isDisabled(), true, says);
    assert.deepEqual(await sideways(page), []);
  }
  await picture(page, `team-prs-signed-out-${size}`);
  stand.github = { gh: "ready", account: null, key: { name: "GH_ENTERPRISE_TOKEN", host: "ghe.example.com" } };
  await again();
  await view.getByText("GH_HOST=ghe.example.com").waitFor();
  await picture(page, `team-prs-key-${size}`);
  assert.notEqual(config().pull_requests, true);
  allowPrs(app.made.Lab.repo, true); // as `team prs on` does
  await until("it shows", async () => (await allow.getAttribute("aria-checked")) === "true");
  await allow.click();
  await until("taking it back always works", () => config().pull_requests === false);
});

test("a settings file with a mistake is said, and nothing can be changed over it", async (t) => {
  const app = await lab(t);
  await app.settings();
  writeFileSync(join(app.made.Lab.repo, ".team", "config.json"), "{ oops");
  await into(app, "set-limits");
  await app.view.getByText("has a mistake in it").waitFor();
  assert.equal(await app.view.locator(".stepper button:not(:disabled)").count(), 0);
});

for (const size of SIZES) test(`teams get to T3 with one tap, are told in time when it ends, and lose it with one (${size})`, async (t) => {
  const app = await lab(t, { size }), { page, view, stand } = app, file = join(stand.home, "t3-access.json"), reminds = page.locator(".reminds");
  await app.settings();
  await view.getByText("Not connected").waitFor();
  await into(app, "set-t3");
  const about = (await view.textContent())!;
  for (const word of [/see, start, write in and archive threads/, /30 days/, /end it here at any time/, /once, for all your teams/]) assert.match(about, word);
  await picture(page, `team-t3-${size}`);
  assert.deepEqual(app.does("connect"), []);
  await button(view, "Connect to T3").click();
  await view.getByText("It ends by itself in 30 days.").waitFor();
  assert.doesNotMatch(await page.content(), /THE-KEY/);
  assert.equal(await reminds.count(), 0);
  stand.t3(3);
  await app.app.teams.lookAtT3();
  await view.getByText("It ends by itself in 3 days.").waitFor();
  if (isPhone(size)) { await up(app); await up(app); await up(app); }
  await reminds.getByText("Your teams’ access to T3 ends in 3 days").waitFor();
  await picture(page, `team-t3-ends-${size}`);
  await page.waitForTimeout(300);
  assert.equal(app.does("connect").length, 1, "nothing renews it by itself");
  await reminds.click();
  stand.t3(-1);
  await app.app.teams.lookAtT3();
  await view.getByText("The access has ended.").waitFor();
  await button(view, "Connect again").click();
  await view.getByText("It ends by itself in 30 days.").waitFor();
  stand.says.disconnect = { no: "t3" };
  await button(view, "Disconnect").click();
  await view.getByRole("alert").waitFor();
  assert.equal(existsSync(file), true, "it isn't gone, and the page doesn't say so");
  await view.getByText("It ends by itself in 30 days.").waitFor();
  await button(view, "Disconnect").click();
  await view.getByRole("button", { name: "Connect to T3" }).waitFor();
  assert.equal(existsSync(file), false);
});

test("an app that an agent started does nothing for the user in a team, and says so", async (t) => {
  const app = await lab(t, { agentSession: true });
  await app.settings();
  await button(app.view, "Stop the team").click();
  await until("it says why", async () => /started by an agent/.test(await app.page.locator("#app").innerText()));
  assert.deepEqual([app.stand.calls, app.stand.acts], [[], []]);
});

test("a team whose files are gone can be taken off the list", async (t) => {
  const app = await lab(t);
  app.made.Lab.close();
  rmSync(app.made.Lab.dir, { recursive: true, maxRetries: 10, retryDelay: 100 }); // the app may still be looking into it
  await app.row("Lab").click();
  await button(app.view, "Take it off the list").click();
  await until("it's off", () => app.store.teams().length === 0);
  await app.page.locator(".kinds").waitFor();
  assert.ok(existsSync(join(app.made.Lab.repo, ".team")));
  app.stand.all.length = 0;
});

test("a coordinator alone is made as before, from the same page", async (t) => {
  const app = await lab(t), { page } = app;
  await button(page, "New project").click();
  await page.locator("[data-kind=team]").click();
  await page.locator("#n-name").fill("Both");
  await button(page, "Change").click();
  await page.locator("[data-kind=solo]").click();
  await page.getByLabel("What’s it for?").waitFor();
  assert.equal(await page.locator("#n-goal").count(), 0);
  await button(page, "Change").click();
  await page.locator("[data-kind=team]").click();
  assert.equal(await page.locator("#n-name").inputValue(), "Both", "what was typed stays");
});
});
