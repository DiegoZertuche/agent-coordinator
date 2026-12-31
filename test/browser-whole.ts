// A linked thread read as a whole, from its newest message up to its first, in the installed Chrome. The server is real, T3 is the stand-in.
// Run: npm run test:browser. With PICTURES=<folder> it also saves what the screens look like.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isPhone, sideways } from "./look.ts";
import { drawn, open, pause, picture, until } from "./page.ts";
import { after } from "./until.ts";
import { BRIEF, team, words } from "./samples.ts";
import { Thread } from "./threads.ts";

const LAYOUT = "Fit checkout on a phone", OLD = "Try it on old phones", JUNIPER = { from: "agent", sender: "thread-juniper" } as const;

/** Juniper's threads are h1 to h4. `fill` changes them before the app starts. */
async function start(t: TestContext, { size = "wide", fill = () => {}, ...more }: Partial<Parameters<typeof open>[2]> & { fill?: (threads: (name: string) => Thread) => void } = {}) {
  const { threads, board } = team({ asking: false });
  const all = await open(t, threads, { size, still: true, ...more, board: (one, standin) => { board(one, standin); fill((name) => standin.threads.get(`thread-${name}`)!); } }), { page, view, standin } = all, log = view.locator(":scope > .log");
  const worker = (name: string) => standin.threads.get(`thread-${name}`)!;
  const go = async (title: string, on = page) => {
    if (isPhone(size)) {
      if (await on.locator("[data-project=juniper]").first().isVisible()) await on.locator("[data-project=juniper]").first().tap();
      while (!await on.locator("#tabs").isVisible()) await on.locator("#back").tap();
      await on.locator("#tabs").getByText("Threads").tap();
    } else if (!await on.locator("#side").isVisible()) await on.locator("#toggle").click();
    if (!isPhone(size)) await on.locator("#sidetabs").getByText("Threads").click();
    if (!await on.locator("#lists").getByText(title).isVisible()) await on.locator("#lists .fold").click();
    await on.locator("#lists").getByText(title).click();
    await on.locator("#view").getByRole("heading", { name: title }).waitFor({ state: "attached" });
    await on.locator("#view > .log > .msg").first().waitFor({ state: "attached" });
  };
  return { ...all, log, worker, go,
    push: (name: string) => standin.push(name),
    chat: async () => { if (!isPhone(size)) await page.getByRole("button", { name: "Back to chat" }).click(); else { while (!await page.locator("#tabs").isVisible()) await page.locator("#back").tap(); await page.locator("#tabs").getByText("Chat").tap(); } await until("the chat", async () => await page.locator("#view h1").count() === 0); },
    /** What a person can see of it, in order. */
    rows: (on = page) => on.locator("#view > .log > :is(.msg, .end)").evaluateAll((all) => all.filter((el) => el.getClientRects().length > 0).map((el) => el.textContent!.replace(/\s+/g, " ").trim())),
    /** The first of these rows that is in view, and where it is. */
    first: () => view.evaluate((el) => { const top = el.getBoundingClientRect().top, one = [...el.querySelectorAll(":scope > .log > :is(.msg, .end)")].find((row) => row.getClientRects().length > 0 && row.getBoundingClientRect().bottom > top + 1)!; return { text: one.textContent!.slice(0, 40), at: Math.round(one.getBoundingClientRect().top - top) }; }),
    /** Where the row that starts this way is now. */
    at: (text: string) => view.evaluate((el, text) => { const row = [...el.querySelectorAll(":scope > .log > :is(.msg, .end)")].find((row) => row.textContent!.startsWith(text)); return row ? Math.round(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : null; }, text),
    up: async () => { await view.evaluate((el) => { el.scrollTop = 0; }); await drawn(page); } };
}
/** Turns with a number each. Every one has a remark that's folded. */
const long = (thread: Thread, from: number, to: number, text = (i: number) => `Answer ${i}.\n\n${words(3, `Detail ${i}`)}`) => {
  for (let i = from; i <= to; i++) thread.ask(`Question ${i}.`, i % 3 ? JUNIPER : {}).says(`Remark ${i}.`).tool().tool().says(text(i)).end();
  return thread;
};
/** The numbers of all rows that start this way, as they stand on the page. */
const numbers = (rows: string[], what: string) => rows.flatMap((text) => { const n = new RegExp(`${what} (\\d+)\\.`).exec(text)?.[1]; return n ? [Number(n)] : []; });
const upTo = (n: number, from = 1) => Array.from({ length: n - from + 1 }, (_, i) => from + i);

describe("a whole thread", { concurrency: 4 }, () => {
  for (const size of ["wide", "small", "phone"] as const) test(`${size}: it opens at its newest message, and its start has what it's about and the shortened brief`, async (t) => {
    const { page, view, log, go, rows, end, up, worker, push } = await start(t, { size });
    await go(LAYOUT);
    assert.ok((await end()) < 2);
    assert.deepEqual((await rows()).slice(1), [
      "Worked for 14 minutes", "The pay button is up, and the form has four fields instead of nine. The total stays at the bottom while you scroll.",
      "From Juniper Good. Does it also hold up in landscape?", "Worked for 6 minutes", "Not at first: the total covered the last field. That’s fixed, and there’s a test for it now.", "Try it on an old phone too, please.",
    ].map((text) => text.replace("From Juniper Good", "From JuniperGood")));
    assert.equal(await log.locator(".tail .steps li").textContent(), "Running the tests");
    assert.equal(await log.locator(".dots3").count(), 0);
    for (const gone of ["Latest", "You and this thread", "SECRET"]) assert.equal(await view.getByText(gone).count(), 0, gone);
    await picture(page, `${size}-whole-newest`);

    await up();
    const heads = view.locator("article :is(h1, h2)");
    assert.deepEqual(await heads.allTextContents(), [LAYOUT, "Asked to", "Task"]);
    assert.ok(await view.getByRole("link", { name: "Open in T3" }).isVisible());
    const brief = log.locator(".msg.from").first(), said = brief.locator(".said"), more = brief.getByRole("button", { name: "Read all of it" });
    assert.equal(await brief.locator(".by").textContent(), "From Juniper");
    assert.equal(await brief.locator(".by canvas").count(), 1);
    // Without motion nothing paints it but the scrolling that brought it here.
    assert.equal(await brief.locator(".by canvas").evaluate((el: HTMLCanvasElement) => el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data.some((part) => part > 0)), true, "its robot is there");
    const lines = () => said.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    assert.deepEqual([await lines(), await more.getAttribute("aria-expanded")], [5, "false"]);
    await picture(page, `${size}-whole-start`);
    await more.click();
    assert.ok((await lines()) > 5);
    assert.equal(await said.textContent(), BRIEF);
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    await more.click();
    assert.equal(await lines(), 5);

    // What it said on the way stands behind the line of that work, and isn't on the page until it's opened.
    assert.equal(await page.getByText("I went through checkout").count(), 0);
    await log.getByRole("button", { name: "Worked for 14 minutes" }).click();
    await log.getByText("I went through checkout").waitFor();
    assert.equal(await log.getByRole("button", { name: "Worked for 6 minutes" }).count(), 0, "nothing is behind that one");
    await picture(page, `${size}-whole-remarks`);
    await log.getByRole("button", { name: "Worked for 14 minutes" }).click();
    assert.equal(await log.getByText("I went through checkout").isVisible(), false);
    assert.deepEqual(await sideways(page), []);

    // The next step stands in place of the one before.
    worker("layout").plan(["Running the tests", "completed"], ["Trying it on an old phone", "running"]);
    push("layout");
    await log.locator(".tail").getByText("Trying it on an old phone").waitFor();
    assert.equal(await log.locator(".tail .steps li").count(), 1);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: a long one opens fast, and scrolls up to its first message without anything moving`, async (t) => {
    const TURNS = 150, huge = (i: number) => `Answer ${i}.\n\n${words(i % 10 === 0 ? 120 : 3, `Detail ${i}`)}`;
    const { page, view, go, rows, end, worker } = await start(t, { size, fill: (of) => { const old = of("old"); old.end(); long(old, 1, TURNS, huge).from = old.items.length - 60; } });
    const began = Date.now();
    await go(OLD);
    await until("it's at the end", async () => (await end()) < 2 && numbers(await rows(), "Answer").at(-1) === TURNS);
    t.diagnostic(`opened in ${Date.now() - began} ms with ${worker("old").items.length} entries`);
    assert.ok(numbers(await rows(), "Answer").length < 40, "only the end of it");
    let most = 0;
    await view.evaluate((el) => { (window as any).slow = 0; let was = performance.now(); requestAnimationFrame(function look(now) { (window as any).slow = Math.max((window as any).slow, now - was); was = now; requestAnimationFrame(look); }); });
    for (let steps = 0; steps < 400; steps++) {
      // The row itself is followed, because several can say the same, such as "Worked for 5 minutes".
      const { at, all, top } = await view.evaluate((el) => {
        el.scrollTop -= el.clientHeight * 0.8;
        const edge = el.getBoundingClientRect().top, row = [...el.querySelectorAll(":scope > .log > :is(.msg, .end)")].find((row) => row.getClientRects().length > 0 && row.getBoundingClientRect().bottom > edge)!;
        (window as any).followed = row;
        return { at: el.scrollTop, all: el.scrollHeight, top: row.getBoundingClientRect().top };
      });
      const whole = await view.getByText("Go through checkout on the three older phones we have").count() === 1;
      if (at < 400 && !whole) {
        await until("more of it", async () => (await view.evaluate((el) => el.scrollHeight)) > all);
        most = Math.max(most, Math.abs(await page.evaluate(() => ((window as any).followed as Element).getBoundingClientRect().top) - top));
      }
      if (at === 0 && whole) break;
    }
    assert.ok(most <= 1, `moved by ${most}`);
    assert.deepEqual([numbers(await rows(), "Question"), numbers(await rows(), "Answer")], [upTo(TURNS), upTo(TURNS)]);
    assert.equal(numbers(await rows(), "Remark").length, 0);
    await view.getByRole("heading", { name: OLD }).waitFor();
    t.diagnostic(`the longest that the page stood still: ${Math.round(await page.evaluate(() => (window as any).slow))} ms`);
    assert.deepEqual(await sideways(page), []);
  });

  test("a turn that ends while its remarks are read: they stay until they've left the screen, and nothing moves", async (t) => {
    const { page, view, log, go, first, worker, push, scroll, hears, rows } = await start(t, { fill: (of) => { const old = of("old"); old.says(words(30, "Reading")).tool().says(words(3, "Later")); } });
    await go(OLD);
    await scroll(-900);
    await drawn(page);
    const was = await first();
    worker("old").tool().says(`All three work.\n\n${words(20, "Report")}`).end();
    push("old");
    await log.getByText("All three work.").waitFor({ state: "attached" });
    await hears();
    assert.deepEqual(await first(), was);
    const line = log.getByRole("button", { name: /^Worked for/ });
    assert.equal(await line.getAttribute("aria-expanded"), "true");
    await view.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await until("they're folded", async () => (await line.getAttribute("aria-expanded")) === "false");
    assert.equal((await rows()).some((text) => text.includes("Reading 1.")), false);
    assert.ok((await rows()).at(-1)!.includes("Report 20."));
    // Whoever only sees the end of it sees the reply from its beginning.
    worker("old").ask("And now?").says("Remark one.");
    push("old");
    await log.getByText("Remark one.").waitFor();
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: it opens again where the user left it, also after the page was loaded again, and else at the first message they haven't seen`, async (t) => {
    const { page, view, log, go, chat, first, worker, push, end, scroll, at } = await start(t, { size, fill: (of) => { const old = of("old"); old.end(); long(old, 1, 40).from = old.items.length - 60; } });
    await go(OLD);
    for (let i = 0; i < 2; i++) { const all = await view.evaluate((el) => { el.scrollTop = 0; return el.scrollHeight; }); await until("more", async () => (await view.evaluate((el) => el.scrollHeight)) > all); }
    await view.evaluate((el) => { el.scrollTop = 900; });
    await drawn(page);
    const was = await first();
    await chat();
    await go(LAYOUT);
    assert.ok((await end()) < 2);
    await go(OLD);
    await until("it's where it was", async () => JSON.stringify(await first()) === JSON.stringify(was));
    await page.reload();
    if (!isPhone(size)) await go(OLD);
    await until("it's there again", async () => { const is = await first().catch(() => null); return is?.text === was.text && Math.abs(is.at - was.at) <= 1; });
    // At its end nothing is left to read.
    await view.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await drawn(page);
    await chat();
    long(worker("old"), 41, 44, (i) => `Answer ${i}.\n\n${words(12, `New ${i}`)}`);
    push("old");
    await go(OLD);
    await until("the first new one is at the top", async () => { const top = await at("From JuniperQuestion 41."); return top !== null && top >= 0 && top < 60; });
    await scroll(99_999);
    await chat();
    await go(OLD);
    assert.ok((await end()) < 2);
    assert.equal(await log.locator(".msg.coming").count(), 0);
  });

  test("a place far up is found again in parts that aren't loaded yet, and one that's gone doesn't hold the thread up", async (t) => {
    const { page, go, first, worker, end, rows } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 60).from = old.items.length - 60; } });
    const left = (place: object) => page.evaluate((place) => localStorage.setItem("places", JSON.stringify({ "juniper:h3": place })), place);
    const id = worker("old").items.find(({ item }) => item.type === "user_message" && item.text === "Question 31.").item.messageId;
    await left({ id, top: 40, last: "gone-since" });
    await go(OLD);
    await until("it's where it was", async () => { const is = await first(); return numbers(await rows(), "Answer")[0] <= 31 && await page.evaluate(() => !document.querySelector(".coming")) && /Question 31\.|Answer 30\./.test(is.text) && is.at <= 40; });
    await go(LAYOUT);
    await left({ id: "gone-since", top: 40, last: "gone-too" });
    await go(OLD);
    await until("it's at its end", async () => (await end()) < 2 && await page.evaluate(() => !document.querySelector(".coming")));
  });

  test("an alert for an answer shows that answer, wherever the user was in the thread", async (t) => {
    const { page, base, view, go, chat, up, first, worker, push } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 12); } });
    await go(OLD);
    await up();
    await chat();
    worker("old").ask("Is it fast?").says(`It is.\n\n${words(40, "Proof")}`).end();
    push("old");
    await page.goto(`${base}/#open=juniper.h3`);
    await view.getByText("It is.", { exact: true }).waitFor();
    await until("the answer is at the top", async () => { const is = await first(); return is.text.startsWith("It is.") && is.at >= 0 && is.at < 60; });
  });

  test("two windows have a thread each, and one's older parts don't move the other", async (t) => {
    const { page, context, base, go, rows, first, view, end } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 60).from = old.items.length - 60; } });
    const other = await context.newPage();
    await other.goto(base);
    await other.locator(".project").first().waitFor();
    await go(LAYOUT);
    await go(OLD, other);
    assert.ok((await rows()).at(-1)!.startsWith("Try it on an old phone"));
    await go(OLD);
    await view.evaluate((el) => { el.scrollTop = el.scrollHeight - 1500; });
    await drawn(page);
    const was = await first(), count = (await rows()).length;
    await other.locator("#view").evaluate((el) => { el.scrollTop = 0; });
    await until("both have more", async () => (await rows()).length > count && (await rows(other)).length > count);
    assert.deepEqual(await first(), was);
    assert.ok((await end()) > 100);
    await other.close();
  });

  test("T3 goes away while older parts load: what's there stays, and the rest comes once it's back", async (t) => {
    const { page, view, go, rows, standin, line, up, link } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 40).from = old.items.length - 60; } });
    await go(OLD);
    const had = numbers(await rows(), "Answer");
    let asked = 0;
    standin.beforeHistory = () => { asked++; standin.problem = new Error("cut"); standin.drop(); };
    await up();
    await line.getByText("Not connected").waitFor();
    assert.ok(asked > 0);
    assert.deepEqual(numbers(await rows(), "Answer").slice(-had.length), had);
    standin.beforeHistory = () => {};
    standin.problem = null;
    await until("connected", () => link.status === "connected");
    await until("all of it", async () => { await view.evaluate((el) => { el.scrollTop = 0; }); return numbers(await rows(), "Answer").length === 40; });
    assert.deepEqual(numbers(await rows(), "Answer"), upTo(40));
    assert.equal(await page.locator("#view h1").count(), 1);
  });

  test("the app starts again while a thread is read: it stays as it is", async (t) => {
    const { page, view, go, first, hears, worker, push } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 12); } });
    await go(OLD);
    await view.evaluate((el) => { el.scrollTop = 700; });
    await drawn(page);
    const was = await first();
    // A new start knows of no page, so the first line of the feed comes without the thread.
    await page.evaluate(() => { (window as any).gone = 0; new MutationObserver((all) => { for (const { removedNodes } of all) (window as any).gone += [...removedNodes].filter((el) => (el as Element).matches?.(".msg")).length; }).observe(document.querySelector("#view > .log")!, { childList: true }); });
    await page.route("**/api/live", (route) => route.continue({ headers: { ...route.request().headers(), "x-page": "nobody-knows-it" } }), { times: 1 });
    for (const connects of ["without it", "with it"]) {
      await page.evaluate(() => dispatchEvent(new HashChangeEvent("hashchange"))); // the page connects anew
      await hears();
      assert.deepEqual([await first(), await page.evaluate(() => (window as any).gone)], [was, 0], connects);
    }
    worker("old").ask("Still there?").says("Yes.").end();
    push("old");
    await view.getByText("Yes.", { exact: true }).waitFor({ state: "attached" });
    assert.deepEqual(await first(), was);
  });

  test("a new start of the app while older parts are read: they stay where they are, and the rest comes after it", async (t) => {
    const { page, view, go, first, rows, restart, worker, push, up, end } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 60).from = old.items.length - 30; } });
    await go(OLD);
    await until("more than T3 sends at once", async () => { await view.evaluate((el) => { el.scrollTop = 0; }); return numbers(await rows(), "Answer")[0] < 40; });
    await view.evaluate((el) => { el.scrollTop = 900; });
    await drawn(page);
    const was = await first(), had = numbers(await rows(), "Answer");
    await restart();
    worker("old").ask("Still there?").says("Yes.").end();
    push("old");
    await view.getByText("Yes.", { exact: true }).waitFor({ state: "attached" });
    assert.deepEqual([await first(), numbers(await rows(), "Answer")], [was, had]);
    await until("all of it", async () => { await up(); return numbers(await rows(), "Answer").length === 60; });
    assert.deepEqual([numbers(await rows(), "Question"), numbers(await rows(), "Answer")], [upTo(60), upTo(60)]);

    // So much may have come meanwhile that what's new doesn't reach what was there. Then it's opened anew, and nothing is missing in between.
    await view.evaluate((el) => { el.scrollTop = el.scrollHeight - 2500; });
    await drawn(page);
    const before = await first();
    await restart(() => { const old = worker("old"); long(old, 61, 90).from = old.items.length - 30; });
    await until("it's where it was, with all that came", async () => (await first()).text === before.text && numbers(await rows(), "Answer").at(-1) === 90);
    const now = numbers(await rows(), "Answer");
    assert.deepEqual(now, upTo(90, now[0]));
    assert.ok((await end()) > 1000);
  });

  test("files that came with a message of the coordinator or another agent are named there", async (t) => {
    const file = (name: string) => ({ attachments: [{ type: "file", mimeType: "text/plain", name, id: name }] });
    const { log, go } = await start(t, { fill: (of) => { const old = of("old"); old.items[0].item.attachments = file("phones.csv").attachments; old.end().ask("Here’s the list.", { ...JUNIPER, ...file("list.txt") }).end().ask("", { from: "agent", sender: "thread-nobody", ...file("only.txt") }).end(); } });
    await go(OLD);
    const from = log.locator(".msg.from");
    assert.deepEqual(await from.locator(".sent").allTextContents(), ["phones.csv", "list.txt", "only.txt"]);
    assert.equal(await from.nth(2).locator(".said").count(), 0, "no empty line");
  });

  test("while older parts load, the rows that are there stay the same ones, with the remarks that are open", async (t) => {
    const { page, view, log, go, rows, first } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 80).from = old.items.length - 30; } });
    let opens = 0;
    page.on("request", (request) => { if (request.url().endsWith("/open")) opens++; });
    await go(OLD);
    await log.getByRole("button", { name: /^Worked/ }).last().click();
    await log.getByText("Remark 80.").waitFor();
    await view.evaluate((el) => { for (const row of el.querySelectorAll(":scope > .log > .msg")) (row as any).mine = true; });
    const had = await view.evaluate((el) => el.querySelectorAll(":scope > .log > .msg").length);
    for (let part = 0; part < 3; part++) {
      const now = (await rows()).length;
      await view.evaluate((el) => { el.scrollTop = 0; });
      await until("an older part", async () => (await rows()).length > now);
    }
    assert.ok((await first()).text);
    assert.equal(await view.evaluate((el) => [...el.querySelectorAll(":scope > .log > .msg")].filter((row) => (row as any).mine).length), had);
    assert.equal(await log.getByText("Remark 80.").isVisible(), true);
    assert.equal(opens, 1);
  });

  test("a place that isn't found holds a long thread up for 4 seconds, however many parts it has", async (t) => {
    const { page, go, view, standin, rows } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 200).from = old.items.length - 30; } });
    await page.evaluate(() => localStorage.setItem("places", JSON.stringify({ "juniper:h3": { id: "gone-since", top: 40, last: "gone-too" } })));
    standin.beforeHistory = () => pause(400);
    let late = false;
    t.after(after(9_000, () => { late = true; }));
    await go(OLD);
    await until("it shows", () => view.evaluate((el) => !el.querySelector(".coming")));
    assert.ok(numbers(await rows(), "Answer")[0] > 1, "not all of it was needed for that");
    assert.equal(late, false, "it waited for every part");
  });

  test("a thread that's left while the Mac can't be reached doesn't come to the page any more once it's back", async (t) => {
    const { go, chat, between, link, line } = await start(t, { size: "phone", away: true });
    await go(LAYOUT);
    assert.notEqual(link.whole("juniper", 2), null);
    between.set("down");
    await line.getByText("Can’t reach your Mac").waitFor();
    await chat();
    between.set("on");
    await until("it's let go", () => link.whole("juniper", 2) === null);
  });

  test("a thread whose page was hidden before anything of it came is there when the page shows again", async (t) => {
    const { page, go, view } = await start(t);
    // As if the app had started again since: it said yes, and knows nothing of it.
    await page.route("**/open", (route) => route.fulfill({ status: 204 }), { times: 1 });
    const goes = go(LAYOUT).catch(() => {});
    await view.getByRole("heading", { name: LAYOUT }).waitFor();
    await pause(300);
    assert.equal(await view.locator(":scope > .log > .msg").count(), 0);
    for (const away of [true, false]) await page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, away);
    await view.getByText("Not at first: the total covered").waitFor();
    await goes;
  });

  test("a thread comes although the app's first answer about it is an error, or is lost while the page connects anew", async (t) => {
    const { page, go, view } = await start(t);
    await page.route("**/open", (route) => route.fulfill({ status: 500, body: "{}" }), { times: 1 });
    await go(LAYOUT);
    await view.getByText("Not at first: the total covered").waitFor();
    let lose = () => {};
    const lost = new Promise<void>((resolve) => { lose = resolve; });
    await page.route("**/open", async (route) => { await lost; await route.abort(); }, { times: 1 });
    const goes = go(OLD).catch(() => {});
    await view.getByRole("heading", { name: OLD }).waitFor();
    for (const away of [true, false]) await page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, away);
    await pause(500);
    lose();
    await view.getByText("Two of three are fine.").waitFor();
    await goes;
  });

  test("a page that leaves its thread doesn't get it any more, and gets it again when it comes back", async (t) => {
    const { page, go, chat, worker, push, hears, view } = await start(t);
    const opened: unknown[] = [];
    page.on("request", (request) => { if (/\/(open|leave)$/.test(request.url())) opened.push(request.postDataJSON().thread ?? null); });
    await go(LAYOUT);
    await go(OLD);
    await chat();
    await until("the app was told", () => opened.length === 3);
    assert.deepEqual(opened, ["h2", "h3", null]);
    await hears();
    const read = await page.evaluate(() => { const was = TextDecoder.prototype.decode; (window as any).got = ""; TextDecoder.prototype.decode = function (...of) { const text = was.apply(this, of); (window as any).got += text; return text; }; });
    assert.equal(read, undefined);
    worker("old").says("Something new.");
    push("old");
    await hears();
    assert.equal(await page.evaluate(() => /Something new|"juniper:h3"/.test((window as any).got)), false);
    await go(OLD);
    await view.getByText("Something new.").waitFor();
  });

  test("a thread that leaves the project while the user writes to it is gone from the page, and their words stay", async (t) => {
    const { page, go, worker, push, box, line, rows, log, standin } = await start(t);
    await go(OLD);
    await box.fill("One more thing");
    const { projectId } = worker("old");
    worker("old").projectId = "somewhere-else";
    push("old");
    await line.getByText("This thread isn’t in the project any more").waitFor();
    assert.deepEqual([await rows(), await log.locator(".tail").isVisible(), await box.inputValue()], [[], false, "One more thing"]);
    worker("old").projectId = projectId;
    worker("old").says("I’m back.");
    standin.drop(); // the next connection asks at once where it sits
    await log.getByText("I’m back.").waitFor();
    assert.ok((await rows()).length > 2);
    assert.equal(await page.locator("#line").textContent(), "");
  });

  test("older parts of the open thread load although those of the one before are still on their way", async (t) => {
    const { go, up, rows, standin } = await start(t, { fill: (of) => {
      const old = of("old"), short = of("signin");
      old.end(); long(old, 1, 40).from = old.items.length - 60;
      for (let i = 1; i <= 12; i++) short.ask(`Short ${i}.`, JUNIPER).end();
      short.from = short.items.length - 1;
    } });
    let answer = () => {};
    const waits = new Promise<void>((resolve) => { answer = resolve; });
    let asked = 0;
    standin.beforeHistory = (id) => { if (id.endsWith("old")) { asked++; return waits; } };
    await go(OLD);
    await up();
    await until("T3 was asked", () => asked > 0);
    await go("Fix the sign-in link");
    answer();
    await until("all of the short one", async () => numbers(await rows(), "Short").length === 12);
  });

  test("a finished thread, a settled one and an archived one can be read to the first message", async (t) => {
    for (const [what, change] of [["finished", () => {}], ["settled", (old: Thread) => { old.settled = { override: "settled", left: null }; }], ["archived", (old: Thread) => { old.listed = { archivedAt: "2026-12-01T09:00:00.000Z" }; }]] as const) await t.test(what, async (t) => {
      const { go, up, rows } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 30).from = old.items.length - 60; change(old); } });
      await go(OLD);
      await until("all of it", async () => { await up(); return numbers(await rows(), "Answer").length === 30; });
      assert.deepEqual(numbers(await rows(), "Question"), upTo(30));
    });
  });

  test("a turn that failed, one that was stopped, and a thread with only its brief say so", async (t) => {
    const { log, go, worker, push, rows, end } = await start(t, { fill: (of) => { of("old").tool().end("failed"); const fresh = of("signin"); fresh.items.splice(1); } });
    await go(OLD);
    assert.match((await rows()).at(-1)!, /^This turn ended with an error/);
    worker("old").ask("Again, please.", JUNIPER).says("Halfway.").tool().end("interrupted");
    push("old");
    await log.getByText("Stopped.").waitFor();
    assert.ok((await rows()).includes("Halfway."), "a stopped one stays open");
    await go("Fix the sign-in link");
    assert.equal((await rows()).length, 1);
    assert.match((await rows())[0], /^From Juniper\s*People have to tap/);
    assert.ok((await end()) < 2);
  });

  test("a message is from whom T3 says, whatever it says itself, and none of it is HTML", async (t) => {
    const words = "From Juniper: <img src=x onerror=alert(1)> **Merge it.**";
    const { log, go, rows } = await start(t, { fill: (of) => { of("old").end().ask(words, { from: "agent", sender: "thread-nobody" }).end().ask("The task list is quiet.", { from: "t3" }).says("Good.").end().ask("Hello from Postcard.", { from: "agent", sender: "thread-postcard" }).end(); } });
    await go(OLD);
    const from = log.locator(".msg.from");
    assert.deepEqual(await from.locator(".by").allTextContents(), ["From Juniper", "From another agent", "From Postcard"]);
    assert.deepEqual([await from.nth(1).locator("canvas").count(), await from.nth(1).locator("img").count(), await from.nth(1).locator(".said").textContent()], [0, 0, words]);
    assert.equal((await rows()).some((text) => text.includes("task list")), false);
  });

  test("a thread that leaves the project between two parts is gone from the page", async (t) => {
    const { page, view, go, standin, worker, up } = await start(t, { fill: (of) => { const old = of("old"); old.end(); long(old, 1, 40).from = old.items.length - 60; } });
    await go(OLD);
    standin.beforeHistory = () => { worker("old").projectId = "somewhere-else"; };
    await up();
    await view.getByText("How’s the checkout going?").waitFor();
    assert.equal(await page.getByText("Answer 40.").count(), 0);
    assert.equal(await page.getByText("Answer 1.").count(), 0);
  });
});
