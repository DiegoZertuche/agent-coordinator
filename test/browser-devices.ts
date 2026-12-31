// Adding a phone on the Mac, how it comes in, and the list of devices.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContext, Page } from "playwright-core";
import { SIZES, problemsOf, sideways, windowOf } from "./look.ts";
import { LIMIT, button, open, pause, picture, unhurried, until } from "./page.ts";
import { Thread } from "./threads.ts";

const chat = () => ({ mine: new Thread().ask("One").says("SECRET ANSWER.").end() });
const on = { state: "on" } as const;
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const choose = async (page: Page, name: string) => { await page.locator(".dots:visible").first().click(); await item(page, name).click(); };
/** What the camera of a phone would read off the screen. */
const scan = async (page: Page): Promise<string> => {
  const shot = (await page.locator(".qr").screenshot({ animations: "disabled" })).toString("base64");
  return page.evaluate(async (shot) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), (c) => c.charCodeAt(0))]));
    return (await new (window as any).BarcodeDetector({ formats: ["qr_code"] }).detect(image))[0].rawValue;
  }, shot);
};
/** An iPhone's Safari has no Notification. The app on its home screen says that it's one. */
const iPhone = async (context: BrowserContext, app: boolean) => {
  const page = await context.newPage();
  page.setDefaultTimeout(LIMIT);
  await page.addInitScript((app) => {
    if (!app) delete (window as any).Notification;
    Object.defineProperty(navigator, "standalone", { get: () => app });
  }, app);
  return page;
};
const AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const contextOf = async (page: Page, size: keyof typeof SIZES = "phone") => {
  const context = await page.context().browser()!.newContext({ ...windowOf(size), userAgent: AGENT });
  await unhurried(context);
  return context;
};

describe("adding a phone, and the devices", { concurrency: 4 }, () => {
  test("On a Mac: the whole way: the code on the Mac, Safari's steps, the app on the home screen, and the list on the Mac", async (t) => {
    const { page, web, between } = await open(t, chat(), { reach: on });
    await choose(page, "Add a phone");
    await page.locator(".qr").waitFor();
    assert.match((await page.locator(".digits").textContent())!, /^\d{4} \d{4}$/);
    await picture(page, "wide-add-a-phone");
    const link = await scan(page);
    assert.ok(link.startsWith(`${between.address.origin}/#`), link);

    const context = await contextOf(page);
    t.after(() => context.close());
    const safari = await iPhone(context, false), problems = problemsOf(safari, between.address.origin);
    await safari.goto(link);
    await safari.getByRole("heading", { name: "Put it on your home screen" }).waitFor();
    assert.equal(await safari.locator("ol li").count(), 4);
    assert.equal(safari.url(), link, "the app on the home screen starts with this address");
    assert.equal(web.codes.open(Date.now()), true, "Safari leaves the code alone");
    await picture(safari, "phone-home-screen");
    await safari.close();

    const app = await iPhone(context, true);
    await app.goto(link);
    await app.locator(".project").waitFor();
    assert.equal(app.url(), `${between.address.origin}/`);
    await page.locator(".device").nth(1).waitFor();
    assert.equal(await page.locator("#where").textContent(), "Devices and alerts");
    // The page asks again every 15 seconds, and the phone can be on the list a moment before it's in use.
    await page.locator(".device").nth(1).filter({ hasText: /^iPhone.*In use now/ }).waitFor();
    await picture(page, "wide-devices");

    // The home screen starts the app with the same address every time, and that code is used up.
    await app.goto("about:blank");
    await app.goto(link);
    await app.locator(".project").waitFor();
    assert.deepEqual(problems, []);
  });

  test("the app on the home screen gets in with only the cookie, and the cookie is gone after", async (t) => {
    const { page, web, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page);
    t.after(() => context.close());
    const safari = await iPhone(context, false);
    await safari.goto(web.phoneCode()!.link);
    await safari.getByRole("heading").waitFor();
    const [cookie] = await context.cookies();
    assert.deepEqual([cookie.secure, cookie.sameSite], [true, "Strict"]);
    assert.ok(cookie.expires * 1000 < Date.now() + 10 * 60_000 + 5000);
    const app = await iPhone(context, true);
    await app.goto(`${between.address.origin}/`);
    await app.locator(".project").waitFor();
    assert.deepEqual(await context.cookies(), []);
  });

  test("the code of another app at this Mac's address is left alone", async (t) => {
    const { page, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page);
    t.after(() => context.close());
    // A browser doesn't tell ports apart when it keeps cookies, so another copy of the app shares them.
    const theirs = `code${Number(new URL(between.address.origin).port) + 1}`, url = between.address.origin;
    await context.addCookies([theirs, "code"].map((name) => ({ name, value: "their-code", url, secure: true, sameSite: "Strict" as const })));
    const app = await iPhone(context, true), sent: string[] = [];
    app.on("request", (request) => { if (request.url().endsWith("/api/signin")) sent.push(request.postData() ?? ""); });
    await app.goto(`${url}/`);
    await app.locator("input.code").waitFor();
    assert.deepEqual([sent, (await context.cookies()).map(({ name }) => name).sort()], [[], ["code", theirs].sort()]);
  });

  test("with neither, it asks for the digits, and says when they're wrong", async (t) => {
    const { page, web, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page);
    t.after(() => context.close());
    const app = await iPhone(context, true);
    await app.goto(`${between.address.origin}/#already-used`);
    await app.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    await picture(app, "phone-code");
    const { digits } = web.phoneCode()!, wrong = String((Number(digits) + 1) % 1e8).padStart(8, "0"), box = app.getByRole("textbox");
    await box.fill(wrong);
    await button(app, "Continue").click();
    await app.getByRole("alert").getByText("That code didn’t work.").waitFor();
    assert.equal(await box.getAttribute("aria-invalid"), "true");
    await picture(app, "phone-code-wrong");
    await box.fill(`${digits.slice(0, 4)} ${digits.slice(4)}`);
    assert.equal(await app.getByRole("alert").count(), 0);
    await box.press("Enter");
    await app.locator(".project").waitFor();
  });

  test("scanned while the Mac can't be reached, the code is used once it can", async (t) => {
    const { page, web, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), app = await iPhone(context, true), { link } = web.phoneCode()!;
    t.after(() => context.close());
    await app.route("**/api/**", (route) => route.abort());
    await app.goto(link);
    await app.getByRole("heading", { name: "Can’t reach your Mac" }).waitFor();
    await app.unroute("**/api/**");
    await app.locator(".project").waitFor();
    assert.ok(between.asked.length > 0);
  });

  /** What can happen to the answer to a sign-in that the app has taken. */
  const LOST = { "comes too late": "late", "gets lost": "lose" } as const;
  /** The page has waited for as long as it waits, first for 6 seconds and then for 10. */
  const waited = (page: Page) => page.clock.fastForward(10_000);

  for (const [what, how] of Object.entries(LOST)) for (const from of ["the link", "the cookie"]) test(`an answer that ${what}: with ${from}, the app on the home screen gets in by itself, and nobody else with that code`, async (t) => {
    const { page, web, store, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), other = await contextOf(page), { link } = web.phoneCode()!, phones = () => store.devices.list().filter(({ door }) => door === "phone");
    t.after(() => Promise.all([context.close(), other.close()]));
    if (from === "the cookie") {
      const safari = await iPhone(context, false);
      await safari.goto(link);
      await safari.getByRole("heading").waitFor();
      await safari.close();
    }
    const app = await iPhone(context, true), stranger = await iPhone(other, true);
    await app.clock.install();
    between.state[how] = "/signin";
    await app.goto(from === "the link" ? link : `${between.address.origin}/`);
    await until("the app has let it in", () => phones().length > 0);
    between.state[how] = null;
    await stranger.goto(link);
    await stranger.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    if (how === "late") await waited(app);
    await app.locator(".project").waitFor();
    await stranger.goto("about:blank");
    await stranger.goto(link);
    await stranger.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    assert.deepEqual([phones().length, web.codes.came], [1, 1]);
    assert.deepEqual([await context.cookies(), app.url()], [[], `${between.address.origin}/`]);
    assert.deepEqual(await app.evaluate(() => Object.keys(localStorage).filter((key) => key !== "project")), ["token"], "what it asked with is its token now, and nothing else is left");
  });

  for (const [what, how] of Object.entries(LOST)) test(`an answer that ${what}: the same digits work again, and only on that phone`, async (t) => {
    const { page, web, store, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), other = await contextOf(page), { digits } = web.phoneCode()!, phones = () => store.devices.list().filter(({ door }) => door === "phone");
    t.after(() => Promise.all([context.close(), other.close()]));
    const app = await iPhone(context, true), stranger = await iPhone(other, true);
    // Its 20 seconds pass when the test says so.
    await app.addInitScript(() => { const all: AbortController[] = []; AbortSignal.timeout = () => { const one = new AbortController(); all.push(one); return one.signal; }; (window as any).waited = () => { for (const one of all) one.abort(); }; });
    for (const one of [app, stranger]) { await one.goto(`${between.address.origin}/`); await one.getByRole("textbox").fill(digits); }
    between.state[how] = "/signin";
    await button(app, "Continue").click();
    await until("the app has let it in", () => phones().length > 0);
    if (how === "late") await app.evaluate(() => (window as any).waited());
    await app.getByRole("alert").getByText("Can’t reach your Mac. Try again.").waitFor();
    between.state[how] = null; // only now, because Chrome may repeat a request whose connection was lost
    await button(stranger, "Continue").click();
    await stranger.getByRole("alert").getByText("That code didn’t work.").waitFor();
    await button(app, "Continue").click();
    await app.locator(".project").waitFor();
    const answer = stranger.waitForResponse("**/api/signin");
    await button(stranger, "Continue").click();
    assert.equal((await answer).status(), 401);
    await stranger.getByRole("alert").getByText("That code didn’t work.").waitFor();
    assert.deepEqual([phones().length, web.codes.came], [1, 1]);
  });

  for (const [what, by] of [["opened again with its link", "link"], ["loaded again without it", "/"], ["loaded again after its digits were typed", "digits"]]) test(`a page that was closed before its answer came gets in when it's ${what}, as the same phone`, async (t) => {
    const { page, web, store, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), { link, digits } = web.phoneCode()!, start = `${between.address.origin}/`, phones = () => store.devices.list().filter(({ door }) => door === "phone").length;
    t.after(() => context.close());
    const first = await iPhone(context, true);
    between.state.late = "/signin";
    await first.goto(by === "digits" ? start : link);
    if (by === "digits") {
      await first.getByRole("textbox").fill(digits);
      await button(first, "Continue").click();
    }
    await until("the app has let it in", () => phones() > 0);
    await first.close();
    between.state.late = null;
    const again = await iPhone(context, true);
    await again.goto(by === "link" ? link : start);
    await again.locator(".project").waitFor();
    assert.deepEqual([phones(), web.codes.came], [1, 1]);
  });

  test("a phone whose code was wrong is asked for one again after a reload, also when it was signed out before its answer came", async (t) => {
    const { page, web, store, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), app = await iPhone(context, true), { link } = web.phoneCode()!, asks = app.getByRole("heading", { name: "Type the code from your Mac" });
    t.after(() => context.close());
    await app.goto(`${between.address.origin}/#made-up`);
    await asks.waitFor();
    await app.reload();
    await asks.waitFor();
    between.state.late = "/signin";
    await app.goto("about:blank");
    await app.goto(link);
    const phone = () => store.devices.list().find(({ door }) => door === "phone");
    await until("the app has let it in", phone);
    store.devices.out(phone()!.id);
    between.state.late = null;
    await app.reload();
    await asks.waitFor();
    assert.equal(phone(), undefined);
  });

  test("a code that something on the way answered for the app isn't used up", async (t) => {
    const { page, web, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), app = await iPhone(context, true);
    t.after(() => context.close());
    between.state.fail = "/signin";
    await app.goto(web.phoneCode()!.link);
    await app.getByRole("heading", { name: "Can’t reach your Mac" }).waitFor();
    between.state.fail = null;
    await app.locator(".project").waitFor();
  });

  for (const [knows, says] of [[true, "signs neither out"], [false, "leaves both in, also if it comes before the first one knows"]] as const) test(`signed out, and in again with the digits in another tab: a late no to what the first tab asked before ${says}`, async (t) => {
    const { page, web, store, between } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), first = await iPhone(context, true), start = `${between.address.origin}/`;
    t.after(() => context.close());
    // The message waits in the page, because what a phone asks can go through its service worker, and Playwright doesn't see that.
    await first.addInitScript((knows) => {
      const { fetch } = window, here = window as any;
      addEventListener("storage", (e) => {
        if (e.key !== "token" || !e.newValue) return;
        if (!knows) e.stopImmediatePropagation(); // it's still on its way to the page
        here.told = true;
      });
      Object.defineProperty(document, "visibilityState", { get: () => (here.away ? "hidden" : "visible") });
      here.others = 0;
      window.fetch = async (path, how) => {
        if (!String(path).endsWith("/send")) { here.others++; return fetch(path, how).finally(() => { here.others--; }); }
        await new Promise<void>((go) => { here.letGo = go; });
        const response = await fetch(path, how);
        here.answered = response.status;
        return response;
      };
    }, knows);
    await first.goto(web.phoneCode()!.link);
    await first.locator(".project").click();
    await first.locator("#text").fill("Still me");
    await first.locator("#send").click();
    await until("the message is on its way", () => first.evaluate(() => Boolean((window as any).letGo)));
    // A tab in the background says so, and then asks for nothing. So this one doesn't hear that the phone was signed out.
    await first.evaluate(() => { (window as any).away = true; document.dispatchEvent(new Event("visibilitychange")); });
    await until("it has said so", () => first.evaluate(() => (window as any).others === 0));
    store.devices.out(store.devices.list().find(({ door }) => door === "phone")!.id);
    const second = await iPhone(context, true);
    await second.goto(start);
    await second.getByRole("textbox").fill(web.phoneCode()!.digits);
    await button(second, "Continue").click();
    await second.locator(".project").waitFor();
    const token = await second.evaluate(() => localStorage.token);
    await until("the browser has told the first one", () => first.evaluate(() => (window as any).told));
    const loaded = knows ? null : first.waitForEvent("load");
    await first.evaluate(() => (window as any).letGo());
    await (loaded ?? first.locator("#line").filter({ hasText: "Not sent. Your message is still here." }).waitFor());
    if (knows) assert.deepEqual(await first.evaluate(() => [(window as any).answered, document.querySelector<HTMLTextAreaElement>("#text")!.value]), [401, "Still me"]);
    assert.equal(await second.evaluate(() => localStorage.token), token);
    for (const one of [first, second]) { await one.goto("about:blank"); await one.goto(start); await one.locator(".project").waitFor(); }
  });

  test("a phone signed out on the Mac shows nothing of a chat any more, and asks for the digits", async (t) => {
    const { page, web } = await open(t, chat(), { reach: on });
    const context = await contextOf(page), app = await iPhone(context, true);
    t.after(() => context.close());
    await app.goto(web.phoneCode()!.link);
    await app.locator(".project").click();
    await app.getByText("SECRET ANSWER.").waitFor();
    await choose(page, "Devices and alerts");
    await button(page, "Sign out iPhone").click();
    await app.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    assert.equal((await app.content()).includes("SECRET"), false);
    await until("the Mac's list is shorter", async () => (await page.locator(".device").count()) === 1);
  });

  test("a phone sees all devices and can sign out only itself", async (t) => {
    const { page, web, store } = await open(t, chat(), { size: "phone", away: true });
    store.devices.add("b".repeat(64), "mac", "Mozilla/5.0 (Macintosh) Chrome/140.0", Date.now() - 1000);
    await page.locator("#listdots").click();
    assert.equal(await item(page, "Add a phone").isVisible(), false);
    await picture(page, "phone-menu");
    await item(page, "Devices and alerts").click();
    await until("both are there", async () => (await page.locator(".device").count()) === 2);
    assert.equal(await page.locator(".device button").count(), 1);
    assert.equal(await page.getByText("Sign out all").count(), 0);
    assert.deepEqual(await sideways(page), []);
    await picture(page, "phone-devices");
    await page.locator("#back").click();
    await page.locator("#list").waitFor();
    await page.goForward();
    await page.locator(".device button").click();
    await page.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    assert.equal(web.phoneCode() !== null, true);
    assert.equal(store.devices.list().length, 1);
  });

  test("Sign out all ends this page too", async (t) => {
    const { page, store } = await open(t, chat(), { reach: on });
    store.devices.add("c".repeat(64), "phone", AGENT, Date.now());
    await choose(page, "Devices and alerts");
    await button(page, "Sign out all").click();
    await page.getByText("This page isn’t signed in. Run npm start for a new link.").waitFor();
    assert.equal((await page.content()).includes("SECRET"), false);
    assert.equal(store.devices.list().length, 0);
  });

  test("Escape, Back to chat and the menu work on both screens, by keyboard too", async (t) => {
    const { page } = await open(t, chat(), { reach: on }), at = () => page.locator("#where").textContent();
    for (const name of ["Devices and alerts", "Add a phone"]) {
      await page.locator("#listdots").focus();
      await page.keyboard.press("Enter");
      while ((await page.evaluate(() => document.activeElement!.textContent)) !== name) await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await until(name, async () => (await at()) === name);
      assert.equal(await page.locator("#box").isVisible(), false);
      await page.keyboard.press("Escape");
      await until("the chat is back", async () => (await at()) === "mine");
      assert.equal(await page.evaluate(() => document.activeElement!.id), "listdots");
      await choose(page, name);
      await button(page, "Back to chat").click();
      assert.equal(await at(), "mine");
      assert.equal(await page.locator("#box").isVisible(), true);
    }
  });

  test("a code that ended says so, and there's a new one a tap away", async (t) => {
    const { page, web, store, time } = await open(t, chat(), { reach: on });
    await choose(page, "Add a phone");
    const first = await page.locator(".digits").textContent();
    time.shift = 11 * 60_000;
    web.onDevices();
    await page.getByText("This code has ended.").waitFor();
    assert.equal(await page.locator(".qr").count(), 0);
    await button(page, "New code").click();
    await page.locator(".qr").waitFor();
    assert.notEqual(await page.locator(".digits").textContent(), first);
    assert.equal(store.devices.list().length, 1);
  });

  test("a code that ended while another phone is in use says so too, and the next one still leads to the list", async (t) => {
    const { page, web, store, time } = await open(t, chat(), { reach: on });
    store.devices.add("another", "phone", AGENT, Date.now());
    await choose(page, "Add a phone");
    await page.locator(".qr").waitFor();
    time.shift = 11 * 60_000;
    store.devices.use("another", "phone", AGENT, Date.now() + time.shift);
    web.onDevices();
    await page.getByText("This code has ended.").waitFor();
    assert.equal(await page.locator("#where").textContent(), "Add a phone");
    await button(page, "New code").click();
    const digits = (await page.locator(".digits").textContent())!;
    assert.equal(web.codes.take("phone", { digits }, Date.now() + time.shift), true);
    web.onDevices();
    await page.locator(".device").nth(1).waitFor();
  });

  for (const [why, says] of Object.entries({
    missing: "Your phone reaches this Mac through Tailscale. Install it on both and sign in, then try again.", stopped: "Tailscale is off on this Mac. Turn it on, then try again.",
    "no-https": "HTTPS Certificates", failed: "Tailscale didn’t answer as expected.", gone: "The app’s entry in Tailscale is gone.", taken: "Something else has taken the app’s address in Tailscale.",
    public: "open to the whole internet", "others-changed": "Another entry in Tailscale changed", port: "Another program on this Mac uses port 0",
  })) test(`without a way for phones, both screens say why: ${why}`, async (t) => {
    const { page } = await open(t, chat(), { reach: { state: "trouble", why } as any });
    await choose(page, "Add a phone");
    await page.locator("#view").getByText(says).waitFor();
    await button(page, "Try again").waitFor();
    if (why === "missing") await picture(page, "wide-no-tailscale");
    await choose(page, "Devices and alerts");
    await page.getByRole("heading", { name: "Phones can’t reach this Mac" }).waitFor();
    assert.ok((await page.locator("#view").textContent())!.includes(says));
    if (why === "gone") await picture(page, "wide-devices-trouble");
  });

  for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) test(`${size}: everything fits`, async (t) => {
    const { page, web, between } = await open(t, chat(), { size, reach: on });
    for (const name of ["Add a phone", "Devices and alerts"]) {
      await choose(page, name);
      await page.locator(".qr, .device").first().waitFor();
      assert.deepEqual(await sideways(page), [], name);
      await picture(page, `${size}-${name.toLowerCase().replaceAll(" ", "-")}`);
      if (await page.locator("#back").isVisible()) await page.locator("#back").click();
    }
    const context = await contextOf(page, size);
    t.after(() => context.close());
    const safari = await iPhone(context, false), app = await iPhone(await contextOf(page, size), true);
    await safari.goto(web.phoneCode()!.link);
    await app.goto(`${between.address.origin}/`);
    for (const [page, name] of [[safari, "steps"], [app, "digits"]] as const) {
      await page.locator(".page h1").waitFor();
      assert.deepEqual(await sideways(page), [], name);
      await picture(page, `${size}-${name}`);
    }
    await app.context().close();
  });
});
