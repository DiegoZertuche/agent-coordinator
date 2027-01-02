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
/** Which of the things in a room this part of the page lies on. What's drawn is looked up in the drawing itself, in every pixel that's wholly behind it: where there's nothing, one sees through. `letters` leaves out what's empty above and below them in the line of a state, where a sleeper's "z" may fade away. */
const under = (page: Page, part: string, letters = false) => page.evaluate(({ part, letters }) => {
  const el = document.querySelector(part)!, whole = el.getBoundingClientRect(), range = document.createRange();
  if (letters) range.selectNodeContents(el.querySelector(".t")!.firstChild!);
  const { top, bottom } = letters ? range.getBoundingClientRect() : whole, box = new DOMRect(whole.left, top, whole.width, bottom - top), place = el.closest(".hall, .room")!, canvas = place.querySelector<HTMLCanvasElement>("canvas.floor")!, floor = canvas.getBoundingClientRect(), k = canvas.width / floor.width;
  if (box.width === 0 || box.height === 0) return [];
  const on = [...place.querySelectorAll(".who, .spot, .arrow")].filter((other) => { const r = other.getBoundingClientRect(); return r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom; }).map((other) => other.getAttribute("data-agent") ?? other.getAttribute("class"));
  const { data } = canvas.getContext("2d")!.getImageData(Math.ceil((box.left - floor.left) * k), Math.ceil((box.top - floor.top) * k), Math.floor(box.width * k) - 1, Math.floor(box.height * k) - 1);
  return data.some((value, i) => i % 4 === 3 && value > 0) ? [...on, "the drawing"] : on;
}, { part, letters });
/** How many lines of a text show, out of how many, and whether "…" stands at the end of the last one. */
const lines = (page: Page, part: string) => page.evaluate((part) => {
  const el = document.querySelector<HTMLElement>(part)!, box = el.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(el);
  const all = [...new Set([...range.getClientRects()].map(({ top }) => Math.round(top)))], show = all.filter((top) => top < box.bottom - 2).length;
  return { show: box.height === 0 ? 0 : show, all: all.length, dots: el.scrollHeight > el.clientHeight + 1 && Number(getComputedStyle(el).webkitLineClamp) === show };
}, part);
const SIGN = ".hallsign p", GOAL = "#lists .goal";

/** A tablet has two pixels for each point, and a phone three. With three, each page in a tablet's size took up to 1,300 MB for what it draws. */
const densityOf = (width: number) => (width === 744 ? 2 : undefined);

// Two at a time, not four as elsewhere: these pages draw large rooms, and Chrome lets go of an old drawing only later. In the slow run all of this has to fit beside another file.
describe("a goal and a name of any length", { concurrency: 2 }, () => {
/** How many lines have room: below one line of state, and below two. */
const PLACES = [["a phone", 390, 844, 100, 3, 2], ["a small phone", 360, 740, 100, 2, 1], ["a narrow phone", 320, 640, 100, 2, 1], ["a tablet", 744, 1133, 100, 7, 6], ["a phone on its side", 844, 390, 100, 3, 2], ["larger text", 390, 844, 150, 1, 0], ["the largest text on a narrow phone", 320, 640, 200, 0, 0]] as const;
for (const [where, width, height, text, one, two] of PLACES) test(`in its room a goal stays above the desk of the coordinator (${where})`, async (t) => {
  const kinds = Object.keys(TEAMS) as (keyof typeof TEAMS)[], goals = Object.keys(GOALS) as (keyof typeof GOALS)[];
  const { page, ids } = await start(t, { size: "phone", density: densityOf(width), still: true, solo: false, names: [], extra: (stand) => Object.fromEntries(kinds.flatMap((kind) => goals.map((goal) => [`${kind} ${goal}`, stand.make(`${kind} ${goal}`, { ...TEAMS[kind], goal: GOALS[goal] })]))) });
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

/** What a team's sign says about it: each state with whether it shows, and what it lies on. */
const states = async (page: Page, id: string) => Promise.all([0, 1].map(async (n) => {
  const looked = `looked-at-${n}`, one = page.locator(`[data-room-of="${id}"] .sign .st`).nth(n);
  if (await one.count() === 0) return null;
  const mark = await one.evaluate((el, looked) => { el.id = looked; const r = el.getBoundingClientRect(), p = el.parentElement!.getBoundingClientRect(), t = el.querySelector(".t")!; return { text: el.textContent!.trim(), shows: r.bottom <= p.bottom + 1, top: Math.round(r.top), cut: t.scrollWidth > t.clientWidth }; }, looked);
  const on = mark.shows ? await under(page, `#${looked}`, true) : [];
  await one.evaluate((el) => el.removeAttribute("id"));
  return { ...mark, on };
}));
const COMPUTERS = [[1920, 1080], [1440, 900], [1280, 800], [1280, 650], [1180, 800], [1100, 768], [1024, 768], [820, 1180]], PHONES = [[390, 844], [360, 740], [320, 640], [744, 1133], [844, 390], [390, 844, 200], [320, 640, 150]];
for (const [width, height, text = 100] of [...COMPUTERS, ...PHONES]) test(`in the office both states of a team stand on one line, and on nothing in its room (${width}×${height}, text at ${text}%)`, async (t) => {
  const many = (n: number) => ({ goal: "Sing.", agents: [{ name: "coordinator" }, ...Array.from({ length: n }, (_, i) => ({ name: `engineer-${i + 1}`, busy: true }))] });
  const teams: Record<string, [Made, string[]]> = {
    Asks: [MADE["Recipe Box"], ["Asks you", "2 at work"]], Met: [{ ...MADE["Choir Site"], agents: [{ name: "coordinator" }, { name: "engineer-1", busy: true }] }, ["Goal met", "1 at work"]],
    Works: [MADE["Weather Desk"], ["5 at work"]], Plan: [{ ...MADE["Recipe Box"], question: undefined, plan: MADE["Trail Map"].plan }, ["Has a plan for you", "2 at work"]], Many: [{ ...many(11), question: "Which day? I’d take Friday." }, ["Asks you", "11 at work"]],
    Crowd: [{ ...many(19), question: "Which day? I’d take Friday." }, ["Asks you", "19 at work"]], ManyMet: [{ ...MADE["Choir Site"], ...many(11) }, ["Goal met", "11 at work"]],
    Waits: [{ goal: "Sing.", agents: [{ name: "coordinator" }, { name: "engineer-1", busy: true }] }, ["1 at work"]], ManyWait: [many(11), ["11 at work"]],
  };
  // A coordinator whose turn broke off waits at its own desk, with a mark over its head.
  const phone = PHONES.some(([w, h]) => w === width && h === height), { page, ids } = await start(t, { size: phone ? "phone" : "wide", density: densityOf(width), still: true, solo: false, names: [], extra: (stand) => Object.fromEntries(Object.entries(teams).map(([name, [made]]) => { const team = stand.make(name, made); if (/wait/i.test(name)) team.keeps.set("broke:coordinator", "1"); return [name, team]; })) });
  await page.setViewportSize({ width, height });
  if (text !== 100) await larger(page, text);
  await page.getByRole("tab", { name: "Office" }).filter({ visible: true }).click();
  for (const [name, [, says]] of Object.entries(teams)) {
    await page.locator(`[data-room-of="${ids[name]}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    await drawn(page);
    const [first, second] = await states(page, ids[name]);
    assert.deepEqual([first, second].filter(Boolean).map((one) => one!.text), says);
    assert.deepEqual([first!.shows, first!.on], [true, []], `${name}: what comes first is there`);
    if (text === 100) assert.equal(first!.cut, false, `${name}: and it's whole`); // larger text may end with "…"
    if (second?.shows) assert.deepEqual([second.top, second.cut, second.on], [first!.top, false, []], `${name}: the other one is beside it, whole`);
    if (second && text === 100 && !(name === "Plan" && [320, 360, 820].includes(width)) && !(name === "Crowd" && !phone)) assert.ok(second.shows, `${name}: both have room`);
    assert.ok(await page.locator(`[data-room-of="${ids[name]}"] canvas`).evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, c.height - 2, c.width, 2).data.every((value) => value === 0)), `${name}: nothing is cut off below`);
  }
  await picture(page, `office-states-${width}x${height}-${text}`);
});

test("in the office the only room in a tall window is so large that its board hangs beside the states, and they end before it", async (t) => {
  const { page, ids } = await start(t, { size: "wide", still: true, solo: false, names: [], extra: (stand) => ({ Plan: stand.make("Plan", { ...MADE["Recipe Box"], question: undefined, plan: MADE["Trail Map"].plan }) }) });
  await page.setViewportSize({ width: 800, height: 1280 });
  await page.getByRole("tab", { name: "Office" }).filter({ visible: true }).click();
  await page.locator(".states").waitFor();
  await drawn(page);
  const [first, second] = await states(page, ids.Plan);
  assert.deepEqual([first!.shows, first!.cut, first!.on], [true, false, []]);
  assert.deepEqual(second!.on, []);
  await picture(page, "office-states-800x1280");
});
});
