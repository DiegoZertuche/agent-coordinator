// The cards, tasks and threads in the installed Chrome. The server is real, T3 is the stand-in.
// Run: npm run test:browser. With PICTURES=<folder> it also saves what the screens look like.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ServerResponse } from "node:http";
import type { Locator, Page } from "playwright-core";
import { SIZES, isPhone, problemsOf, sideways, type Size } from "./look.ts";
import { LIMIT, atOnce, button, open, pause, picture, rest, scrollTo, tap, until } from "./page.ts";
import { after } from "./until.ts";
import { team, words } from "./samples.ts";
import { Thread } from "./threads.ts";

const LINE = "When should reminders go out? (The day before / That morning)";
/** Juniper's coordinator wants to run this. */
const wants = (command: string, more = {}) => new Thread().ask("Tidy up the old pictures.").wants({ input: command }, more);

/** The phone's tabs with a red dot. */
const dots = (page: Page) => page.locator("#tabs [role=tab]:has(.dot)").allTextContents();

describe("cards", { concurrency: 4 }, () => {
  test("a question: one tap, Undo, and waiting it out sends the answer as the user's message", async (t) => {
    const { threads, board } = team();
    const { page, sent, view, says, pass } = await open(t, threads, { board });
    const ask = view.locator(".ask"), settled = view.locator(".settled");
    assert.equal(await ask.locator(".q").textContent(), "When should reminders go out?");
    assert.equal(await ask.locator(".why").textContent(), "Most people book a week ahead, so I’d go with the day before.");
    assert.equal(await page.locator("[data-project=juniper] .says").textContent(), "When should reminders go out?");
    assert.equal(await page.locator("[data-project=juniper] canvas").getAttribute("data-mood"), "needs");
    assert.equal(await page.locator(".says").count(), 1);
    assert.equal((await view.textContent())!.includes("(The day before"), false, "the line stands on the page as its card only");
    await picture(page, "wide-question");

    await tap(button(ask, "That morning"));
    await settled.waitFor();
    assert.equal(await settled.locator("span").textContent(), "That morning");
    assert.equal(await ask.count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement!.textContent), "Undo");
    await tap(button(settled, "Undo"));
    await ask.waitFor();
    await pass();
    assert.deepEqual(sent(), []);

    await tap(button(ask, "The day before"));
    await settled.waitFor();
    await pause(300);
    assert.deepEqual(sent(), [], "not before the time is over");
    await pass();
    await says("The day before").last().waitFor();
    await until("the card is gone", async () => (await ask.count()) + (await settled.count()) === 0);
    assert.deepEqual(sent().map((message) => message.text), ["Reminder emails: The day before"]);
    assert.equal(await view.getByText(LINE).count(), 1, "answered, the line is plain text again");
    assert.equal(await page.locator(".says").count(), 0);
  });

  test("closing the page before the answer goes out changes nothing", async (t) => {
    const { threads, board } = team();
    const { page, sent, view, pass } = await open(t, threads, { board });
    await tap(button(view, "The day before"));
    await view.locator(".settled").waitFor();
    await page.close();
    await pause(300);
    assert.deepEqual(sent(), []);
    await pass();
    await until("it was sent", () => sent().length === 1);
    await pause(300);
    assert.deepEqual(sent().map((message) => message.text), ["Reminder emails: The day before"]);
  });

  test("two windows show the same, and only the first answer counts", async (t) => {
    const { threads, board } = team();
    const { page, sent, view, web, base, pass } = await open(t, threads, { board });
    const other = await page.context().newPage(), problems = problemsOf(other, base);
    await other.goto(web.signInLink());
    await button(other.locator("#view"), "That morning").waitFor();
    await button(view, "The day before").waitFor();
    await pause(450);
    const click = (page: Page, name: string) => page.evaluate((name) => ([...document.querySelectorAll("#view .btn")].find((el) => el.textContent === name) as HTMLElement).click(), name);
    // Neither answer gets to the app before both are given.
    let given = 0, go = () => {};
    const both = new Promise<void>((resolve) => { go = resolve; });
    await page.context().route("**/answer", async (route) => { if (++given === 2) go(); await both; await route.continue(); });
    await Promise.all([click(page, "The day before"), click(other, "That morning")]);
    await view.locator(".settled").waitFor();
    await until("both show the same", async () => (await view.locator(".settled span").textContent()) === (await other.locator("#view .settled span").textContent()));
    assert.deepEqual(sent(), []);
    await pass();
    await until("it was sent", () => sent().length === 1);
    await pause(300);
    assert.equal(sent().length, 1);
    assert.deepEqual(problems, []);
  });

  test("an answer that another window gave first is said, and so is a card that has just changed", async (t) => {
    const { threads, board } = team();
    const { page, sent, view, store } = await open(t, threads, { board });
    // The page doesn't hear of changes for a while, as with a slow connection.
    await page.route("**/answer", async (route) => { await answering; await route.continue(); });
    let go = () => {}, answering = new Promise<void>((resolve) => { go = resolve; });
    await tap(button(view, "The day before"));
    store.board.close("juniper", 1);
    go();
    await page.locator("#note").getByText("This has changed. Nothing was sent.").waitFor();
    await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);

    store.board.ask("juniper", 1, { text: "On Sundays too?", why: "Few people book then.", answers: ["Yes", "No"] });
    answering = new Promise<void>((resolve) => { go = resolve; });
    await tap(button(view, "Yes"));
    store.board.hold({ id: "elsewhere", projectId: "juniper", target: "q2", what: { link: null }, label: "No", due: Date.now() + 3_600_000 });
    go();
    await page.locator("#note").getByText("Already answered.").waitFor();
    assert.deepEqual(sent(), []);
  });

  test("an answer that T3 refused leaves the question open and says so", async (t) => {
    const { threads, board } = team();
    const { view, standin, says } = await open(t, threads, { board, hold: 100 });
    standin.refuse = "always";
    await tap(button(view, "The day before"));
    await view.getByText("Not sent. T3 refused it.").waitFor();
    standin.refuse = null;
    await tap(button(view, "That morning"));
    await says("That morning").last().waitFor();
    assert.equal(await view.locator(".ask").count(), 0);
  });

  test("a permission card shows the whole command, however long, and Allow once goes to T3", async (t) => {
    const command = `rm -rf old\n${Array.from({ length: 200 }, (_, i) => `mv "picture ${i}.png" ${"a-long-folder-name/".repeat(12)}${i}.png`).join("\n")}`;
    const { page, view, standin } = await open(t, { juniper: wants(command, { reason: "It’s outside the project’s folder." }) }, { hold: 100 });
    assert.equal(await view.locator(".q").textContent(), "Allow this command?");
    assert.equal(await view.locator(".ask pre").textContent(), command);
    assert.equal(await view.locator(".why").textContent(), "It’s outside the project’s folder.");
    assert.deepEqual(await view.locator(".ask .btn").allTextContents(), ["Allow once", "Deny"]);
    assert.deepEqual(await sideways(page), []);
    const pre = view.locator(".ask pre");
    assert.equal(await pre.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), true, "nothing is behind a scroll of its own");
    assert.equal(await pre.evaluate((el, last) => { const box = el.getBoundingClientRect(); return box.height > 200 * 20 && el.textContent!.endsWith(last); }, "199.png"), true);
    await tap(button(view, "Allow once"));
    await until("T3 has it", () => standin.took("runtime-request.respond").length === 1);
    assert.equal(standin.took("runtime-request.respond")[0].decision, "accept");
    await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);
  });

  test("Deny goes to T3 too, and characters that draw as nothing are named", async (t) => {
    const { page, view, standin } = await open(t, { juniper: wants("echo safe\u202e # evas; \u200b") }, { hold: 100 });
    await view.locator(".ask pre").waitFor();
    assert.deepEqual(await view.locator(".ask pre .named").allTextContents(), ["U+202E", "U+200B"]);
    await picture(page, "wide-named");
    await tap(button(view, "Deny"));
    await until("T3 has it", () => standin.took("runtime-request.respond").length === 1);
    assert.equal(standin.took("runtime-request.respond")[0].decision, "decline");
  });

  test("the keyboard never lands on another card's button when a card goes away", async (t) => {
    const thread = new Thread().ask("Go on.").wants({ input: "ls old" }).wants({ input: "rm -rf /everything" });
    const { page, view, standin } = await open(t, { juniper: thread }, { hold: 50 });
    await button(view, "Allow once").first().focus();
    thread.resolve();
    standin.push("juniper");
    await until("the first card is gone", async () => (await view.locator(".ask").count()) === 1);
    await page.keyboard.press("Enter");
    await pause(500);
    assert.deepEqual(standin.took("runtime-request.respond"), []);
    assert.equal(await view.locator(".ask pre").textContent(), "rm -rf /everything");
  });

  test("what a card can't show keeps the red line with its link to T3", async (t) => {
    const thread = new Thread().ask("Go on.").wants({ type: "file_change", fileName: "a.ts" });
    const { page, view } = await open(t, { juniper: thread });
    assert.equal(await view.locator(".ask .q").textContent(), "It's asking for permission.");
    assert.equal(await view.getByRole("link", { name: "Answer in T3" }).getAttribute("href"), "t3code://threads/env-1/thread-juniper");
    assert.equal(await view.locator(".ask button").count(), 0);
    assert.equal(await page.locator(".says").textContent(), "It's asking for permission.");
  });

  for (const size of ["wide", "phone"] as const) {
    test(`${size}: a permission card from a thread says whose it is and what it would allow`, async (t) => {
      const { threads, board } = team({ asking: false });
      const { page, view, standin } = await open(t, threads, { board, hold: 100, size, still: true });
      const command = `cd /work/juniper && npm install --save-exact left-pad@1.3.0 \\\n  && npm test -- --only checkout`;
      standin.threads.get("thread-layout")!.wants({ input: command }, { reason: "This installs a package from the internet." });
      standin.push("layout");
      if (size === "phone") await page.locator(".need .whose").tap();
      const ask = view.locator(".ask");
      await ask.waitFor();
      assert.equal(await ask.locator("button[data-open]").textContent(), "Fit checkout on a phone");
      assert.equal(await ask.locator("pre").textContent(), command);
      assert.deepEqual(await sideways(page), []);
      await pause(300);
      await picture(page, `${size}-permission`);
      await tap(button(ask, "Allow once"));
      await until("T3 has it", () => standin.took("runtime-request.respond").length === 1);
      assert.equal(standin.took("runtime-request.respond")[0].threadId, "thread-layout");
    });
  }

  test("a T3 question with a few answers is a card with what T3 says about each", async (t) => {
    const thread = new Thread().ask("Pick one.").wonders("Which colour?", [{ label: "Amber", description: "Warm and calm" }, { label: "Blue" }]);
    const { page, view, standin } = await open(t, { juniper: thread }, { hold: 100 });
    assert.equal(await view.locator(".q").textContent(), "Which colour?");
    assert.match((await view.locator(".ask").textContent())!, /Amber: Warm and calm/);
    const tapped = page.waitForRequest("**/answer");
    await tap(button(view, "Blue"));
    assert.ok((await tapped).postDataJSON().saw > 0, "the last news that the page had");
    await until("T3 has it", () => standin.took("runtime-request.respond").length === 1);
    assert.deepEqual(Object.values(standin.took("runtime-request.respond")[0].answers), ["Blue"]);
  });

  test("text that only looks like a question makes no card", async (t) => {
    const { threads, board } = team({ asking: false });
    threads.juniper.ask("And?").says(`Fine.\n\n${LINE}`).end();
    const { view, page } = await open(t, threads, { board });
    await view.getByText(LINE).waitFor();
    assert.equal(await page.locator(".ask, .says").count(), 0);
  });

  test("a button that has just moved ignores the tap, and works a moment later", async (t) => {
    const { threads, board } = team();
    const { view, page, standin, sent, scroll } = await open(t, threads, { board });
    threads.juniper.ask("Tell me more.").says(words(12, "It starts"), { streaming: true });
    standin.push("juniper");
    // A second card below leaves room for the first one to move in.
    standin.threads.get("thread-layout")!.wants({ input: Array.from({ length: 6 }, (_, i) => `echo ${i}`).join("\n") });
    standin.push("layout");
    await button(view, "Allow once").waitFor();
    await view.getByText("It starts 12.").waitFor();
    const first = button(view, "The day before");
    await scroll(10_000);
    await scroll(-100); // The user reads on from here, so the reply grows below and pushes the card down.
    await pause(500);
    let last = (await first.boundingBox())!.y;
    // Tapped by the page itself right after the move, and all in one moment. A busy computer can take so long that the tap rightly counts.
    await atOnce(page, async () => { for (let i = 1; i <= 3; i++) {
      const tapped = first.evaluate((el, last) => new Promise<number>((done, no) => {
        (function look() {
          if (!el.isConnected) return no(new Error("a tap counted while the card moved"));
          const { x, y } = el.getBoundingClientRect(), at = { bubbles: true, detail: 1, clientX: x + 20, clientY: y + 20 };
          if (y <= last) return requestAnimationFrame(look);
          el.dispatchEvent(new PointerEvent("pointerdown", at));
          el.dispatchEvent(new MouseEvent("click", at));
          done(y);
        })();
      }), last);
      threads.juniper.update({ text: `${words(12, "It starts")}${" It goes on for another whole line, and then for some more words after that.".repeat(i)}` });
      standin.push("juniper");
      last = await tapped;
    } });
    await pause(200);
    assert.equal(await view.locator(".settled").count(), 0, "no tap counted while it moved");
    threads.juniper.update({ streaming: false }).end();
    standin.push("juniper");
    await view.locator(".typing").waitFor({ state: "detached" }); // or the tap could come while this moves it once more
    await tap(first);
    await view.locator(".settled").waitFor();
    assert.deepEqual(sent(), []);
  });

  test("a second tap of a double tap never answers the next card", async (t) => {
    // The first card is just so much taller that the next one's button comes to where its own was. The third leaves room to scroll.
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `echo ${i}`).join("\n");
    const thread = new Thread().ask("Do all.").wants({ input: lines(4) }).wants({ input: "two" }).wants({ input: lines(40) });
    const { page, view } = await open(t, { juniper: thread });
    const allow = button(view, "Allow once"), first = allow.first();
    await first.waitFor();
    await view.evaluate((el) => { el.scrollTop = 0; });
    await rest(first);
    const box = (await first.boundingBox())!, at = [box.x + 30, box.y + box.height / 2] as const;
    await atOnce(page, async () => {
      await page.mouse.click(...at);
      await view.locator(".settled").waitFor();
      assert.equal(await allow.first().evaluate((el, [x, y]) => document.elementFromPoint(x, y) === el, at), true, "the next card's button is under the finger now");
      for (let i = 0; i < 3; i++) await page.mouse.click(...at);
    });
    await pause(300);
    assert.equal(await view.locator(".ask").count(), 2);
    assert.equal(await view.locator(".settled").count(), 1);
  });

  test("a card keeps its place when another one is answered", async (t) => {
    const thread = new Thread().ask("Do both.").wants({ input: "one" }).wants({ input: "two" });
    const { view } = await open(t, { juniper: thread });
    await tap(button(view, "Allow once").last());
    await view.locator(".settled").waitFor();
    assert.deepEqual(await view.locator(".ask, .settled").evaluateAll((els) => els.map((el) => el.className)), ["ask", "settled"]);
  });

  test("a card can be answered with the keyboard", async (t) => {
    const { threads, board } = team();
    const { page, view } = await open(t, threads, { board });
    await button(view, "The day before").focus();
    await page.keyboard.press("Enter");
    await view.locator(".settled").waitFor();
    await until("Undo can be pressed", () => page.evaluate(() => document.activeElement!.textContent === "Undo" && !(document.activeElement as HTMLButtonElement).disabled));
    await page.keyboard.press("Enter");
    await button(view, "The day before").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement!.textContent), "The day before");
  });

  test("a question's link and picture show on its card", async (t) => {
    const { threads, board } = team({ asking: false });
    const { page, view, store, dir } = await open(t, threads, { board });
    store.board.ask("juniper", 1, { text: "Is this the one?", why: "It’s the calmest.", answers: ["Yes", "No"], link: "https://example.com/a", picture: `${dir}/work/the new page.png` });
    await view.locator(".ask img[src^='blob:']").waitFor();
    assert.equal(await view.locator(".ask a").getAttribute("href"), "https://example.com/a");
    assert.equal(await view.locator(".ask a").getAttribute("target"), "_blank");
    assert.deepEqual(await sideways(page), []);
  });

  test("phone: home has one card for each question, and the answer stays there to undo", async (t) => {
    const { threads, board } = team({ two: true });
    const { page, sent, pass } = await open(t, threads, { board, size: "phone", still: true });
    assert.deepEqual(await page.locator("#groups .need .q").allTextContents(), ["When should reminders go out?", "Keep photos at full size?"]);
    assert.deepEqual(await page.locator(".rest .project .name").allTextContents(), ["coordinator-ui", "Lantern"]);
    assert.deepEqual(await sideways(page), []);
    await picture(page, "phone-two-need-you");
    await tap(button(page.locator("#groups"), "Full size"));
    const settled = page.locator("#groups .settled");
    await settled.waitFor();
    assert.equal(await settled.locator("span").textContent(), "Postcard: Full size");
    assert.equal(await page.locator(".need").count(), 1);
    await picture(page, "phone-answered");
    await tap(button(settled, "Undo"));
    await until("both are open again", async () => (await page.locator(".need").count()) === 2);
    await tap(button(page.locator("#groups"), "Smaller"));
    await settled.waitFor();
    assert.deepEqual(sent(), []);
    await pass();
    await until("it was sent", () => sent().length === 1);
    assert.deepEqual(sent().map((message) => [message.threadId, message.text]), [["thread-postcard", "Photo backup: Smaller"]]);
    await until("the line is gone", async () => (await settled.count()) === 0);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: written instead of tapped, the question leaves the chat for good, and its marks are back once the coordinator is through`, async (t) => {
    const { threads, board } = team();
    const { page, context, web, store, link, standin, box, view, says } = await open(t, threads, { board, size });
    const reply = (text: string) => { threads.juniper.says(text).end(); standin.push("juniper"); };
    /** Everything red that belongs to the question: the project's, its task's and its thread's. */
    const marks = async (page: Page) => {
      const tab = (name: string) => page.locator("#tabs").getByRole("tab", { name });
      if (size === "phone") await tab("Tasks").click();
      const red = [await page.locator("#side .needs").count(), await page.locator("#tabs .dot").count(), await page.locator("#host canvas").getAttribute("data-mood")];
      if (size === "phone") await tab("Chat").click();
      return [red[0] !== 0, red[1] !== 0 || size === "wide", red[2] === "needs"];
    };
    if (size === "phone") await page.locator("[data-project=juniper]").first().click();
    const ask = view.locator(".ask");
    await ask.waitFor();
    assert.deepEqual(await marks(page), [true, true, true]);
    const other = await context.newPage();
    await other.goto(web.signInLink());
    await other.locator(size === "phone" ? ".need [data-card]" : "#view .ask").first().waitFor();
    await box.click();
    await box.fill("Neither. Is the checkout done?");
    await picture(page, `${size}-written-1-before`);

    // T3 hasn't got it yet.
    standin.dropBeforeDispatch = true;
    await page.keyboard.press("Enter");
    await page.locator("#line").getByText("Not sent. Your message is still here.").waitFor();
    assert.equal(await ask.count(), 1);
    await until("T3 is back", () => standin.connections === 2 && link.ready("juniper", null));
    await page.keyboard.press("Enter");
    await says("Neither. Is the checkout done?").waitFor();
    await until("the card made room", async () => (await ask.count()) === 0);
    await view.locator(".typing").waitFor();
    assert.deepEqual(await marks(page), [false, size === "wide", false]);
    await until("on the other device too", async () => (await other.locator(".ask, .need").count()) === 0);
    assert.equal(store.board.questions("juniper")[0].state, "open");
    await picture(page, `${size}-written-2-right-after`);

    await page.reload();
    await says("Neither. Is the checkout done?").waitFor();
    assert.equal(await ask.count(), 0);

    reply("Not yet. The tests are still running on two old phones.");
    await says("Not yet. The tests").waitFor();
    await page.locator("#host canvas[data-mood=needs]").waitFor();
    assert.equal(await ask.count(), 0);
    // On a phone's home it can still be answered, and a computer's list says it.
    await until("on the other device too", async () => (await other.locator(size === "phone" ? ".need [data-card]" : "[data-project=juniper] .says").count()) > 0);
    assert.equal(await other.locator("#view .ask").count(), 0);
    if (size === "phone") assert.deepEqual(await dots(page), ["Tasks"]);
    await picture(page, `${size}-written-3-other-reply`);
    await page.reload();
    await says("Not yet. The tests").waitFor();
    assert.equal(await ask.count(), 0);

    await box.fill("The day before, then.");
    await page.keyboard.press("Enter");
    await says("The day before, then.").waitFor();
    store.board.close("juniper", 1, "The day before");
    reply("Good, the day before.");
    await says("Good, the day before.").waitFor();
    await pause(300);
    assert.equal(await ask.count(), 0);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: a second question takes the place of the first, and answering it brings the first one back neither with Undo nor after the reply`, async (t) => {
    const { threads, board } = team(), PHONES = "Which phone should checkout fit first?";
    const { page, store, standin, box, view, says, pass, sent } = await open(t, threads, { board, size }), { juniper } = threads;
    const reply = (text: string) => { juniper.says(text).end(); standin.push("juniper"); }, asks = view.locator(".ask .q");
    /** Everything that stood at the end of the chat, however shortly. */
    const seen = () => page.evaluate(() => (window as any).seen as string[]);
    await page.evaluate(() => {
      const cards = () => [...document.querySelectorAll("#view .ask .q")].map((el) => el.textContent).join(" + "), seen = (window as any).seen = [cards()];
      new MutationObserver(() => { const now = cards(); if (now !== seen.at(-1)) seen.push(now); }).observe(document.querySelector("#view")!, { childList: true, subtree: true, characterData: true });
    });
    if (size === "phone") await page.locator("[data-project=juniper]").first().click();
    await asks.waitFor();
    await box.fill("Is the sign-in link done?");
    await page.keyboard.press("Enter");
    await until("the first one made room", async () => (await asks.count()) === 0);
    reply("Yes, since this morning.");
    await says("Yes, since this morning.").waitFor();
    await page.locator("#host canvas[data-mood=needs]").waitFor();
    assert.equal(await asks.count(), 0, "the talk has moved on");

    await box.fill("And the checkout?");
    await page.keyboard.press("Enter");
    await says("And the checkout?").waitFor();
    store.board.ask("juniper", 2, { text: PHONES, why: "Most visitors have a new one, so I’d start there.", answers: ["The new one", "The old one"] });
    reply(`The new layout is in.\n\n${PHONES} (The new one / The old one)`);
    await says("The new layout is in.").waitFor();
    await until("only the newer one is there", async () => (await asks.allTextContents()).join() === PHONES);
    if (size === "phone") assert.deepEqual(await dots(page), ["Tasks"]);
    await picture(page, `${size}-one-question-1-newer`);

    await tap(button(view, "The new one"));
    await view.locator(".settled").waitFor();
    assert.equal(await asks.count(), 0);
    await tap(button(view.locator(".settled"), "Undo"));
    await asks.waitFor();
    assert.deepEqual(await asks.allTextContents(), [PHONES]);
    await tap(button(view, "The new one"));
    await view.locator(".settled").waitFor();
    await pass();
    await until("it was sent", () => sent().length === 3);
    await view.locator(".typing").waitFor();
    await until("the answer is in the chat", async () => (await view.locator(".settled").count()) === 0);
    assert.equal(await asks.count(), 0, "while the coordinator works on it");
    await picture(page, `${size}-one-question-2-answered`);
    reply("Good, the new one first.");
    await says("Good, the new one first.").waitFor();
    await pause(300);
    assert.equal(await asks.count(), 0);
    // An answer and Undo change the newer one twice. It's there, gone, there and gone again.
    assert.deepEqual((await seen()).filter((all, i) => i > 0 || all), ["When should reminders go out?", "", PHONES, "", PHONES, ""], "never two at once, and the first one only at the beginning");
    await page.reload();
    await says("Good, the new one first.").waitFor();
    assert.equal(await asks.count(), 0);
    await picture(page, `${size}-one-question-3-after`);

    // It isn't lost: it's under its task, and can be answered there.
    if (size === "phone") {
      assert.deepEqual(await dots(page), ["Tasks"]);
      await page.locator("#tabs").getByRole("tab", { name: "Tasks" }).click();
      assert.deepEqual(await dots(page), []);
    }
    await page.locator("#lists").getByText("Reminder emails").click();
    await view.getByRole("heading", { name: "Reminder emails" }).waitFor();
    assert.deepEqual(await asks.allTextContents(), ["When should reminders go out?"]);
    await picture(page, `${size}-one-question-4-task`);
    await tap(button(view, "The day before"));
    await view.locator(".settled").waitFor();
    await pass();
    await until("it was sent", () => sent().length === 4);
    assert.equal(sent().at(-1)!.text, "Reminder emails: The day before");
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: where a project shows one question, it's the one in its chat, and without one the oldest`, async (t) => {
    const { threads, board } = team(), OLD = "When should reminders go out?", NEW = "Which phone first?";
    const { page, context, web, store, view } = await open(t, threads, { board, size });
    const office = await context.newPage();
    await office.goto(web.signInLink());
    await office.locator("[data-main=office]").click();
    /** What the office shows of it, and on a computer the list too. A phone's home has every card. */
    const shows = async (text: string) => {
      await until(`the office shows "${text}"`, async () => (await office.locator(".caller[data-project=juniper] .words").allTextContents()).join() === text);
      if (size === "wide") await until(`the list shows "${text}"`, async () => (await page.locator("#list [data-project=juniper] .says").allTextContents()).join() === text);
    };
    await shows(OLD);
    if (size === "phone") await page.locator("[data-project=juniper]").first().click();
    store.board.ask("juniper", 2, { text: NEW, why: "x", answers: ["New", "Old"] });
    await until("the newer one", async () => (await view.locator(".ask .q").allTextContents()).join() === NEW);
    await shows(NEW);
    await picture(page, `${size}-one-question-5-list`);
    await picture(office, `${size}-one-question-6-office`);
    store.board.bringBack("juniper", 1);
    await shows(OLD);
    store.board.bringBack("juniper", 2);
    await shows(NEW);
    await tap(button(view, "New"));
    await view.locator(".settled").waitFor();
    await shows(OLD);
    await tap(button(view.locator(".settled"), "Undo"));
    await shows(NEW);
  });

  for (const size of ["small", "wide"] as const) test(`${size}: with the panel closed, "Tasks" has the red dot while a question is only under its task`, async (t) => {
    const { threads, board } = team(), { page, store, standin, box, view, says, hears } = await open(t, threads, { board, size }), { juniper } = threads;
    if (size === "wide") await page.locator("#shut").click();
    const dot = page.locator("#toggle .dot"), asks = view.locator(".ask .q"), row = page.locator("#list [data-project=juniper]");
    await asks.waitFor();
    assert.equal(await dot.isVisible(), false, "it's in the chat");
    // The pointer stays on the list, so that keeps still.
    await row.click();
    await box.focus();
    await page.keyboard.type("Is the sign-in link done?");
    await page.keyboard.press("Enter");
    await until("it made room", async () => (await asks.count()) === 0);
    await hears();
    assert.equal(await dot.isVisible(), false, "the coordinator is busy with it");
    juniper.says("Yes, since this morning.").end();
    standin.push("juniper");
    await dot.waitFor();
    assert.deepEqual([await asks.count(), await row.locator(".says").count()], [0, 0]);
    assert.equal(await dot.getAttribute("aria-label"), "needs you");
    await picture(page, `${size}-one-question-7-dot`);
    await page.locator("#toggle").click();
    assert.equal(await dot.isVisible(), false);
    await page.locator("#lists").getByText("Reminder emails").click();
    assert.deepEqual(await asks.allTextContents(), ["When should reminders go out?"]);
    store.board.close("juniper", 1);
    await until("it's gone", async () => (await asks.count()) === 0);
    assert.equal(await dot.isVisible(), false);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: the coordinator brings a question back below its reply, once, and it's the only one there`, async (t) => {
    const { threads, board } = team();
    const { page, store, standin, box, view, says } = await open(t, threads, { board, size }), { juniper } = threads, asks = view.locator(".ask .q");
    if (size === "phone") await page.locator("[data-project=juniper]").first().click();
    await asks.waitFor();
    store.board.ask("juniper", 2, { text: "Which phone first?", why: "x", answers: ["New", "Old"] });
    await until("the newer one", async () => (await asks.allTextContents()).join() === "Which phone first?");
    await box.fill("Do people read reminders in the morning?");
    await page.keyboard.press("Enter");
    await until("both are gone", async () => (await asks.count()) === 0);
    store.board.bringBack("juniper", 1);
    juniper.says(`Mostly in the evening.\n\n${LINE}`).end();
    standin.push("juniper");
    await says("Mostly in the evening.").waitFor();
    await asks.waitFor();
    await page.locator("#host canvas[data-mood=needs]").waitFor();
    assert.deepEqual(await asks.allTextContents(), ["When should reminders go out?"]);
    assert.equal(await view.getByText(LINE).count(), 0);
    if (size === "phone") {
      assert.deepEqual(await dots(page), ["Tasks"], "the other one is there");
      await page.locator("#tabs").getByRole("tab", { name: "Threads" }).click();
      assert.deepEqual(await dots(page), ["Chat", "Tasks"]);
    }
  });
});

describe("tasks and threads", { concurrency: 4 }, () => {
  for (const size of Object.keys(SIZES) as Size[]) {
    test(`${size}: every screen looks like the mockup, with nothing sideways, no errors and no outside requests`, async (t) => {
      const { threads, board } = team(), phone = isPhone(size);
      const { page, view } = await open(t, threads, { board, size, still: true });
      const lists = page.locator("#lists"), shot = async (name: string) => { assert.deepEqual(await sideways(page), [], name); await picture(page, `${size}-${name}`); };
      if (phone) {
        await shot("home");
        await page.locator(".need .whose").tap();
      }
      await view.locator(".ask").waitFor();
      await shot("chat");
      if (phone) assert.equal(await page.locator("#tabs .dot").count(), 0, "the chat is open, so it needs no dot");
      if (size === "small") {
        assert.equal(await lists.isVisible(), false);
        await page.locator("#toggle").click();
        await pause(250);
      }
      if (phone) await page.locator("#tabs").getByRole("tab", { name: "Tasks" }).tap();
      await lists.getByText("Checkout on phones").waitFor();
      if (phone) assert.deepEqual(await page.locator("#tabs [role=tab]:has(.dot)").allTextContents(), ["Chat"]);
      assert.deepEqual(await lists.locator("h2").allTextContents(), ["Needs you", "Working", "To do"]);
      await shot("tasks");
      await lists.getByText("Checkout on phones").click();
      await view.getByRole("heading", { name: "Checkout on phones" }).waitFor();
      assert.deepEqual(await view.locator(".steps li").evaluateAll((els) => els.map((el) => el.className)), ["done", "done", "working"]);
      await until("T3 has said which threads it has", async () => (await view.locator(".links .t").count()) === 2);
      assert.deepEqual(await view.locator(".links .t").allTextContents(), ["Fit checkout on a phone", "Try it on old phones"]);
      await pause(250);
      await shot("task");
      await view.getByText("Fit checkout on a phone").click();
      await view.getByRole("heading", { name: "Fit checkout on a phone" }).waitFor();
      assert.deepEqual(await view.locator("h2").allTextContents(), ["Asked to", "Task"]);
      await view.getByText("Running the tests").waitFor();
      assert.equal(await view.locator(".steps li").count(), 1, "only its present step");
      assert.equal(await view.getByRole("link", { name: "Open in T3" }).getAttribute("href"), "t3code://threads/env-1/thread-layout");
      await pause(250);
      await shot("thread");
      if (phone) {
        await page.goBack();
        await page.goBack();
        await page.getByRole("tab", { name: "Threads" }).tap();
      } else {
        if (size === "small") await page.locator("#toggle").click();
        await page.getByRole("tab", { name: "Threads" }).click();
      }
      await lists.getByText("Write the reminder email").waitFor();
      assert.deepEqual(await lists.locator("h2").allTextContents(), ["Needs you", "Working"]);
      await pause(250);
      await shot("threads");
      assert.equal((await page.locator("body").textContent())!.includes("SECRET"), false);
      assert.equal(await page.getByText("New project").count(), 1);
    });
  }

  test("a computer: the panel, its folded lists, and the way back, each with its focus", async (t) => {
    const { threads, board } = team();
    const { page, view, box } = await open(t, threads, { board });
    const lists = page.locator("#lists"), focus = () => page.evaluate(() => document.activeElement!.id || document.activeElement!.textContent);
    await lists.getByText("Done").click();
    await lists.getByText("Sign-in link").click();
    await view.getByRole("heading", { name: "Sign-in link" }).waitFor();
    assert.equal(await focus(), "Sign-in link");
    assert.equal(await view.locator(".steps").count(), 0);
    assert.equal(await lists.locator("[aria-current]").textContent(), "Sign-in link");
    assert.equal(await page.locator("#about").textContent(), "About Sign-in link");
    await view.getByText("Fix the sign-in link").click();
    await view.getByText("One tap is enough now.").waitFor();
    await view.locator(".links").getByText("Sign-in link").click(); // where the user came from
    await view.getByRole("heading", { name: "Sign-in link", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await view.locator(".log").waitFor();
    assert.equal(await page.locator("#about").isVisible(), false);
    assert.equal(await focus(), "Sign-in link");
    assert.equal(await box.isVisible(), true);

    await lists.getByText("Gift cards").click();
    await page.getByRole("button", { name: "Back to chat" }).click();
    await view.locator(".ask").waitFor();

    await page.getByRole("tab", { name: "Tasks" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await focus(), "Threads");
    await lists.getByText("Fit checkout on a phone").waitFor();
    await page.keyboard.press("ArrowRight");
    assert.equal(await focus(), "Tasks");

    await page.getByRole("button", { name: "Close the panel" }).click();
    assert.equal(await page.locator("#side").isVisible(), false);
    assert.equal(await focus(), "toggle");
    await page.reload();
    await view.locator(".ask").waitFor(); // the button is there before anything listens to it
    await page.locator("#toggle").click();
    await until("the keyboard goes on in the panel", async () => (await focus()) === "Tasks");
  });

  test("a narrower window: the panel slides over the chat, and closes with Escape or a click beside it", async (t) => {
    const { threads, board } = team();
    const { page, view } = await open(t, threads, { board, size: "small" });
    const side = page.locator("#side"), toggle = page.locator("#toggle");
    const width = await view.evaluate((el) => el.clientWidth);
    await toggle.click();
    await side.waitFor();
    assert.equal(await view.evaluate((el) => el.clientWidth), width);
    await page.keyboard.press("Escape");
    assert.equal(await side.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement!.id), "toggle");
    await toggle.click();
    await page.locator("#head").click({ position: { x: 200, y: 20 } });
    assert.equal(await side.isVisible(), false);
    await toggle.click();
    await side.getByText("Gift cards").click();
    await view.getByRole("heading", { name: "Gift cards" }).waitFor();
    assert.equal(await side.isVisible(), false);
  });

  test("a phone: one screen back at a time, also with the browser's own button, and a reload stays", async (t) => {
    const { threads, board } = team();
    const { page, view } = await open(t, threads, { board, size: "phone" });
    const heading = (name: string) => view.getByRole("heading", { name, exact: true }), lists = page.locator("#lists");
    await page.locator(".need .whose").tap();
    await page.getByRole("tab", { name: "Tasks" }).tap();
    await lists.getByText("Checkout on phones").tap();
    await heading("Checkout on phones").waitFor();
    assert.equal(await page.locator("#tabs").isVisible(), false);
    await view.getByText("Try it on old phones").tap();
    await heading("Try it on old phones").waitFor();
    await page.reload();
    await heading("Try it on old phones").waitFor();
    await view.getByText("Checkout on phones").tap(); // where the user came from, so it's one back
    await heading("Checkout on phones").waitFor();
    await page.locator("#back").tap();
    await lists.getByText("Gift cards").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement!.textContent), "Checkout on phones");
    await page.goBack();
    await page.locator(".need").waitFor();
    await page.goForward();
    await lists.getByText("Gift cards").waitFor();
    await page.goBack();
    await page.locator(".need").waitFor();
  });

  test("a card on a thread's page is answered there, and shows on its question's task and thread", async (t) => {
    const { threads, board } = team();
    const { page, view, sent, pass } = await open(t, threads, { board });
    await page.locator("#lists").getByText("Reminder emails").click();
    await view.locator(".ask").waitFor();
    assert.equal(await view.locator(".steps li.needs").textContent(), "Pick a send time");
    await view.getByText("Write the reminder email").click();
    await view.locator(":scope > .log > .msg").first().waitFor(); // the card stands at its end then
    assert.equal(await view.locator("article canvas").getAttribute("data-mood"), "needs");
    await tap(button(view, "The day before"));
    await view.locator(".settled").waitFor();
    assert.deepEqual(sent(), []);
    await pass();
    await until("it was sent", () => sent().length === 1);
    await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);
  });

  test("a thread's title or a task's in the chat opens it, and the way back shows what was being read", async (t) => {
    const { threads, board } = team({ asking: false });
    threads.juniper = new Thread().ask("Start.").says(words(30)).end().ask("About Checkout on phones: Can the total stay in view?").says("It stays in view now.").end().ask("Good.").says(words(30, "More")).end();
    const { page, view, scroll, top } = await open(t, threads, { board });
    await view.getByText("More 30.").waitFor();
    await scrollTo(view.locator(".about"));
    await scroll(120);
    const was = await top("Can the total stay in view?");
    await view.locator(".about").click();
    await view.getByRole("heading", { name: "Checkout on phones" }).waitFor();
    assert.deepEqual(await view.locator(".log .msg p").allTextContents(), ["Can the total stay in view?", "It stays in view now."]);
    await page.keyboard.press("Escape");
    await view.getByText("More 30.").waitFor();
    assert.ok(Math.abs((await top("Can the total stay in view?"))! - was!) <= 1);
  });

  test("a thread's page says when its latest turn ended with an error, below what it said last", async (t) => {
    const worker = new Thread().ask("x", { from: "agent" }).says("The email is written.").end("failed");
    const { view, standin, page } = await open(t, { juniper: new Thread().ask("Hi.").says("Hello.").end() }, { board: (board, standin) => { board.addTask("juniper", { title: "One" }); board.link("juniper", 1, standin.work("juniper", "worker", worker), "Write it."); } });
    await page.locator("#sidetabs").getByText("Threads").click();
    await page.locator("#lists .fold").click();
    await page.locator("#lists .row").click();
    const log = view.locator(":scope > .log"), rows = () => log.locator(":scope > :is(.msg, .end)").allTextContents().then((all) => all.map((text) => text.trim()));
    await log.getByText("This turn ended with an error.").waitFor();
    assert.deepEqual((await rows()).slice(-2), ["The email is written.", "This turn ended with an error."]);
    await view.locator("article").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {}))));
    await picture(page, "thread-error");
    worker.ask("Again", { from: "agent" });
    standin.push("worker");
    await log.locator(".tail .dots3").waitFor();
    await log.getByText("Again", { exact: true }).waitFor();
    assert.deepEqual((await rows()).slice(-3), ["The email is written.", "This turn ended with an error.", "From another agentAgain"]);
  });

  test("a project without tasks or threads says so, and a task taken off by the coordinator closes", async (t) => {
    const { page, store, view } = await open(t, { juniper: new Thread().ask("Hi.").says("Hello.").end() }, { board: (board) => { board.addTask("juniper", { title: "One" }); } });
    await page.locator("#lists").getByText("One").click();
    await view.getByText("Not started yet.").waitFor();
    await page.getByRole("tab", { name: "Threads" }).click();
    await page.getByText("No threads yet. One starts with each task.").waitFor();
    store.board.remove("juniper", { task: 1 });
    await view.getByText("Hello.").waitFor();
  });
});

describe("adding, starting and writing about something", { concurrency: 4 }, () => {
  const sideLists = (page: Page) => page.locator("#lists");

  test("a new task shows at once, also while T3 is away, and Enter twice adds it once", async (t) => {
    const { threads, board } = team();
    const { page, store, standin, view } = await open(t, threads, { board });
    standin.problem = new Error("away");
    standin.drop();
    const box = page.locator("#addbox");
    await box.fill("Opening hours");
    await box.evaluate((el) => { const form = (el as HTMLInputElement).form!; form.requestSubmit(); form.requestSubmit(); });
    await sideLists(page).getByText("Opening hours").waitFor();
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.equal(await page.evaluate(() => document.activeElement!.id), "addbox");
    await box.press("Enter"); // nothing in it
    await pause(150);
    assert.equal(store.board.tasks("juniper").filter((task) => task.title === "Opening hours").length, 1);
    await sideLists(page).getByText("Opening hours").click();
    await view.getByText("Not started yet.").waitFor();
  });

  test("a task that can't be added stays in the box and says why, and trying again adds it once", async (t) => {
    const { threads, board } = team();
    const { page, store } = await open(t, threads, { board });
    const box = page.locator("#addbox"), long = "A very long title ".repeat(10).trim();
    await box.fill(long);
    await box.press("Enter");
    await page.locator("#note").getByText("The title can have 120 characters").waitFor();
    assert.equal(await box.inputValue(), long);
    let lose = true;
    await page.route("**/task", async (route) => { if (!lose) return route.continue(); lose = false; await route.fetch({ timeout: LIMIT }); await route.abort(); });
    await box.fill("Opening hours");
    await box.press("Enter");
    await page.locator("#note").getByText("That didn’t work. Try again.").waitFor();
    assert.equal(await box.inputValue(), "Opening hours");
    await box.press("Enter");
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.equal(store.board.tasks("juniper").filter((task) => task.title === "Opening hours").length, 1);
  });

  test("what is being typed keeps its text, focus and cursor when the list changes, and stays with its project", async (t) => {
    const { threads, board } = team();
    const { page, store } = await open(t, threads, { board });
    const box = page.locator("#addbox");
    await box.click();
    await page.keyboard.type("Opening hours");
    await page.keyboard.press("ArrowLeft");
    store.board.addTask("juniper", { title: "From coord" });
    store.board.changeTask("juniper", 3, { state: "working" });
    await sideLists(page).getByText("From coord").waitFor();
    assert.deepEqual(await box.evaluate((el: HTMLInputElement) => [document.activeElement === el, el.value, el.selectionStart]), [true, "Opening hours", 12]);
    await page.getByRole("tab", { name: "Threads" }).click();
    await page.getByRole("tab", { name: "Tasks" }).click();
    assert.equal(await box.inputValue(), "Opening hours");
    await page.locator("[data-project=postcard]").click();
    assert.equal(await box.inputValue(), "");
    await page.locator("[data-project=juniper]").click();
    assert.equal(await box.inputValue(), "Opening hours");
  });

  test("Start tells the coordinator once and moves the task to Working", async (t) => {
    const { threads, board } = team();
    const { page, view, sent } = await open(t, threads, { board });
    await sideLists(page).getByText("Welcome page").click();
    const start = button(view, "Start");
    await start.waitFor();
    await picture(page, "wide-start");
    await pause(450);
    await start.evaluate((el: HTMLElement) => { el.click(); el.click(); });
    await start.waitFor({ state: "detached" });
    assert.deepEqual(sent().map((message) => message.text), ["Start “Welcome page”."]);
    assert.deepEqual(await sideLists(page).locator("section").nth(1).locator(".t").allTextContents(), ["Reminder emails", "Checkout on phones", "Welcome page"].slice(1));
  });

  test("Start says so if T3 can't be reached, and works later", async (t) => {
    const { threads, board } = team();
    const { page, view, sent, standin, line, link } = await open(t, threads, { board });
    await sideLists(page).getByText("Welcome page").click();
    standin.problem = new Error("away");
    standin.drop();
    await tap(button(view, "Start"));
    await page.locator("#note").getByText("That didn’t work. Try again.").waitFor();
    standin.problem = null;
    await until("T3 is back", () => standin.connections === 2 && link.ready("juniper", null));
    await until("the page says nothing of it any more", async () => (await line.textContent()) === "");
    await tap(button(view, "Start"));
    await until("it was sent", () => sent().length === 1);
    await button(view, "Start").waitFor({ state: "detached" });
  });

  for (const size of ["wide", "phone"] as const) {
    test(`${size}: a message from a task is about it, and shows there and in the chat with its reply`, async (t) => {
      const { threads, board } = team({ asking: false });
      const { page, view, box, sent, standin } = await open(t, threads, { board, size });
      if (size === "phone") {
        await page.locator("[data-project=juniper]").tap();
        await page.getByRole("tab", { name: "Tasks" }).tap();
      }
      await sideLists(page).getByText("Checkout on phones").click();
      assert.equal(await page.locator("#about").textContent(), "About Checkout on phones");
      await box.fill("Can the total stay in view?");
      await page.locator("#send").click();
      await until("the box is empty", async () => (await box.inputValue()) === "");
      assert.deepEqual(sent().map((message) => message.text), ["About Checkout on phones: Can the total stay in view?"]);
      const said = view.locator("article .log");
      await said.getByText("Can the total stay in view?").waitFor();
      assert.equal(await said.locator(".dots3").count(), 1);
      threads.juniper.says("Yes, I’ll keep it at the bottom.").end();
      standin.push("juniper");
      await said.getByText("Yes, I’ll keep it at the bottom.").waitFor();
      assert.equal(await said.locator(".dots3").count(), 0);
      assert.equal(await said.getByText("Lovely. Reminder emails next.").count(), 0);
      assert.deepEqual(await sideways(page), []);
      await picture(page, `${size}-about`);
      if (size === "wide") await page.getByRole("button", { name: "Back to chat" }).click();
      else { await page.goBack(); await page.getByRole("tab", { name: "Chat" }).tap(); }
      assert.equal(await view.locator(".msg.me .about").textContent(), "Checkout on phones");
      assert.equal(await view.locator(".msg.me p").last().textContent(), "Can the total stay in view?");
    });
  }

  test("a draft stays with its project from screen to screen, and trying it again elsewhere is another message", async (t) => {
    const { threads, board } = team({ asking: false });
    const { page, box, sent, standin, line } = await open(t, threads, { board });
    await box.fill("Can it wait?");
    await sideLists(page).getByText("Gift cards").click();
    assert.equal(await box.inputValue(), "Can it wait?");
    standin.refuse = "always";
    await box.press("Enter");
    await line.getByText("Not sent. Your message is still here.").waitFor();
    standin.refuse = null;
    await page.keyboard.press("Escape");
    await box.press("Enter");
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.deepEqual(sent().map((message) => message.text), ["About Gift cards: Can it wait?", "Can it wait?"]);
  });

  test("a change from coord shows within a second and moves nothing that is being read", async (t) => {
    const { threads, board } = team({ asking: false });
    threads.juniper = new Thread().ask("Start.").says(words(40)).end();
    const { page, view, store, standin, scroll, top, hears, base, web } = await open(t, threads, { board, before: async (page) => { await page.clock.install(); await page.addInitScript(() => localStorage.setItem("panel", "on")); } });
    const { board: list } = store, { write } = ServerResponse.prototype;
    let told = () => {};
    t.mock.method(ServerResponse.prototype, "write", function (this: ServerResponse, ...what: [any]) {
      if (what[0].length > 1 && `http://${this.req.headers.host}` === base) told(); // not for the tests that run beside this one
      return write.apply(this, what);
    });
    /**
     * A second of the app and the page, however long this computer takes for it: the app tells the page before it had a second since
     * the change, and the page shows it while its own time stands still.
     */
    const soon = async (change: () => void, shows: () => Promise<unknown>) => {
      await hears();
      await new Promise<void>((resolve) => { told = resolve; web.onDevices(); }); // after this one nothing is on its way that could take the change along
      let late = false, stop = () => {};
      const tells = new Promise<void>((resolve) => { told = resolve; stop = after(1000, () => { late = true; resolve(); }); });
      change();
      await tells;
      stop();
      assert.equal(late, false, "the app says it within a second");
      await shows();
    };
    for (let i = 1; i <= 30; i++) list.addTask("juniper", { title: `Later ${i}` });
    // The chat
    await view.getByText("Line 40.").waitFor();
    await scroll(-400);
    const line = await top("Line 30.");
    await hears();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 20_000)); // far enough ahead for a slow computer, and too soon for silence to count
    await soon(() => list.ask("juniper", 2, { text: "Go on?", why: "It’s ready.", answers: ["Yes", "No"] }), () => view.locator(".ask").waitFor({ state: "attached" }));
    assert.equal(await top("Line 30."), line);
    await soon(() => list.close("juniper", 1), () => view.locator(".ask").waitFor({ state: "detached" }));
    assert.equal(await top("Line 30."), line);

    // The panel
    const lists = sideLists(page), at = (el: Locator) => el.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await scrollTo(lists.getByText("Later 20", { exact: true }));
    const row = lists.getByText("Later 20", { exact: true }), was = await at(row);
    await soon(() => {
      list.changeTask("juniper", 3, { state: "working" });
      list.ask("juniper", 2, { text: "And now?", why: "It’s ready.", answers: ["Yes", "No"] });
    }, () => lists.getByRole("heading", { name: "Needs you" }).waitFor({ state: "attached" }));
    assert.equal(await at(row), was);

    // A task
    list.changeTask("juniper", 2, { steps: Array.from({ length: 40 }, (_, i) => `Step ${i + 1}`), stepsDone: 3 });
    await lists.getByText("Checkout on phones").click();
    const step = view.getByText("Step 35", { exact: true });
    await scrollTo(step);
    const before = await at(step);
    await soon(() => list.changeTask("juniper", 2, { now: "Now with a much longer sentence about where it stands, so that it takes another line or even two of them on the page.", steps: ["One more", ...Array.from({ length: 40 }, (_, i) => `Step ${i + 1}`)].slice(0, 40) }), () => view.getByText("One more").waitFor({ state: "attached" }));
    assert.ok(Math.abs((await at(step)) - before) <= 40, `${await at(step)} ${before}`);

    // A thread
    const worker = standin.threads.get("thread-old")!;
    worker.says(words(40, "Part"));
    standin.push("old");
    await view.getByText("Try it on old phones").click();
    const part = view.getByText("Part 35.");
    await scrollTo(part);
    const place = await at(part);
    await soon(() => {
      list.ask("juniper", 1, { text: "Other?", why: "It’s ready.", answers: ["Yes", "No"] });
      list.link("juniper", 2, "thread-old", `${"A longer line about what it was asked to do. ".repeat(6)}`);
    }, () => view.getByText("A longer line about").waitFor({ state: "attached" }));
    assert.equal(await at(part), place);
  });
});
