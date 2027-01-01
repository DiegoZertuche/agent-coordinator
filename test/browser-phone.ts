// The page on a phone, through a stand-in for Tailscale Serve.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { names } from "../src/copy.ts";
import { SIZES, sideways } from "./look.ts";
import { drawn, open, pause, picture, tap, until } from "./page.ts";
import { team } from "./samples.ts";
import { Thread } from "./threads.ts";

const chat = () => ({ mine: new Thread().ask("One").says("SECRET ANSWER.").end() });
/** Waits until the phone holds the page itself. */
const kept = (page: any) => until("the phone keeps the page", () => page.evaluate(async () => {
  const names = await caches.keys();
  return navigator.serviceWorker.controller !== null && names.length === 1 && (await (await caches.open(names[0])).keys()).length > 5;
}));

describe("the page on a phone", { concurrency: 4 }, () => {
  test("a cold start without the Mac says so, and the projects come back by themselves", async (t) => {
    const { page, between } = await open(t, chat(), { size: "phone", away: true });
    await kept(page);
    between.set("off");
    await page.reload();
    await page.getByRole("heading", { name: "Can’t reach your Mac" }).waitFor();
    assert.equal(await page.locator("#list").isVisible(), false);
    assert.deepEqual(await sideways(page), []);
    await picture(page, "phone-cant-reach");
    between.set("on");
    await page.locator(".project").waitFor();
    assert.equal(await page.getByText("Can’t reach your Mac").count(), 0);
  });

  test("the same when the app isn't running, and when the Mac takes the call and says nothing", async (t) => {
    const { page, between } = await open(t, chat(), { size: "phone", away: true });
    await kept(page);
    for (const is of ["down", "asleep"] as const) {
      between.set(is);
      await page.reload();
      await page.getByRole("heading", { name: "Can’t reach your Mac" }).waitFor();
    }
  });

  for (const size of ["phone", "slim", "short", "sideways"] as const) test(`${size}: "Can’t reach your Mac" fits`, async (t) => {
    const { page, between } = await open(t, chat(), { size, away: true });
    await kept(page);
    between.set("off");
    await page.reload();
    const title = page.getByRole("heading", { name: "Can’t reach your Mac" });
    await title.waitFor();
    assert.deepEqual(await sideways(page), []);
    const { y, height } = (await title.boundingBox())!;
    assert.ok(y >= 0 && y + height <= SIZES[size][1]);
    await picture(page, `${size}-cant-reach`);
  });

  test("with a chat open it stays, with a line that says so", async (t) => {
    const { page, between, line, says, box } = await open(t, chat(), { size: "phone", away: true });
    await page.locator(".project").click();
    await box.fill("Still here");
    between.set("off");
    await line.getByText("Can’t reach your Mac. Trying again.").waitFor();
    assert.equal(await says("SECRET ANSWER.").isVisible(), true);
    assert.equal(await box.inputValue(), "Still here");
    between.set("on");
    await until("the line is gone", async () => !(await line.isVisible()));
  });

  test("35 silent seconds count as lost, and a connection that only has nothing new doesn't", async (t) => {
    const { page, between, line } = await open(t, chat(), { size: "phone", away: true, beat: 200, before: async (page) => {
      await page.clock.install();
      await page.routeWebSocket(/\/api\/road$/, () => {}); // the second road opens and says nothing: if it brought the news first, the page would go back to the usual way with a new connection
    } });
    const connections = () => between.asked.filter((what) => what === "GET /api/live").length;
    /** The page has heard from the Mac again, which has nothing new, and what it does then is done: it only reads on after that. */
    const heard = () => page.evaluate(() => (window as any).heard as number), hears = async () => { const before = await heard(); await until("it hears from the Mac", async () => (await heard()) >= before + 2); };
    await page.locator(".project").click();
    await hears();
    const before = connections(); // a slow start can take more than one
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 20_000)); // from here on its time passes only when the test says so
    for (let i = 0; i < 3; i++) {
      await hears();
      await page.clock.fastForward(30_000);
    }
    await hears();
    assert.equal(await line.isVisible(), false);
    assert.equal(connections(), before, "still the same connection");
    between.set("asleep");
    // The last word from before may only just get to the page, and then the silence starts later.
    await until("36 seconds went by without a word", async () => { const before = await heard(); await page.clock.fastForward(36_000); return (await heard()) === before; });
    await line.getByText("Can’t reach your Mac. Trying again.").waitFor();
  });

  test("back after hours in the background, it shows the latest", async (t) => {
    const { page, thread, standin, says, between } = await (async () => { const threads = chat(), app = await open(t, threads, { size: "phone", away: true }); return { ...app, thread: threads.mine }; })();
    await page.locator(".project").click();
    await says("SECRET ANSWER.").waitFor();
    const away = (is: boolean) => page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, is);
    await away(true);
    between.set("off");
    thread.ask("Two").says("Written meanwhile.").end();
    standin.push("mine");
    between.set("on");
    await away(false);
    await says("Written meanwhile.").waitFor();
  });

  test("a message sent without a connection stays in the box, and is sent once even if the answer got lost", async (t) => {
    const { page, between, box, line, sent, says } = await open(t, chat(), { size: "phone", away: true });
    await page.locator(".project").click();
    await box.fill("Only once");
    between.set("off");
    await page.locator("#send").click();
    await until("it says so", async () => /Not sent|Can’t reach/.test((await line.textContent())!));
    await until("it was tried", async () => !(await box.evaluate((el: HTMLTextAreaElement) => el.readOnly)));
    assert.equal(await box.inputValue(), "Only once");
    assert.equal(sent().length, 0);
    between.set("on");
    await until("it's connected", async () => !/Can’t reach/.test((await line.textContent())!));
    between.state.lose = "/send";
    await page.locator("#send").click();
    await says("Only once").waitFor();
    between.state.lose = null;
    await until("the box is empty", async () => (await box.inputValue()) === "");
    // Chrome may repeat a request whose connection was lost. T3 takes the same message only once.
    assert.equal(new Set(sent().map((one) => one.messageId)).size, 1);
    assert.equal(await says("Only once").count(), 1);
  });

  test("an answer whose reply got lost is given once", async (t) => {
    const { page, between, store, sent } = await open(t, team().threads, { size: "phone", away: true, hold: 100, board: team().board });
    await page.locator(".need [data-card]").first().waitFor();
    between.state.lose = "/answer";
    await tap(page.locator(".need [data-card]").first());
    await until("the app has it", () => store.board.answers("juniper").length + sent().length > 0);
    between.state.lose = null;
    await until("the card is gone", async () => (await page.locator(".need [data-card]").count()) === 0);
    await until("it was given", () => sent().length > 0);
    await pause(600);
    assert.equal(sent().length, 1);
  });

  test("nothing of a chat is kept on the phone, only the page itself", async (t) => {
    const { page, says } = await open(t, chat(), { size: "phone", away: true });
    await page.locator(".project").click();
    await says("SECRET ANSWER.").waitFor();
    await kept(page);
    const all = await page.evaluate(async () => {
      const out: [string, string][] = [];
      for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) out.push([new URL(request.url).pathname, await (await caches.match(request))!.text()]);
      return out;
    });
    assert.ok(all.some(([path]) => path === "/") && all.some(([path]) => path === "/fonts/ibm-plex-mono-400.woff2"));
    for (const [path, text] of all) { assert.equal(path.startsWith("/api/"), false, path); assert.equal(text.includes("SECRET"), false, path); }
  });

  test("an update is loaded when the page comes to the front, with what was typed", async (t) => {
    const { page, app, store, box } = await open(t, chat(), { size: "phone", away: true });
    await page.locator(".project").click();
    await box.fill("Half a message");
    await kept(page);
    const build = () => page.evaluate(() => document.documentElement.dataset.build), first = await build();
    app.web.build = "another";
    store.board.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    assert.equal(await build(), first, "not while someone is at it");
    await page.evaluate(() => { (window as any).away = true; document.dispatchEvent(new Event("visibilitychange")); });
    await Promise.all([page.waitForEvent("load"), page.evaluate(() => { (window as any).away = false; document.dispatchEvent(new Event("visibilitychange")); })]);
    await until("the new page is there", async () => (await build()) === "another");
    await until("the draft is still there", async () => (await box.inputValue()) === "Half a message");
  });

  for (const [what, back] of [["comes to the front", true], ["stays open", false]] as const) test(`an update whose files didn't all arrive is fetched again when the page ${what}`, async (t) => {
    const { page, app, store, between } = await open(t, chat(), { size: "phone", away: true, before: back ? undefined : (page) => page.clock.install() });
    const cached = () => page.evaluate(async () => (await caches.keys()).join()), asked = () => between.asked.filter((one) => one === "GET /sw.js").length;
    const away = (is: boolean) => page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, is);
    await kept(page);
    const build = () => page.evaluate(() => document.documentElement.dataset.build), first = await build(), before = asked();
    between.state.fail = "/ibm-plex-mono-400";
    app.web.build = "another";
    store.board.emit("change");
    await until("it has tried", () => asked() > before);
    await until("a file didn't arrive", () => between.asked.slice(between.asked.lastIndexOf("GET /sw.js")).some((one) => one.includes("/ibm-plex-mono-400")));
    await until("it has given up", () => page.evaluate(async () => !(await navigator.serviceWorker.getRegistration())!.installing));
    await pause(500);
    for (let i = 0; i < 5; i++) { store.board.addTask("mine", { title: `Task ${i}` }); await pause(60); }
    assert.deepEqual([await cached(), asked()], [`page-${first}`, before + 1], "not again with everything that happens");
    between.state.fail = null;
    if (back) { await away(true); await away(false); } else await page.clock.fastForward(31_000);
    await until("the phone has the new files", async () => (await cached()) === "page-another");
    assert.equal(await build(), first, "not while someone is at it");
    await away(true);
    await Promise.all([page.waitForEvent("load"), away(false)]);
    await until("the new page is there", async () => (await build()) === "another");
  });

  test("it can go on the home screen: a name, icons that exist, and no start address, so the sign-in code comes along", async (t) => {
    const { page, base } = await open(t, chat(), { size: "phone", away: true });
    const at = await page.locator("link[rel=manifest]").getAttribute("href"), manifest = await page.evaluate(async (at) => (await fetch(at!)).json(), at);
    assert.deepEqual([manifest.name, manifest.short_name, manifest.display, "start_url" in manifest], [names().app, names().app, "standalone", false]);
    assert.deepEqual([await page.title(), await page.locator("meta[name=apple-mobile-web-app-title]").getAttribute("content")], [names().app, names().app]);
    for (const src of [...manifest.icons.map((icon: any) => icon.src), await page.locator("link[rel=apple-touch-icon]").getAttribute("href")]) {
      const size = await page.evaluate(async (src) => { const image = new Image(); image.src = src; await image.decode(); return image.naturalWidth; }, `${base}${src}`);
      assert.ok(src.includes(String(size)), src);
    }
  });

  test("the box is at the bottom again after the keyboard closes, also if the phone keeps reporting the old size", async (t) => {
    const { page } = await open(t, chat(), { size: "phone", away: true });
    await page.locator(".project").click();
    const bottom = () => page.locator("#box").evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom));
    const before = await bottom();
    await page.locator("#text").focus();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport!, "height", { get: () => innerHeight - 336, configurable: true });
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    await until("it moved up", async () => (await bottom()) >= 336);
    await page.locator("#text").blur();
    await until("it's back", async () => (await bottom()) === before);
  });

  for (const how of ["the keyboard grows, told as a scroll first", "the phone's own edge grows, without a word"] as const) test(`the last card stays above the box when ${how}`, async (t) => {
    const { threads, board } = team(), { page, box, view, scroll } = await open(t, threads, { size: "phone", away: true, board });
    await page.locator("[data-project=juniper]").first().click();
    const visible = (height: number, ...events: string[]) => page.evaluate(({ height, events }) => {
      Object.defineProperty(visualViewport!, "height", { get: () => height, configurable: true });
      for (const event of events) visualViewport!.dispatchEvent(new Event(event));
    }, { height, events });
    /** How far the bottom border of the last card is above the box. */
    const space = () => page.evaluate(() => document.querySelector("#box")!.getBoundingClientRect().top - [...document.querySelectorAll("#view .ask")].at(-1)!.getBoundingClientRect().bottom);
    const grows = how.startsWith("the keyboard") ? (by: number) => visible(508 - by, "scroll", "resize") : (by: number) => page.evaluate((by) => { document.querySelector<HTMLElement>("#app")!.style.paddingBottom = `${by}px`; }, by);
    await box.focus();
    await visible(508, "resize");
    await scroll(10_000);
    await drawn(page);
    const before = await space();
    assert.ok(before > 13, String(before));
    for (const by of [44, 20, 64, 0, 44]) {
      await grows(by);
      await until(`${by}: the card is as far above the box as before`, async () => Math.abs((await space()) - before) < 1);
      await pause(100);
      await drawn(page);
      assert.ok(Math.abs((await space()) - before) < 1, `${by}: ${await space()}`);
    }
    // Further up, what's being read stays where it is.
    await scroll(-150);
    const top = () => view.locator(".ask").last().evaluate((el) => Math.round(el.getBoundingClientRect().top)), read = await top();
    await grows(64);
    await pause(100);
    await drawn(page);
    assert.equal(await top(), read);
  });

  test("a link to a project opens it, and isn't taken for a sign-in code", async (t) => {
    const { page, base, between } = await open(t, { ...chat(), other: new Thread().ask("Two").says("The other one.").end() }, { size: "phone", away: true });
    const before = between.asked.filter((what) => what.includes("signin")).length;
    await page.goto("about:blank");
    await page.goto(`${base}/#open=other.q1`);
    await page.getByText("The other one.").waitFor();
    await page.locator("#back").click();
    await page.locator("#list").waitFor();
    await page.evaluate(() => { location.hash = "#open=mine.q9"; });
    await page.getByText("SECRET ANSWER.").waitFor();
    await page.evaluate(() => { location.hash = "#open=gone.q9"; });
    await page.locator("#list").waitFor(); // a project that's gone leads to the others
    assert.equal(page.url(), `${base}/`);
    assert.equal(between.asked.filter((what) => what.includes("signin")).length, before);
  });
});
