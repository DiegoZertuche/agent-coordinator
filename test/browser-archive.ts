// Archiving a project on the page and bringing it back: with a coordinator and with a team, at both sizes, with the keyboard, and in another window.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { isPhone, sideways, type Size } from "./look.ts";
import { start as begin } from "./page-teams.ts";
import { button, open, picture, until } from "./page.ts";
import { Thread } from "./threads.ts";

const SIZES = ["wide", "phone"] as const;
/** Three coordinators and two teams, one of them at work. */
async function start(t: TestContext, options: Parameters<typeof begin>[1] = {}) {
  const app = await begin(t, { names: ["Weather Desk", "Bike Shop"], ...options }), { page, store } = app;
  const row = (id: string) => page.locator(`#groups [data-project="${app.ids[id] ?? id}"]`).first();
  return { ...app, ...handles(page, options.size), row, away: () => [...store.archived()] };
}
function handles(page: Page, size: Size = "wide") {
  const dots = page.locator(isPhone(size) ? "#headdots" : "#listdots"), item = page.locator("#menu [data-do=archive]"), group = page.locator("#groups .archived"), note = page.locator("#note");
  return { dots, item, group, note, fold: button(group, "Archived"), undo: button(note, "Undo"), them: group.locator("li"), says: (text: string) => note.getByText(text, { exact: true }).waitFor(),
    /** Opens the menu and says what it offers there. */
    offers: async () => { await dots.click(); await page.locator("#menu").waitFor(); return (await item.isVisible()) ? (await item.innerText()).split("\n").map((line) => line.trim()).filter(Boolean) : []; } };
}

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
  await undo.click();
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
  await group.scrollIntoViewIfNeeded();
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
  await row("Weather Desk").click();
  assert.deepEqual(await offers(), [isPhone(size) ? "Archive" : "Archive Weather Desk", "The team is stopped first"]);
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

test("a stopped team, and one whose work isn't running, say nothing more before the tap, and work that runs is named", async (t) => {
  const { page, row, offers } = await start(t);
  await row("Bike Shop").click();
  assert.deepEqual(await offers(), ["Archive Bike Shop"]);
  await page.keyboard.press("Escape");
  await row("postcard").click();
  assert.deepEqual(await offers(), ["Archive Postcard", "Work that’s running goes on in T3"]);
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

test("Undo goes when another window brought it back, and a tap on a page that hasn't heard yet does nothing wrong", async (t) => {
  const { context, base, row, offers, item, says, note, away } = await start(t), other = await context.newPage(), there = handles(other);
  await other.goto(base);
  await other.locator('[data-project="lantern"]').click();
  await row("lantern").click();
  await offers();
  await there.offers();
  await Promise.all([item.click(), there.item.click()]);
  await says("Lantern is archived.");
  assert.deepEqual(away(), ["lantern"]);
  await there.fold.click();
  await button(there.group, "Bring back Lantern").click();
  await row("lantern").waitFor();
  await note.waitFor({ state: "hidden" });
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
