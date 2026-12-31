// How full the coordinator's session is, in the installed Chrome: the ring in the message box, and the bubble with the numbers. The server is real, T3 is the stand-in.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { providersWith } from "./catalog.ts";
import { SIZES, isPhone, sideways, type Size } from "./look.ts";
import { drawn, open, picture, until } from "./page.ts";
import { mockup, team } from "./samples.ts";
import { Thread } from "./threads.ts";

const said = (used?: number, max?: number) => { const thread = new Thread().ask("How’s the checkout going?").says("The new layout is in, and the tests are running now."); return (used === undefined ? thread : thread.uses(used, max)).end(); };
async function start(t: TestContext, { size = "wide" as Size, threads = { Juniper: said(142_000) } as Record<string, Thread>, ...more }: Partial<Parameters<typeof open>[2]> & { threads?: Record<string, Thread> } = {}) {
  const app = await open(t, threads, { size, ...more }), { page, standin } = app;
  if (isPhone(size)) await page.locator(".project").first().click();
  const ring = page.locator("#context"), says = page.locator("#contextsays"), chat = standin.threads.get(`thread-${Object.keys(threads)[0]}`)!;
  return {
    ...app, ring, says, chat, model: page.locator("#model"),
    /** T3 says something new about the first project. */
    push: (change: () => unknown) => { change(); standin.push(Object.keys(threads)[0]); },
    shows: (text: string) => until(`the ring says ${text}`, async () => (await ring.isVisible()) && (await ring.textContent())!.trim() === text),
    isOpen: (yes: boolean) => until(yes ? "the bubble is there" : "the bubble is gone", async () => (await says.isVisible()) === yes && (await ring.getAttribute("aria-expanded")) === String(yes)),
  };
}
/** The page's own letters have come. Until then they're wider or narrower, and what's beside them stands elsewhere. */
const written = async (page: Page) => { await drawn(page); await page.evaluate(async () => { await document.fonts.ready; }); };
const box = (page: Page, q: string) => page.locator(q).evaluate((el) => { const { left, right, top, bottom, width, height } = el.getBoundingClientRect(); return { left, right, top, bottom, width, height }; });
const PARTS = ["#box", "#text", "#add", "#model", "#model > svg", "#context", "#context svg", "#context span", "#send"];
/** Where everything in the box is, and how large, except for the number: that has more digits at times. What isn't there is left out. */
const places = (page: Page) => page.evaluate((parts) => Object.fromEntries(parts.map((q) => { const { left, top, width, height } = document.querySelector(q)!.getBoundingClientRect(); return [q, [left, top, q === "#context span" ? 1 : width, height]]; }).filter(([, at]) => (at as number[])[3] > 0)), PARTS);
const without = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([q]) => !q.startsWith("#context")));

for (const size of Object.keys(SIZES) as Size[]) {
  test(`the ring is beside Send and fits, with its bubble (${size})`, async (t) => {
    const threads = mockup();
    for (const one of Object.values(threads)) one.uses(142_000);
    const { page, ring, says, shows, isOpen, box: text } = await start(t, { size, threads });
    await shows("14%");
    await text.fill("Something to say");
    await written(page);
    const [clip, model, at, send, frame] = [await box(page, "#add"), await box(page, "#model"), await box(page, "#context"), await box(page, "#send"), await box(page, "#box")];
    assert.ok(at.left >= model.right && at.right <= send.left && send.right <= frame.right, JSON.stringify([model, at, send, frame]));
    assert.ok(send.left - at.right < 12, "right beside it");
    assert.ok(Math.abs(at.top + at.height / 2 - send.top - send.height / 2) < 1);
    if (isPhone(size)) assert.ok(at.height >= clip.height && at.width >= clip.width, "as large as the others for a finger");
    await picture(page, `context-${size}`);
    await ring.click();
    await isOpen(true);
    assert.equal((await says.textContent())!.trim(), "142k of 1M");
    const [bubble, wide, high] = [await box(page, "#contextsays"), ...SIZES[size]];
    assert.ok(bubble.left >= 0 && bubble.right <= wide && bubble.top >= 0 && bubble.bottom <= at.top && bubble.bottom <= high, JSON.stringify([bubble, at]));
    assert.ok(at.top - bubble.bottom < 16, "it's at the ring");
    assert.ok(await says.evaluate((el) => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === "nowrap" && document.elementFromPoint(el.getBoundingClientRect().left + 8, el.getBoundingClientRect().top + 8)!.closest("#contextsays") === el), "all of it can be read");
    assert.deepEqual(await sideways(page), []);
    await picture(page, `context-open-${size}`);
  });

  test(`100% beside the longest model fits, and nothing moves when the ring comes, changes or goes (${size})`, async (t) => {
    const threads = { Juniper: said() }, astra = { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "persistent" }] };
    threads.Juniper.model = threads.Juniper.runs[0].modelSelection = astra;
    const { page, ring, model, push, chat, shows, isOpen, says, box: text } = await start(t, { size, threads });
    await until("the model", async () => (await model.textContent()) === "GPT-6.3 Astra · persistent");
    await text.fill("Something to say");
    assert.equal(await ring.isVisible(), false, "T3 hasn’t said it");
    await written(page);
    const before = await places(page);
    push(() => chat.uses(9_000));
    await shows("1%");
    const first = await places(page);
    assert.deepEqual(without(first), before);
    for (const [used, text] of [[142_000, "14%"], [1_000_000, "100%"]] as const) {
      push(() => chat.uses(used));
      await shows(text);
      assert.deepEqual(await places(page), first);
    }
    const [button, at, send] = [await box(page, "#model"), await box(page, "#context"), await box(page, "#send")];
    assert.ok(button.right <= at.left && at.right <= send.left);
    assert.ok(await ring.evaluate((el) => el.scrollWidth <= el.clientWidth) && (await box(page, "#context span")).right <= at.right);
    assert.ok(await model.locator("text=· persistent").evaluate((el) => el.getBoundingClientRect().right <= el.closest("#model")!.getBoundingClientRect().right), "the effort can still be read");
    push(() => chat.uses(1_049_000, 1_050_000));
    await ring.click();
    await isOpen(true);
    await until("the numbers", async () => (await says.textContent())!.trim() === "1M of 1.1M");
    assert.ok((await box(page, "#contextsays")).left >= 0);
    await picture(page, `context-long-${size}`);
    // The model button still does its own.
    await model.click();
    await until("the models", () => page.locator(isPhone(size) ? "#view .models" : "#models").isVisible());
    assert.equal(await says.isVisible(), false);
    await page.keyboard.press("Escape");
    await shows("100%"); // on a phone the chat is back only then
    push(() => chat.compacts());
    await until("it’s gone", async () => !(await ring.isVisible()));
    await model.waitFor();
    assert.deepEqual(await places(page), before);
  });
}

for (const size of ["wide", "phone"] as Size[]) test(`another tap, one elsewhere and Escape close the bubble, and nothing else happens (${size})`, async (t) => {
  const { page, ring, says, isOpen, box: text, sent } = await start(t, { size });
  await text.fill("Half a message");
  await ring.click();
  await isOpen(true);
  await ring.click();
  await isOpen(false);
  await ring.click();
  await isOpen(true);
  await page.locator(".msg p").first().click();
  await isOpen(false);
  await ring.click();
  await isOpen(true);
  await text.click({ position: { x: 20, y: 10 } });
  await isOpen(false);
  await ring.click();
  await isOpen(true);
  await page.keyboard.press("Escape");
  await isOpen(false);
  assert.equal(await page.evaluate(() => document.activeElement!.id), "context");
  assert.equal(await says.textContent(), "", "nothing is left for a screen reader to find");
  assert.equal(await text.inputValue(), "Half a message");
  assert.ok(await page.locator("#view .msg").first().isVisible(), "it’s still the chat");
  assert.equal(sent().length, 0);
});

test("by keyboard alone, and what a screen reader hears", async (t) => {
  const { page, ring, says, isOpen, box: text, push, chat, shows } = await start(t);
  await shows("14%");
  await text.fill("Half a message");
  for (const id of ["add", "model", "context"]) {
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement!.id), id);
  }
  assert.ok(await page.getByRole("button", { name: "Context: 14% in use", exact: true, expanded: false }).isVisible());
  await page.keyboard.press("Enter");
  await isOpen(true);
  assert.equal(await page.getByRole("status").filter({ hasText: "142k of 1M" }).count(), 1, "it’s said when it opens");
  await page.keyboard.press("Space");
  await isOpen(false);
  await page.keyboard.press("Space");
  await isOpen(true);
  push(() => chat.uses(210_000));
  await until("it follows while it’s open", async () => (await says.textContent())!.trim() === "210k of 1M");
  assert.equal(await ring.getAttribute("aria-label"), "Context: 21% in use");
  assert.equal(await page.evaluate(() => document.activeElement!.id), "context");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement!.id), "send");
  await isOpen(false);
  await page.keyboard.press("Shift+Tab");
  push(() => chat.compacts());
  await until("it goes, and whoever is on it is in the box", async () => !(await ring.isVisible()) && (await page.evaluate(() => document.activeElement!.id)) === "text");
});

test("it follows the coordinator, drops after a compaction and is gone with another model", async (t) => {
  const { page, ring, shows, push, chat, says, isOpen, model } = await start(t, { threads: { Juniper: new Thread().ask("Go").says("I’m on it") } });
  await model.waitFor();
  assert.equal(await ring.isVisible(), false);
  push(() => chat.uses(850_000));
  await shows("85%");
  assert.equal(await page.locator("#context circle").last().getAttribute("stroke-dasharray"), "85 100");
  push(() => chat.compacts(30_000));
  await shows("3%");
  await ring.click();
  await isOpen(true);
  await model.click();
  await page.getByRole("radio", { name: "Sonnet 5.6", exact: true }).click();
  await until("the model is picked", async () => (await model.textContent()) === "Sonnet 5.6 · high");
  await until("no numbers of the old one", async () => !(await ring.isVisible()) && !(await says.isVisible()));
  await page.keyboard.press("Escape");
  push(() => chat.end());
  await until("T3 has it", () => chat.model.model === "claude-sonnet-5-6");
  push(() => chat.ask("More").uses(40_000, 200_000));
  await shows("20%");
  assert.equal(await says.isVisible(), false, "it doesn’t open by itself");
});

test("each project has its own, and the bubble stays behind", async (t) => {
  const { page, ring, shows, isOpen, says } = await start(t, { threads: { Juniper: said(142_000), Lantern: said(500_000), Postcard: said() } });
  await page.locator(".project", { hasText: "Juniper" }).click();
  await shows("14%");
  await ring.click();
  await isOpen(true);
  await page.locator(".project", { hasText: "Lantern" }).click();
  await shows("50%");
  assert.equal(await says.isVisible(), false);
  await page.locator(".project", { hasText: "Postcard" }).click();
  await until("Postcard is open", async () => (await page.locator("#where").textContent()) === "Postcard");
  await until("it has none", async () => !(await ring.isVisible()));
});

test("a thread’s page has none until the box is turned to the coordinator", async (t) => {
  const more = team();
  Object.values(more.threads)[0].uses(142_000);
  const { page, ring, shows, says } = await start(t, more);
  await shows("14%");
  await page.getByRole("tab", { name: "Threads" }).click();
  await page.locator("#lists [data-open^=h]").first().click();
  await page.locator("[data-to-coordinator]").waitFor();
  await until("the box is the thread’s", async () => !(await ring.isVisible()));
  await page.locator("[data-to-coordinator]").click();
  await shows("14%");
  assert.equal(await says.isVisible(), false);
});

test("a team has none", async (t) => {
  const { page, ring } = await start(t, { teams: (stand) => ({ "Weather Desk": stand.make("Weather Desk", { goal: "Say when it rains." }) }) });
  await ring.waitFor();
  await page.locator(".project", { hasText: "Weather Desk" }).click();
  await until("the team is open", async () => (await page.locator("#where").textContent()) === "Weather Desk");
  await until("it has none", async () => !(await ring.isVisible()));
});

test("without T3 it stays as T3 said it last, and it’s there again after a reload", async (t) => {
  const { page, shows, standin, line } = await start(t);
  await shows("14%");
  standin.problem = new Error("away");
  standin.drop();
  await line.filter({ hasText: /T3|Reconnecting/ }).waitFor();
  await drawn(page);
  await shows("14%");
  standin.problem = null;
  await page.reload();
  await shows("14%");
});

test("a very long model name leaves room for it", async (t) => {
  const long = "A model with a name that goes on for much longer than any button in this box could ever be wide enough for, really";
  const { page, model, shows } = await start(t, { size: "slim", board: (_board, standin) => { standin.providers = providersWith("claudeAgent", { models: [{ ...providersWith("", {})[1].models[0], name: long }] }); } });
  await shows("14%");
  await until("the name", async () => (await model.textContent())!.startsWith("A model"));
  await written(page);
  const [button, at] = [await box(page, "#model"), await box(page, "#context")];
  assert.ok(button.right <= at.left && at.right <= (await box(page, "#box")).right);
  assert.ok(await model.locator("text=· high").isVisible());
  assert.deepEqual(await sideways(page), []);
});
