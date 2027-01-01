// A goal and a name of any length, in a team's room, in the office and under Briefs: nothing lies on anything else, and what's cut ends with "…". The teams are made up.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Size } from "./look.ts";
import { MADE } from "./made-teams.ts";
import { start } from "./page-teams.ts";
import { button, drawn, picture, until } from "./page.ts";
import type { Made } from "./stand-teams.ts";

const WORD = "Donaudampfschifffahrtsgesellschaftskapit";
const GOALS = {
  long: "I want the choir’s page easy to read for someone who has never sung in one. ".repeat(22).trim(),
  word: WORD.repeat(40),
  breaks: `I want the choir’s page easy to read.\n\n${Array.from({ length: 29 }, (_, i) => `- Point ${i + 1}: say it in one plain sentence.`).join("\n")}`,
};
/** One whose coordinator rests at its desk, and one that needs the user while others work, so that a second line stands above its goal. */
const TEAMS: Record<"Rests" | "Asks", Made> = { Rests: { agents: [{ name: "coordinator" }, { name: "engineer-1" }] }, Asks: MADE["Recipe Box"] };

/** Makes the text larger, as a browser does that's set to. The page hears nothing of it. */
const larger = (page: Page, percent: number) => page.evaluate((percent) => document.body.style.setProperty("-webkit-text-size-adjust", `${percent}%`, "important"), percent);
/** Which of the things in a room this part of the page lies on. What's drawn is looked up in the drawing itself, in every pixel that's wholly behind it: where there's nothing, one sees through. */
const under = (page: Page, part: string) => page.evaluate((part) => {
  const el = document.querySelector(part)!, box = el.getBoundingClientRect(), place = el.closest(".hall, .room")!, canvas = place.querySelector<HTMLCanvasElement>("canvas.floor")!, floor = canvas.getBoundingClientRect(), k = canvas.width / floor.width;
  if (box.width === 0 || box.height === 0) return [];
  const on = [...place.querySelectorAll(".who, .spot, .arrow")].filter((other) => { const r = other.getBoundingClientRect(); return r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom; }).map((other) => other.getAttribute("data-agent") ?? other.getAttribute("class"));
  const { data } = canvas.getContext("2d")!.getImageData(Math.ceil((box.left - floor.left) * k), Math.ceil((box.top - floor.top) * k), Math.floor(box.width * k) - 1, Math.floor(box.height * k) - 1);
  return data.some((value, i) => i % 4 === 3 && value > 0) ? [...on, "the drawing"] : on;
}, part);
/** How many lines of a text show, out of how many, and whether "…" stands at the end of the last one. */
const lines = (page: Page, part: string) => page.evaluate((part) => {
  const el = document.querySelector<HTMLElement>(part)!, box = el.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(el);
  const all = [...new Set([...range.getClientRects()].map(({ top }) => Math.round(top)))], show = all.filter((top) => top < box.bottom - 2).length;
  return { show: box.height === 0 ? 0 : show, all: all.length, dots: el.scrollHeight > el.clientHeight + 1 && Number(getComputedStyle(el).webkitLineClamp) === show };
}, part);
const SIGN = ".hallsign p", GOAL = "#lists .goal";

describe("a goal and a name of any length", { concurrency: 4 }, () => {
/** How many lines have room: below one line of state, and below two. */
const PLACES = [["a phone", 390, 844, 100, 3, 2], ["a small phone", 360, 740, 100, 2, 1], ["a narrow phone", 320, 640, 100, 2, 1], ["a tablet", 744, 1133, 100, 7, 6], ["a phone on its side", 844, 390, 100, 3, 2], ["larger text", 390, 844, 150, 1, 0], ["the largest text on a narrow phone", 320, 640, 200, 0, 0]] as const;
for (const [where, width, height, text, one, two] of PLACES) test(`in its room a goal stays above the desk of the coordinator (${where})`, async (t) => {
  const kinds = Object.keys(TEAMS) as (keyof typeof TEAMS)[], goals = Object.keys(GOALS) as (keyof typeof GOALS)[];
  const { page, ids } = await start(t, { size: "phone", still: true, solo: false, names: [], extra: (stand) => Object.fromEntries(kinds.flatMap((kind) => goals.map((goal) => [`${kind} ${goal}`, stand.make(`${kind} ${goal}`, { ...TEAMS[kind], goal: GOALS[goal] })]))) });
  await page.setViewportSize({ width, height });
  if (text !== 100) await larger(page, text);
  await page.locator("#dock").getByRole("tab", { name: "Office" }).click();
  for (const kind of kinds) for (const goal of goals) {
    await page.locator(`[data-room-of="${ids[`${kind} ${goal}`]}"]`).click();
    await page.locator("#view .who").first().waitFor();
    await drawn(page);
    const room = kind === "Rests" ? one : two, { show, all, dots } = await lines(page, SIGN);
    assert.equal(await page.locator(".hallsign .st").count(), kind === "Rests" ? 1 : 2);
    assert.deepEqual(await under(page, SIGN), [], `${kind} ${goal}`);
    assert.deepEqual((await under(page, ".hallsign")).filter((what) => what !== "the drawing"), [], "nobody is behind it, where a tap wouldn't reach them");
    assert.equal(show, room, `${kind} ${goal}: ${show} of ${all} lines`);
    if (show > 0) assert.ok(dots, "it ends with …");
    await picture(page, `goal-room-${width}-${text}-${kind}-${goal}`);
    await page.locator("#back").click();
    await page.locator(".rooms").waitFor();
  }
});

test("in an open room a goal keeps to its place when it changes, when a line comes above it, and when the text gets larger", async (t) => {
  const { page, made, row } = await start(t, { size: "phone", names: [], solo: false, extra: (stand) => ({ Choir: stand.make("choir", { ...TEAMS.Rests, goal: GOALS.long }) }) }), team = made.Choir, shows = (n: number, what: string) => until(what, async () => (await lines(page, SIGN)).show === n);
  await row("Choir").tap();
  await page.getByRole("tab", { name: "Room" }).tap();
  await shows(3, "three lines have room");
  team.ask("Which day? I’d take Friday.");
  team.agent({ name: "engineer-1", busy: true });
  await page.locator(".hallsign .st", { hasText: "1 at work" }).waitFor();
  await shows(2, "a second line of state takes one");
  await larger(page, 150);
  await shows(0, "larger text leaves no room");
  await larger(page, 100);
  await shows(2, "and it's back with the usual size");
  await page.setViewportSize({ width: 320, height: 640 });
  await shows(1, "a narrow window has room for one");
  team.keeps.set("goal", "Sing more.");
  await page.locator(SIGN, { hasText: "Sing more." }).waitFor();
  assert.equal((await lines(page, SIGN)).dots, false, "a short goal isn't cut");
  assert.deepEqual(await under(page, SIGN), []);
});

/** Opens what shows a team's briefs. */
async function toBriefs(page: Page, size: Size) {
  if (size === "phone") await page.getByRole("tab", { name: "Briefs" }).tap();
  else if (size === "small") await page.locator("#toggle").click();
  await page.locator(GOAL).waitFor();
}
for (const size of ["phone", "wide", "small"] as Size[]) test(`under Briefs a long goal unfolds, and stays so while the team goes on (${size})`, async (t) => {
  const { page, made, row } = await start(t, { size, still: true, names: [], solo: false, extra: (stand) => ({ Choir: stand.make("choir", { ...MADE["Weather Desk"], goal: GOALS.breaks }) }) }), team = made.Choir, fold = button(page.locator("#lists"), "All of it");
  await row("Choir").click();
  await toBriefs(page, size);
  assert.equal((await lines(page, GOAL)).show, 4);
  assert.ok((await lines(page, GOAL)).dots, "it ends with …");
  assert.equal(await fold.getAttribute("aria-expanded"), "false");
  await picture(page, `goal-briefs-${size}-folded`);
  await fold.focus();
  await page.keyboard.press("Enter");
  await page.locator("#lists .fold[aria-expanded=true]", { hasText: "All of it" }).waitFor();
  const open = await lines(page, GOAL);
  assert.ok(open.show === open.all && open.all >= 30, "every line of it shows, each in a line of its own");
  assert.equal(await fold.evaluate((el) => el === document.activeElement), true);
  await picture(page, `goal-briefs-${size}-unfolded`);
  team.move(5, "working", "engineer-2");
  await page.locator("#lists [data-k=working] [data-brief=b5]").waitFor();
  assert.equal(await fold.getAttribute("aria-expanded"), "true");
  assert.equal((await lines(page, GOAL)).show, open.all);
  // Folded from its end, the button stays under the finger.
  await fold.evaluate((el) => { const list = document.querySelector("#lists")!; list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - 20; });
  await fold.click();
  assert.equal((await lines(page, GOAL)).show, 4);
  assert.ok(await fold.evaluate((el) => { const r = el.getBoundingClientRect(), list = document.querySelector("#lists")!.getBoundingClientRect(); return r.top >= list.top && r.bottom <= list.bottom; }), "it's still on the screen");
  await fold.click();
  // The next goal is another text, so it begins folded.
  team.keeps.log("you", "goal", { text: GOALS.long });
  team.keeps.set("goal", GOALS.long);
  await page.locator(GOAL, { hasText: "never sung" }).waitFor();
  assert.equal(await fold.getAttribute("aria-expanded"), "false");
  // One that fits has nothing to unfold, also while the team goes on.
  team.keeps.set("goal", "Sing more.\nAnd louder.");
  await page.locator(GOAL, { hasText: "Sing more." }).waitFor();
  assert.deepEqual([(await lines(page, GOAL)).all, await fold.isVisible()], [2, false]);
  team.move(5, "done");
  await page.locator("#lists [data-k=working] [data-brief=b5]").waitFor({ state: "detached" });
  assert.equal(await fold.isVisible(), false);
});

test("a goal that unfolds is read on from where it was, also when its heading isn't in view", async (t) => {
  const { page, row } = await start(t, { size: "short", still: true, names: [], solo: false, extra: (stand) => ({ Choir: stand.make("choir", { ...MADE["Weather Desk"], goal: GOALS.long }) }) }), top = () => page.locator(GOAL).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await row("Choir").tap();
  await toBriefs(page, "phone");
  await page.locator("#lists").evaluate((el) => { el.scrollTop += el.querySelector("h2")!.getBoundingClientRect().bottom - el.getBoundingClientRect().top + 10; });
  const was = await top();
  await button(page.locator("#lists"), "All of it").evaluate((el) => (el as HTMLElement).click()); // a tap of Playwright's own could scroll first
  await page.locator("#lists .fold[aria-expanded=true]").first().waitFor();
  assert.equal(await top(), was);
});

test("under Briefs the fold comes and goes with the width of the window", async (t) => {
  const { page, row } = await start(t, { size: "phone", names: [], solo: false, extra: (stand) => ({ Choir: stand.make("choir", { ...TEAMS.Rests, goal: GOALS.long.slice(0, 150) }) }) }), fold = button(page.locator("#lists"), "All of it");
  await row("Choir").tap();
  await toBriefs(page, "phone");
  await page.setViewportSize({ width: 700, height: 900 });
  await fold.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 320, height: 640 });
  await fold.waitFor();
});

for (const [where, size, width, height] of [["a large window", "wide", 1440, 900], ["a laptop", "laptop", 1280, 800], ["a small one", "small", 1024, 768], ["a phone", "phone", 390, 844], ["a narrow phone", "phone", 320, 640], ["a phone on its side", "sideways", 844, 390]] as const) test(`in the office the name of a team lies on nothing in its room (${where})`, async (t) => {
  const names = ["A name that goes on for forty letters ab", WORD, "Weather Desk"], { page, ids } = await start(t, { size, still: true, solo: false, names: [], extra: (stand) => Object.fromEntries(names.map((name, i) => [name, stand.make(`team ${i}`, MADE["Weather Desk"])])) });
  await page.setViewportSize({ width, height });
  await page.getByRole("tab", { name: "Office" }).filter({ visible: true }).click();
  for (const name of names) {
    const part = `[data-room-of="${ids[name]}"] .sign .name`;
    await page.locator(part).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.evaluate(() => dispatchEvent(new Event("resize"))); // without motion, a room that comes into view is drawn with the next change
    await drawn(page);
    assert.deepEqual(await under(page, part), [], name);
    const cut = await page.locator(part).evaluate((el) => el.scrollWidth > el.clientWidth);
    if (name === "Weather Desk") assert.equal(cut, false, "a short name stays whole");
  }
  await picture(page, `office-names-${width}`);
});
});
