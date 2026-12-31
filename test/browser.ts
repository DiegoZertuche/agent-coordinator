// Clicks through the page in the installed Chrome. The server is real, T3 is the stand-in.
// Run: npm run test:browser. With PICTURES=<folder> it also saves what each size looks like.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { Refused, Unreachable } from "../src/t3.ts";
import { SignedOut } from "../src/device.ts";
import { SIZES, isPhone, sideways, type Size } from "./look.ts";
import { LIMIT, PICTURE, holding, open, picture, scrollTo, until } from "./page.ts";
import { mockup, months, words } from "./samples.ts";
import { Thread } from "./threads.ts";


describe("the page", { concurrency: 4 }, () => {
  for (const size of Object.keys(SIZES) as Size[]) {
    test(`${size}: looks like the mockup, with nothing sideways, no errors and no outside requests`, async (t) => {
      const { page } = await open(t, mockup(), { size, still: true });
      assert.equal(await page.evaluate(() => innerWidth), SIZES[size][0]);
      assert.equal(await page.locator("#title").textContent(), "Projects");
      assert.equal(await page.locator("canvas[data-mood=needs]").first().isVisible(), true);
      assert.deepEqual(await sideways(page), []);
      await picture(page, `${size}-1-home`);
      await page.locator("[data-project=postcard]").click();
      await page.getByText("So much better already.").waitFor();
      assert.deepEqual(await sideways(page), []);
      await picture(page, `${size}-2-chat`);
      if (isPhone(size)) await page.locator("#back").click();
      await page.locator("[data-project=juniper]").first().click();
      await page.locator("#view .ask").waitFor();
      await picture(page, `${size}-3-needs-you`);
    });

    test(`${size}: months of history, up to its beginning`, async (t) => {
      const thread = new Thread();
      const app = await open(t, { juniper: thread }, { size, still: true });
      const { page, view, standin } = app;
      Object.assign(thread, months(app.dir), { projectId: "home-juniper" });
      standin.push("juniper");
      if (isPhone(size)) await page.locator("[data-project=juniper]").click();
      await page.getByText("So much better already.").waitFor();
      await page.locator("#view img[src^='blob:']").waitFor({ state: "attached" });
      assert.deepEqual(await sideways(page), []);
      await until("the first message shows", async () => {
        await view.evaluate((el) => { el.scrollTop = 0; });
        return page.getByText("How is part 1 going?", { exact: true }).isVisible();
      });
      assert.deepEqual(await sideways(page), []);
      const text = (await view.textContent())!;
      for (const hidden of ["SECRET", "Nothing for you.", "The worker for part", "Every morning"]) assert.equal(text.includes(hidden), false, hidden);
      await scrollTo(page.locator("#view img[src^='blob:']"));
      await picture(page, `${size}-4-picture`);
      await scrollTo(page.locator("#view table").last());
      await picture(page, `${size}-5-table`);
    });
  }

  test("signing in: the code leaves the address bar, and a reload stays signed in", async (t) => {
    const { page, base, web } = await open(t, mockup());
    assert.equal(page.url(), `${base}/`);
    await page.reload();
    await page.locator(".project").first().waitFor();
    await page.evaluate(() => localStorage.removeItem("token"));
    await page.reload();
    await page.getByText("This page isn’t signed in. Run npm start for a new link.").waitFor();
    assert.equal(await page.locator("#box").isVisible(), false);
    await page.goto(web.signInLink()); // only the part after the # differs, so the page isn't loaded again
    await page.locator(".project").first().waitFor();
    assert.equal(page.url(), `${base}/`);
  });

  for (const how of ["comes too late", "gets lost"]) test(`signing in on the Mac: an answer that ${how} does no harm, also in a page that was in and is used meanwhile`, async (t) => {
    const { page, web, store, box, sent } = await open(t, { mine: new Thread().ask("One").says("Two.").end() }, { before: (page) => page.clock.install() });
    const [{ id }] = store.devices.list();
    let tries = 0;
    /** The app takes the first try, and its answer never comes. The second one waits until the page has been used. */
    let go = () => {};
    const used = new Promise<void>((resolve) => { go = resolve; });
    await page.route("**/api/signin", async (route) => {
      if (++tries === 1) {
        await route.fetch({ timeout: LIMIT });
        if (how === "gets lost") await route.abort();
      } else {
        await used;
        await route.continue().catch(() => {}); // the page may have given it up
      }
    });
    await page.evaluate((hash) => { location.hash = hash; }, new URL(web.signInLink()).hash);
    await until("the app has taken it", () => tries === 1);
    if (how === "comes too late") {
      await until("the app knows another token", () => page.evaluate(async () => (await fetch("/api/devices", { headers: { "x-page-token": localStorage.token } })).status === 401));
      await page.clock.fastForward(6_000);
    }
    await until("it tries again", () => tries > 1);
    await box.fill("Still me");
    await page.locator("#send").click();
    await until("that wasn't taken", () => page.locator("#note, #line").filter({ hasText: /Not sent|connected|signed in/ }).first().isVisible());
    go();
    await until("it's in again", () => page.evaluate(async () => (await fetch("/api/devices", { headers: { "x-page-token": localStorage.token } })).status === 200));
    await until("and says nothing more about it", async () => !/signed in|connected/.test((await page.locator("#line").textContent())!));
    assert.deepEqual(store.devices.list().map((device) => device.id), [id]);
    assert.deepEqual([await box.inputValue(), sent().length], ["Still me", 0], "what couldn't be sent is still in the box");
  });

  test("signing in on the Mac: a page that was in, and is loaded again before its answer came, is still in", async (t) => {
    const { page, web, store } = await open(t, { mine: new Thread().ask("One").says("Two.").end() });
    const [{ id }] = store.devices.list(), before = await page.evaluate(() => localStorage.token);
    let taken = false;
    await page.route("**/api/signin", async (route) => { await route.fetch({ timeout: LIMIT }); taken = true; }, { times: 1 });
    await page.evaluate((hash) => { location.hash = hash; }, new URL(web.signInLink()).hash);
    await until("the app has taken it", () => taken);
    await page.reload();
    await page.locator(".project").first().waitFor();
    assert.notEqual(await page.evaluate(() => localStorage.token), before);
    assert.deepEqual(store.devices.list().map((device) => device.id), [id]);
  });

  // What a page asked with a sign-in that it no longer has can be refused later than it signs in again.
  for (const by of ["a new link", "another tab"]) test(`signing in again on the Mac with ${by}: a late no to what was asked before signs nothing out`, async (t) => {
    const { page, web, base, box, sent, line } = await open(t, { mine: new Thread().ask("One").says("Two.").end() });
    const old = await page.evaluate(() => localStorage.token), before = await holding(page, "**/send");
    await box.fill("Still me");
    await page.locator("#send").click();
    await before.asked;
    const isIn = page.waitForResponse((response) => response.url().endsWith("/api/live") && response.request().headers()["x-page-token"] !== old && response.ok());
    if (by === "another tab") await (await page.context().newPage()).goto(web.signInLink());
    else await page.evaluate((hash) => { location.hash = hash; }, new URL(web.signInLink()).hash);
    await isIn;
    await until("it says that it's in", async () => (await line.textContent()) === "");
    assert.equal(await before.go(), 401);
    await line.filter({ hasText: /Not sent|signed in/ }).waitFor();
    assert.equal(await line.textContent(), "Not sent. Your message is still here.");
    await page.locator("#send").click();
    await until("it's sent, and gone from the box", async () => sent().length === 1 && (await box.inputValue()) === "");
    assert.equal(page.url(), `${base}/`);
  });

  for (const from of ["the live data", "a message from before it connected again"]) test(`signed out elsewhere: the page says so at once if it hears it from ${from}, and is in again once another tab is`, async (t) => {
    const { page, web, store, box, line } = await open(t, { mine: new Thread().ask("One").says("Two.").end() });
    const [{ id }] = store.devices.list(), live = "**/api/live", out = line.filter({ hasText: "This page isn’t signed in. Run npm start for a new link." });
    if (from === "the live data") store.devices.out(id);
    else {
      const before = await holding(page, "**/send");
      await box.fill("Still me");
      await page.locator("#send").click();
      await before.asked;
      const again = page.waitForResponse(live);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await again;
      await page.route(live, (route) => route.abort());
      store.devices.out(id);
      assert.equal(await before.go(), 401);
    }
    await out.waitFor();
    await page.unroute(live);
    await (await page.context().newPage()).goto(web.signInLink());
    await until("it's in again", async () => !/signed in|connect/.test((await line.textContent())!));
  });

  test("opens at the first unread message", async (t) => {
    const thread = new Thread();
    for (let i = 1; i <= 20; i++) thread.ask(`Question ${i}?`).says(`Answer ${i}.\n\n${words(3)}`).end();
    thread.seen = thread.items[29].item.completedAt.epochMilliseconds; // answer 15
    const { top } = await open(t, { mine: thread });
    const at = (await top("Answer 16."))!;
    assert.ok(at >= 0 && at < 60, `answer 16 is ${at} from the top`);
  });

  test("opens at the end if nothing is unread", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end();
    thread.seen = thread.now + 1;
    const { end } = await open(t, { mine: thread });
    assert.ok((await end()) < 2);
  });

  test("marks it seen only while the page is visible", async (t) => {
    const thread = new Thread().ask("One").says("First.").end();
    const { page, standin, seen, says } = await open(t, { mine: thread });
    const telling = new Set<unknown>();
    page.on("request", (request) => { if (request.url().endsWith("/seen")) telling.add(request); });
    for (const over of ["requestfinished", "requestfailed"] as const) page.on(over as "requestfinished", (request) => { telling.delete(request); });
    await until("seen", () => seen() > 0);
    await page.evaluate(() => { (window as any).away = true; document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForTimeout(150);
    await until("nothing from before is still on its way", () => telling.size === 0);
    const count = seen();
    thread.ask("Two").says("Second.").end();
    standin.push("mine");
    await page.waitForTimeout(300);
    assert.equal(seen(), count);
    await page.evaluate(() => { (window as any).away = false; document.dispatchEvent(new Event("visibilitychange")); });
    await says("Second.").waitFor();
    await until("seen again", () => seen() > count);
  });

  test("scrolling up loads older messages, and the one being read stays in place", async (t) => {
    const thread = new Thread();
    for (let i = 1; i <= 80; i++) thread.ask(`Question ${i}?`).says(`Answer ${i}.\n\n${words(2)}`).end();
    thread.from = 100;
    const { page, view, top, says } = await open(t, { mine: thread });
    assert.equal(await says("Question 51?").count(), 1);
    assert.equal(await says("Question 50?").count(), 0);
    await view.evaluate((el) => { el.scrollTop = 30; });
    const before = await top("Question 51?");
    await says("Question 50?").waitFor({ state: "attached" });
    await page.waitForTimeout(100);
    assert.equal(await top("Question 51?"), before);
  });

  test("a new reply while reading older ones doesn't move the page", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end().ask("Two");
    const { standin, top, scroll, says } = await open(t, { mine: thread });
    await scroll(-600);
    const before = await top("Line 30.");
    thread.says(`New reply.\n\n${words(30, "More")}`).end();
    standin.push("mine");
    await says("New reply.").waitFor({ state: "attached" });
    assert.equal(await top("Line 30."), before);
  });

  test("at the end, a long new reply shows from its beginning, also while it grows", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end().ask("Two");
    const { page, standin, top, end } = await open(t, { mine: thread });
    assert.ok((await end()) < 2);
    thread.says(`New reply.\n\n${words(2, "More")}`, { streaming: true });
    for (const n of [2, 6, 12, 30]) {
      thread.update({ text: `New reply.\n\n${words(n, "More")}` });
      standin.push("mine");
      await page.locator("p", { hasText: `More ${n}.` }).waitFor({ state: "attached" });
      if (n === 2) assert.ok((await end()) < 2);
    }
    const at = (await top("New reply."))!;
    assert.ok(at >= 0 && at < 60, `the reply starts ${at} from the top`);
  });

  test("selected text stays selected while another message changes", async (t) => {
    const thread = new Thread().ask("One").says("Pick these words.").end().ask("Two").says("Growing.\n\nMore.", { streaming: true });
    const { page, standin, says } = await open(t, { mine: thread });
    await page.evaluate(() => {
      const el = [...document.querySelectorAll("#view p")].find((el) => el.textContent === "Pick these words.")!;
      getSelection()!.selectAllChildren(el);
    });
    thread.update({ text: "Growing.\n\nMore and more." });
    standin.push("mine");
    await says("More and more.").waitFor();
    assert.equal(await page.evaluate(() => String(getSelection())), "Pick these words.");
  });

  test("Enter sends, Shift+Enter makes a new line, and a letter in progress doesn't send", async (t) => {
    const { page, box, sent, says } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    await box.fill("Hello");
    await box.press("Shift+Enter");
    await box.pressSequentially("there");
    await box.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
    await page.waitForTimeout(100);
    assert.equal(sent().length, 0);
    await box.press("Enter");
    await says("Hello").waitFor();
    assert.deepEqual(sent().map((command) => command.text), ["Hello\nthere"]);
    assert.equal(await box.inputValue(), "");
  });

  test("the box empties only once T3 has the message, and trying again doesn't send it twice", async (t) => {
    const { page, standin, box, sent, line, says } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    standin.problem = new Unreachable("off");
    await box.fill("Keep me");
    await box.press("Enter");
    await line.getByText("Not sent. Your message is still here.").waitFor();
    assert.equal(await box.inputValue(), "Keep me");
    standin.problem = null;
    await page.reload(); // a retry after a reload is still the same message
    await until("ready", async () => (await box.inputValue()) === "Keep me");
    await box.press("Enter");
    await says("Keep me").waitFor();
    await until("empty", async () => (await box.inputValue()) === "");
    assert.equal(new Set(sent().map((command) => command.messageId)).size, 1);
  });

  test("a message that arrived although the answer got lost doesn't stay in the box", async (t) => {
    const { standin, box, sent, says } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    standin.dropAfterDispatch = true;
    await box.fill("Only once");
    await box.press("Enter");
    await says("Only once").waitFor();
    await until("empty", async () => (await box.inputValue()) === "");
    assert.equal(new Set(sent().map((command) => command.messageId)).size, 1);
    assert.equal(await says("Only once").count(), 1);
  });

  test("a message too long for T3 stays in the box and says so", async (t) => {
    const { box, line, sent, says } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    await box.fill("x".repeat(120_001));
    await box.press("Enter");
    await line.getByText("Too long for T3. Shorten it, or send it in parts.").waitFor();
    assert.equal((await box.inputValue()).length, 120_001);
    assert.equal(sent().length, 0);
    await box.fill("Short");
    await box.press("Enter");
    await says("Short").waitFor();
  });

  test("each project keeps its own draft, also after a reload", async (t) => {
    const { page, box } = await open(t, mockup());
    await page.locator("[data-project=postcard]").click();
    await box.fill("For postcard");
    await page.locator("[data-project=lantern]").click();
    assert.equal(await box.inputValue(), "");
    await box.fill("For lantern");
    await page.reload();
    await until("lantern's draft", async () => (await box.inputValue()) === "For lantern");
    await page.locator("[data-project=postcard]").click();
    assert.equal(await box.inputValue(), "For postcard");
  });

  test("while it works there are dots and Stop, also with text in the box", async (t) => {
    const { page, box, standin, says } = await open(t, { mine: new Thread().ask("One").tool() });
    await box.fill("Half a thought");
    await page.getByRole("button", { name: "Stop" }).click();
    await says("Stopped.").or(page.getByText("Stopped.")).first().waitFor();
    await page.locator(".typing").waitFor({ state: "detached" });
    assert.equal(await box.inputValue(), "Half a thought");
    assert.equal(standin.calls.filter((call) => call[1]?.type === "run.interrupt").length, 1);
  });

  test("earlier text opens and closes with a click", async (t) => {
    const { page } = await open(t, { mine: new Thread().ask("One").says("I looked first.\n\nThen I thought.").tool().says("Done.").end() });
    const fold = page.getByRole("button", { name: "Earlier in this reply" }), text = page.getByText("Then I thought.");
    assert.equal(await text.isVisible(), false);
    await fold.click();
    assert.equal(await text.isVisible(), true);
    await fold.click();
    assert.equal(await text.isVisible(), false);
  });

  test("live text that wasn't the final reply folds without moving what is being read", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end().ask("Two").says(words(12, "Live"), { streaming: true });
    const { page, standin, top, scroll } = await open(t, { mine: thread });
    const before = await top("Live 9.");
    thread.update({ streaming: false }).tool();
    standin.push("mine");
    const fold = page.getByRole("button", { name: "Earlier in this reply" });
    await fold.waitFor({ state: "attached" });
    assert.equal(await top("Live 9."), before, "it's still on the screen");
    await scroll(-2500);
    await until("folded", async () => (await fold.getAttribute("aria-expanded")) === "false");
    const line = await top("Line 5.");
    await page.waitForTimeout(100);
    assert.equal(await top("Line 5."), line);
  });

  test("a held message waits visibly until Send now", async (t) => {
    const thread = new Thread().ask("One").says("First.").end("interrupted").queue("Later please", { held: true });
    const { page, standin, says } = await open(t, { mine: thread });
    assert.match((await says("Later please").textContent())!, /Waiting/);
    await page.getByRole("button", { name: "Send now" }).click();
    await until("sent on", () => standin.calls.some((call) => call[1]?.type === "queue.resume"));
  });

  test("when it needs an answer: red robot, one line, and a link to the thread in T3", async (t) => {
    const { page } = await open(t, mockup());
    assert.equal(await page.locator("[data-project=juniper] canvas").getAttribute("data-mood"), "needs");
    assert.equal(await page.locator("#host canvas").getAttribute("data-mood"), "needs");
    assert.equal(await page.locator("#view .q").textContent(), "When should reminders go out?");
    assert.equal(await page.getByRole("link", { name: "Answer in T3" }).getAttribute("href"), "t3code://threads/env-1/thread-juniper");
  });

  test("the menu opens the project in T3", async (t) => {
    const { page } = await open(t, mockup());
    await page.locator("[data-project=lantern]").click();
    await page.locator("#listdots").click();
    assert.equal(await page.getByRole("menuitem", { name: "Open in T3" }).getAttribute("href"), "t3code://threads/env-1/thread-lantern");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#menu").isVisible(), false);
  });

  test("a file's name copies its path", async (t) => {
    const { page } = await open(t, { mine: new Thread().ask("One").says("It’s in [the notes](/Users/someone/work/notes.md).").end() }, {
      before: (page) => page.context().grantPermissions(["clipboard-read", "clipboard-write"]),
    });
    await page.locator("button.file").click();
    await page.getByText("Path copied").waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "/Users/someone/work/notes.md");
  });

  for (const [text, problem] of [
    ["T3 isn’t running. Trying again.", new Unreachable("off")],
    ["Not connected. Reconnecting.", new Error("cut")],
    ["T3 signed this page out. Run npm run pair.", new SignedOut("revoked")],
    ["T3 has changed too much for this page. Use T3 for now.", new Refused("9")],
  ] as const) {
    test(`says "${text}" and recovers by itself`, async (t) => {
      const { standin, line, box } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
      await box.fill("Still here");
      standin.problem = problem;
      standin.drop();
      await line.getByText(text).waitFor();
      assert.equal(await box.inputValue(), "Still here");
      standin.problem = null;
      await until("the line is gone", async () => !(await line.isVisible()));
      assert.equal(await box.inputValue(), "Still here");
    });
  }

  test("says when T3 has another version, and works on", async (t) => {
    const { standin, line, says } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    standin.version = "0.1.17";
    standin.drop();
    await line.getByText("T3 is 0.1.17 now. This page was made for 0.1.18.").waitFor();
    assert.equal(await says("First.").isVisible(), true);
  });

  test("says when the app itself is gone", async (t) => {
    const { page, line } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    await page.context().setOffline(true);
    await page.evaluate(() => fetch("/").catch(() => {}));
    await page.context().setOffline(false);
    await page.route("**/api/live", (route) => route.abort());
    await page.reload();
    await page.getByText("Not connected. Reconnecting.").first().waitFor();
    await page.unroute("**/api/live");
    await page.locator(".project").waitFor();
    await until("the line is gone", async () => !(await line.isVisible()));
  });

  test("says when the thread isn't in its T3 project any more", async (t) => {
    const thread = new Thread().ask("One").says("First.").end();
    const { standin, page } = await open(t, { mine: thread });
    thread.projectId = "somewhere-else";
    standin.push("mine");
    await page.getByText("This thread has moved in T3. Open it there.").waitFor();
    assert.equal(await page.getByText("First.").count(), 0);
  });

  test("a thread deleted in T3 is said to be gone, the other projects go on, and a removed project disappears", async (t) => {
    const { page, standin, store, says, box } = await open(t, mockup());
    await page.locator("[data-project=lantern]").click();
    standin.remove("lantern");
    await page.getByText("This thread is gone in T3. To take it off the list: npm run remove -- --name 'lantern'").waitFor();
    assert.equal(await box.isVisible(), false);
    store.removeProject("lantern");
    await page.locator("[data-project=lantern]").waitFor({ state: "detached" });
    await page.locator("[data-project=postcard]").click();
    await says("Found it.").waitFor();
    assert.equal(await page.locator("#line").isVisible(), false);
  });

  test("a new connection to the app doesn't move the page", async (t) => {
    const thread = new Thread();
    for (let i = 1; i <= 15; i++) thread.ask(`Question ${i}?`).says(`Answer ${i}.\n\n${words(3)}`).end();
    thread.seen = thread.now + 1;
    const { page, end, scroll, top, hears } = await open(t, { mine: thread });
    const again = async () => {
      const live = page.waitForResponse("**/api/live");
      await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "token", newValue: localStorage.getItem("token") })));
      await live;
      await hears();
    };
    await again();
    assert.ok((await end()) < 2, "still at the end");
    await scroll(-900);
    const before = await top("Question 14?");
    await again();
    assert.equal(await top("Question 14?"), before);
  });

  test("with everything read it opens at the end, also when older messages load by themselves", async (t) => {
    const thread = new Thread();
    for (let i = 1; i <= 60; i++) thread.ask(`Question ${i}?`).says(`Answer ${i}.\n\n${words(2)}`).end();
    for (let i = 1; i <= 8; i++) thread.ask("The worker is done.", { from: "agent" }).tool().says("Nothing for you.").end();
    thread.ask("Last question?").says("Latest answer.").end();
    thread.seen = thread.now + 1;
    thread.from = thread.items.length - 6;
    const { page, says, end } = await open(t, { mine: thread });
    await says("Answer 60.").waitFor({ state: "attached" });
    await page.waitForTimeout(300);
    assert.ok((await end()) < 2, `${await end()} from the end`);
  });

  for (const size of ["wide", "phone"] as const) {
    test(`${size}: a reply that grows line by line still shows from its beginning`, async (t) => {
      const thread = new Thread().ask("One").says(words(20)).end().ask("Two");
      const { page, standin, top } = await open(t, { mine: thread }, { size });
      if (isPhone(size)) await page.locator("[data-project=mine]").click();
      thread.says("New reply.\n\nIt grows.", { streaming: true });
      for (let n = 1; n <= 20; n++) {
        thread.update({ text: `New reply.\n\n${words(n, "More")}` });
        standin.push("mine");
        await page.locator("p", { hasText: `More ${n}.` }).waitFor({ state: "attached" });
      }
      thread.update({ streaming: false }).end();
      standin.push("mine");
      await page.locator(".typing").waitFor({ state: "detached" });
      const at = (await top("New reply."))!;
      assert.ok(at >= 0 && at < 60, `the reply starts ${at} from the top`);
    });
  }

  test("whoever reads the end of a growing reply stays there", async (t) => {
    const thread = new Thread().ask("One").says(words(30, "More"), { streaming: true });
    const { page, standin, scroll, end } = await open(t, { mine: thread });
    await scroll(9999);
    for (const n of [31, 32]) {
      thread.update({ text: words(n, "More") });
      standin.push("mine");
      await page.locator("p", { hasText: `More ${n}.` }).waitFor({ state: "attached" });
      assert.ok((await end()) < 2);
    }
    thread.update({ streaming: false }).end();
    standin.push("mine");
    await page.locator(".typing").waitFor({ state: "detached" });
    assert.ok((await end()) < 2);
  });

  test("many tabs and new connections don't block the app", async (t) => {
    const app = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    const look = (page: Page, away: boolean) => page.evaluate((away) => { (window as any).away = away; document.dispatchEvent(new Event("visibilitychange")); }, away);
    let last = app.page;
    for (let i = 0; i < 8; i++) {
      await look(last, true);
      last = await app.page.context().newPage();
      await last.addInitScript(() => { (window as any).away = false; Object.defineProperty(document, "visibilityState", { get: () => ((window as any).away ? "hidden" : "visible") }); });
      await last.goto(app.web.signInLink());
      await last.locator(".msg", { hasText: "First." }).waitFor();
    }
    for (let i = 0; i < 8; i++) await last.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "token", newValue: localStorage.getItem("token") })));
    await last.locator("#text").fill("From the last tab");
    await last.locator("#text").press("Enter");
    await last.locator(".msg", { hasText: "From the last tab" }).waitFor();
    await look(app.page, false);
    await app.says("From the last tab").waitFor();
    assert.equal(await app.line.isVisible(), false);
  });

  test("a picture saved again under the same name shows its new version", async (t) => {
    const thread = new Thread().ask("One");
    const { page, dir, standin } = await open(t, { mine: thread });
    const text = `![The page](<${dir}/work/the new page.png>)`, pictures = page.locator("#view img[src^='blob:']");
    thread.says(`Before.\n\n${text}`).end();
    standin.push("mine");
    await pictures.first().waitFor();
    copyFileSync(new URL("./picture-tall.png", import.meta.url), join(dir, "work", "the new page.png"));
    thread.ask("Fix it").says(`Fixed.\n\n${text}`).end();
    standin.push("mine");
    await until("both pictures", async () => (await pictures.evaluateAll((all) => all.filter((img) => (img as HTMLImageElement).naturalWidth > 0).length)) === 2);
    const [first, second] = await pictures.evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth));
    assert.notEqual(first, second);
  });

  test("a growing message box keeps the end of the chat in view", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end();
    thread.seen = thread.now + 1;
    const { page, box, end, standin, says } = await open(t, { mine: thread });
    await box.pressSequentially("a");
    for (let i = 0; i < 5; i++) { await box.press("Shift+Enter"); await box.pressSequentially("b"); }
    assert.ok((await end()) < 2, `${await end()} from the end`);
    thread.ask("Two").says("A new reply.").end();
    standin.push("mine");
    await says("A new reply.").waitFor();
    assert.ok((await end()) < 2);
    await page.context().setOffline(false);
  });

  test("a status line that comes and goes keeps the end of the chat in view", async (t) => {
    const thread = new Thread().ask("One").says(words(40)).end();
    thread.seen = thread.now + 1;
    const { end, standin, line } = await open(t, { mine: thread });
    standin.problem = new Unreachable("off");
    standin.drop();
    await line.getByText("T3 isn’t running.").waitFor();
    assert.ok((await end()) < 2);
  });

  test("two tabs share a draft, and what one sends leaves the other", async (t) => {
    const { page, box, web, sent } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    await box.fill("Deploy it now");
    const second = await page.context().newPage();
    await second.goto(web.signInLink());
    const other = second.locator("#text");
    await until("the draft", async () => (await other.inputValue()) === "Deploy it now");
    await other.press("End");
    await other.pressSequentially("!");
    await until("the change", async () => (await box.inputValue()) === "Deploy it now!");
    await box.press("Enter");
    await until("sent", () => sent().length === 1);
    await until("empty", async () => (await other.inputValue()) === "" && (await box.inputValue()) === "");
    await other.press("Enter");
    await second.waitForTimeout(100);
    assert.equal(sent().length, 1);
  });

  test("when the sign-in has run out in an open page, sending says so and keeps the text", async (t) => {
    const { box, line, time } = await open(t, { mine: new Thread().ask("One").says("First.").end() });
    time.shift = 31 * 24 * 3600_000;
    await box.fill("Keep me");
    await box.press("Enter");
    await line.getByText("This page isn’t signed in. Run npm start for a new link.").waitFor();
    assert.equal(await box.inputValue(), "Keep me");
  });

  for (const size of ["wide", "phone"] as const) {
    test(`${size}: without projects there's New project, and one that's added shows at once`, async (t) => {
      const { page, standin, store, box, says } = await open(t, {}, { size });
      await (size === "wide" ? page.getByRole("heading", { name: "Who should do it?" }) : page.getByRole("button", { name: "New project" })).waitFor();
      assert.equal(await box.isVisible(), false);
      assert.deepEqual(await sideways(page), []);
      await picture(page, `${size}-6-no-projects`);
      store.addProject(standin.add("first", new Thread().ask("One").says("Hello.").end()));
      await page.locator("[data-project=first]").click();
      await says("Hello.").waitFor();
      assert.equal(await box.isVisible(), true);
    });
  }

  test("phone: list, chat and back, also with the browser's own back button", async (t) => {
    const { page, box, says } = await open(t, mockup(), { size: "phone" });
    const list = page.locator("#list");
    assert.equal(await box.isVisible(), false);
    await page.locator("#listdots").tap();
    await page.locator("#menu").waitFor(); // a tap's click can come a little later
    assert.deepEqual(await page.locator("#menu > :visible").allTextContents(), ["Instructions", "Devices and alerts", "Add a phone"]);
    await page.locator("#title").tap();
    assert.equal(await page.locator(".need").getByRole("link", { name: "Answer in T3" }).isVisible(), true);
    await page.locator("[data-project=lantern]").tap();
    await says("It’s up.").waitFor();
    assert.equal(await list.isVisible(), false);
    await page.locator("#back").tap();
    await list.waitFor();
    await page.locator("[data-project=postcard]").tap();
    await says("Found it.").waitFor();
    await page.reload();
    await says("Found it.").waitFor();
    await page.goBack();
    await list.waitFor();
    assert.equal(await box.isVisible(), false);
  });

  test("works with the keyboard alone", async (t) => {
    const { page, box, says, sent } = await open(t, mockup());
    await page.locator("[data-project=juniper]").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await says("Found it.").waitFor();
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.project), "postcard");
    await until("the box has focus", async () => { await page.keyboard.press("Tab"); return box.evaluate((el) => el === document.activeElement); });
    await page.keyboard.type("Typed");
    await page.keyboard.press("Enter");
    await until("sent", () => sent().length === 1);
    assert.equal(sent()[0].threadId, "thread-postcard");
    await page.locator("#listdots").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement!.textContent), "Instructions");
  });

  test("robots stand still when less motion is asked for, and move otherwise", async (t) => {
    const look = (page: Page) => page.locator("[data-project=juniper] canvas").evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    for (const still of [true, false]) {
      const { page } = await open(t, mockup(), { still });
      const empty = await page.locator("[data-project=juniper] canvas").evaluate((el) => Object.assign(document.createElement("canvas"), { width: (el as HTMLCanvasElement).width, height: (el as HTMLCanvasElement).height }).toDataURL());
      await until("it's drawn", async () => (await look(page)) !== empty);
      const one = await look(page);
      if (!still) { await until("it has moved", async () => (await look(page)) !== one); continue; }
      await page.waitForTimeout(300);
      assert.equal((await look(page)) === one, true);
    }
  });

  test("a narrower window shows the chat that was open", async (t) => {
    const { page, says } = await open(t, mockup());
    await page.locator("[data-project=lantern]").click();
    await page.setViewportSize({ width: 600, height: 800 });
    await page.locator(".phone").waitFor();
    assert.equal(await says("It’s up.").isVisible(), true);
    assert.deepEqual(await sideways(page), []);
    await page.locator("#back").click();
    await page.locator("#list").waitFor();
  });
});
