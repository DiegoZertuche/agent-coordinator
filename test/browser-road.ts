// The way out of a dead connection: the page's second road. Requests on the usual one are held back until a test lets them go, and time passes only when a test says so.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page, Request, Route, WebSocketRoute } from "playwright-core";
import { open, pause, until } from "./page.ts";
import { team } from "./samples.ts";

const BODY = "Which phone should I try first?";
const asks = (store: any, text = BODY) => `q${store.board.ask("juniper", 2, { text, why: "I can only try one today.", answers: ["The old one", "The new one"] }).id}`;
const alert = (page: Page, lead: string) => page.evaluate((lead) => {
  navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=${lead}` } }));
  (window as any).away = false;
  document.dispatchEvent(new Event("visibilitychange"));
}, lead);
const away = (page: Page, is = true) => page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, is);
const where = (page: Page) => page.locator("#where").textContent();
const card = (page: Page, text = BODY) => page.locator("#view .ask", { hasText: text });

/** Playwright's clock goes on by itself until it's stopped. */
const stopClock = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

/** The page on a phone, in another project and put away, with a clock that only the test moves. */
async function start(t: TestContext, log?: (line: string) => void) {
  const { threads, board } = team();
  let begun = false, held: Route[] | null = null, usual: string[] = [], roads = 0, gone = 0, news: Request[] = [], stuck: { opens: boolean; said: string[] } | null = null;
  const app = await open(t, threads, { size: "phone", away: true, board, log, before: async (page) => {
    await page.clock.install();
    await page.routeWebSocket(/\/api\/road$/, (road) => {
      // While the page starts, this one says nothing. If it brought the first news, as on a slow computer, the page would later wait for a while before it goes back to the usual way.
      if (!begun) return;
      roads++;
      const now = stuck;
      if (!now) return void road.connectToServer();
      road.onMessage((text) => { now.said.push(String(text)); });
      road.onClose(() => { gone++; });
      if (!now.opens) return new Promise(() => {}); // it stays on its way
    });
  } }), { page } = app;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    usual.push(path);
    if (held && path === "/api/live") news.push(route.request());
    if (held) return void held.push(route);
    await route.continue().catch(() => {}); // the page may have given it up
  });
  await page.locator("[data-project=postcard]").first().click();
  await away(page);
  await until("it has said that it was put away", () => usual.includes("/api/here"));
  await stopClock(page);
  begun = true;
  return {
    ...app,
    /** From now on nothing on the usual way gets an answer, whatever it is. */
    dies() { held = []; usual = []; roads = 0; news = []; },
    /** What waits goes on now, and what comes after it too. */
    async lives() { const all = held ?? []; held = null; for (const route of all) await route.continue().catch(() => {}); },
    /** A WebSocket opens and says nothing more, or doesn't even open, as Safari's can after a sleep. */
    sticks(is = true, opens = true) { stuck = is ? { opens, said: [] } : null; },
    /** What the page has said on those, and how many of them it has closed. */
    said: () => (stuck?.said ?? []).map((text) => JSON.parse(text)),
    gone: () => gone,
    /** How many requests for the news the page itself has ended. */
    ended: () => news.filter((request) => request.failure() !== null).length,
    usual: (path: string) => usual.filter((one) => one === path).length,
    roads: () => roads,
    line: page.locator("#line"),
  };
}

describe("the second road", { concurrency: 4 }, () => {
  test("isn't used while the usual way answers", async (t) => {
    const { page, store, roads } = await start(t), before = roads();
    await alert(page, `juniper.${asks(store)}`);
    await card(page).waitFor();
    await page.clock.runFor(2000);
    assert.equal(roads(), before);
  });

  test("brings the news after a moment when the usual way is dead, takes an answer once, and the page goes back once that works again", async (t) => {
    const { page, store, line, dies, lives, usual, roads, ended } = await start(t);
    dies();
    await alert(page, `juniper.${asks(store)}`);
    assert.equal(await where(page), "Juniper");
    await until("the usual one is out", () => usual("/api/live") === 1);
    assert.equal(roads(), 0);
    await page.clock.runFor(1000);
    await card(page).waitFor();
    await until("it says nothing about the connection any more", async () => (await line.textContent()) === "");
    assert.equal(roads(), 1);
    await page.clock.runFor(450); // long enough in its place to count
    await card(page).getByRole("button", { name: "The old one" }).click();
    await until("the answer got there", () => store.board.answers("juniper").length === 1);
    assert.equal(usual("/api/projects/juniper/answer"), 0);
    await until("the first request for the news has ended", () => ended() === 1);
    // The usual way works again, and brings what was sent there before it did.
    await lives();
    await until("the page is back on it", () => usual("/api/live") === 2);
    await until("and has the news there", async () => (await line.textContent()) === "");
    await pause(200);
    assert.deepEqual([roads(), store.board.answers("juniper").length], [1, 1]);
    const undo = page.getByRole("button", { name: "Undo" });
    await undo.waitFor();
    await page.clock.runFor(450);
    await undo.click();
    await until("it's taken back", () => store.board.answers("juniper").length === 0);
    assert.equal(usual("/api/projects/juniper/undo"), 1);
  });

  test("an answer that's tapped before it's known which way works goes out once, on the one that does", async (t) => {
    const { page, store, dies, lives, usual } = await start(t), id = asks(store);
    await away(page, false);
    await page.locator("#back").click();
    await page.locator(".need", { hasText: BODY }).waitFor();
    await away(page);
    dies();
    await alert(page, `juniper.${id}`);
    const answer = card(page).getByRole("button", { name: "The old one" });
    await answer.waitFor();
    await page.clock.runFor(450);
    await answer.click();
    assert.equal(store.board.answers("juniper").length, 0);
    await page.clock.runFor(1000);
    await until("the answer got there", () => store.board.answers("juniper").length === 1);
    await lives();
    await pause(300);
    assert.deepEqual([usual("/api/projects/juniper/answer"), store.board.answers("juniper").length], [0, 1]);
  });

  test("an answer that's tapped while the first try fails waits for a way that works", async (t) => {
    const { page, store, dies, lives, sticks, usual, roads } = await start(t), id = asks(store);
    await away(page, false);
    await page.clock.runFor(100);
    await page.locator("#back").click();
    await page.locator(".need", { hasText: BODY }).waitFor();
    await away(page);
    dies();
    sticks();
    await alert(page, `juniper.${id}`);
    const answer = card(page).getByRole("button", { name: "The old one" });
    await answer.waitFor();
    await page.clock.runFor(1000);
    await until("the second one is out", () => roads() === 1);
    await answer.click();
    await page.clock.runFor(5200); // the first try is over
    assert.equal(usual("/api/projects/juniper/answer"), 0);
    sticks(false);
    await until("the answer got there", async () => { await page.clock.runFor(200); return store.board.answers("juniper").length === 1; });
    await lives();
    await pause(300);
    assert.deepEqual([usual("/api/projects/juniper/answer"), store.board.answers("juniper").length], [0, 1]);
  });

  test("the usual way that only answers small things doesn't have the page go back and forth", async (t) => {
    const { page, store, dies, lives, roads } = await start(t);
    dies();
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await card(page).waitFor();
    await page.route("**/api/live", () => {}); // from now on only that has no answer
    await lives();
    const heard = () => page.evaluate(() => (window as any).heard as number);
    for (let i = 0, had = await heard(), was = roads(); i < 60; i++) {
      await page.clock.runFor(1000);
      await pause(20);
      // Its time stands still while the news are on their way on a new road, however long that takes here.
      if (roads() > was) { was = roads(); await until("the news are there", async () => (await heard()) > had); }
      had = await heard();
    }
    assert.ok(roads() <= 6, `${roads()} in a minute`);
  });

  test("one that opens and says nothing holds nothing up: the usual way still counts when it answers", async (t) => {
    const { page, store, line, dies, lives, sticks, roads } = await start(t);
    dies();
    sticks();
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await until("the second one is out", () => roads() === 1);
    await lives();
    await card(page).waitFor();
    await until("it says nothing about the connection any more", async () => (await line.textContent()) === "");
    await page.clock.runFor(2000);
    assert.equal(roads(), 1);
  });

  for (const opens of [true, false]) test(`once the usual way has won, the second one is gone, ${opens ? "also after its request went out" : "also while it's still opening"}`, async (t) => {
    const { page, store, dies, lives, sticks, said, gone, roads } = await start(t);
    dies();
    sticks(true, opens);
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await until("the second one is out", () => roads() === 1);
    if (opens) await until("it has asked for the news", () => said().some(({ path }) => path === "/api/live"));
    assert.equal(gone(), 0);
    await lives();
    await card(page).waitFor();
    await until("the second one is gone", () => gone() === 1);
    assert.equal(roads(), 1);
  });

  test("a request that fails at once doesn't cost a moment", async (t) => {
    const { page, store, roads, dies } = await start(t);
    dies();
    await page.evaluate(() => { const ask = window.fetch; window.fetch = (path: any, how: any) => (String(path) === "/api/live" ? Promise.reject(new TypeError("Load failed")) : ask(path, how)); });
    await alert(page, `juniper.${asks(store)}`);
    await card(page).waitFor(); // no time went by
    assert.equal(roads(), 1);
  });

  test("both are dead: it says that the Mac can't be reached, goes on trying, and never has more than one of each", async (t) => {
    const { page, line, dies, lives, sticks, roads, usual } = await start(t);
    dies();
    sticks();
    await alert(page, "juniper.q99");
    await until("the usual one is out", () => usual("/api/live") === 1);
    await page.clock.runFor(7000);
    await line.getByText("Can’t reach your Mac. Trying again.").waitFor();
    assert.equal(await where(page), "Juniper");
    assert.equal(roads(), 1);
    sticks(false);
    await lives();
    await until("it's back", async () => { await page.clock.runFor(200); return (await line.textContent()) === ""; });
    assert.equal(await where(page), "Juniper");
  });

  test("if it ends, the page finds a way again", async (t) => {
    const { page, store, line, dies, roads, between } = await start(t);
    dies();
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await card(page).waitFor();
    between.set("off");
    between.set("on");
    await until("it knows", async () => (await line.textContent()) !== "");
    await until("it's back", async () => { await page.clock.runFor(200); return (await line.textContent()) === ""; });
    assert.ok(roads() >= 2);
  });

  for (const by of ["on the Mac", "on the phone itself"]) test(`a phone that's signed out ${by} says so and shows nothing of a chat any more, while the usual way stays dead`, async (t) => {
    const { page, store, dies, sticks } = await start(t);
    dies();
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await card(page).waitFor();
    sticks(); // with the last phone the app gives its address up too, so nothing new gets through
    if (by === "on the Mac") store.devices.out(store.devices.list()[0].id);
    else {
      await page.locator(".dots:visible").first().click();
      await page.getByRole("menuitem", { name: "Devices and alerts" }).click();
      await page.locator(".device button").click();
    }
    await until("it asks for the digits", async () => { try { await page.clock.runFor(200); return await page.evaluate(() => document.querySelector<HTMLElement>("#app")!.dataset.view === "digits"); } catch { return false; } }); // it's loaded again in between
    assert.deepEqual([await page.evaluate(() => localStorage.getItem("token")), store.devices.list().length, (await page.content()).includes(BODY)], [null, 0, false]);
  });

  for (const no of ["as an answer", "as the end of the road"]) test(`a late no there, ${no}, to the sign-in before signs nobody out, and the next road is opened with the new one`, async (t) => {
    const { page, web, store, line, standin, dies } = await start(t), old = await page.evaluate(() => localStorage.token), roads: { road: WebSocketRoute; said: any[] }[] = [];
    // The app never gets to see the message on the first of them, so that its no can come as late as this test wants.
    await page.routeWebSocket(/\/api\/road$/, (road) => {
      const one = { road, said: [] as any[] }, app = road.connectToServer();
      roads.push(one);
      road.onMessage((text) => { const said = JSON.parse(String(text)); one.said.push(said); if (roads.length > 1 || !said.path?.endsWith("/send")) app.send(text); });
    });
    dies();
    await alert(page, `juniper.${asks(store)}`);
    await page.clock.runFor(1000);
    await card(page).waitFor();
    await page.locator("#text").fill("Still me");
    await page.locator("#send").click();
    const first = () => roads[0].said.find(({ path }) => path?.endsWith("/send"));
    await until("the message is on its way there", first);
    // Another tab signs in again.
    const other = await page.context().newPage();
    await other.goto(new URL("/icon-192.png", page.url()).href);
    const token = await other.evaluate(async (digits) => localStorage.token = (await (await fetch("/api/signin", { method: "POST", body: JSON.stringify({ digits }) })).json()).token, web.phoneCode()!.digits);
    await until("the page looks for a way with the new sign-in", async () => { await page.clock.runFor(200); return roads.length > 1; });
    if (no === "as the end of the road") await roads[0].road.close({ code: 4401 });
    else for (const said of [{ status: 401, type: "application/json", packs: false }, { end: true }]) roads[0].road.send(JSON.stringify({ n: first().n, ...said }));
    await line.filter({ hasText: "Not sent. Your message is still here." }).waitFor();
    assert.deepEqual([await where(page), await page.locator("#text").inputValue(), await page.evaluate(() => localStorage.token)], ["Juniper", "Still me", token]);
    await page.locator("#send").click();
    // On a slow computer it may have to look for a way more than once.
    const later = roads.slice(1), again = () => later.flatMap(({ said }) => said).find(({ path }) => path?.endsWith("/send"));
    await until("the message is there", async () => { await page.clock.runFor(200); return standin.taken.some(({ type }) => type === "message.dispatch"); });
    const [one, two] = [first(), again()].map(({ body }) => { const { id, text } = JSON.parse(body); return { id, text }; });
    assert.deepEqual(two, one, "the same message");
    assert.deepEqual([roads[0].said[0].token, ...new Set(later.map(({ said }) => said[0].token))], [old, token]);
  });

  test("while it looks for a way, a no for another sign-in is no answer, and one that's open is asked only with the sign-in it has", async (t) => {
    const { page, dies } = await start(t);
    dies();
    const look = page.evaluate(async () => {
      const from = "/road.js", { roads } = await import(from), said: string[] = [];
      let token = "one";
      window.fetch = (async (path: string) => { said.push(`the usual way: ${path}`); return new Response(); }) as any;
      const usualAsk = window.fetch, seen: string[] = [];
      for (const late of ["the usual way", "the second road"]) {
        const way = roads({ has: true, who: () => [token, "page-one-1"], ping: () => new Promise(() => {}), back() {}, refused() {} }), ways = { "the usual way": Promise.withResolvers<string>(), "the second road": Promise.withResolvers<string>() } as any;
        const out = Promise.withResolvers<void>(), found = way.find((ask: unknown) => { if (ask !== usualAsk) out.resolve(); return ways[ask === usualAsk ? "the usual way" : "the second road"].promise; }, new AbortController().signal);
        if (late === "the usual way") ways[late].reject(new Error("a no for another sign-in"));
        await Promise.race([out.promise, found]);
        if (late !== "the usual way") ways[late].reject(new Error("a no for another sign-in"));
        await new Promise((go) => queueMicrotask(() => queueMicrotask(go as () => void)));
        const other = late === "the usual way" ? "the second road" : "the usual way";
        ways[other].resolve(other);
        seen.push(await found);
        if (way.second) {
          way.ask("/same", { signal: new AbortController().signal }).catch(() => {});
          token = "two";
          await way.ask("/other", {});
        }
      }
      return { seen, said };
    });
    let is = false;
    look.finally(() => { is = true; }).catch(() => {});
    await until("it's done", async () => { await page.clock.runFor(200); return is; });
    assert.deepEqual(await look, { seen: ["the second road", "the usual way"], said: ["the usual way: /other"] });
  });

  test("the app's log says that the news came this way", async (t) => {
    const said: string[] = [], { page, dies } = await start(t, (line) => said.push(line));
    dies();
    await alert(page, "juniper");
    await page.clock.runFor(1000);
    await until("it's in the log", () => said.length === 1);
    assert.match(said[0], /had the news after \d\.\d s on the second way\.$/);
  });
});
