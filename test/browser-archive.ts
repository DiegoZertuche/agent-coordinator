// Archiving a project on the page and bringing it back: with a coordinator and with a team, at both sizes, with the keyboard, and in another window.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { isPhone, sideways, type Size } from "./look.ts";
import { start as begin } from "./page-teams.ts";
import { button, either, open, picture, scrollTo, until } from "./page.ts";
import { Thread } from "./threads.ts";

const SIZES = ["wide", "phone"] as const;
/** What the page does 4 seconds after its tap was taken, whatever it has heard until then, waits in `late` for a word of the test. On a slow computer the news can come later than that. */
const patient = (page: Page) => page.context().addInitScript(() => {
  const later = window.setTimeout, late: (() => void)[] = (window as any).late = [];
  window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => (ms === 4000 ? late.push(run) : later(run, ms, ...rest))) as typeof setTimeout;
});
/** Three coordinators and two teams, one of them at work. */
async function start(t: TestContext, options: Parameters<typeof begin>[1] = {}) {
  const app = await begin(t, { names: ["Weather Desk", "Bike Shop"], before: patient, ...options }), { page, store } = app;
  const row = (id: string) => page.locator(`#groups [data-project="${app.ids[id] ?? id}"]`).first();
  return { ...app, ...handles(page, options.size), row, away: () => [...store.archived()] };
}
function handles(page: Page, size: Size = "wide") {
  const dots = page.locator(isPhone(size) ? "#headdots" : "#listdots"), item = page.locator("#menu [data-do=archive]"), group = page.locator("#groups .archived"), note = page.locator("#note");
  return { dots, item, group, note, fold: button(group, "Archived"), undo: button(note, "Undo"), them: group.locator("li"), says: (text: string) => note.getByText(text, { exact: true }).waitFor(),
    /** Opens the menu and says what it offers there. */
    offers: async () => { await dots.click(); await page.locator("#menu").waitFor(); return (await item.isVisible()) ? (await item.innerText()).split("\n").map((line) => line.trim()).filter(Boolean) : []; } };
}

describe("archiving a project", { concurrency: 4 }, () => {
for (const size of SIZES) test(`a project with a coordinator is archived with one tap, and Undo takes it back (${size})`, async (t) => {
  const { page, row, offers, item, group, fold, undo, says, away, them, order } = await start(t, { size }), phone = isPhone(size), was = await order();
  assert.equal(await group.count(), 0, "the group is there only when something is in it");
  await row("lantern").click();
  assert.deepEqual((await offers())[0], phone ? "Archive" : "Archive Lantern");
  await picture(page, `archive-menu-${size}`);
  await item.click();
  await says("Lantern is archived.");
  await group.waitFor();
  assert.deepEqual([away(), await row("lantern").count(), await fold.getAttribute("aria-expanded"), await them.count()], [["lantern"], 0, "false", 0]);
  if (phone) assert.equal(await page.locator("#app").getAttribute("data-view"), "home");
  else assert.notEqual(await page.locator("#where").textContent(), "Lantern");
  assert.equal(await page.locator("#groups > *, #groups .rest > *").last().evaluate((el) => el.classList.contains("archived")), true, "it's at the end of the list");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `archive-done-${size}`);
  const back = page.waitForRequest(/\/back$/);
  await undo.click();
  assert.equal((await back).postDataJSON().undone, true, "so that its alerts go on as before");
  await row("lantern").waitFor();
  await group.waitFor({ state: "detached" });
  await until("it has its old place", async () => JSON.stringify(await order()) === JSON.stringify(was));
  assert.deepEqual(away(), []);
  if (!phone) await until("it's open again", async () => (await page.locator("#where").textContent()) === "Lantern");
});

for (const size of SIZES) test(`the group shows who is archived and how they are, and one tap brings each back (${size})`, async (t) => {
  const { page, store, row, group, fold, them, says, ids, stand, app } = await start(t, { size });
  for (const id of ["juniper", ids["Bike Shop"]]) store.archive(id);
  app.web.onDevices();
  await fold.click();
  assert.equal(await fold.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await them.locator(".name").allTextContents(), ["Juniper", "Bike Shop"]);
  assert.deepEqual(await them.locator(".st").allTextContents(), ["Waits for you", "Stopped"]);
  assert.equal(await group.locator(".mark, .says, .dot, .project").count(), 0, "nothing stands out, and nobody can be opened there");
  assert.deepEqual(await sideways(page), []);
  await scrollTo(group);
  await picture(page, `archived-${size}`);
  await button(group, "Bring back Juniper").click();
  await says("Juniper is back on the list.");
  await page.locator('#groups [data-project="juniper"]').first().waitFor();
  assert.deepEqual(await them.locator(".name").allTextContents(), ["Bike Shop"], "the group stays open for the next one");
  await button(group, "Bring back Bike Shop").click();
  await says("Bike Shop is back on the list.");
  await row("Bike Shop").waitFor();
  assert.equal(await group.count(), 0);
  assert.deepEqual([stand.acts.filter((act) => act.do === "start").length, await row("Bike Shop").locator(".st").textContent()], [0, "Stopped"], "it's back as it was, and doesn't start");
});

for (const size of SIZES) test(`a team that runs is stopped first, as the menu says, and Undo starts it again (${size})`, async (t) => {
  const { page, row, offers, item, group, undo, says, away, stand, ids, them, fold } = await start(t, { size }), downs = () => stand.calls.filter(({ cmd }) => cmd === "down").length;
  await until("it runs", async () => /at work|Resting|Working/.test((await row("Weather Desk").textContent())!));
  await row("Weather Desk").click();
  assert.deepEqual(await offers(), [isPhone(size) ? "Archive" : "Archive Weather Desk", "Stops the team. Whoever is working finishes"]);
  await picture(page, `archive-team-menu-${size}`);
  await item.click();
  await says("Weather Desk is archived.");
  assert.deepEqual([downs(), away(), await row("Weather Desk").count()], [1, [ids["Weather Desk"]], 0]);
  await fold.click();
  assert.equal(await them.locator(".st").textContent(), "Stopped");
  await undo.click();
  await row("Weather Desk").waitFor();
  await until("it runs again", () => stand.acts.some((act) => act.do === "start"));
  await until("and says so", async () => /at work|Resting|Working/.test((await row("Weather Desk").textContent())!));
  assert.deepEqual([away(), await group.count()], [[], 0]);
});

test("while it stops the page says so, the team is still on the list, and one that doesn't stop isn't archived", async (t) => {
  const { page, made, row, offers, item, group, note, says, away, stand } = await start(t);
  stand.silent = true;
  await row("Weather Desk").click();
  await offers();
  await item.click();
  await says("Weather Desk is archived as soon as it has stopped.");
  await page.locator("#down", { hasText: "Stopping…" }).waitFor();
  assert.deepEqual([away(), await group.count(), await row("Weather Desk").locator(".st").textContent()], [[], 0, "Stopping"]);
  stand.onCall = (_team, cmd) => { if (cmd === "down") made["Weather Desk"].up(); };
  stand.silent = false;
  await note.getByText("The team still runs, so it isn’t archived. Try again in a moment.").waitFor();
  assert.deepEqual([away(), await group.count(), await row("Weather Desk").count()], [[], 0, 1]);
});

for (const size of SIZES) test(`another window's tap comes in between: the one that asked for it says that it isn't archived (${size})`, async (t) => {
  const { page, app, made, ids, row, offers, item, group, note, says, away, stand } = await start(t, { size }), id = ids["Weather Desk"], self = made["Weather Desk"].self;
  const archive = async () => {
    stand.silent = true;
    await row("Weather Desk").click();
    await offers();
    await item.click();
    await says("Weather Desk is archived as soon as it has stopped.");
    await page.locator("[data-project], #where, #chat", { hasText: "Stopping" }).first().waitFor({ state: "attached" });
  };
  await archive();
  app.teamCare.turn(id, "down", self);
  stand.silent = false;
  await says("Weather Desk has stopped, but it isn’t archived.");
  assert.deepEqual([away(), await group.count(), await button(note, "Undo").count()], [[], 0, 0]);
  app.teamCare.turn(id, "up", self);
  await until("it runs again", () => made["Weather Desk"].runs && app.teamCare.of(id).doing === null);
  if (isPhone(size)) await page.locator("#back").click();
  await until("the page knows", async () => /at work|Resting|Working/.test((await row("Weather Desk").textContent())!));
  await archive();
  app.teamCare.turn(id, "up", self);
  stand.silent = false;
  await says("Weather Desk is running, so it isn’t archived.");
  assert.deepEqual(away(), []);
});

test("the app itself ends while the team stops, and then the team doesn't answer: the page doesn't say that it runs", async (t) => {
  const { app, ids, row, offers, item, says, away, stand, page, hears } = await start(t), id = ids["Weather Desk"], { of } = app.teams;
  stand.silent = true;
  await row("Weather Desk").click();
  await offers();
  await item.click();
  await says("Weather Desk is archived as soon as it has stopped.");
  await page.locator("#down", { hasText: "Stopping…" }).waitFor();
  app.teamCare.of = () => ({ doing: null, problem: null });
  app.teams.of = (one) => ({ ...of.call(app.teams, one), ...(one === id && { run: "quiet" as const }) });
  await hears();
  await says("The team doesn’t answer, so it may still be running. Try again in a moment. It isn’t archived.");
  assert.deepEqual(away(), []);
});

test("the app itself ends while the team stops: once it's back and has looked, the page says that it isn't archived", async (t) => {
  const { page, app, store, made, ids, row, offers, item, note, says, away, stand, hears } = await start(t), id = ids["Weather Desk"], { of } = app.teams;
  stand.silent = true;
  await row("Weather Desk").click();
  await offers();
  await item.click();
  await says("Weather Desk is archived as soon as it has stopped.");
  await page.locator("#down", { hasText: "Stopping…" }).waitFor();
  // One that has ended archives nothing any more. Here it goes on, and does as soon as it sees the team stop. Only that one time doesn't count.
  const { archive } = store;
  let ended = false;
  store.archive = (one) => { if (ended) archive.call(store, one); ended = true; };
  // What the next app knows: nothing of the tap, and nothing of any team until it has read it.
  app.teamCare.of = () => ({ doing: null, problem: null });
  app.teams.of = (one) => ({ ...of.call(app.teams, one), run: null, problem: null, team: null });
  await hears();
  assert.equal(await note.innerText(), "Weather Desk is archived as soon as it has stopped.", "it doesn't know yet");
  made["Weather Desk"].stop();
  await until("the app has read that it stopped, and the one that ended would archive it", () => of.call(app.teams, id).run === "stopped" && ended);
  app.teams.of = of;
  await hears();
  await says("Weather Desk has stopped, but it isn’t archived.");
  assert.deepEqual(away(), []);
});

for (const [want, words] of [["up", "is running, so it isn’t archived."], ["down", "has stopped, but it isn’t archived."]] as const) test(`another tap comes so soon that the page never hears of the stop: it says so all the same (${want})`, async (t) => {
  const { app, page, made, ids, row, offers, item, says, away, hears } = await start(t), id = ids["Weather Desk"], self = made["Weather Desk"].self, { teamCare, web } = app, putAway = teamCare.putAway.bind(teamCare), of = teamCare.of.bind(teamCare);
  let came = false;
  teamCare.putAway = async (...args) => { await putAway(...args); teamCare.turn(id, want, self); came = true; };
  // Of a stop that's this quick the page only gets the end.
  if (want === "down") teamCare.of = (one) => ({ ...of(one), doing: null });
  await row("Weather Desk").click();
  await offers();
  await item.click();
  await until("the page's own tap was taken", () => page.evaluate(() => (window as any).late.length === 1));
  await until("the other one is through", () => came && of(id).doing === null);
  web.onDevices();
  await hears();
  await page.evaluate(() => (window as any).late[0]());
  await says(`Weather Desk ${words}`);
  assert.deepEqual(away(), []);
});

test("another tap while a slow team is still asked whether it runs: the page says so too", async (t) => {
  const { app, made, ids, row, offers, item, says, away } = await start(t), id = ids["Weather Desk"], ask = app.teams.isOff.bind(app.teams);
  app.teams.isOff = async (one) => { const off = await ask(one); app.teamCare.turn(id, "up", made["Weather Desk"].self); return off; };
  await row("Weather Desk").click();
  await offers();
  await item.click();
  await says("Another tap came in between, so it isn’t archived.");
  assert.deepEqual(away(), []);
});

test("a stopped team, and one whose work isn't running, say nothing more before the tap, and work that runs is named", async (t) => {
  const { page, row, offers, item } = await start(t);
  await row("Bike Shop").click();
  assert.deepEqual(await offers(), ["Archive Bike Shop"]);
  await page.keyboard.press("Escape");
  await row("postcard").click();
  await offers();
  await until("T3 has said that it works", async () => (await item.innerText()).includes("Work"));
  assert.deepEqual((await item.innerText()).split("\n").map((line) => line.trim()).filter(Boolean), ["Archive Postcard", "Work that’s running goes on in T3"]);
});

test("one that can't be read may be running, so the menu and the page say what happens then", async (t) => {
  const { made, row, offers, item, says, away, stand } = await start(t);
  stand.silent = true;
  made["Weather Desk"].spoil();
  await row("Weather Desk").locator(".st", { hasText: "Can’t be read" }).waitFor();
  await row("Weather Desk").click();
  assert.deepEqual(await offers(), ["Archive Weather Desk", "If the team is running, it’s stopped first"]);
  await item.click();
  await says("Weather Desk is archived as soon as it has stopped.");
  assert.deepEqual(away(), []);
});

test("the menu offers it only for the project that's open", async (t) => {
  const { page, row, offers } = await start(t), phone = await start(t, { size: "phone" });
  await row("lantern").click();
  await page.getByRole("tab", { name: "Office" }).click();
  assert.deepEqual(await offers(), [], "the office shows them all");
  await page.keyboard.press("Escape");
  await page.locator("#maintabs [data-main=projects]").click();
  await offers();
  await page.locator("#menu [data-go=devices]").click();
  assert.deepEqual(await offers(), []);
  await phone.page.locator("#listdots").click();
  assert.equal(await phone.item.isVisible(), false);
});

for (const size of SIZES) test(`all of it works with the keyboard, and the focus is never lost (${size})`, async (t) => {
  const { page, row, dots, item, fold, undo, says, group } = await start(t, { size }), at = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.k ?? document.activeElement!.id);
  const archive = async () => { await dots.focus(); await page.keyboard.press("Enter"); await item.focus(); await page.keyboard.press("Enter"); await says("Lantern is archived."); await group.waitFor(); };
  await row("lantern").focus();
  await page.keyboard.press("Enter");
  await archive();
  assert.notEqual(await at(), "", "somewhere on the page");
  await undo.focus();
  await page.keyboard.press("Enter");
  await until("the focus is on its row", async () => (await at()) === "p-lantern");
  if (isPhone(size)) await page.keyboard.press("Enter");
  await archive();
  await fold.focus();
  await page.keyboard.press("Enter");
  assert.equal(await at(), "archived-fold");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("aria-label")), "Bring back Lantern");
  await page.keyboard.press("Enter");
  await until("the focus is on its row again", async () => (await at()) === "p-lantern");
});

for (const size of SIZES) test(`a window that had it open goes elsewhere and says why, keeps what was typed, and follows when it's back (${size})`, async (t) => {
  const { page, store, app, row, says, box, group } = await start(t, { size });
  await row("postcard").click();
  await row("lantern").or(page.locator("#back")).filter({ visible: true }).first().click();
  if (isPhone(size)) await row("lantern").click();
  await box.fill("Half a thought");
  store.archive("lantern");
  app.web.onDevices();
  await says("Lantern is archived.");
  assert.equal(await button(page.locator("#note"), "Undo").count(), 0, "only the window that did it has Undo");
  if (isPhone(size)) {
    await page.locator("#groups").waitFor();
    assert.equal(await page.locator("#app").getAttribute("data-view"), "home");
    await page.goBack();
    await until("the way back doesn't lead into it", async () => (await page.locator("#app").getAttribute("data-view")) === "home");
  } else assert.equal(await page.locator("#where").textContent(), "Juniper");
  await page.reload();
  await group.waitFor();
  assert.equal(await page.locator("#note").isVisible(), false, "it's said once");
  store.bringBack("lantern");
  app.web.onDevices();
  await row("lantern").click();
  assert.equal(await box.inputValue(), "Half a thought");
});

for (const size of SIZES) test(`an alert that's tapped after its project was archived opens the list and says so (${size})`, async (t) => {
  const { page, store, app, ids, row, says, group, fold, box } = await start(t, { size }), phone = isPhone(size);
  const tap = (to: string) => page.evaluate((lead) => { navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead } })); }, `#open=${to}`);
  store.archive("lantern");
  store.archive(ids["Bike Shop"]);
  app.web.onDevices();
  await group.waitFor();
  await row("postcard").click();
  await box.fill("Half a thought");
  await tap("lantern.q1");
  await says("Lantern is archived.");
  assert.equal(await page.locator("#app").getAttribute("data-view"), phone ? "home" : "chat");
  if (!phone) assert.deepEqual([await page.locator("#where").textContent(), await box.inputValue()], ["Postcard", "Half a thought"], "what's open stays");
  assert.deepEqual([await fold.getAttribute("aria-expanded"), await sideways(page)], ["false", []]);
  await page.getByRole("tab", { name: "Office" }).click();
  await tap(`${ids["Bike Shop"]}.`);
  await says("Bike Shop is archived.");
  await row("postcard").waitFor();
  // The access to T3 is the same for all teams, so its alert has somewhere to go as long as there is one.
  await tap(`${ids["Bike Shop"]}.t3`);
  await page.getByRole("heading", { name: "T3", exact: true }).waitFor();
  assert.deepEqual([...store.archived()].length, 2);
});

test("Undo goes when another window brought it back, and a tap on a page that hasn't heard yet does nothing wrong", async (t) => {
  const { context, base, row, offers, item, says, note, away } = await start(t), other = await context.newPage(), there = handles(other);
  await other.goto(base);
  await other.locator('[data-project="lantern"]').click();
  await row("lantern").click();
  await offers();
  await there.offers();
  // The other window's tap is made before it can have heard, and reaches the server after this one's.
  let tapped = false, go = () => {};
  const first = new Promise<void>((resolve) => { go = resolve; });
  await other.route("**/archive", async (route) => { tapped = true; await first; await route.continue(); });
  await there.item.click();
  await until("the other window's tap is on its way", () => tapped);
  await item.click();
  await says("Lantern is archived.");
  const answer = other.waitForResponse("**/archive");
  go();
  assert.equal((await answer).status(), 204, "it is archived, as they wanted");
  assert.deepEqual(away(), ["lantern"]);
  await there.fold.click();
  await button(there.group, "Bring back Lantern").click();
  await row("lantern").waitFor();
  await note.waitFor({ state: "hidden" });
});

for (const size of SIZES) for (const [what, id, goes] of [
  ["a project that's archived elsewhere", "lantern", ({ store }) => store.archive("lantern")],
  ["a team that's taken off the list", "Weather Desk", ({ store }) => store.removeTeam("Weather Desk")],
] as [string, string, (app: Awaited<ReturnType<typeof start>>) => unknown][]) test(`an open menu goes with its project, so a tap in it is never for another one: ${what} (${size})`, async (t) => {
  const app = await start(t, { size }), { page, row, offers, item, away, hears, dots } = app, menu = page.locator("#menu");
  await row(id).click();
  assert.match((await offers()).join(), isPhone(size) ? /^Archive|,Archive/ : new RegExp(`Archive ${id}`, "i"));
  const place = (await item.boundingBox())!;
  goes(app);
  app.app.web.onDevices();
  const was = away();
  await hears();
  assert.equal(await menu.isVisible(), false);
  if (!isPhone(size)) assert.equal(await page.evaluate(() => document.activeElement?.id), "view", "the keyboard goes on from there");
  await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
  await hears();
  assert.deepEqual(away(), was, "nobody else is archived");
  // The next one opens as always, for whoever is open then.
  if (await either(row("juniper"), page.locator("#back"))) await row("juniper").click(); // a phone is back at the list after the first
  await dots.click();
  assert.equal(await menu.isVisible(), true);
});

for (const size of SIZES) test(`with everything archived the list still makes sense, and faces stay the same (${size})`, async (t) => {
  const app = await open(t, { one: new Thread().ask("Hi").says("Hello.").end(), two: new Thread().ask("Hi").says("Hello.").end() }, { size }), { page, store } = app, { fold, group, them } = handles(page, size), seat = (id: string) => page.locator(`#groups [data-project="${id}"] canvas`).getAttribute("data-seat");
  assert.equal(await seat("two"), "1");
  store.archive("one");
  app.app.web.onDevices();
  await group.waitFor();
  assert.equal(await seat("two"), "1");
  store.archive("two");
  app.app.web.onDevices();
  await page.locator("#groups .project").first().waitFor({ state: "detached" });
  await fold.click();
  assert.equal(await them.count(), 2);
  assert.equal(await page.locator("#title").textContent(), "");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `archived-all-${size}`);
  await button(group, "Bring back two").click();
  await page.locator('#groups [data-project="two"]').waitFor();
  assert.equal(await seat("two"), "1");
});

test("an archived project isn't in the office", async (t) => {
  const { page, store, app, ids } = await start(t);
  await page.getByRole("tab", { name: "Office" }).click();
  await page.locator(`[data-room-of="${ids["Weather Desk"]}"]`).waitFor();
  store.archive(ids["Weather Desk"]);
  store.archive("lantern");
  app.web.onDevices();
  await page.locator(`[data-room-of="${ids["Weather Desk"]}"]`).waitFor({ state: "detached" });
  assert.equal((await page.locator("#office").textContent())!.includes("Lantern"), false);
});

for (const size of SIZES) test(`a question that left the chat, with its red dot and that of the menu, goes with its project and is where it was after Undo and Bring back (${size})`, async (t) => {
  const { page, store, row, offers, item, group, fold, undo, says } = await start(t, { size }), phone = isPhone(size), { board } = store;
  const asks = page.locator("#view .ask .q"), told = page.locator(`${phone ? "#headdots" : "#listdots"}.told`), red = () => page.locator(phone ? "#tabs [role=tab]:has(.dot)" : "#toggle:has(.dot:not([hidden]))").allInnerTexts();
  const OLD = "When should reminders go out?", NEW = "Which phone first?";
  board.ask("juniper", 2, { text: NEW, why: "Both work.", answers: ["New", "Old"] });
  await row("juniper").click();
  if (!phone && await page.locator("#shut").isVisible()) await page.locator("#shut").click();
  const shows = (question: string, name: string) => until(`${name}: “${question}” is in the chat, and the other one only under its task`, async () => (await asks.allTextContents()).join() === question && (await red()).join() === "Tasks");
  await shows(NEW, "asked");
  assert.equal(await told.count(), 0);
  store.pages.run("INSERT INTO outside (projectId, page, name, body, seenAt, state) VALUES ('juniper', 'project', NULL, 'x', ?, 'open')", Date.now());
  board.emit("change");
  await told.waitFor();
  assert.deepEqual(await sideways(page), []);
  await picture(page, `archive-dots-${size}`);

  const gone = async () => {
    await offers();
    await picture(page, `archive-dots-menu-${size}`);
    await item.click();
    await says("Juniper is archived.");
    await group.waitFor();
    await until("no mark is left of it", async () => (await page.locator("#listdots.told").count()) === 0 && (await page.locator("#groups").innerText()).includes(OLD) === false);
    if (!phone) assert.deepEqual(await red(), []);
  };
  await gone();
  await undo.click();
  await row("juniper").waitFor();
  if (phone) await row("juniper").click();
  await shows(NEW, "undone");
  await told.waitFor();

  await gone();
  board.bringBack("juniper", 1); // its coordinator, with coord ask q1
  await fold.click();
  await button(group, "Bring back Juniper").click();
  await row("juniper").waitFor();
  await row("juniper").click();
  await shows(OLD, "brought back");
  await told.waitFor();
  await page.locator(phone ? "#tabs [data-tab=tasks]" : "#toggle").click();
  await page.locator("#lists").getByText("Checkout on phones").click();
  await until("the newer one is under its task", async () => (await asks.allTextContents()).join() === NEW);
});
});
