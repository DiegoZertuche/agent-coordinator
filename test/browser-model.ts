// The model of a coordinator in the installed Chrome: the button in the message box, its list, the page of its own and the field in New project. The server is real, T3 is the stand-in.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { Declined } from "../src/t3.ts";
import { OPUS, providers, providersWith } from "./catalog.ts";
import { SIZES, isPhone, sideways, type Size } from "./look.ts";
import { button, drawn, open, picture, until } from "./page.ts";
import { mockup, team } from "./samples.ts";
import { Thread } from "./threads.ts";

const said = () => new Thread().ask("How’s the checkout going?").says("The new layout is in, and the tests are running now.").end();
async function start(t: TestContext, { size = "wide" as Size, threads = { Juniper: said() } as Record<string, Thread>, ...more }: Partial<Parameters<typeof open>[2]> & { threads?: Record<string, Thread> } = {}) {
  const app = await open(t, threads, { size, ...more }), { page, standin } = app;
  if (isPhone(size)) await page.locator(".project").first().click();
  const now = page.locator("#model"), pop = page.locator("#models"), screen = page.locator("#view .models");
  return {
    ...app, now, pop, screen,
    row: (name: string | RegExp) => page.getByRole("radio", { name, exact: true }),
    chat: () => standin.threads.get("thread-Juniper")!,
    /** What a list shows as chosen: the model and the effort. */
    chosen: (list = pop) => list.locator("[aria-checked=true]").allTextContents().then((all) => all.map((one) => one.trim())),
    names: (list = pop) => list.locator("[role=radiogroup]").evaluateAll((all) => all.map((one) => [one.getAttribute("aria-label"), ...[...one.querySelectorAll("[role=radio]")].map((el) => el.textContent!.trim())])),
    changes: () => standin.calls.filter(([, command]) => ["thread.model-selection.set", "provider.switch"].includes(command?.type)).map(([, command]) => command),
    menu: async () => { await page.locator(isPhone(size) ? "#headdots" : "#listdots").click(); return page.getByRole("menuitem", { name: /’s model/ }); },
  };
}
const CLAUDE = ["Claude", "Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"], CODEX = ["Codex", "GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna"], EFFORT = ["Effort", "low", "medium", "high", "xhigh", "max"];
const FROM_CODEX = "Starts with Juniper’s next reply. Juniper gets your chat first, shortened if it’s long, and uses your Codex plan.";
const box = (page: Page, q: string) => page.locator(q).evaluate((el) => { const { left, right, top, bottom, height } = el.getBoundingClientRect(); return { left, right, top, bottom, height }; });

for (const size of Object.keys(SIZES) as Size[]) {
  test(`the box has two rows with the present model, and what it opens fits (${size})`, async (t) => {
    const { page, now, pop, screen, names, chosen, box: text } = await start(t, { size, threads: mockup() });
    assert.equal(await now.textContent(), "Opus 5.6 · high");
    const [words, clip, model] = [await box(page, "#text"), await box(page, "#add"), await box(page, "#model")];
    assert.ok(clip.top >= words.bottom && model.top >= words.bottom, "the text has a row of its own");
    assert.ok(model.left >= clip.right && Math.abs(model.top + model.height / 2 - clip.top - clip.height / 2) < 1);
    await text.fill("Something long to say. ".repeat(4));
    const send = await box(page, "#send");
    assert.ok(send.top >= (await box(page, "#text")).bottom && send.right <= (await box(page, "#box")).right);
    await picture(page, `model-box-${size}`);
    await now.click();
    const list = isPhone(size) ? screen : pop;
    await list.waitFor();
    await until("the whole list", async () => (await names(list)).length === 3);
    assert.deepEqual(await names(list), [CLAUDE, CODEX, EFFORT]);
    assert.deepEqual(await chosen(list), ["Opus 5.6", "high"]);
    assert.deepEqual(await sideways(page), []);
    if (isPhone(size)) {
      assert.equal(await screen.locator("h1").textContent(), `${await page.locator("#where").textContent()}’s model`);
      assert.equal(await page.locator("#box").isVisible(), false);
      assert.match((await screen.locator(".hint").textContent())!, /^Starts with .*’s next reply\.$/);
      assert.ok((await screen.locator("button").evaluateAll((all) => Math.min(...all.map((el) => el.getBoundingClientRect().height)))) >= 44, "big enough for a finger");
    } else {
      const [frame, pane, at] = [await box(page, "#models"), await box(page, "#pane"), await box(page, "#model")];
      assert.ok(frame.top >= pane.top && frame.left >= pane.left && frame.right <= pane.right && frame.bottom <= at.top, JSON.stringify([frame, pane, at]));
      assert.equal(await pop.locator(".hint").count(), 0, "nothing is about to change");
    }
    await picture(page, `model-list-${size}`);
  });
}

describe("on a computer", { concurrency: 4 }, () => {
  test("a tap on another model or effort is there at once, goes to T3 once, and the list stays where it was", async (t) => {
    const { page, chat, now, pop, row, chosen, changes, standin } = await start(t);
    await now.click();
    const at = () => box(page, '#models [data-k="m-gpt-6-luna"]').then(({ top }) => top), before = await at();
    await row("Sonnet 5.6").click();
    await until("the page shows it", async () => (await now.textContent()) === "Sonnet 5.6 · high");
    assert.deepEqual(await chosen(), ["Sonnet 5.6", "high"]);
    await row("max").click();
    await until("and the effort", async () => (await now.textContent()) === "Sonnet 5.6 · max");
    assert.equal(await at(), before);
    await until("T3 has both", () => chat().model.options![0].value === "max");
    assert.deepEqual(changes().map(({ type, modelSelection }) => [type, modelSelection.model, modelSelection.options[0].value]), [["thread.model-selection.set", "claude-sonnet-5-6", "high"], ["thread.model-selection.set", "claude-sonnet-5-6", "max"]]);
    await row("max").click();
    assert.equal(await pop.locator(".hint, .wrong").count(), 0);
    assert.equal(changes().length, 2, "the present one again changes nothing");
  });

  for (const [size, height] of [["wide", 900], ["laptop", 520]] as const) test(`another provider says what that means, and nothing under the pointer moves (${height} high)`, async (t) => {
    const { page, chat, now, pop, row } = await start(t, { size });
    await page.setViewportSize({ width: SIZES[size][0], height });
    await drawn(page);
    await now.click();
    await row("GPT-6 Luna").hover();
    const at = () => box(page, '#models [data-k="m-gpt-6-luna"]').then(({ top }) => Math.round(top)), before = await at();
    await row("GPT-6 Luna").click();
    await pop.locator(".hint").waitFor();
    assert.equal(await pop.locator(".hint").textContent(), FROM_CODEX);
    assert.ok(Math.abs(await at() - before) <= 1, `${before}, ${await at()}`);
    const [hint, list, pane] = [await box(page, "#models .hint"), await box(page, "#models"), await box(page, "#pane")];
    assert.ok(hint.top >= list.top && hint.bottom <= list.bottom && list.top >= pane.top && list.bottom <= pane.bottom, "all of it can be read");
    await until("T3 has it", () => chat().model.instanceId === "codex");
    await picture(page, `model-codex-${height}`);
    if (height === 900) {
      await row("GPT-6.3 Astra").click();
      const last = page.locator("#models .chips button").last(), all = () => pop.locator(".choices").evaluate((el) => el.scrollHeight - el.clientHeight);
      await until("its efforts are there", async () => (await last.textContent()) === "persistent");
      assert.ok(await all() <= 1, "also the model with the most efforts shows whole");
    }
    await row("Opus 5.6").click();
    await until("back again", async () => (await now.textContent()) === "Opus 5.6 · high" && (await pop.locator(".hint").count()) === 0);
  });

  test("during a reply it waits for the end, says so, and a message goes out once", async (t) => {
    const { page, chat, now, pop, row, changes, standin, box: text, sent } = await start(t, { threads: { Juniper: new Thread().ask("Go").says("I’m on it") } });
    await now.click();
    await row("low").click();
    await until("the page shows it", async () => (await now.textContent()) === "Opus 5.6 · low");
    assert.equal(await pop.locator(".hint").textContent(), "Starts with Juniper’s next reply.");
    assert.equal(changes().length, 0, "the running reply goes on as it was");
    await text.click({ position: { x: 500, y: 20 } });
    assert.equal(await pop.isVisible(), false, "a click beside it closes it");
    await text.fill("And then this");
    await page.keyboard.press("Enter");
    await until("it was sent", () => sent().length === 1);
    assert.equal(changes().length, 0);
    chat().end();
    standin.push("Juniper");
    await until("T3 gets it", () => changes().length === 1);
  });

  test("by keyboard alone: open, look around, pick and close", async (t) => {
    const { page, now, pop, box: text } = await start(t);
    await text.fill("Half a message");
    const focus = () => page.evaluate(() => document.activeElement!.textContent!.trim() || document.activeElement!.id);
    await page.keyboard.press("Tab");
    assert.equal(await focus(), "add");
    await page.keyboard.press("Tab");
    assert.equal(await focus(), "Opus 5.6 · high");
    assert.equal(await now.getAttribute("aria-expanded"), "false");
    await page.keyboard.press("Enter");
    assert.equal(await now.getAttribute("aria-expanded"), "true");
    assert.equal(await focus(), "Opus 5.6", "it begins at the present one");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focus(), "Sonnet 5.6");
    assert.equal(await now.textContent(), "Opus 5.6 · high", "looking isn’t picking");
    await page.keyboard.press("Enter");
    await until("it’s picked", async () => (await now.textContent()) === "Sonnet 5.6 · high");
    assert.equal(await focus(), "Sonnet 5.6");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.equal(await focus(), "max", "it goes around");
    await page.keyboard.press("Escape");
    assert.equal(await pop.isVisible(), false);
    assert.equal(await focus(), "Sonnet 5.6 · high");
    await page.keyboard.press("Space");
    await pop.waitFor();
    for (let i = 0; i < 20 && await pop.isVisible(); i++) await page.keyboard.press("Tab");
    assert.equal(await pop.isVisible(), false, "it doesn’t stay open behind the keyboard’s back");
    assert.equal(await text.inputValue(), "Half a message");
  });

  test("the … menu opens the page, and back leads to the chat", async (t) => {
    const { page, menu, screen, row, now, box: text } = await start(t, { threads: { Juniper: said(), Lantern: said() } });
    await text.fill("Half a message");
    const entry = await menu();
    assert.match((await entry.textContent())!, /^Juniper’s model\s*Opus 5\.6 · high$/);
    await picture(page, "model-menu");
    await entry.click();
    assert.equal(await screen.locator("h1").textContent(), "Juniper’s model");
    await row("Fable 5.2").click();
    await until("it’s picked", async () => (await screen.locator("[aria-checked=true]").first().textContent())!.trim() === "Fable 5.2");
    await picture(page, "model-page");
    await button(page, "Back to chat").click();
    assert.equal(await now.textContent(), "Fable 5.2 · high");
    assert.equal(await text.inputValue(), "Half a message");
    await (await menu()).click();
    await page.keyboard.press("Escape");
    await now.waitFor();
    await (await menu()).click();
    await page.locator(".project", { hasText: "Lantern" }).click();
    assert.equal(await screen.count(), 0, "another project opens with its chat");
  });

  test("what’s changed in T3 or on another device is here too, also an older one and one T3 doesn’t name", async (t) => {
    const { page, chat, context, now, pop, names, chosen, standin, base, web } = await start(t);
    await now.click();
    const has = (model: object) => { chat().model = model as Thread["model"]; standin.push("Juniper"); };
    has({ instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "effort", value: "low" }] });
    await until("it follows", async () => (await now.textContent()) === "Opus 5.5 · low");
    assert.deepEqual((await names())[0], ["Claude", "Opus 5.6", "Sonnet 5.6", "Opus 5.5", "Fable 5.2", "Haiku 5.5"]);
    assert.deepEqual(await chosen(), ["Opus 5.5", "low"]);
    has({ instanceId: "claudeAgent", model: "my-own-model" });
    await until("its name is all there is", async () => (await now.textContent()) === "my-own-model");
    assert.deepEqual(await chosen(), ["my-own-model"]);
    has(OPUS);
    await until("back", async () => (await now.textContent()) === "Opus 5.6 · high");
    const other = await context.newPage();
    await other.goto(`${base}/`);
    await other.locator("#model", { hasText: "high" }).click();
    await other.getByRole("radio", { name: "low", exact: true }).click();
    await until("the first window hears of it", async () => (await now.textContent()) === "Opus 5.6 · low");
  });

  test("T3 is away, or says no: the page says so and shows what T3 has", async (t) => {
    const { page, now, pop, row, standin, line } = await start(t);
    await now.click();
    standin.before = (what: string) => { if (what === "thread.model-selection.set") throw new Declined("no"); };
    await row("Haiku 5.5").click();
    await pop.locator(".wrong").waitFor();
    assert.equal(await pop.locator(".wrong").textContent(), "T3 didn’t change the model.");
    assert.equal(await now.textContent(), "Opus 5.6 · high");
    await page.keyboard.press("Escape");
    standin.problem = new Error("away");
    standin.drop();
    await line.filter({ hasText: /T3|Reconnecting/ }).waitFor();
    await now.click();
    await row("Haiku 5.5").click();
    await until("it says that", async () => (await pop.locator(".wrong").textContent()) === "Can’t reach T3, so nothing was changed.");
    assert.equal(await now.textContent(), "Opus 5.6 · high");
    await picture(page, "model-away");
  });

  test("a list that was closed before T3’s no still says it", async (t) => {
    const { page, chat, now, row, standin } = await start(t, { threads: { Juniper: new Thread().ask("Go").says("I’m on it") } });
    await now.click();
    await row("low").click();
    await until("the page shows it", async () => (await now.textContent()) === "Opus 5.6 · low");
    await page.keyboard.press("Escape");
    standin.before = (what: string) => { if (what === "thread.model-selection.set") throw new Declined("no"); };
    chat().end();
    standin.push("Juniper");
    await page.locator("#note", { hasText: "T3 didn’t change the model." }).waitFor();
    assert.equal(await now.textContent(), "Opus 5.6 · high");
  });

  test("a model that went away since the list was opened isn’t set", async (t) => {
    const { now, pop, row, standin, changes } = await start(t), asked = standin.asked;
    await now.click();
    await row("GPT-6 Luna").waitFor();
    await until("the page has asked what there is", () => standin.asked > asked); // or it would hear of the next change, and Luna would be gone
    standin.providers = providersWith("codex", { enabled: false });
    await row("GPT-6 Luna").click();
    await pop.locator(".wrong").waitFor();
    assert.equal(await pop.locator(".wrong").textContent(), "T3 doesn’t offer this model any more.");
    assert.equal(changes().length, 0);
    assert.equal(await now.textContent(), "Opus 5.6 · high");
  });

  test("only one provider, and a very long name", async (t) => {
    const long = "A model with a name that goes on for much longer than any button in this box could ever be wide enough for, really";
    const only = providersWith("codex", { enabled: false }).map((one: any) => (one.instanceId === "claudeAgent" ? { ...one, models: [{ ...one.models[0], name: long }, one.models[1]] } : one));
    const { page, now, names } = await start(t, { size: "small", before: async () => {}, board: (_board, standin) => { standin.providers = only; } });
    await now.click();
    assert.deepEqual((await names()).map(([name]) => name), ["Claude", "Effort"]);
    const [frame, at] = [await box(page, "#box"), await box(page, "#model")];
    assert.ok(at.right <= frame.right && at.height <= 40);
    assert.ok(await now.locator("text=· high").isVisible(), "the effort can still be read");
    assert.deepEqual(await sideways(page), []);
    await picture(page, "model-long");
  });

  test("the box of a linked thread has no model, and has one again when it’s turned to the coordinator", async (t) => {
    const { page, now } = await start(t, team());
    await now.waitFor();
    await page.getByRole("tab", { name: "Threads" }).click();
    await page.locator("#lists [data-open^=h]").first().click();
    await page.locator("[data-to-coordinator]").waitFor();
    assert.equal(await now.isVisible(), false);
    await page.locator("[data-to-coordinator]").click();
    await now.waitFor();
  });
});

describe("on a phone", () => {
  test("the button opens a page of its own, and back leads to the same place with the same words", async (t) => {
    const { page, now, screen, row, box: text, pop } = await start(t, { size: "phone", threads: { Juniper: said() } });
    await text.fill("Half a message");
    await now.click();
    assert.equal(await pop.isVisible(), false);
    assert.equal(await screen.locator(".hint").textContent(), "Starts with Juniper’s next reply.");
    await row("GPT-6.2 Sol").click();
    await until("it says what that means", async () => (await screen.locator(".hint").textContent()) === FROM_CODEX);
    await drawn(page);
    const [hint, frame] = [await box(page, "#view .hint"), await box(page, "#view")];
    assert.ok(hint.bottom <= frame.bottom && hint.top >= frame.top, "and that’s on the screen");
    await picture(page, "model-codex-phone");
    await row("ultra").click();
    await until("it’s picked", async () => (await row("ultra").getAttribute("aria-checked")) === "true");
    await page.goBack();
    await now.waitFor();
    assert.equal(await now.textContent(), "GPT-6.2 Sol · ultra");
    assert.equal(await text.inputValue(), "Half a message");
  });

  test("the menu of a project has it, and the one of all projects hasn’t", async (t) => {
    const { page, menu, screen } = await start(t, { size: "phone" });
    const entry = await menu();
    assert.match((await entry.textContent())!, /^Juniper’s model\s*Opus 5\.6 · high$/);
    await picture(page, "model-menu-phone");
    await entry.click();
    await screen.waitFor();
    await button(page, "Back").click();
    await page.locator("#box").waitFor();
    await button(page, "Back").click();
    await page.locator("#listdots").click();
    assert.equal(await page.getByRole("menuitem", { name: /’s model/ }).count(), 0);
  });
});

for (const size of ["wide", "phone"] as Size[]) {
  test(`New project starts with the default, and another choice is for this coordinator alone (${size})`, async (t) => {
    const { page, standin, store } = await open(t, {}, { size }), ways = () => store.pages.current("ways")!.body, before = ways();
    if (isPhone(size)) await button(page, "New project").click();
    await page.locator("[data-kind=solo]").click();
    const field = page.locator("#n-model");
    await until("the default", async () => (await field.textContent()) === "Opus 5.6 · high");
    await page.getByLabel("Name").fill("Picnic Club");
    await page.getByLabel("What’s it for?").fill("Plan our picnics");
    await picture(page, `model-new-${size}`);
    await field.click();
    const screen = page.locator("#view .models"), row = (name: string) => screen.getByRole("radio", { name, exact: true });
    assert.deepEqual(await screen.locator("[aria-checked=true]").allTextContents().then((all) => all.map((one) => one.trim())), ["Opus 5.6", "high"]);
    await row("GPT-6 Luna").click();
    assert.equal(await row("high").getAttribute("aria-checked"), "true", "the effort stays if the model has it");
    await row("max").click();
    assert.equal(await screen.locator(".hint").count(), 0);
    await picture(page, `model-new-pick-${size}`);
    if (isPhone(size)) await page.goBack(); else await button(page, "Back to New project").click();
    assert.equal(await field.textContent(), "GPT-6 Luna · max");
    assert.deepEqual([await page.getByLabel("Name").inputValue(), await page.getByLabel("What’s it for?").inputValue()], ["Picnic Club", "Plan our picnics"], "nothing typed is lost");
    assert.equal(await page.evaluate(() => document.activeElement!.id), "n-model");
    await button(page, "Create").click();
    await until("it’s made", () => standin.took("thread.create").length === 1);
    assert.deepEqual(standin.took("thread.create")[0].modelSelection, { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "max" }] });
    assert.equal(ways(), before, "Ways of working stays as it is");
  });
}

test("nothing usable under Default model: the field asks, and what T3 refuses is said there", async (t) => {
  const { page, standin } = await open(t, {}, { board: (_board, standin) => { standin.providers = providersWith("claudeAgent", { enabled: false }); } });
  await page.locator("[data-kind=solo]").click();
  const field = page.locator("#n-model"), wrong = page.locator("#newform .wrong");
  await until("it asks", async () => (await field.textContent()) === "Choose a model");
  await page.getByLabel("Name").fill("Picnic Club");
  await page.getByLabel("What’s it for?").fill("Plan our picnics");
  await button(page, "Create").click();
  await wrong.waitFor();
  assert.equal(await wrong.textContent(), "Choose a model for the coordinator.");
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  await field.click();
  await page.getByRole("radio", { name: "GPT-6 Luna", exact: true }).click();
  await page.keyboard.press("Escape");
  assert.equal(await field.textContent(), "GPT-6 Luna · medium");
  standin.providers = providersWith("codex", { models: providers()[0].models.slice(0, 1) });
  await field.click();
  await until("Luna is gone", async () => (await page.getByRole("radio", { name: "GPT-6 Luna" }).count()) === 0);
  await page.keyboard.press("Escape");
  await button(page, "Create").click();
  await wrong.waitFor();
  assert.equal(await wrong.textContent(), "T3 doesn’t offer this model any more. Choose another one.");
  assert.equal(standin.took("thread.create").length, 0);
});
