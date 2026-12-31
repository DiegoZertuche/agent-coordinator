// New project in the installed Chrome, from an empty page to the hello. The server is real, T3 is the stand-in.
import type { EventEmitter } from "node:events";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Link } from "../src/link.ts";
import type { Store } from "../src/store.ts";
import { Declined } from "../src/t3.ts";
import { SIZES, isPhone, sideways, type Size } from "./look.ts";
import { LIMIT, button, open, pause, picture, until } from "./page.ts";
import { mockup } from "./samples.ts";
import { Thread } from "./threads.ts";

const HELLO = "Hi, I’m looking after Picnic Club.\n\nWhat should we start with?";
async function start(t: TestContext, { size = "wide", threads = {}, hello = HELLO, still = false, before }: { size?: Size; threads?: Record<string, Thread>; hello?: string | null; still?: boolean; before?: (page: Page) => Promise<unknown> } = {}) {
  const app = await open(t, threads, { size, still, before }), { page, standin, store, view } = app;
  const take = standin.onCommand;
  standin.onCommand = (command) => {
    take(command);
    if (command.type === "message.dispatch" && command.messageId.endsWith(":hello") && hello !== null) setTimeout(() => { standin.threads.get(command.threadId)!.says(hello).end(); standin.push(command.threadId); }, 60);
  };
  const name = page.getByLabel("Name"), why = page.getByLabel("What’s it for?"), folder = page.getByLabel("Folder"), create = button(page, "Create");
  const fill = async (values: { name?: string; why?: string; folder?: string } = {}) => {
    await name.fill(values.name ?? "Picnic Club");
    await why.fill(values.why ?? "Plan summer picnics");
    if (values.folder !== undefined) await folder.fill(values.folder);
  };
  /** New project, and then that it's for a coordinator alone. */
  const fresh = async () => {
    await button(page, "New project").click();
    await page.locator(".kinds, #newform").first().waitFor();
    if (await page.locator(".kinds").count()) await page.locator("[data-kind=solo]").click();
  };
  if (Object.keys(threads).length === 0) await page.locator("[data-kind=solo]").click();
  const wrong = view.locator(".wrong"), steps = () => view.locator(".steps li").evaluateAll((all) => all.map((li) => `${li.className} ${li.querySelector("span")!.firstChild!.textContent}`));
  return { ...app, fresh, name, why, folder, create, fill, wrong, steps, made: () => store.projects().find((project) => project.name === "Picnic Club") };
}
/** For a page whose time a test stops later. From the start, so that no real timer is left in it. */
const clock = (page: Page) => page.clock.install();
/** From here on the page's time passes only when a test says so. Gives the time it stands at. It has just heard from the app, or on a slow computer the jump could end its patience with a silent app, and it would try again only at a time that never comes. */
async function still({ page, hears }: { page: Page; hears: () => Promise<unknown> }): Promise<number> {
  await hears();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 20_000));
  return page.evaluate(() => Date.now());
}
/** The page hears nothing of what happens until this is called: a computer can be so busy that all of it fits between two lines of the feed. */
function silence(t: TestContext, { board }: Store, link: Link) {
  const quiet = [board, link].map((one) => t.mock.method(one as EventEmitter, "emit", () => true));
  return () => { for (const { mock } of quiet) mock.restore(); board.emit("change"); };
}

test("from an empty page to the hello, and then a first message", async (t) => {
  const { page, fresh, create, fill, folder, name, view, user, made, box, sent } = await start(t);
  await name.waitFor();
  assert.equal(await page.locator("#where").textContent(), "New project");
  assert.equal(await create.isDisabled(), true);
  assert.equal(await folder.inputValue(), "~/Projects/");
  await fill();
  assert.equal(await folder.inputValue(), "~/Projects/picnic-club");
  await picture(page, "wide-new-project");
  await create.click();
  await view.locator(".hello .msg.them").waitFor();
  assert.deepEqual(await view.locator(".msg p").allTextContents(), ["Hi, I’m looking after Picnic Club.", "What should we start with?"], "what the app sent isn't shown");
  assert.equal(await page.locator("#where").textContent(), "Picnic Club");
  assert.equal(await page.locator("#host canvas").getAttribute("data-mood"), "hello");
  assert.equal(await page.locator("#groups [aria-current]").textContent(), "Picnic Club");
  assert.deepEqual(readdirSync(join(user, "Projects")), ["picnic-club"]);
  assert.ok(existsSync(join(user, "Coordinators", "picnic-club", "AGENTS.md")));
  await picture(page, "wide-created");
  await until("the box has the focus", () => box.evaluate((el) => el === document.activeElement));
  await page.keyboard.type("Pick a park first.");
  await page.keyboard.press("Enter");
  await view.locator(".msg.me").waitFor();
  assert.equal(await view.locator(".hello").count(), 0, "from then on it's a chat like any other");
  assert.equal(sent().filter((message) => message.threadId === made()!.threadId).length, 2);
});

test("the folder follows the name until it's edited, and a second tap makes nothing twice", async (t) => {
  const { page, fresh, create, fill, folder, name, store, standin, made } = await start(t, { threads: mockup() });
  await fresh();
  assert.equal(await page.evaluate(() => document.activeElement!.id), "n-name");
  assert.match(await folder.inputValue(), /\/$/);
  await name.fill("Café  Größe 🌿 / no. 2");
  assert.match(await folder.inputValue(), /\/cafe-gro-e-no-2$/);
  await folder.fill("~/elsewhere/mine");
  await name.fill("Other");
  assert.equal(await folder.inputValue(), "~/elsewhere/mine");
  // What was typed is there again after a look at something else.
  await page.locator("[data-project=lantern]").click();
  await fresh();
  assert.deepEqual([await name.inputValue(), await folder.inputValue()], ["Other", "~/elsewhere/mine"]);
  await page.keyboard.press("Escape");
  await page.locator("#box").waitFor();
  await fresh();
  await fill();
  await create.evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
  await page.locator(".hello").waitFor();
  assert.equal(store.projects().filter((project) => project.name === "Picnic Club").length, 1);
  assert.equal(standin.taken.filter((command) => command.type === "thread.create").length, 1);
  await fresh();
  assert.equal(await name.inputValue(), "", "the next one starts empty");
  assert.ok(made());
});

test("what can't be is said under its field, and what was typed stays", async (t) => {
  const { page, fresh, create, fill, why, name, folder, wrong, user, store } = await start(t, { threads: mockup() });
  writeFileSync(join(user, "a-file"), "");
  await fresh();
  const cases: [object, string, typeof name][] = [
    [{ name: "juniper" }, "There is already a project called juniper.", name],
    [{ why: " " }, "Say in one sentence what it’s for.", why],
    [{ folder: "~/a-file" }, "That’s a file, not a folder.", folder],
    [{ folder: "~" }, "Choose a folder inside your home folder, not the whole of it.", folder],
    [{ folder: "picnic" }, "Start the folder with / or ~/.", folder],
  ];
  for (const [values, says, field] of cases) {
    await fill({ folder: "~/Projects/picnic", ...values });
    await create.click();
    await wrong.getByText(says).waitFor();
    assert.equal(await field.getAttribute("aria-invalid"), "true");
    assert.equal(await field.evaluate((el) => el.closest("label")!.nextElementSibling!.className), "wrong", "it stands under its field");
    assert.equal(await field.evaluate((el) => el === document.activeElement), true);
    assert.equal(await wrong.count(), 1);
    if (field === folder) await picture(page, "wide-refused");
  }
  assert.equal(await name.inputValue(), "Picnic Club");
  await folder.press("End");
  await page.keyboard.type("x");
  assert.equal(await wrong.count(), 0, "gone once it's changed");
  assert.deepEqual(store.pages.setups(), []);
});

test("the steps, one that fails, Try again, and the hello", async (t) => {
  const { page, fresh, create, fill, steps, view, standin, store, made } = await start(t, { threads: mockup() });
  let fails = true;
  standin.before = (what) => { if (what === "thread.create" && fails) throw new Declined("no"); };
  await fresh();
  await fill();
  await create.click();
  await view.getByText("T3 didn’t start the coordinator.").waitFor();
  assert.equal(await page.locator("#where").textContent(), "Setting up Picnic Club");
  assert.deepEqual(await steps(), ["done Folder", "done T3 project", "needs Coordinator"]);
  assert.equal(await page.locator("#title").textContent(), "Projects");
  assert.equal(await page.locator("#groups [aria-current] .says").textContent(), "T3 didn’t start the coordinator.");
  assert.equal(await page.locator("#host canvas").getAttribute("data-mood"), "needs", "it waves at its desk, as in the list");
  await pause(300);
  await picture(page, "wide-setup-failed");
  // It waits there, also while something else is open and after a reload.
  await page.locator("[data-project=lantern]").click();
  await page.locator("#box").waitFor();
  await page.locator("#groups .project", { hasText: "Picnic Club" }).click();
  await button(view, "Try again").waitFor();
  await page.reload();
  await button(view, "Try again").waitFor();
  fails = false;
  await button(view, "Try again").click();
  await view.locator(".hello").waitFor();
  assert.ok(made());
  assert.deepEqual(store.pages.setups(), []);
  assert.equal(standin.taken.filter((command) => command.type === "thread.create").length, 1);
});

test("a failed one can be taken off the list, and what was made stays", async (t) => {
  const { page, fresh, create, fill, view, standin, store, user, base } = await start(t, { threads: mockup() }), note = page.locator("#note");
  standin.before = (what) => { if (what === "thread.create") throw new Declined("no"); };
  await fresh();
  await fill();
  await create.click();
  const off = button(view, "Take it off the list"), again = button(view, "Try again");
  await off.waitFor();
  const [a, b] = [(await again.boundingBox())!, (await off.boundingBox())!];
  assert.ok(b.x > a.x + a.width && Math.abs(b.y + b.height / 2 - a.y - a.height / 2) < 2 && b.height >= 44, "next to Try again");
  // Another window has tried it again in the meantime.
  const { id } = store.pages.setups()[0];
  await page.route(`${base}/api/new/off`, async (route) => { store.pages.run("UPDATE setups SET problem = NULL WHERE id = ?", id); await route.continue(); }, { times: 1 });
  await off.click();
  await note.getByText("This has changed. Look at it again.").waitFor();
  store.pages.write(() => store.pages.run("UPDATE setups SET problem = 'no' WHERE id = ?", id));
  await off.click();
  await note.getByText("Picnic Club is off the list. Nothing was deleted.").waitFor();
  await page.locator("#box").waitFor();
  await until("the list has heard of it", async () => (await page.locator("#groups .project", { hasText: "Picnic Club" }).count()) === 0);
  assert.deepEqual(store.pages.setups(), []);
  assert.ok(existsSync(join(user, "Projects", "picnic-club", ".git")) || readdirSync(join(user, "Coordinators")).includes("picnic-club"));
});

test("a reload during the setup shows it again, and it goes on", async (t) => {
  const { page, fresh, create, fill, steps, view, standin } = await start(t, { threads: mockup() });
  let off = true;
  standin.before = (what) => { if (what === "project" && off) throw new Error("no answer"); };
  await fresh();
  await fill();
  await create.click();
  await view.locator(".steps").waitFor();
  await page.reload();
  await view.locator(".steps").waitFor();
  await until("the folder is there", async () => (await steps())[0] === "done Folder");
  off = false;
  // It goes on by itself, or with a tap if it had given up by then.
  let tapped = 0;
  await until("the hello", async () => {
    if (tapped === 0) tapped = await button(view, "Try again").evaluateAll((all) => { for (const el of all) (el as HTMLButtonElement).click(); return all.length; });
    return view.locator(".hello").isVisible();
  });
});

test("a longer hello is text to read, not a headline", async (t) => {
  const { create, fill, view } = await start(t, { hello: `I’m ready. ${"Here is what I’d start with, and why it helps. ".repeat(6)}` });
  await fill();
  await create.click();
  await view.locator(".hello .msg").waitFor();
  assert.ok((await view.locator(".hello p").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) <= 17);
});

test("until the hello is there, the last step is still going", async (t) => {
  const { page, fresh, create, fill, steps, view, standin, store, box, hears } = await start(t, { hello: null, before: clock });
  await fill();
  await still({ page, hears }); // it waits a minute for the hello, and this computer may take longer
  await create.click();
  await until("the app is done", () => store.pages.setups().length === 0 && store.projects().length === 1);
  await until("it waits for the hello", async () => (await steps()).at(-1) === "working Coordinator"); // the page knows which one it made once Create is answered
  await hears();
  assert.deepEqual(await steps(), ["done Folder", "done T3 project", "working Coordinator"]);
  assert.equal(await page.locator("#host canvas").getAttribute("data-mood"), "setup");
  assert.equal(await box.isVisible(), false);
  await page.clock.resume();
  const { threadId } = store.projects()[0];
  standin.threads.get(threadId)!.says(HELLO).end();
  standin.push(threadId);
  await view.locator(".hello .msg.them").waitFor();
  assert.equal(await box.isVisible(), true);
});

test("a first turn that says nothing opens the chat all the same", async (t) => {
  const { create, fill, standin, store, box, hears } = await start(t, { hello: null });
  await fill();
  await create.click();
  await until("the app is done", () => store.pages.setups().length === 0 && store.projects().length === 1);
  await hears();
  const { threadId } = store.projects()[0];
  standin.threads.get(threadId)!.end("interrupted");
  standin.push(threadId);
  await box.waitFor();
});

test("nobody waits longer than a minute for a hello", async (t) => {
  const { page, fresh, create, fill, steps, store, link, box, hears } = await start(t, { hello: null, before: clock });
  await fill();
  const begins = await still({ page, hears });
  await create.click();
  await until("the app is done", () => store.pages.setups().length === 0 && store.projects().length === 1);
  await until("it waits for the hello", async () => (await steps()).at(-1) === "working Coordinator");
  await until("the app has read its thread", () => link.ready(store.projects()[0].id, null));
  // The page looks at the minute again whenever it hears something. So it hears all there is before the minute ends, and only the minute is left.
  for (const at of [0, 30_000, 59_000]) {
    if (at) await page.clock.pauseAt(begins + at);
    await hears();
    assert.equal(await box.isVisible(), false, `after ${at / 1000} s`);
  }
  await page.clock.pauseAt(begins + 60_000);
  await box.waitFor();
});

for (const size of ["wide", "phone"] as const) {
  test(`a project that's made before the page hears of its setup waits for the hello all the same (${size})`, async (t) => {
    const { page, fresh, create, fill, steps, view, standin, store, link, box, hears } = await start(t, { size, threads: mockup(), hello: null });
    await fresh();
    await fill();
    const tell = silence(t, store, link);
    await create.click();
    await until("the app is done", () => store.pages.setups().length === 0 && store.projects().some(({ name }) => name === "Picnic Club"));
    assert.deepEqual(await steps(), [], "the page knows nothing yet");
    tell();
    await until("it waits for the hello", async () => (await steps()).at(-1) === "working Coordinator");
    await hears();
    assert.deepEqual([await steps(), await box.isVisible()], [["done Folder", "done T3 project", "working Coordinator"], false]);
    if (size === "wide") assert.equal(await page.locator("#where").textContent(), "Setting up Picnic Club");
    const { threadId } = store.projects().find(({ name }) => name === "Picnic Club")!;
    standin.threads.get(threadId)!.says(HELLO).end();
    standin.push(threadId);
    await view.locator(".hello .msg.them").waitFor();
  });

  for (const [what, told] of [["the hello", true], ["the last step, if the page never heard of the setup", false]] as const) test(`an answer to Create that comes after everything else opens ${what} (${size})`, async (t) => {
    const { page, fresh, create, fill, steps, view, standin, store, link, box, hears } = await start(t, { size, threads: mockup(), hello: told ? HELLO : null });
    await fresh();
    await fill();
    let go = () => {};
    const late = new Promise<void>((resolve) => { go = resolve; }), quiet = told ? null : silence(t, store, link);
    await page.route("**/api/new", async (route) => { const response = await route.fetch({ timeout: LIMIT }); await late; await route.fulfill({ response }); });
    await create.click();
    const made = () => store.projects().find(({ name }) => name === "Picnic Club");
    await until("the app is done", () => store.pages.setups().length === 0 && made() !== undefined);
    quiet?.();
    await until("the app has read its thread", () => link.ready(made()!.id, null));
    if (told) await until("the hello has come", () => standin.threads.get(made()!.threadId)!.items.length > 1);
    await hears();
    go();
    // Nothing else happens in the app, so nothing else can put it right.
    if (told) await view.locator(".hello .msg.them").waitFor();
    else await until("it waits for the hello", async () => (await steps()).at(-1) === "working Coordinator");
    assert.equal(await box.isVisible(), told);
  });
}

test("a hello longer than the screen shows from its beginning", async (t) => {
  const { create, fill, view, page } = await start(t, { hello: `I’m ready.\n\n${"Here is what I’d start with, and why it helps.\n\n".repeat(40)}` });
  await fill();
  await create.click();
  await view.locator(".hello .msg").waitFor();
  const top = () => page.evaluate(() => document.querySelector("#view .hello .msg")!.getBoundingClientRect().top - document.querySelector("#view")!.getBoundingClientRect().top);
  await until("it shows from its beginning", async () => (await top()) >= 0 && (await top()) < 60);
  await pause(400);
  assert.ok((await top()) >= 0 && (await top()) < 60, `${await top()}`);
});

describe("on every screen", { concurrency: 4 }, () => {
  for (const size of Object.keys(SIZES) as Size[]) {
    test(`${size}: the form, a failed setup and the hello fit`, async (t) => {
      const { page, fresh, create, fill, view, standin } = await start(t, { size, threads: mockup(), still: true });
      const fits = async (name: string) => { assert.deepEqual(await sideways(page), [], name); await picture(page, `${size}-${name}`); };
      let fails = true;
      standin.before = (what) => { if (what === "thread.create" && fails) throw new Declined("no"); };
      await fresh();
      await fill();
      await fits("new-project");
      await create.click();
      await button(view, "Try again").waitFor();
      await fits("setup-failed");
      assert.equal(await page.locator(isPhone(size) ? ".setup canvas" : "#host canvas").getAttribute("data-mood"), "needs");
      if (isPhone(size)) {
        await button(page, "Back").click();
        await page.locator("#list").waitFor();
        assert.equal(await page.locator("#groups .project, #groups .need", { hasText: "Picnic Club" }).count(), 1);
        await fits("home-setup");
        await page.locator("#groups .project, #groups .need", { hasText: "Picnic Club" }).click();
      }
      fails = false;
      await button(view, "Try again").click();
      await view.locator(".hello").waitFor();
      await fits("created");
    });
  }
});
