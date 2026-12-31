// The user writes to a linked thread on its page, in the installed Chrome. The server is real, T3 is the stand-in.
// Run: npm run test:browser. With PICTURES=<folder> it also saves what the screens look like.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isPhone, sideways, type Size } from "./look.ts";
import { button, either, open, picture, tap, until } from "./page.ts";
import { team, words } from "./samples.ts";
import { Thread } from "./threads.ts";

const SIZE = ["wide", "small", "phone"] as const, LAYOUT = "Fit checkout on a phone", TO_LAYOUT = `To “${LAYOUT}”`, ASK = "Can the total stay in view?";

/** Juniper's threads are h1 to h4: one that waits for an answer, two at work, and one that's done. */
async function start(t: TestContext, { size = "wide" as Size, asking = false, ...more }: Partial<Parameters<typeof open>[2]> & { asking?: boolean } = {}) {
  const { threads, board } = team({ asking }), all = await open(t, threads, { board, size, ...more }), { page, view, box, standin } = all, about = page.locator("#about"), worker = (name: string) => standin.threads.get(`thread-${name}`)!;
  const list = async (tab: string) => {
    if (isPhone(size)) {
      if (await either(page.locator("[data-project=juniper]").first(), page.locator("#back"))) await page.locator("[data-project=juniper]").first().tap();
      await page.locator("#tabs").getByText(tab).tap();
      await page.locator("#tabs [aria-selected=true]", { hasText: tab }).waitFor(); // a tap's click can come a little later
    } else {
      if (await either(page.locator("#toggle"), page.locator("#side"))) await page.locator("#toggle").click();
      await page.locator("#sidetabs").getByText(tab).click();
    }
  };
  /** Who the box writes to, all of it. */
  const who = () => about.locator(".t").textContent();
  /** The part of it that a person sees cut off, if any is. */
  const cut = () => about.locator(".to span:not(:has(span))").evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > el.closest("#about")!.querySelector("button")!.getBoundingClientRect().left + 1).map((el) => el.textContent));
  return { ...all, threads, about, worker, list, who, cut,
    /** Opens a thread's page as a person does. */
    async go(title: string) {
      await list("Threads");
      if (!await either(page.locator("#lists").getByText(title), page.locator("#lists .fold"))) await page.locator("#lists .fold").click();
      await page.locator("#lists").getByText(title).click();
      await view.getByRole("heading", { name: title }).waitFor();
      await until("the box is for it", async () => (await who()) === `To “${title}”`);
    },
    async write(text: string) { await box.fill(text); await box.press("Enter"); await until("the box is empty", async () => (await box.inputValue()) === ""); },
    say(name: string, text: string) { worker(name).says(text).end(); standin.push(name); },
    /** What was written since the test began, without the lines about the work in between. */
    log: async () => { const all = await view.locator(":scope > .log > .msg, :scope > .log > .end:not(.work)").filter({ visible: true }).allTextContents(); return all.slice(all.findLastIndex((text) => text === "Try it on an old phone too, please.") + 1); },
    /** The thread's page is gone, and the coordinator's chat is there. */
    chat: async () => { await view.locator("h1").waitFor({ state: "detached" }); await view.locator(".log .msg").first().waitFor(); },
    to: () => all.sent().map(({ threadId, text }) => [threadId, text]) };
}

describe("writing to a thread", { concurrency: 4 }, () => {
  for (const size of SIZE) test(`${size}: to a resting, a working and a settled one, its answers, and then to the coordinator about it`, async (t) => {
    const { page, view, box, about, go, write, say, log, to, worker, standin, store, threads, end, line, who } = await start(t, { size });
    worker("layout").recent();
    standin.push("layout");
    await go("Fit checkout on a phone");
    assert.deepEqual([await box.getAttribute("placeholder"), await about.locator("button").textContent()], ["Message this thread", "Write to the coordinator"]);
    await picture(page, `${size}-thread-before`);
    const sent = page.waitForRequest("**/write");
    await write(ASK);
    const { id, thread, saw } = (await sent).postDataJSON();
    assert.ok(saw > 0 && saw <= Date.now());
    await until("the app has noted it, by the last news the page had", async () => store.board.wroteWhen(`juniper:${thread}`, { id, at: Infinity }) === saw);
    await view.locator(":scope > .log").getByText(ASK).waitFor();
    assert.equal(await view.locator(":scope > .log .tail").getByText("Running the tests").count(), 1);
    say("layout", "Yes. It stays at the bottom now, above the pay button.");
    await view.getByText("It stays at the bottom now").waitFor();
    await until("nothing says it's working", async () => (await view.locator(".tail .steps, .dots3").count()) === 0);
    assert.deepEqual(await log(), [ASK, "Yes. It stays at the bottom now, above the pay button."]);
    assert.equal(await view.getByText("It stays at the bottom now").count(), 1);
    assert.ok((await end()) < 40, "the end is on the screen");

    await write("And on the oldest phone?");
    say("layout", "There too. I tried it.");
    await view.getByText("I tried it.").waitFor();
    assert.deepEqual(await sideways(page), []);

    // To the coordinator, about this thread.
    await about.locator("button").click();
    assert.deepEqual([await who(), await about.locator("button").textContent(), await box.getAttribute("placeholder")], ["To the coordinator, about “Fit checkout on a phone”", "Write to the thread", "Message Juniper"]);
    assert.equal(await box.evaluate((el) => el === document.activeElement), true);
    await picture(page, `${size}-thread-to-coordinator`);
    await write("Is this one nearly done?");
    const said = view.locator("article [data-k=with-coordinator]");
    await said.getByText("Is this one nearly done?").waitFor();
    threads.juniper.says("Almost. Only the tests are left.").end();
    standin.push("juniper");
    await said.getByText("Only the tests are left.").waitFor();
    assert.equal((await said.locator("h2").textContent()), "You and the coordinator");
    assert.equal((await log()).length, 4, "nothing of it stands in the talk with the thread");
    await about.locator("button").click();
    await about.getByText(LAYOUT).waitFor();
    assert.equal(await who(), TO_LAYOUT);
    await view.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await picture(page, `${size}-thread-talk`);

    // One that's finished and settled comes back.
    worker("signin").settled = { override: "settled" };
    await page.keyboard.press("Escape");
    await go("Fix the sign-in link");
    await write("Does it work for old links?");
    say("signin", "Yes, for two days.");
    await view.getByText("Yes, for two days.").waitFor();
    assert.deepEqual(to(), [["thread-layout", ASK], ["thread-layout", "And on the oldest phone?"], ["thread-juniper", "About Fit checkout on a phone: Is this one nearly done?"], ["thread-signin", "Does it work for old links?"]]);
    assert.equal(await line.textContent(), "");
  });

  for (const size of ["laptop", "slim", "short", "sideways"] as const) test(`${size}: who it's for and the way to turn it fit, and a long message stays whole`, async (t) => {
    const { page, view, box, about, go, write, to, who } = await start(t, { size }), long = `${"averylongwordwithoutabreak".repeat(20)} ${words(60)}`;
    await go("Fit checkout on a phone");
    const fits = () => about.locator("button").evaluate((el) => { const r = el.getBoundingClientRect(), b = document.querySelector("#box")!.getBoundingClientRect(); return r.left >= b.left && r.right <= b.right && r.height > 0; });
    assert.equal(await fits(), true);
    await write(long);
    await view.locator(":scope > .log .msg.me", { hasText: "averylongword" }).waitFor();
    await about.locator("button").click();
    await about.getByText("To the coordinator").waitFor();
    assert.equal(await fits(), true);
    assert.deepEqual([await sideways(page), to()], [[], [["thread-layout", long]]]);
    await picture(page, `${size}-thread-long`);
  });

  test("each has a draft of its own, and the box never changes who it writes to by itself", async (t) => {
    const { page, box, about, go, to, list, store, who, chat } = await start(t);
    await box.fill("For the coordinator");
    await go("Fit checkout on a phone");
    assert.equal(await box.inputValue(), "");
    await box.fill("For the thread");
    await about.locator("button").click();
    assert.equal(await box.inputValue(), "For the coordinator");
    await page.keyboard.press("Escape");
    assert.deepEqual([await box.inputValue(), await who()], ["For the thread", TO_LAYOUT], "Escape goes back to the thread first");
    await go("Try it on old phones");
    assert.equal(await box.inputValue(), "");
    await button(page, "Back to chat").click();
    await about.waitFor({ state: "hidden" });
    assert.equal(await box.inputValue(), "For the coordinator");
    await list("Tasks");
    await page.locator("#lists").getByText("Checkout on phones").click();
    assert.equal(await about.textContent(), "About Checkout on phones");
    assert.equal(await box.inputValue(), "For the coordinator");
    await page.reload();
    await go("Fit checkout on a phone");
    assert.equal(await box.inputValue(), "For the thread");
    // The coordinator takes the thread off its list while the user is writing.
    store.board.remove("juniper", { thread: "thread-layout" } as never);
    await page.locator("#line").getByText("This thread isn’t in the project any more").waitFor();
    assert.deepEqual([await box.inputValue(), await who()], ["For the thread", "To this thread"], "its title is gone with it");
    await box.press("Enter");
    await until("it was tried", async () => !(await box.evaluate((el: HTMLTextAreaElement) => el.readOnly)));
    assert.equal(await box.inputValue(), "For the thread");
    assert.deepEqual(to(), [], "nothing went anywhere");
    await box.fill("");
    await chat();
    assert.equal(await box.inputValue(), "For the coordinator");
  });

  test("a double tap and a lost answer send it once, and T3 away keeps the words", async (t) => {
    const { box, go, to, standin, line, link, view, log } = await start(t);
    await go("Fit checkout on a phone");
    await box.fill("Once");
    await box.press("Enter");
    await box.press("Enter");
    await view.locator(":scope > .log").getByText("Once").waitFor();
    standin.dropAfterDispatch = true;
    await box.fill("Its answer gets lost");
    await box.press("Enter");
    await until("the box is empty by itself", async () => (await box.inputValue()) === "");
    await until("connected", async () => link.status === "connected" && (await line.textContent()) === "");
    standin.problem = new Error("cut");
    standin.drop();
    await line.getByText("Not connected").waitFor();
    await box.fill("While it’s away");
    await box.press("Enter");
    await until("it was tried", async () => !(await box.evaluate((el: HTMLTextAreaElement) => el.readOnly)));
    assert.equal(await box.inputValue(), "While it’s away");
    standin.problem = null;
    await line.getByText("Not sent. Your message is still here.").waitFor();
    await box.press("Enter");
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.deepEqual(to().map(([, text]) => text).filter((text, i, all) => all.indexOf(text) === i), ["Once", "Its answer gets lost", "While it’s away"]);
    await until("all three are there, once", async () => (await log()).join() === "Once,Its answer gets lost,While it’s away");
  });

  test("a thread that asks or is archived says so, and its card answers it", async (t) => {
    const { page, box, go, worker, standin, line, view, to, write, pass } = await start(t);
    worker("layout").wants({ input: "npm install" });
    standin.push("layout");
    await go("Fit checkout on a phone");
    await view.locator(":scope > .log .ask").waitFor(); // before its talk is there, the card stands above it
    await box.fill("Yes, do it");
    await box.press("Enter");
    await line.getByText("This thread waits for an answer. Answer it above first, then send this.").waitFor();
    await picture(page, "wide-thread-asks");
    assert.deepEqual([await box.inputValue(), to()], ["Yes, do it", []]);
    await tap(view.locator(".ask .answers button").first());
    await view.locator(".settled").waitFor(); // the app has it, so its time can go by
    await pass();
    await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);
    await write("Yes, do it");
    worker("layout").wants({ input: "npm test" });
    standin.push("layout");
    await view.locator(":scope > .log .ask").waitFor();
    assert.equal(await view.locator("article .ask").count(), 0, "the card stands at the end of the talk");
    worker("layout").resolve().end();
    worker("layout").listed = { archivedAt: "2026-12-01T09:00:00.000Z" };
    await box.fill("Are you there?");
    await box.press("Enter");
    await line.getByText("This thread is archived in T3. Bring it back there, then send this.").waitFor();
  });

  test("whoever reads what a thread is about stays there while it writes, and the chat is where it was", async (t) => {
    const { threads, page, view, go, scroll, top, worker, standin, hears } = await start(t);
    threads.juniper.ask("Go on.").says(words(40)).end();
    standin.push("juniper");
    await view.getByText("Sentence").or(view.locator(".msg.them").last()).first().waitFor();
    await hears();
    await scroll(-300);
    const text = await view.evaluate((el) => [...el.querySelectorAll(".msg p")].find((p) => p.getBoundingClientRect().top > el.getBoundingClientRect().top + 40)!.textContent!), was = await top(text);
    await go("Try it on old phones");
    await view.locator(":scope > .log .msg").first().waitFor(); // the page goes to its end once it's there
    await view.evaluate((el) => { el.scrollTop = 0; });
    worker("old").says(words(60, "Report"));
    standin.push("old");
    await view.getByText("Report 60.").waitFor();
    assert.equal(await view.evaluate((el) => el.scrollTop), 0, "a growing report doesn't take the page along");
    await page.getByRole("button", { name: "Back to chat" }).click();
    await until("the chat is where it was", async () => Math.abs(((await top(text)) ?? 9999) - was!) <= 1);
  });

  test("an alert for its answer opens the thread's page, at the answer", async (t) => {
    const { page, view, base, worker, standin } = await start(t);
    worker("layout").end().ask(ASK).says("It does.").end();
    standin.push("layout");
    await page.goto(`${base}/#open=juniper.h2`);
    await view.getByRole("heading", { name: "Fit checkout on a phone" }).waitFor();
    await view.locator(":scope > .log").getByText("It does.").waitFor();
    await button(page, "Write to the coordinator").waitFor();
  });

  for (const size of ["wide", "small", "phone", "slim"] as const) test(`${size}: the box names the thread, and only its title is ever cut`, async (t) => {
    const title = "Try the whole checkout on the oldest phones we have, with a slow connection", { page, about, go, who, cut, worker, standin, box } = await start(t, { size });
    await go(LAYOUT);
    assert.deepEqual([await who(), await cut()], [TO_LAYOUT, isPhone(size) ? [LAYOUT] : []]);
    await picture(page, `${size}-thread-names`);
    worker("layout").title = title;
    standin.push("layout");
    await until("it has the new title", async () => (await who()) === `To “${title}”`);
    const only = async (whole: string) => {
      const cuts = await cut();
      assert.ok(cuts.every((part) => part === title), `cut: ${cuts}`);
      assert.equal(await about.locator(".to span:not(:has(span))").first().textContent(), whole);
      assert.equal(await about.locator(".to span").last().textContent(), "”");
      assert.equal(await about.locator(".to, .to span").evaluateAll((all) => new Set(all.map((el) => getComputedStyle(el).font)).size), 1, "all in one kind of letter");
      assert.equal(await about.locator("button").evaluate((el) => el.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth + 1), true);
      assert.deepEqual(await sideways(page), []);
    };
    await only("To “");
    await picture(page, `${size}-thread-long-name`);
    await about.locator("button").click();
    await about.getByText("To the coordinator").waitFor();
    assert.equal(await who(), `To the coordinator, about “${title}”`);
    await only("To the coordinator");
    // On a phone there's only room for a letter or two of the rest, which would say nothing. The title stands on the page.
    assert.equal(await about.locator(".to").evaluate((el) => el.children[1].getBoundingClientRect().top < el.getBoundingClientRect().bottom - 1), !isPhone(size));
    await picture(page, `${size}-thread-long-name-coordinator`);
    assert.equal(await box.getAttribute("placeholder"), "Message Juniper");
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: the thread is taken off just before the user types: nothing they type goes to the coordinator`, async (t) => {
    const { page, box, about, go, to, store, chat } = await start(t, { size });
    await go(LAYOUT);
    await box.focus();
    store.board.remove("juniper", { thread: "thread-layout" } as never);
    await chat();
    await about.waitFor({ state: "hidden" });
    assert.equal(await box.evaluate((el) => el === document.activeElement), false);
    await page.keyboard.type("Never touch the prices");
    await page.keyboard.press("Enter");
    assert.deepEqual([await box.inputValue(), to()], ["", []]);
    // Whoever goes there themselves can write at once, as always.
    await box.fill("For the coordinator");
    await box.press("Enter");
    await until("it's sent", async () => to().length === 1);
    assert.deepEqual(to(), [["thread-juniper", "For the coordinator"]]);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: the project is archived elsewhere while the user writes to its thread: the page says so, nothing goes out, and the words are there after Bring back`, async (t) => {
    const { page, box, go, to, store, web, who, line } = await start(t, { size }), archived = async () => { web.onDevices(); await page.locator("#note").getByText("Juniper is archived.").waitFor(); await page.locator('#groups [data-project="juniper"]').first().waitFor({ state: "detached" }); };
    const back = async () => { store.bringBack("juniper"); web.onDevices(); await page.locator('#groups [data-project="juniper"]').first().waitFor(); if (!isPhone(size)) await page.locator('#groups [data-project="juniper"]').first().click(); };
    await go(LAYOUT);
    await box.fill("Half a sentence");
    store.archive("juniper");
    await archived();
    assert.equal(await box.evaluate((el) => el === document.activeElement), false, "what the user types on isn't for the next project");
    await page.keyboard.type(" and more");
    await page.keyboard.press("Enter");
    if (!isPhone(size)) assert.equal(await box.inputValue(), "");
    await back();
    await go(LAYOUT);
    assert.deepEqual([await box.inputValue(), await who(), to()], ["Half a sentence", TO_LAYOUT, []]);
    // And with Enter before the page has heard of it: the server says no, and the page hears why only after that.
    await page.route("**/write", (route) => route.fulfill({ status: 410, contentType: "application/json", body: JSON.stringify({ error: "archived" }) }), { times: 1 });
    await box.press("Enter");
    await line.getByText("Not sent. Your message is still here.").waitFor();
    assert.equal(await box.inputValue(), "Half a sentence");
    store.archive("juniper");
    await archived();
    await back();
    await go(LAYOUT);
    assert.equal(await box.inputValue(), "Half a sentence");
    await box.press("Enter");
    await until("it's sent", async () => to().length === 1);
    assert.deepEqual(to(), [["thread-layout", "Half a sentence"]]);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: a question in the chat stays there while the user writes to a thread, and moves to Tasks once they write to the coordinator`, async (t) => {
    const { page, view, box, about, go, write, threads, standin, to } = await start(t, { size, asking: true }), phone = isPhone(size);
    const dot = page.locator(phone ? "#tabs .dot" : "#toggle .dot"), chat = async () => { if (phone) { await button(page, "Back").first().click(); await page.locator("#tabs").getByText("Chat").tap(); await view.waitFor(); } else { await button(page, "Back to chat").click(); await button(page, "Close the panel").click(); } }, asks = () => view.locator(".ask");
    await go(LAYOUT);
    await write("Can the total stay in view?");
    await chat();
    await asks().first().waitFor();
    assert.equal(await dot.locator("visible=true").count(), 0, "the question is in the chat, so nothing points to Tasks");
    await box.fill("Kept for later");
    await go(LAYOUT);
    assert.equal(await box.inputValue(), "");
    await box.fill("For the thread");
    await about.locator("button").click();
    assert.equal(await box.inputValue(), "Kept for later");
    await write("How is this one going?");
    threads.juniper.says("Well.").end();
    standin.push("juniper");
    await picture(page, `${size}-thread-and-question`);
    await about.locator("button").click();
    assert.equal(await box.inputValue(), "For the thread");
    await chat();
    await dot.locator("visible=true").first().waitFor();
    assert.equal(await asks().count(), 0);
    assert.deepEqual(to().map(([id]) => id), ["thread-layout", "thread-juniper"]);
  });

  test("a team's agent that a coordinator linked says where to write to it, and the words stay", async (t) => {
    const { box, go, to, line, stand, store, page } = await start(t), made = stand.make("trail", { goal: "x", sessions: "thread", agents: [{ name: "coordinator" }, { name: "layout" }] });
    await go(LAYOUT);
    await box.fill("Can it be smaller?");
    store.addTeam({ name: "Trail Map", repo: made.repo, place: made.place });
    await box.press("Enter");
    await line.getByText("This is an agent of a team. Write to it on the team’s page.").waitFor();
    assert.deepEqual([await box.inputValue(), to()], ["Can it be smaller?", []]);
    await page.waitForTimeout(3500);
    assert.match((await line.textContent())!, /agent of a team/);
  });
});
