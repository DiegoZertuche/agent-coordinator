// Teams on the page: in the list, on their own pages, and in the office. The teams are made up, and what they keep is read by the real reader.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { isPhone, sideways, type Size } from "./look.ts";
import { MADE, madeTeams } from "./made-teams.ts";
import { start } from "./page-teams.ts";
import { button, pause, picture, scrollTo, until } from "./page.ts";

/** One step back on a phone. Its history takes a moment, and only then is the screen before it there. */
async function back(page: Page) {
  await page.locator("#back").waitFor();
  const deep = () => page.evaluate(() => (history.state?.trail.length ?? 0) as number), was = await deep();
  await page.locator("#back").click();
  await until("a step back", async () => (await deep()) < was);
}
/** How long the page runs, by the frames it draws. A computer that stands still for a moment doesn't draw any. */
const byFrames = (page: Page) => page.addInitScript(() => {
  let at = 0;
  const next = window.requestAnimationFrame.bind(window), frame = () => { at += 16; next(frame); };
  next(frame);
  performance.now = () => at;
  window.requestAnimationFrame = (run) => next(() => run(at));
});
const NOT_YET = /coming soon/i;

describe("teams on the page", { concurrency: 4 }, () => {
test("the list has teams with the coordinators, and whoever needs you first", async (t) => {
  const { page, row, order } = await start(t);
  await until("whoever needs you is known", async () => (await order())[0] === "Juniper");
  const names = await order();
  assert.deepEqual(names.slice(0, 3), ["Juniper", "Trail Map", "Recipe Box"]);
  assert.deepEqual(names.slice(-3), ["Weather Desk", "Choir Site", "Bike Shop"]);
  for (const [name, says] of [["Trail Map", "I have a plan. Shall we start?"], ["Recipe Box", "Save both recipes?"], ["Weather Desk", "5 at work"], ["Choir Site", "Goal met"], ["Bike Shop", "Stopped"]]) assert.equal(await row(name).locator(".says, .st").first().textContent(), says, name);
  assert.deepEqual(await row("Recipe Box").locator(".st").allTextContents(), ["2 at work"], "who needs you can be at work");
  assert.equal(await row("Weather Desk").locator("canvas").getAttribute("data-scene"), "team");
});

for (const size of ["wide", "phone"] as const) test(`the red dot at a menu shows only where something in it is marked (${size})`, async (t) => {
  const { page, user, store, row } = await start(t, { size }), file = join(user, "juniper", "checklists.md"), had = "Run it, or see proof that it ran";
  await until("the file is there", () => { try { return readFileSync(file, "utf8").includes(had); } catch { return false; } });
  writeFileSync(file, readFileSync(file, "utf8").replace(had, "Run it twice"));
  await until("the app has seen it", () => store.pages.outside().length === 1);
  await page.locator("#listdots.told").waitFor();
  for (const [name, marked] of [["Weather Desk", !isPhone(size)], ["Juniper", true]] as const) {
    await (name === "Juniper" ? page.locator('#groups [data-project="juniper"]').first() : row(name)).click();
    const dots = page.locator(".dots").filter({ visible: true });
    await until(`the page shows ${name}`, async () => (await page.locator("#where").textContent()) === name);
    assert.equal(await dots.evaluate((el) => el.classList.contains("told")), marked, name);
    await dots.click();
    assert.equal(await page.locator("#menu .told").filter({ visible: true }).count(), marked ? 1 : 0, name);
    await page.keyboard.press("Escape");
    if (isPhone(size)) await back(page);
  }
});

test("while the list is pointed at it doesn't move, and the red mark shows at once", async (t) => {
  const { page, made, row, order } = await start(t, { names: ["Weather Desk", "Choir Site"], solo: false, still: true });
  assert.deepEqual(await order(), ["Weather Desk", "Choir Site"]);
  await page.locator("#groups .calm").waitFor();
  const where = () => row("Choir Site").evaluate((el) => { const { top, height } = el.getBoundingClientRect(); return [Math.round(top), Math.round(height)]; });
  await row("Choir Site").hover();
  const was = await where();
  const ask = made["Choir Site"].ask("Which day? I’d take Friday.");
  await page.locator("#maintabs .dot").waitFor();
  assert.equal(await row("Choir Site").locator("canvas").getAttribute("data-mood"), "needs");
  assert.deepEqual([await where(), await order()], [was, ["Weather Desk", "Choir Site"]]);
  await page.mouse.move(900, 500);
  await until("it moved up", async () => (await order())[0] === "Choir Site");
  assert.equal(await row("Choir Site").locator(".says").textContent(), "Which day?");
  assert.equal(await page.locator("#maintabs .dot, #groups .calm").count(), 0);
  made["Choir Site"].answered(ask);
  await until("and down again", async () => (await order())[0] === "Weather Desk");
});

for (const size of ["wide", "phone"] as const) test(`a team's page has its goal, the whole plan and nothing that doesn't work yet (${size})`, async (t) => {
  const { page, row, view } = await start(t, { size });
  if (size === "phone") {
    assert.match((await page.locator(".need", { hasText: "Trail Map" }).textContent())!, /3 pieces of work\. Nothing starts before you say yes\./);
    await page.locator(".need", { hasText: "Trail Map" }).getByRole("button", { name: "Read the plan" }).click();
  } else await row("Trail Map").click();
  await view.locator(".msg", { hasText: "Make the map work without signal" }).waitFor();
  assert.equal(await view.locator(".ask .forgoal").innerText(), `The goal\n\n${MADE["Trail Map"].goal}`);
  assert.deepEqual(await view.locator(".plan li b").allTextContents(), MADE["Trail Map"].plan!.briefs.map((brief) => brief.title));
  assert.match((await view.locator(".plan li").nth(2).textContent())!, /Engineer, after the first one\. A test walks a route offline\. A verifier checks it too\./);
  assert.match((await view.locator(".planfoot").textContent())!, /team\/result.*It starts with 2 agents/s);
  await view.locator(".plan li").first().getByRole("button", { name: "All of it" }).click();
  await view.locator(".plan strong", { hasText: "how long" }).waitFor();
  assert.deepEqual(await view.locator(".ask .answers .btn").allTextContents(), ["Start", "Ask for changes"]);
  assert.doesNotMatch(await view.innerText(), /team(-next)? office/);
  await page.locator("#box").waitFor();
  assert.doesNotMatch((await page.locator("#app").innerText()), NOT_YET);
  await picture(page, `team-plan-${size}`);
});

test("on a computer: briefs, agents, and the way back", async (t) => {
  const { page, row, view, see } = await start(t);
  await row("Weather Desk").click();
  const side = page.locator("#side");
  assert.deepEqual(await side.locator("h2").allTextContents(), ["Goal", "Working", "Being checked", "Waiting"]);
  await side.getByRole("button", { name: "Done" }).click();
  await side.getByText("Which service has ten days?").waitFor();
  await side.getByText("Get the numbers for ten days").click();
  await see("Being checked");
  assert.match((await view.textContent())!, /once an hour.*Done when.*The numbers match the weather service\..*With.*Engineer 3.*Verifier/s);
  await view.getByRole("button", { name: "Engineer 3" }).click();
  await view.getByRole("heading", { name: "Engineer 3" }).waitFor();
  assert.match((await view.textContent())!, /Being checked.*Works on.*Get the numbers.*Latest.*Connected the service.*Handed it in/s);
  await page.keyboard.press("Escape");
  await view.getByRole("heading", { name: "Get the numbers for ten days" }).waitFor();
  await button(page, "Back to chat").click();
  await see("5 at work. 1 of 6 briefs is done.");
  await side.getByRole("tab", { name: "Agents" }).click();
  assert.deepEqual(await side.locator(".row .side").allTextContents(), ["working", "working", "asks a colleague", "being checked", "working"]);
  await side.getByText("Engineer 1", { exact: true }).click();
  await see("Rain and snow look the same in grey.");
});

test("the office: who needs you is at your desk, and every team has a room to go into", async (t) => {
  const { page, ids, who, view, see } = await start(t);
  await page.getByRole("tab", { name: "Office" }).click();
  const office = page.locator("#office");
  await office.locator(".caller", { hasText: "Juniper" }).waitFor();
  assert.deepEqual(await office.locator(".caller .name").allTextContents(), ["Juniper", "Trail Map", "Recipe Box"]);
  assert.equal(await office.locator(".seat", { hasText: "Juniper" }).locator(".st").textContent(), "With you");
  assert.deepEqual(await office.locator(".room .name").allTextContents(), Object.keys(MADE));
  assert.equal(await page.locator("#pane").isVisible(), false);
  await picture(page, "office-wide");
  await page.locator(`[data-room-of="${ids["Weather Desk"]}"]`).click();
  await office.locator(".inside").waitFor();
  assert.deepEqual(await office.locator(".who b").allTextContents(), ["Coordinator", "Engineer 1", "Researcher 1", "Engineer 2", "Engineer 3", "Verifier"]);
  await who("engineer-1").click();
  await page.locator("#where", { hasText: "Engineer 1" }).waitFor();
  await see("Picking the icons");
  assert.equal(await who("engineer-1").getAttribute("aria-current"), "true");
  await button(page, "Back to the coordinator").click();
  await view.getByText("Show the next ten days on one page.").waitFor();
  assert.doesNotMatch((await page.locator("#app").innerText()), NOT_YET);
  await page.keyboard.press("Escape");
  await office.locator(".rooms").waitFor();
  await until("the room has the focus", () => page.evaluate((id) => document.activeElement?.getAttribute("data-room-of") === id, ids["Weather Desk"]));
});

test("from the office, a coordinator opens in the list, and what a menu opens leads back to the office", async (t) => {
  const { page, ids } = await start(t), main = () => page.locator("#app").getAttribute("data-main");
  const toOffice = () => page.getByRole("tab", { name: "Office" }).click();
  await toOffice();
  await page.locator("#office .caller", { hasText: "Trail Map" }).click();
  await page.locator(".inside", { hasText: "Trail Map" }).waitFor();
  await page.locator("#view .plan").waitFor();
  await page.locator("[data-leave]").click();
  await page.locator("#office .rooms").waitFor();
  await page.locator("#listdots").click();
  await page.getByRole("menuitem", { name: "Devices and alerts" }).click();
  await until("it's in the other layout", async () => (await main()) === "projects");
  await button(page, "Back to the office").click();
  await page.locator("#office .rooms").waitFor();
  await page.locator("#office .free").click();
  await page.locator(".kinds").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#office .rooms").waitFor();
  await page.locator("#office .seat", { hasText: "Lantern" }).click();
  await page.locator("#box").waitFor();
  assert.equal(await main(), "projects");
  await page.locator(`#groups [data-project="${ids["Bike Shop"]}"]`).click();
  await button(page, "Go to the room").click();
  await page.locator(".inside .hall.off").waitFor();
  assert.equal(await page.locator("#box").isVisible(), false);
});

test("a phone: two tabs below, a team's three tabs, and the phone's own way back", async (t) => {
  const { page, row, view, who, see } = await start(t, { size: "phone" }), dock = page.locator("#dock");
  await row("Weather Desk").tap();
  assert.deepEqual(await page.locator("#tabs [role=tab]").allTextContents(), ["Chat", "Briefs", "Room"]);
  await page.getByRole("tab", { name: "Briefs" }).tap();
  await page.locator("#lists").getByText("Draw the ten days").tap();
  await see("Ten days fit on a phone without scrolling.");
  await page.goBack();
  await page.locator("#lists .goal").waitFor();
  await page.getByRole("tab", { name: "Room" }).tap();
  await who("verifier-1").tap();
  await see("Comparing it with the weather service");
  await back(page);
  await who("coordinator").tap();
  await see("5 at work. 1 of 6 briefs is done.");
  await back(page);
  await dock.getByRole("tab", { name: "Office" }).tap();
  await page.locator("#title", { hasText: "Office" }).waitFor();
  await picture(page, "office-phone");
  // The rooms below have their height before they come into view, so nothing moves under a finger.
  const high = () => page.locator(".rooms .room").evaluateAll((all) => all.map((el) => el.clientHeight)), were = await high();
  await scrollTo(page.locator(".room", { hasText: "Choir Site" }));
  await pause(200);
  assert.deepEqual(await high(), were);
  await page.locator(".room", { hasText: "Choir Site" }).tap();
  await page.locator("#view > .hall").waitFor();
  await page.getByRole("tab", { name: "Chat" }).tap();
  await view.getByText("The goal is met").waitFor();
  await back(page);
  await page.locator(".rooms").waitFor();
  await page.reload();
  await page.locator(".rooms .room .name").first().waitFor();
  await dock.getByRole("tab", { name: "Projects" }).tap();
  await page.locator(".need").first().waitFor();
});

test("what changes in a team shows by itself, and nobody walks without a reason", async (t) => {
  // Who was drawn more than 2 seconds ago doesn't walk any more.
  const { page, ids, made, who, see } = await start(t, { names: ["Weather Desk"], solo: false, before: byFrames });
  await page.getByRole("tab", { name: "Office" }).click();
  await page.locator(`[data-room-of="${ids["Weather Desk"]}"]`).click();
  const place = (name: string) => who(name).evaluate((el) => (el as HTMLElement).style.transform);
  await until("everyone has a place", async () => (await place("engineer-3")) !== "" && (await place("verifier-1")) !== "");
  const all = () => Promise.all(["coordinator", "engineer-1", "engineer-2", "engineer-3", "verifier-1", "researcher-1"].map(place)), were = await all();
  await pause(1500);
  assert.deepEqual(await all(), were, "nothing changed, so nobody moved");
  // The page notes every place on the way itself. Whoever only looks now and then can miss the walk on a busy computer.
  await who("engineer-3").evaluate((el) => {
    const passing = new Set<string>(), note = () => passing.add((el as HTMLElement).style.transform);
    new MutationObserver(note).observe(el, { attributes: true, attributeFilter: ["style"] });
    (window as any).passing = passing;
  });
  made["Weather Desk"].move(4, "done");
  made["Weather Desk"].keeps.set("activity:verifier-1", "idle");
  await until("both rest", async () => (await who("engineer-3").locator("small").textContent()) === "resting" && (await who("verifier-1").locator("small").textContent()) === "resting");
  await until("they walked there", async () => { const now = await place("engineer-3"); await pause(120); return (await page.evaluate(() => (window as any).passing.size)) > 2 && now === (await place("engineer-3")); });
  const now = await all();
  assert.deepEqual(now.map((one, i) => one === were[i]), [true, true, true, false, false, true]);
  await see("3 at work. 2 of 6 briefs are done.");
});

test("what's being read stays where it is while the team goes on", async (t) => {
  const { row, view, made } = await start(t, { names: ["Recipe Box"], solo: false, size: "small", extra: (stand) => ({ Long: stand.make("long", { goal: "Read.", plan: { briefs: Array.from({ length: 40 }, (_, i) => ({ key: `b${i}`, role: "engineer", title: `Part ${i}`, done: "It works.", files: [] })) } }) }) });
  await row("Long").click();
  await view.locator(".plan li").nth(39).waitFor();
  await view.evaluate((el) => { el.scrollTop = 900; });
  const top = () => view.locator(".plan li").nth(20).evaluate((el) => Math.round(el.getBoundingClientRect().top)), was = await top();
  made.Long.agent({ name: "engineer-1", busy: true });
  made.Long.ask("Something else?");
  await until("the page knows", async () => (await view.locator(".ask").count()) === 2);
  assert.ok(Math.abs((await top()) - was) <= 1);
  await view.evaluate((el) => { el.scrollTop = 0; });
});

for (const size of ["wide", "phone"] as const) test(`a team that dies while it's open says so and keeps what was there (${size})`, async (t) => {
  const { page, row, view, made, store, ids } = await start(t, { size, names: ["Weather Desk", "Recipe Box"], solo: false });
  if (size === "phone") await page.locator(".need [data-project]").first().waitFor();
  await row("Weather Desk").click();
  await view.getByText("5 at work.").waitFor();
  made["Weather Desk"].crash();
  await view.getByText("The team stopped without being told to.").waitFor();
  await view.getByText("Show the next ten days on one page.").waitFor();
  made["Weather Desk"].up();
  await view.getByText("5 at work.").waitFor();
  made["Weather Desk"].spoil();
  await view.getByText("What this team keeps can’t be read right now.").waitFor();
  await view.getByText("Show the next ten days on one page.").waitFor();
  store.removeTeam("Weather Desk");
  await until("another project is open", () => page.evaluate((id) => !document.querySelector(`[data-project="${id}"]`), ids["Weather Desk"]));
});

test("an open brief of a team whose work was thrown away leads back to the chat", async (t) => {
  const { page, row, view, made } = await start(t, { names: ["Weather Desk"], solo: false });
  await row("Weather Desk").click();
  await page.locator("#side").getByText("Work without a connection").click();
  await view.getByRole("heading", { name: "Work without a connection" }).waitFor();
  made["Weather Desk"].move(5, "canceled");
  await view.getByText("5 at work. 1 of 5 briefs is done.").waitFor();
});

const BAD = `<img src=x onerror="document.title='broken'"><script>document.title='broken'</script>`;
test("text from agents is only text, wherever it shows", async (t) => {
  const { page, ids, view, who } = await start(t, { names: [], solo: false, extra: (stand) => ({ [`Bad ${BAD}`.slice(0, 40)]: stand.make("bad", {
    goal: `Goal ${BAD}`, briefs: [{ title: `Brief ${BAD}`, who: "engineer-1", state: "blocked", done: `Done ${BAD}`, body: `Body ${BAD} [x](javascript:alert(1)) ![p](https://example.com/p.png)`, note: `Note ${BAD}` }],
    agents: [{ name: "coordinator" }, { name: "engineer-1", steps: [`Step ${BAD}`], note: `Checker ${BAD}` }], question: `Ask ${BAD}`,
    plan: { roles: [{ name: "odd", text: `Role ${BAD}` }], briefs: [{ key: "a", role: "odd", title: `Plan ${BAD}`, done: `So ${BAD}`, body: `More ${BAD}`, files: [`a/${BAD}`] }] } }) }) });
  const [id] = Object.values(ids);
  await page.locator(`#groups [data-project="${id}"]`).click();
  await view.locator(".plan").waitFor();
  for (const fold of await view.locator(".fold").all()) await fold.click();
  await page.locator("#side [data-brief]").click();
  await view.getByRole("heading", { name: /Brief <img/ }).waitFor();
  await button(page, "Go to the room").click();
  await who("engineer-1").click();
  await view.getByText("Checker <img").waitFor();
  assert.equal(await page.locator("#app img, #app script, #app a[href^=javascript]").count(), 0);
  assert.notEqual(await page.title(), "broken");
});

const LONG = "A name that goes on for forty letters abc", WORD = "Donaudampfschifffahrtsgesellschaftskapit";
const crowd = (n: number) => ({
  goal: `${WORD}${WORD}${WORD} is a very long word. `.repeat(6),
  agents: [{ name: "coordinator", busy: true }, ...Array.from({ length: n }, (_, i) => ({ name: `${i % 3 ? "engineer" : "a-kind-of-agent-with-a-long-name"}-${i + 1}`, busy: i % 2 === 0, steps: [`${WORD}${WORD}${WORD}`] })), { name: "verifier-1", busy: true }, { name: "verifier-2", busy: true }, { name: "verifier-3", busy: true }],
  briefs: Array.from({ length: n }, (_, i) => ({ title: `${WORD} ${WORD} ${i + 1}`, who: `engineer-${i + 1}`, state: (["working", "review", "blocked", "done"] as const)[i % 4], done: WORD.repeat(4), note: WORD.repeat(4) })),
  topics: Array.from({ length: 30 }, (_, i) => `Thread ${i}`),
  plan: { roles: [{ name: "a-kind-of-agent-with-a-long-name", text: `${WORD.repeat(5)}\n\n`.repeat(20) }], briefs: Array.from({ length: 60 }, (_, i) => ({ key: `b${i}`, role: "a-kind-of-agent-with-a-long-name", title: `${WORD}${WORD} ${i}`, done: `${WORD.repeat(3)}.`, body: `${"A line of the brief. ".repeat(40)}\n\n\`\`\`\n${WORD.repeat(8)}\n\`\`\``, files: Array.from({ length: 20 }, (_, n) => `a/very/long/path/${WORD}/${n}/**`), needs: i ? ["b0"] : [] })) },
});
for (const size of ["wide", "small", "phone", "slim", "sideways"] as Size[]) test(`long names, a huge plan, a crowd and many teams fit (${size})`, async (t) => {
  const { page, ids, view, who } = await start(t, { size, still: true, names: [], extra: (stand) => ({ [LONG.slice(0, 40)]: stand.make("crowd", crowd(30)), [WORD.slice(0, 40)]: stand.make("two", MADE["Weather Desk"]), ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`Team ${i + 1}`, stand.make(`team ${i + 1}`, { goal: "Small.", agents: [{ name: "coordinator" }] })])) }) });
  const phone = isPhone(size), id = ids[LONG.slice(0, 40)], fits = async (where: string) => assert.deepEqual(await sideways(page), [], where);
  await fits("the list");
  if (phone) await page.locator(`.need [data-project="${id}"]`).first().click();
  else await page.locator(`#groups [data-project="${id}"]`).click();
  await view.locator(".plan li").nth(59).waitFor();
  await view.locator(".plan .fold").first().click();
  await fits("the plan");
  await picture(page, `huge-plan-${size}`);
  if (phone) await page.getByRole("tab", { name: "Briefs" }).click();
  else if (size === "small") await page.locator("#toggle").click();
  await fits("the briefs");
  await page.locator("#side [data-brief]").first().click();
  await fits("a brief");
  if (phone) { await back(page); await page.getByRole("tab", { name: "Room" }).click(); }
  else await button(page, "Go to the room").click();
  await scrollTo(who("engineer-30"));
  await picture(page, `crowd-${size}`);
  await fits("the room");
  // Whoever works isn't in the lounge, and whoever is in the room can be read and tapped: no name lies on another one.
  const over = await page.evaluate(() => {
    const all = [...document.querySelectorAll(".who")].map((el) => ({ id: (el as HTMLElement).dataset.agent, box: el.querySelector("b")!.getBoundingClientRect() }));
    return all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1).map((b) => `${a.id} on ${b.id}`));
  });
  assert.deepEqual(over, []);
  if (phone) { await back(page); await page.locator("#dock").getByRole("tab", { name: "Office" }).click(); }
  else await page.locator("[data-leave]").click();
  await scrollTo(page.locator(".rooms .room").nth(17));
  await fits("the office");
  await picture(page, `many-${size}`);
});

test("a window that gets as narrow as a phone keeps the team open, and so does the other way", async (t) => {
  const { page, row, view, who } = await start(t, { still: true }), narrow = () => page.setViewportSize({ width: 390, height: 844 }), wide = () => page.setViewportSize({ width: 1440, height: 900 });
  await row("Weather Desk").click();
  await button(page, "Go to the room").click();
  await who("engineer-1").click();
  await narrow();
  await view.getByRole("heading", { name: "Engineer 1" }).waitFor();
  await back(page);
  await page.getByRole("tab", { name: "Room" }).click();
  await wide();
  await page.locator(".inside", { hasText: "Weather Desk" }).waitFor();
  await page.locator("[data-leave]").click();
  await narrow();
  await page.locator("#title", { hasText: "Office" }).waitFor();
  await page.locator("#dock").getByRole("tab", { name: "Projects" }).click();
  await wide();
  await page.locator("#groups .project").first().waitFor();
});

test("only teams on the list, and no coordinator: the page works, and New project is there", async (t) => {
  const { page, view, see } = await start(t, { names: ["Choir Site"], solo: false });
  await view.getByText("The goal is met").waitFor();
  await see("New project");
  await page.locator("#listdots").click();
  await page.getByRole("menuitem", { name: "Instructions" }).click();
  await page.locator("#view .page, #view article, #view button").first().waitFor();
  await page.keyboard.press("Escape");
  await view.getByText("The goal is met").waitFor();
});

test("the app is told which team is on the screen, so that nothing about it alerts meanwhile, and none in the office", async (t) => {
  const told: { view: string; project: string | null }[] = [];
  const { page, row, ids } = await start(t, { before: async (page) => { page.on("request", (request) => { if (request.url().endsWith("/api/here")) told.push(request.postDataJSON()); }); } });
  await row("Weather Desk").click();
  await until("it's told about the team", () => told.some(({ view, project }) => view === "chat" && project === ids["Weather Desk"]));
  await page.getByRole("tab", { name: "Office" }).click();
  await until("and about the office", () => told.at(-1)!.view === "office");
  assert.ok(told.filter(({ view }) => view === "office").every(({ project }) => project === null));
});

test("someone signed out sees no team", async (t) => {
  const { context, base } = await start(t, { names: ["Choir Site"], solo: false });
  const other = await (await context.browser()!.newContext()).newPage();
  await other.goto(base);
  await other.getByText("This page isn’t signed in.").first().waitFor();
  assert.equal((await other.locator("body").innerText()).includes("Choir"), false);
  await other.context().close();
});

for (const size of ["wide", "phone"] as const) test(`a coordinator's project whose data makes no sense says so, and everything else goes on (${size})`, async (t) => {
  const { page, store, made, dir } = await start(t, { size, names: ["Choir Site"] }), { id } = store.projects().find((one) => store.board.tasks(one.id).length > 0)!, steps = store.board.tasks(id)[0].steps;
  const db = new DatabaseSync(join(dir, "data", "coordinator.db")), set = (text: string) => { db.prepare("UPDATE tasks SET steps = ? WHERE projectId = ?").run(text, id); store.board.emit("change"); }, mine = page.locator(`#groups [data-project="${id}"]`).first();
  t.after(() => db.close());
  set("{rubbish");
  await mine.getByText("Can’t be read").waitFor();
  await mine.click();
  await page.getByText("This project can’t be read right now. Trying again.").waitFor();
  assert.equal(await page.locator("#box").isVisible(), false);
  for (const what of ["#side", "#toggle"]) assert.equal(await page.locator(what).isVisible(), false, "it doesn't say that there are no tasks");
  await picture(page, `project-unread-${size}`);
  if (size === "phone") {
    // The same while its tasks are open.
    set(JSON.stringify(steps));
    await page.locator("#tabs").getByRole("tab", { name: "Tasks" }).click();
    await page.locator("#lists li").first().waitFor();
    set("{rubbish");
    await page.getByText("This project can’t be read right now. Trying again.").waitFor();
    assert.equal(await page.locator("#tabs").isVisible(), false);
    await back(page);
  }
  if (size === "wide") await page.mouse.move(900, 500); // the list stays still while it's pointed at
  made["Choir Site"].ask("Which day? I’d take Friday.");
  await page.locator("#groups", { hasText: "Which day?" }).first().waitFor();
  assert.deepEqual(await sideways(page), []);
  if (size === "wide") {
    await page.getByRole("tab", { name: "Office" }).click();
    await page.locator(`.seat[data-project="${id}"]`, { hasText: "Can’t be read" }).waitFor();
    await page.getByRole("tab", { name: "Projects" }).click();
  }
  set(JSON.stringify(steps));
  await until("it's back", async () => !(await page.locator("#groups").textContent())!.includes("Can’t be read"));
  await mine.click();
  await page.locator("#box").waitFor();
});

test("a plan that can't be shown says so, can't be approved, and takes what to change", async (t) => {
  const { page, made, row, view } = await start(t, { names: ["Choir Site"] }), team = made["Choir Site"];
  team.keeps.set("plan", JSON.stringify({ briefs: [{ key: "a", role: "engineer", title: "One", done: "it works", body: ["First this", "then that"] }] }));
  team.ask('here is the plan. Reply "approve", or say what to change.', "plan");
  await row("Choir Site").click();
  await view.getByText("This plan can’t be shown, so it can’t start.").waitFor();
  assert.deepEqual(await view.locator(".ask .answers .btn").allTextContents(), ["Ask for changes"]);
  await picture(page, "team-plan-unread");
});
});
