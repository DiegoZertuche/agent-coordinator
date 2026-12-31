// A tap on an alert while the page is open: it's on the right screen at once, whatever the connection does, and what's new comes as soon as anything answers.
// Nothing here goes by a stopwatch. Requests are held back until a test lets them go, and time passes only when a test says so.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page, Route } from "playwright-core";
import { button, open, pause, tap, until } from "./page.ts";
import { homes, team, words } from "./samples.ts";
import { MADE } from "./made-teams.ts";
import { Thread } from "./threads.ts";

const BODY = "Which phone should I try first?", NOT_YET = "Not connected. Reconnecting.";
const asks = (store: any, text = BODY) => `q${store.board.ask("juniper", 2, { text, why: "I can only try one today.", answers: ["The old one", "The new one"] }).id}`;
/** What the service worker does with a tap: it tells the page where to go, and brings it to the front. */
const alert = (page: Page, lead: string, front = true) => page.evaluate(({ lead, front }) => {
  navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=${lead}` } }));
  if (front) { (window as any).away = false; document.dispatchEvent(new Event("visibilitychange")); }
}, { lead, front });
const away = (page: Page, is = true) => page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, is);
const where = (page: Page) => page.locator("#where").textContent();
const now = (page: Page) => page.evaluate(() => ({ where: document.querySelector("#where")!.textContent, view: document.querySelector<HTMLElement>("#app")!.dataset.view }));

/** The page on a phone. `hold` keeps each new request for the live data back until `go`. */
async function start(t: TestContext, options: Parameters<typeof open>[2] = {}, more: Record<string, Thread> = {}) {
  const { threads, board } = team(), app = await open(t, { ...threads, ...more }, { size: "phone", away: true, board, before: (page) => page.clock.install(), ...options }), { page } = app;
  let held: Route[] | null = null, asked: string[] = [];
  await page.routeWebSocket(/\/api\/road$/, () => {}); // the second road opens and says nothing: test/browser-road.ts is about that one
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!route.request().postData()?.includes('"active":false')) asked.push(path); // what it says as it's put away can still be on its way
    if (held && path === "/api/live") return void held.push(route);
    await route.continue().catch(() => {}); // the page may have given it up
  });
  return {
    ...app, threads,
    /** What the page has asked for since the last `hold`. */
    asked: (path?: string) => asked.filter((one) => path === undefined || one === path),
    hold() { held = []; asked = []; },
    async go() { const all = held ?? []; held = null; for (const route of all) await route.continue().catch(() => {}); },
  };
}
/** Playwright's clock goes on by itself until it's stopped. After 6 seconds without news the page says something else and asks again, so whoever looks at what comes before that stops it. */
const stopClock = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
const project = async (page: Page, id: string) => { await page.locator("[data-project=" + id + "]").first().click(); };
const card = (page: Page, text = BODY) => page.locator("#view .ask", { hasText: text });

describe("a tap on an alert with the page open", { concurrency: 4 }, () => {
  test("the right project is there while the first request is still held back, says that it isn't connected yet, and the card comes with the news", async (t) => {
    const { page, store, line, hold, go, says } = await start(t);
    await project(page, "postcard");
    await says("So much better already.").waitFor();
    await away(page);
    await stopClock(page);
    hold();
    const id = asks(store);
    await alert(page, `juniper.${id}`);
    assert.deepEqual(await now(page), { where: "Juniper", view: "chat" }, "at once");
    assert.equal(await line.textContent(), NOT_YET);
    assert.equal(await card(page).count(), 0);
    assert.equal(await says("The email is written.").first().isVisible(), true);
    await go();
    await card(page).waitFor();
    await until("it says nothing about the connection any more", async () => (await line.textContent()) === "");
    assert.equal(await where(page), "Juniper");
    await page.goBack();
    await until("one step back is where the user was", async () => (await where(page)) === "Postcard");
  });

  test("a card that's already here shows at once too, under its task or in the chat", async (t) => {
    const { page, store, hold, go } = await start(t), first = asks(store);
    await card(page).or(page.locator(".need", { hasText: BODY })).first().waitFor();
    await project(page, "postcard");
    await away(page);
    hold();
    await alert(page, `juniper.${first}`);
    assert.equal(await card(page).count(), 1);
    assert.deepEqual(await now(page), { where: "Juniper", view: "chat" });
    await go();
    await page.goBack();
    // The question from before has left the chat for the newer one, and stands under its task.
    const old = `q${store.board.questions("juniper")[0].id}`;
    await away(page);
    hold();
    await alert(page, `juniper.${old}`);
    await page.locator("#view h1", { hasText: "Reminder emails" }).waitFor();
    assert.equal((await now(page)).view, "task");
    const steps = await page.evaluate(() => history.length);
    await go();
    await until("it's connected", async () => (await page.locator("#line").textContent()) === "");
    assert.deepEqual([(await now(page)).view, await page.evaluate(() => history.length)], ["task", steps], "the news don't open it once more");
  });

  test("a card that has left the chat meanwhile is found under its task", async (t) => {
    const { page, store, hold, go } = await start(t);
    await project(page, "postcard");
    await away(page);
    hold();
    const id = asks(store), task = store.board.addTask("juniper", { title: "Logo", state: "working" }).id;
    store.board.ask("juniper", task, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
    await alert(page, `juniper.${id}`);
    assert.deepEqual(await now(page), { where: "Juniper", view: "chat" });
    await go();
    await page.locator("#view h1", { hasText: "Checkout on phones" }).waitFor();
    assert.deepEqual(await page.locator("#view .ask .q").allTextContents(), [BODY]);
    await page.goBack();
    await until("the chat is behind it", async () => (await now(page)).view === "chat");
  });

  test("a card that was settled meanwhile goes away with the news, and a tap on it before that is handled as always", async (t) => {
    const { page, store, hold, go, sent } = await start(t), id = asks(store);
    await page.locator(".need", { hasText: BODY }).waitFor();
    await project(page, "postcard");
    await away(page);
    hold();
    store.board.close("juniper", Number(id.slice(1)), "The old one");
    await alert(page, `juniper.${id}`);
    await tap(card(page).getByRole("button", { name: "The new one" }));
    await go();
    await page.locator("#note").getByText(/Already answered|has changed/).waitFor();
    await until("the card is gone", async () => (await card(page).getByRole("button", { name: "The new one" }).count()) === 0);
    assert.equal(sent().length, 0);
    assert.equal(await where(page), "Juniper");
  });

  test("a thread opens at once, and what was written there comes with the news", async (t) => {
    const { page, store, hold, go } = await start(t), link = store.board.links("juniper").find(({ threadId }) => threadId === "thread-layout")!;
    await project(page, "postcard");
    await away(page);
    hold();
    await alert(page, `juniper.h${link.id}`);
    assert.equal((await now(page)).view, "thread");
    await page.locator("#view h1", { hasText: "Fit checkout on a phone" }).waitFor();
    await go();
    await page.locator("#view .msg", { hasText: "The pay button is up" }).waitFor();
    assert.equal((await now(page)).view, "thread");
  });

  test("from the office, and to a team", async (t) => {
    const { page, store, hold, go } = await start(t, { teams: (stand) => ({ "Trail Map": stand.make("trail", MADE["Trail Map"]) }) }), [{ id }] = store.teams();
    await page.locator("[data-main=office]").click();
    await away(page);
    hold();
    await alert(page, id);
    assert.deepEqual(await now(page), { where: "Trail Map", view: "chat" });
    await go();
    await until("it's connected", async () => (await page.locator("#line").textContent()) === "");
    assert.deepEqual(await now(page), { where: "Trail Map", view: "chat" });
  });

  test("a project that this page doesn't know yet opens with the news, and until then it says that it isn't connected", async (t) => {
    const { page, store, standin, hold, go } = await start(t);
    await away(page);
    await stopClock(page);
    hold();
    store.addProject(standin.add("fresh", new Thread().ask("One").says("Brand new.").end()));
    await alert(page, "fresh");
    await page.locator(".homeline", { hasText: NOT_YET }).waitFor();
    await go();
    await page.locator("#view .msg", { hasText: "Brand new." }).waitFor();
  });

  test("a project that was archived meanwhile leads to the list, which says so", async (t) => {
    const { page, store, hold, go } = await start(t);
    await project(page, "postcard");
    await away(page);
    hold();
    store.archive("juniper");
    await alert(page, "juniper.q1");
    assert.equal(await where(page), "Juniper");
    await go();
    await page.locator("#note").getByText("Juniper is archived.").waitFor();
    await until("the list is there", async () => (await now(page)).view === "home");
  });

  test("a page of instructions that was changed outside opens with the news", async (t) => {
    const { page, store, hold, go } = await start(t, { fill: (store, user) => homes(store, `${user}/Coordinators`) });
    await away(page);
    hold();
    store.pages.run("INSERT INTO outside (id, page, projectId, body, seenAt, state) VALUES (1, 'project', 'lantern', 'Something else.', ?, 'open')", Date.now());
    await alert(page, "lantern.o1");
    assert.equal(await where(page), "Lantern");
    await go();
    await page.getByText(/This was changed outside the app/).waitFor();
  });

  test("two alerts right after each other: the later one counts, also once the news are there", async (t) => {
    const { page, store, hold, go } = await start(t), task = store.board.tasks("postcard")[0].id;
    await away(page);
    hold();
    const id = asks(store), other = `q${store.board.ask("postcard", task, { text: "Which size?", why: "x", answers: ["Small", "Large"] }).id}`;
    await alert(page, `juniper.${id}`);
    assert.equal(await where(page), "Juniper");
    await alert(page, `postcard.${other}`, false);
    assert.equal(await where(page), "Postcard");
    await go();
    await card(page, "Which size?").waitFor();
    assert.equal(await where(page), "Postcard");
    await pause(200);
    assert.equal(await where(page), "Postcard");
  });

  for (const how of ["goes elsewhere", "types", "scrolls"] as const) test(`whoever ${how} before the news are there is left alone`, async (t) => {
    const long = new Thread(), { page, store, box, view, hold, go } = await start(t, {}, { long });
    for (let i = 0; i < 20; i++) long.ask(`Question ${i}?`).says(words(3)).end();
    await away(page);
    hold();
    const id = asks(store), task = store.board.addTask("juniper", { title: "Logo", state: "working" }).id;
    store.board.ask("juniper", task, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
    await alert(page, `juniper.${id}`); // it would go on to the task
    if (how === "goes elsewhere") await page.locator("#back").click();
    if (how === "types") await box.pressSequentially("Half a thought");
    if (how === "scrolls") await view.dispatchEvent("touchmove");
    const before = await now(page);
    await go();
    await until("the news are there", async () => (await page.locator("canvas[data-mood=needs]").count()) > 0 && (await page.locator("#line, .homeline").filter({ hasText: NOT_YET }).count()) === 0);
    await pause(200);
    assert.deepEqual(await now(page), before);
    if (how === "types") assert.equal(await box.inputValue(), "Half a thought");
  });

  test("a draft for another project stays where it was", async (t) => {
    const { page, store, box, hold, go } = await start(t);
    await project(page, "postcard");
    await box.pressSequentially("For Postcard");
    await away(page);
    hold();
    await alert(page, `juniper.${asks(store)}`);
    assert.equal(await box.inputValue(), "");
    await go();
    await card(page).waitFor();
    await page.goBack();
    await until("it's still there", async () => (await box.inputValue()) === "For Postcard");
  });

  test("a chat that shows only what was there before isn't marked as read, and nobody counts as looking at it", async (t) => {
    const { page, store, standin, hold, go, asked } = await start(t);
    await project(page, "postcard");
    await away(page);
    hold();
    const id = asks(store);
    await alert(page, `juniper.${id}`);
    await until("it asks for the news", () => asked("/api/live").length === 1);
    await pause(300);
    assert.deepEqual(asked().filter((path) => /seen|here/.test(path)), []);
    await go();
    await card(page).waitFor();
    await until("it's marked now", () => standin.calls.some((call) => call[1]?.type === "thread.visit" && call[1].threadId === "thread-juniper"));
  });

  test("with no connection at all it's the right project, and says so", async (t) => {
    const { page, between, line } = await start(t);
    await project(page, "postcard");
    await away(page);
    between.set("off");
    await alert(page, "juniper.q99");
    assert.equal(await where(page), "Juniper");
    await line.getByText("Can’t reach your Mac. Trying again.").waitFor();
    assert.equal(await where(page), "Juniper");
    between.set("on");
    await until("it's back", async () => (await line.textContent()) === "");
    assert.equal(await where(page), "Juniper");
  });

  test("a newer version of the page doesn't get in the way of a tap, and is loaded the next time", async (t) => {
    const { page, app, link, store, hold, go } = await start(t), build = () => page.evaluate(() => document.documentElement.dataset.build), first = await build();
    await until("the phone keeps the page", () => page.evaluate(async () => navigator.serviceWorker.controller !== null && (await caches.keys()).length === 1));
    app.web.build = "another";
    link.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    await away(page);
    hold();
    await alert(page, `juniper.${asks(store)}`);
    assert.equal(await where(page), "Juniper");
    await pause(300);
    assert.equal(await build(), first);
    await go();
    await card(page).waitFor();
    await away(page);
    await Promise.all([page.waitForEvent("load"), away(page, false).catch(() => {})]); // the page can be gone before it has answered
    await until("the new page is there", async () => (await build().catch(() => null)) === "another");
  });

  test("whoever goes on before a project that's new to this page is there stays where they are", async (t) => {
    const { page, store, standin, box, hold, go, line } = await start(t);
    await away(page);
    hold();
    store.addProject(standin.add("fresh", new Thread().ask("One").says("Brand new.").end()));
    await alert(page, "fresh");
    await project(page, "postcard");
    await box.pressSequentially("Half a thought");
    await go();
    await until("the news are there", async () => (await line.textContent()) === "" && (await page.locator("[data-project=fresh]").count()) > 0);
    await pause(200);
    assert.deepEqual([await where(page), await box.inputValue()], ["Postcard", "Half a thought"]);
  });

  test("a tap while the page is in front and seems connected marks nothing as read before the news", async (t) => {
    const { page, store, hold, go, asked } = await start(t);
    await project(page, "postcard");
    await until("it's been seen", () => asked().some((path) => path.endsWith("/postcard/seen")));
    hold();
    await alert(page, `juniper.${asks(store)}`, false);
    assert.equal(await where(page), "Juniper");
    await until("it asks for the news", () => asked("/api/live").length === 1);
    await pause(300);
    assert.deepEqual(asked().filter((path) => /seen|here/.test(path)), []);
    await go();
    await card(page).waitFor();
    await until("it's marked now", () => asked().some((path) => path.endsWith("/juniper/seen")));
  });

  test("news that this version can't read bring the new files, and the tap still gets there", async (t) => {
    const { page, app, link, store } = await start(t), build = () => page.evaluate(() => document.documentElement.dataset.build).catch(() => null);
    await until("the phone keeps the page", () => page.evaluate(async () => navigator.serviceWorker.controller !== null && (await caches.keys()).length === 1));
    app.web.build = "another";
    link.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    await away(page);
    await page.route("**/api/live", async (route) => ((await build()) === "another" ? route.fallback() : route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify({ build: "another", something: "else" })}\n` })));
    await alert(page, `juniper.${asks(store)}`).catch(() => {});
    await until("the new page is there", async () => (await build()) === "another");
    await card(page).waitFor();
    assert.equal(await where(page), "Juniper");
  });

  test("new files wait while a task is half typed, and nothing of it is lost", async (t) => {
    const { page, app, link } = await start(t), build = () => page.evaluate(() => document.documentElement.dataset.build).catch(() => null), box = page.locator("#addbox");
    await until("the phone keeps the page", () => page.evaluate(async () => navigator.serviceWorker.controller !== null && (await caches.keys()).length === 1));
    await project(page, "juniper");
    await page.getByRole("tab", { name: /^Tasks/ }).click();
    await box.fill("Half a task");
    app.web.build = "another";
    link.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    let read = 0;
    await page.route("**/api/live", async (route) => { if ((await build()) === "another") return route.fallback(); read++; await route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify({ build: "another", something: "else" })}\n` }); });
    await away(page);
    await away(page, false);
    await until("it has had news that it can't read, twice", () => read >= 2);
    assert.deepEqual([await box.inputValue(), await build() === "another"], ["Half a task", false]);
    await box.fill("");
    await until("the new page is there", async () => (await build()) === "another");
  });

  test("each tap has an ID of its own", async (t) => {
    const { page, store } = await start(t), said: string[] = [];
    page.on("request", (request) => { if (/\/(answer|undo)$/.test(request.url())) said.push(JSON.parse(request.postData()!).once); });
    await project(page, "juniper");
    asks(store);
    await tap(card(page).getByRole("button", { name: "The old one" }));
    await tap(page.getByRole("button", { name: "Undo" }));
    await tap(card(page).getByRole("button", { name: "The old one" }));
    await until("all three went out", () => said.length === 3);
    assert.deepEqual([new Set(said).size, said.every((one) => /^[\w-]{8,64}$/.test(one))], [3, true]);
  });

  test("a tap that was lost and comes after the Undo of the next one does nothing", async (t) => {
    const { page, store } = await start(t);
    let lost: { url: string; headers: Record<string, string>; body: string } | null = null;
    await project(page, "juniper");
    asks(store);
    await page.route("**/answer", async (route) => {
      if (lost) return route.fallback();
      lost = { url: route.request().url(), headers: await route.request().allHeaders(), body: route.request().postData()! };
      await route.abort();
    });
    const held = () => store.board.answers("juniper").filter(({ state }) => state === "held").length;
    await tap(card(page).getByRole("button", { name: "The old one" }));
    await page.getByText("That didn’t work. Try again.").waitFor();
    await tap(card(page).getByRole("button", { name: "The old one" }));
    await until("the second tap got there", () => held() === 1);
    await tap(page.getByRole("button", { name: "Undo" }));
    await until("it's taken back", () => held() === 0);
    const { url, headers, body } = lost!;
    const status = await page.evaluate(async ({ url, headers, body }) => (await fetch(url, { method: "POST", headers, body })).status, { url, headers: { "x-page-token": headers["x-page-token"], "x-page": headers["x-page"] }, body });
    assert.deepEqual([status, held()], [410, 0]);
  });

  test("a tap makes one connection, not two", async (t) => {
    const { page, store, hold, go, asked } = await start(t);
    await stopClock(page);
    for (const order of ["told first", "in front first"]) {
      await away(page);
      hold();
      const id = asks(store, `${BODY} ${order}`);
      if (order === "in front first") { await away(page, false); await alert(page, `juniper.${id}`, false); } else await alert(page, `juniper.${id}`);
      await until("it asks for the news", () => asked("/api/live").length > 0);
      await pause(200);
      assert.equal(asked("/api/live").length, 1, order);
      await go();
      await card(page, order).waitFor();
      store.board.close("juniper", Number(id.slice(1)));
    }
  });
});

describe("a connection that says nothing", { concurrency: 4 }, () => {
  /** With a clock that only the test moves. */
  const begin = async (t: TestContext) => {
    const app = await start(t);
    await project(app.page, "postcard");
    await away(app.page);
    await stopClock(app.page);
    return app;
  };

  test("whoever comes back without a tap hears of it only after a moment, and then until it's over", async (t) => {
    const { page, line, hold, go, asked } = await begin(t);
    hold();
    await away(page, false);
    await until("it asks for the news", () => asked("/api/live").length === 1);
    assert.equal(await line.textContent(), "");
    await page.clock.runFor(1000);
    await line.getByText(NOT_YET).waitFor();
    await go();
    await until("it's connected", async () => (await line.textContent()) === "");
  });

  test("it says so too while the first news are still coming, however slowly", async (t) => {
    const { page, line, asked, hold } = await begin(t);
    hold();
    // The answer has begun, and its first line hasn't ended yet.
    await page.evaluate(() => {
      const own = window as any, ask = window.fetch;
      window.fetch = (path: any, how: any) => (String(path) === "/api/live" ? (own.began = true, Promise.resolve(new Response(new ReadableStream({ start(one) { one.enqueue(new TextEncoder().encode(" ")); how.signal.addEventListener("abort", () => one.error(new TypeError("over"))); } })))) : ask(path, how));
    });
    await away(page, false);
    await until("the answer began", () => page.evaluate(() => (window as any).began));
    await page.clock.runFor(1000);
    await line.getByText(NOT_YET).waitFor();
    // Nothing more comes, so after 10 seconds it tries again.
    await until("it says so", async () => { await page.clock.runFor(1000); return (await line.textContent()) === "Can’t reach your Mac. Trying again."; });
    assert.equal(asked("/api/live").length, 0);
  });

  test("after a tap it's the right project all the while, it says that the Mac can't be reached, and goes on trying", async (t) => {
    const { page, line, hold, asked, go } = await begin(t);
    hold();
    await alert(page, "juniper.q99");
    await until("the first one is out", () => asked("/api/live").length === 1);
    assert.equal(await line.textContent(), NOT_YET);
    await page.clock.runFor(7000);
    await line.getByText("Can’t reach your Mac. Trying again.").waitFor();
    assert.equal(await where(page), "Juniper");
    await go();
    await until("it's back", async () => { await page.clock.runFor(200); return (await line.textContent()) === ""; });
    assert.equal(await where(page), "Juniper");
  });
});

describe("how long the news took goes in the app's log", { concurrency: 4 }, () => {
  const setup = async (t: TestContext) => {
    const said: string[] = [], app = await start(t, { log: (line) => said.push(line) }), { page } = app;
    await until("it's there", async () => (await page.locator("[data-project]").count()) > 0);
    await stopClock(page);
    return { ...app, said };
  };

  test("once for each return to the page, only times", async (t) => {
    const { page, hold, go, asked, said } = await setup(t);
    assert.deepEqual(said, [], "a page that has just started doesn't come back");
    await away(page);
    await page.clock.runFor(120_000);
    hold();
    await away(page, false);
    await until("it asks for the news", () => asked("/api/live").length === 1);
    await page.clock.runFor(3000);
    await go();
    await until("it's in the log", () => said.length === 1);
    assert.match(said[0], /^A phone was back after 1\d\d s, and had the news after 3\.\d s\.$/);
    await pause(200);
    assert.equal(said.length, 1);
  });

  test("and what was put away without any news is told with the next one", async (t) => {
    const { page, hold, go, asked, said } = await setup(t);
    await away(page);
    hold();
    await away(page, false);
    await page.clock.runFor(4000);
    await away(page);
    await page.clock.runFor(10_000);
    await go();
    await away(page, false);
    await until("it's in the log", () => said.length === 1);
    assert.match(said[0], /^A phone was back after 1\d s, and had the news after \d\.\d s\. Before that it was put away again after 4\.\d s without them\.$/);
    assert.ok(asked().length > 0);
  });
});
