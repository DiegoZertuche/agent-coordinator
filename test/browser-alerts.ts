// Alerts in the browser: turning them on, showing them, and where a tap leads. A stand-in takes the place of the push services.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { names } from "../src/copy.ts";
import { SIZES, sideways } from "./look.ts";
import { button, open, pause, picture, until } from "./page.ts";
import { homes, team } from "./samples.ts";
import { MADE } from "./made-teams.ts";
import { standPush } from "./stand-push.ts";
import type { StandTeam } from "./stand-teams.ts";
import { Thread } from "./threads.ts";

const chats = () => ({ one: new Thread().ask("One").says("The first one.").end(), two: new Thread().ask("Two").says("The second one.").end() });
type Permission = "default" | "granted" | "denied";

/** Opens the page in a browser whose push service is the stand-in. */
async function start(t: TestContext, threads: Record<string, Thread>, { away = false, answer = "granted" as Permission, clock = false, ...options }: Parameters<typeof open>[2] & { answer?: Permission; clock?: boolean } = {}) {
  const service = standPush();
  /** What the browser holds. It outlives the page, as in a real one. */
  const has: { sub: { endpoint: string; keys: object } | null; count: number; key: string | null } = { sub: null, count: 0, key: null };
  const prepare = async (page: Page) => {
    if (clock) await page.clock.install();
    await page.exposeFunction("standSub", (what: string, key?: string) => {
      if (what === "new") { has.sub = service.add(`device-${++has.count}`); has.key = key!; }
      if (what === "off") has.sub = null;
      return has.sub;
    });
    await page.addInitScript((answer) => {
      const stand = window as any, sub = (one: any) => one && { ...one, toJSON: () => one, unsubscribe: async () => { await stand.standSub("off"); return true; } };
      if (location.protocol === "about:") return;
      stand.permission = sessionStorage.permission ?? "default";
      stand.allow = (is: string) => { stand.permission = sessionStorage.permission = is; };
      Object.defineProperty(Notification, "permission", { get: () => stand.permission, configurable: true });
      Notification.requestPermission = async () => { if (stand.permission === "default") stand.allow(answer); return stand.permission; };
      PushManager.prototype.getSubscription = async () => sub(await stand.standSub("get"));
      PushManager.prototype.subscribe = async (options: any) => {
        if (stand.permission !== "granted" || !options.userVisibleOnly) throw new DOMException("no", "NotAllowedError");
        return sub(await stand.standSub("new", options.applicationServerKey));
      };
    }, answer);
  };
  const app = await open(t, threads, { size: away ? "phone" : "wide", away, post: service.post, alertWait: 200, ...options, before: prepare });
  const { page, context, base } = app;
  /** What the server knows about who is looking, by page. An alert waits only a moment for it. */
  const looking = new Map<string, { view: string; project: string | null }>(), { alerts } = app.app, here = alerts.here.bind(alerts), telling = new Set<unknown>();
  alerts.here = (device, what) => { if (what.active) looking.set(what.page, what); else looking.delete(what.page); here(device, what); };
  /** The devices whose last page the server has heard end, without a word of it. */
  const ended = new Set<string>(), gone = alerts.gone.bind(alerts);
  alerts.gone = (device) => { ended.add(device); gone(device); };
  page.on("request", (request) => { if (request.url().endsWith("/api/here")) telling.add(request); });
  for (const over of ["requestfinished", "requestfailed"] as const) page.on(over as "requestfinished", (request) => { telling.delete(request); });
  await context.grantPermissions(["notifications"], { origin: base });
  const chrome = await context.newCDPSession(page);
  let id = "";
  chrome.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => { for (const one of registrations) if (!one.isDeleted) id = one.registrationId; });
  await chrome.send("ServiceWorker.enable");
  const worker = () => context.serviceWorkers()[0];
  return {
    ...app, service, has, prepare, worker, looking, ended,
    /** Hands the browser what the push service got last. */
    async deliver(data = service.data.at(-1)!) {
      await until("the service worker is there", () => id !== "");
      const { title, tag } = JSON.parse(data).notification;
      let found: { title: string; body: string } | undefined;
      // Without a window Chrome forgets what it shows after a moment, sometimes before this looks.
      await until("it's shown", async () => {
        await chrome.send("ServiceWorker.deliverPushMessage", { origin: base, registrationId: id, data });
        for (let i = 0; i < 10; i++) { if ((found = (await shown()).find((one) => one.title === title && one.tag === tag))) return true; await pause(20); }
        return false;
      });
      return [found!.title, found!.body];
    },
    shown,
    /** A tap on the notification with this text. A test can't open a window, so it says where one would open. */
    tapped: (body: string, data: string = service.data.at(-1)!) => worker().evaluate(async ({ body, data }: { body: string; data: string }) => {
      const self = globalThis as any, opened: string[] = [], waiting: Promise<unknown>[] = [];
      self.clients.openWindow = async (url: string) => { opened.push(url); return null; };
      const find = async () => (await self.registration.getNotifications()).find((one: any) => one.body === body);
      let notification = await find();
      // Without a window Chrome forgets what it shows after a moment. The same push again brings it back.
      for (let i = 0; !notification && i < 20; i++) {
        const push = new self.PushEvent("push", { data }), shown: Promise<unknown>[] = [];
        push.waitUntil = (work: Promise<unknown>) => shown.push(work);
        self.dispatchEvent(push);
        await Promise.all(shown);
        notification = await find();
      }
      const event = new self.NotificationEvent("notificationclick", { notification });
      event.waitUntil = (work: Promise<unknown>) => waiting.push(work);
      self.dispatchEvent(event);
      await Promise.all(waiting);
      return opened;
    }, { body, data }),
    /** The page goes to the back or comes to the front. Hidden, the server knows it once this is done. */
    async hide(is: boolean) {
      if (is) await until("the server has heard who looks", () => telling.size === 0);
      await page.evaluate((is) => { (window as any).away = is; document.dispatchEvent(new Event("visibilitychange")); }, is);
      if (is) await until("the server knows that nobody looks", () => telling.size === 0 && looking.size === 0);
    },
  };
  async function shown(): Promise<{ title: string; body: string; tag: string }[]> {
    return page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration())?.getNotifications() ?? []).map(({ title, body, tag }) => ({ title, body, tag })));
  }
}
const settings = async (page: Page) => { await page.locator(".dots:visible").first().click(); await page.getByRole("menuitem", { name: "Devices and alerts" }).click(); };
/** The coordinator writes a new reply right now. */
const reply = (standin: any, thread: Thread, id: string, text: string) => { thread.now = Date.now(); thread.ask("More").says(text).end(); standin.push(id); };
/** Juniper's coordinator asks something new. */
const BODY = "Which phone should I try first?";
const asks = (store: any) => store.board.ask("juniper", 2, { text: BODY, why: "I can only try one today.", answers: ["The old one", "The new one"] });
const turnOn = async (page: Page) => { await settings(page); await button(page, "Turn on").click(); await page.getByText(/^On for this/).waitFor(); await until("the page has noted it too", () => button(page, "Turn off").isEnabled()); };

describe("alerts on the page", { concurrency: 4 }, () => {
  for (const away of [true, false]) test(`Turn on, allowed, and the first alert, then off again: ${away ? "phone" : "Mac"}`, async (t) => {
    const { page, store, service, has, deliver } = await start(t, chats(), { away }), this_ = away ? "this phone" : "this browser";
    await settings(page);
    await page.getByText(`Off for ${this_}`).waitFor();
    assert.equal(service.tried.length, 0);
    await button(page, "Turn on").click();
    await page.getByText(`On for ${this_}`).waitFor();
    assert.equal(has.key, await page.evaluate(async () => (await (await fetch("/api/devices", { headers: { "x-page-token": localStorage.token } })).json()).pushKey));
    assert.deepEqual(service.shown.map(({ title, body }) => [title, body]), [[names().app, "Alerts are on."]]);
    assert.deepEqual(await deliver(), [names().app, "Alerts are on."]);
    await button(page, "Turn off").click();
    await page.getByText(`Off for ${this_}`).waitFor();
    await until("the browser has let go of it", () => has.sub === null);
    assert.equal(store.devices.list().some(({ id }) => store.devices.subscription(id) !== null), false);
  });

  test("the browser's question left without an answer changes nothing", async (t) => {
    const { page, service } = await start(t, chats(), { answer: "default" });
    await settings(page);
    await button(page, "Turn on").click();
    await until("it can be tried again", () => button(page, "Turn on").isEnabled());
    assert.equal(await page.getByText("Off for this browser").isVisible(), true);
    assert.equal(service.tried.length, 0);
  });

  test("refused shows how to change it, and changed later it notices", async (t) => {
    const { page, hide } = await start(t, chats(), { away: true, answer: "denied" });
    await settings(page);
    await button(page, "Turn on").click();
    await page.getByText("is blocking them on this phone").waitFor();
    assert.equal(await button(page, "Turn on").count(), 0);
    await hide(true);
    await page.evaluate(() => (window as any).allow("granted"));
    await hide(false);
    await button(page, "Turn on").click();
    await page.getByText("On for this phone").waitFor();
  });

  test("on an iPhone, refused names the place in its settings", async (t) => {
    const { page, store } = await start(t, chats(), { away: true, answer: "denied" });
    store.pages.run("UPDATE devices SET name = 'iPhone'");
    await settings(page);
    await page.getByText("Off for this iPhone").waitFor();
    await button(page, "Turn on").click();
    await page.getByText(`iOS is blocking them on this iPhone. To allow them, open Settings › Notifications › ${names().app}.`).waitFor();
  });

  test("turned off in the phone's settings, the app knows once it's opened", async (t) => {
    const { page, store, hide } = await start(t, chats(), { away: true });
    await turnOn(page);
    const on = () => store.devices.list().some(({ id }) => store.devices.subscription(id) !== null);
    assert.equal(on(), true);
    await page.locator("#back").click();
    await hide(true);
    await page.evaluate(() => (window as any).allow("denied"));
    await hide(false);
    await until("the server knows", () => !on());
  });

  test("where a browser has no push it says so", async (t) => {
    const { page } = await start(t, chats());
    await page.addInitScript(() => { delete (window as any).PushManager; });
    await page.reload();
    await page.locator(".project").first().waitFor(); // the button is there before anything listens to it
    await settings(page);
    await page.getByText("This browser can’t show alerts.").waitFor();
    assert.equal(await button(page, "Turn on").count(), 0);
  });

  test("a push service that refuses the first one: it says that they can't be sent, and can try again", async (t) => {
    const { page, service } = await start(t, chats(), { away: true });
    service.answer = () => 403;
    await settings(page);
    await button(page, "Turn on").click();
    await page.getByText("Alerts can’t be sent to this phone.").waitFor();
    assert.equal(await page.getByText(/^On for/).count(), 0);
    await button(page, "Try again").click();
    await until("asked again", () => service.tried.length === 2);
    await page.getByText("Alerts can’t be sent to this phone.").waitFor();
    service.answer = () => 201;
    await button(page, "Try again").click();
    await page.getByText("On for this phone").waitFor();
  });

  test("if they stop getting through later, the open page says so by itself", async (t) => {
    const { page, service, store, app } = await start(t, chats(), { away: true });
    await turnOn(page);
    service.answer = () => 403;
    const [{ id }] = store.devices.list().filter(({ id }) => store.devices.subscription(id) !== null);
    await app.push.send(id, { topic: "x", title: "One", body: "Text", open: "" });
    await page.getByText("Alerts can’t be sent to this phone.").waitFor();
  });

  test("a browser that can't subscribe says that it didn't work", async (t) => {
    const { page } = await start(t, chats());
    await page.evaluate(() => { PushManager.prototype.subscribe = async () => { throw new DOMException("push service error", "AbortError"); }; });
    await settings(page);
    await button(page, "Turn on").click();
    await page.locator("#note").getByText("That didn’t work. Try again.").waitFor();
    await until("it can be tried again", () => button(page, "Turn on").isEnabled());
  });

  test("the subscription is sent again if the browser changed it, and not otherwise", async (t) => {
    const { page, service, store, has, between } = await start(t, chats(), { away: true });
    await turnOn(page);
    const asked = () => between.asked.filter((what) => what === "POST /api/alerts/on").length, now = () => store.devices.list().map(({ id }) => store.devices.subscription(id)?.endpoint).find(Boolean);
    assert.equal(asked(), 1);
    await page.reload();
    await page.getByText("On for this phone").waitFor(); // a phone stays where it was
    await pause(500);
    assert.equal(asked(), 1);
    has.sub = service.add("changed");
    await page.reload();
    await until("the server has the new one", () => now() === has.sub!.endpoint);
    assert.equal(service.shown.length, 1, "without another alert");
  });

  test("while the page is in use nothing is sent, and with it hidden there is", async (t) => {
    const threads = chats(), { page, service, store, standin, hide, looking } = await start(t, threads, { away: true });
    await turnOn(page);
    await page.locator("#back").click();
    await page.locator(".project").first().click();
    await page.getByText("The first one.").waitFor();
    await until("the server knows that someone looks", () => [...looking.values()].some(({ view, project }) => view === "chat" && project === "one"));
    reply(standin, threads.one, "one", "Read right away.");
    await page.getByText("Read right away.").waitFor();
    await pause(1600);
    assert.equal(service.shown.length, 1);
    await hide(true);
    reply(standin, threads.one, "one", "Nobody sees this.");
    await until("the alert", () => service.shown.length === 2);
    assert.deepEqual([service.shown[1].title, service.shown[1].body], ["one", "Nobody sees this."]);
    assert.equal(store.devices.list().length, 1);
  });

  test("a page that crashed or was closed without a word doesn't count as looked at", async (t) => {
    const threads = chats(), { page, service, standin, looking, ended } = await start(t, threads, { away: true });
    await turnOn(page);
    await page.locator("#back").click();
    await page.locator(".project").first().click();
    await page.getByText("The first one.").waitFor();
    await until("the server knows that someone looks", () => [...looking.values()].some(({ view, project }) => view === "chat" && project === "one"));
    ended.clear();
    await page.close({ runBeforeUnload: false });
    // On a busy computer the server hears of it only later. What comes before that counts as seen, and rightly so.
    await until("the server knows that the page has gone", () => ended.size === 1);
    assert.notEqual(looking.size, 0, "it had no time to say so");
    reply(standin, threads.one, "one", "Nobody sees this.");
    await until("the alert", () => service.shown.length === 2);
    assert.equal(service.shown[1].body, "Nobody sees this.");
  });

  test("on the Mac a window that nobody has touched for a minute doesn't count", async (t) => {
    const threads = chats(), { page, service, standin, looking } = await start(t, threads, { clock: true });
    await turnOn(page);
    await button(page, "Back to chat").click();
    const reports: any[] = [];
    page.on("request", (request) => { if (request.url().endsWith("/api/here")) reports.push(request.postDataJSON()); });
    await page.mouse.move(300, 300);
    await page.clock.runFor(31_000);
    await until("it says that someone's there", () => reports.some((one) => one.active && one.view === "chat" && one.project === "one"));
    await page.clock.runFor(35_000);
    await until("it says that nobody is", () => reports.at(-1).active === false && looking.size === 0);
    reply(standin, threads.one, "one", "Nobody sees this.");
    await until("the alert", () => service.shown.length === 2);
    await page.mouse.move(400, 400);
    await until("they're back", () => reports.at(-1).active === true);
  });

  for (const away of [true, false]) test(`the server hears where a question that has left the chat can still be read: ${away ? "phone" : "Mac"}`, async (t) => {
    const { threads, board } = team(), { page, store, looking } = await start(t, threads, { away, board }), Q1 = "juniper q1";
    const hears = (what: string, view: string, asks: string[]) => until(what, () => [...looking.values()].some((one: any) => one.view === view && one.asks.join() === asks.join()));
    if (!away) await page.locator("[data-project=postcard]").click();
    await page.locator("[data-project=juniper]").first().click();
    await hears("it's in the chat, which needs no word", "chat", []);
    asks(store);
    await page.locator("#view .ask", { hasText: BODY }).waitFor();
    await pause(100);
    await hears("only the newer one can be read", "chat", []);
    if (away) {
      await page.locator("#tabs").getByRole("tab", { name: "Tasks" }).click();
      await hears("the list of tasks has only its title", "list", []);
    }
    await page.locator("#lists").getByText("Reminder emails").click();
    await hears("it's under its task", "task", [Q1]);
    await page.locator("#view .links [data-open^=h]").first().click();
    await hears("and under the thread for it", "thread", [Q1]);
    if (away) {
      for (let i = 0; i < 3; i++) await page.locator("#back").click();
      await hears("the phone's list has every card", "home", [Q1]);
      await page.locator("[data-main=office]").click();
      await hears("the office has the newer one", "office", []);
    } else {
      await page.locator("#tochat").click();
      await hears("back in the chat", "chat", []);
    }
    store.board.close("juniper", 2);
    await page.mouse.move(700, 500);
    await hears("it's the one that the list or the office shows", away ? "office" : "chat", [Q1]);
    if (!away) {
      await page.locator("[data-main=office]").click();
      await hears("the office too", "office", [Q1]);
    }
  });

  for (const [from, away] of [["home", true], ["another project", true], ["another project", false]] as const) test(`a tap with the page open goes to the card: from ${from}, ${away ? "phone" : "Mac"}`, async (t) => {
    const { threads, board } = team(), { page, service, store, hide, deliver, tapped, shown } = await start(t, threads, { away, board, size: away ? "short" : "wide" });
    await turnOn(page);
    if (away) await page.locator("#back").click();
    if (from !== "home") await page.locator("[data-project=postcard]").first().click();
    await hide(true);
    asks(store);
    await until("the alert", () => service.shown.length === 2);
    const body = BODY;
    await deliver(service.data[1]);
    await hide(false);
    assert.deepEqual(await tapped(body), []);
    const card = page.locator("#view .ask", { hasText: body });
    await until("the card is on the screen", async () => (await card.count()) === 1 && card.evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(), view = document.querySelector("#view")!.getBoundingClientRect(); return top >= view.top - 1 && (bottom <= view.bottom + 1 || top <= view.top + 80); }));
    assert.equal(await page.locator("#where").textContent(), "Juniper");
    await until("the alert is gone", async () => !(await shown()).some((one) => one.body === body));
  });

  for (const away of [true, false]) test(`the alert of a question that has left the chat leads to it under its task: ${away ? "phone" : "Mac"}`, async (t) => {
    const { threads, board } = team(), { page, store, service, tapped, deliver, hide } = await start(t, threads, { away, board });
    await turnOn(page);
    if (away) await page.locator("#back").click();
    await page.locator("[data-project=postcard]").first().click();
    await hide(true);
    asks(store);
    await until("the alert", () => service.shown.length === 2);
    await deliver(service.data[1]);
    store.board.addTask("juniper", { title: "Logo", state: "working" });
    store.board.ask("juniper", store.board.tasks("juniper").at(-1)!.id, { text: "Blue?", why: "x", answers: ["Yes", "No"] });
    await until("the second alert", () => service.shown.length === 3);
    await hide(false);
    assert.deepEqual(await tapped(BODY, service.data[1]), []);
    await page.locator("#view h1", { hasText: "Checkout on phones" }).waitFor();
    assert.deepEqual(await page.locator("#view .ask .q").allTextContents(), [BODY]);
    assert.equal(await page.locator("#view .ask").evaluate((el) => el.getBoundingClientRect().top < innerHeight), true);
    if (away) await page.goBack();
    else await page.getByRole("button", { name: "Back to chat" }).click();
    await page.locator("#view .log").waitFor();
    assert.deepEqual(await page.locator("#view .ask .q").allTextContents(), ["Blue?"]);
  });

  // A tap that comes right before the page is in front waits for no new files: test/browser-quick.ts.
  test("after an update of the app, a tap still leads to the card while the page already loads its new files", async (t) => {
    const { threads, board } = team(), { app, page, store, hide, link } = await start(t, threads, { away: true, board, size: "short" });
    const build = () => page.evaluate(() => document.documentElement.dataset.build);
    await until("the phone keeps the page", () => page.evaluate(async () => navigator.serviceWorker.controller !== null && (await caches.keys()).length === 1));
    await page.locator("[data-project=postcard]").first().click();
    app.web.build = "another";
    link.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    await hide(true);
    asks(store);
    // What the service worker does with a tap: it tells the page where to go, and brings it to the front.
    const loaded = page.waitForEvent("load");
    await page.evaluate((id) => {
      const tell = () => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=juniper.${id}` } }));
      const front = () => { (window as any).away = false; document.dispatchEvent(new Event("visibilitychange")); };
      // The old page doesn't hear from the Mac again before it goes, so only the new one can lead there. The tap comes before it has gone, however slow this computer is.
      window.fetch = () => new Promise(() => {});
      (window as any).navigation.addEventListener("navigate", () => queueMicrotask(tell), { once: true });
      front();
    }, `q${store.board.questions("juniper").at(-1)!.id}`);
    await loaded;
    await until("the new page is there", async () => (await build().catch(() => null)) === "another");
    const card = page.locator("#view .ask", { hasText: BODY });
    await until("the card is on the screen", async () => (await card.count()) === 1 && card.evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(), view = document.querySelector("#view")!.getBoundingClientRect(); return top >= view.top - 1 && (bottom <= view.bottom + 1 || top <= view.top + 80); }));
    assert.equal(await page.locator("#where").textContent(), "Juniper");
    assert.equal(new URL(page.url()).hash, "");
  });

  test("an alert that was dealt with doesn't lead there again when the page gets its new files later", async (t) => {
    const { threads, board } = team(), { app, page, store, hide, link } = await start(t, threads, { away: true, board });
    await until("the phone keeps the page", () => page.evaluate(async () => navigator.serviceWorker.controller !== null && (await caches.keys()).length === 1));
    asks(store);
    await page.evaluate((id) => { navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=juniper.${id}` } })); }, `q${store.board.questions("juniper").at(-1)!.id}`);
    await page.locator("#view .ask", { hasText: BODY }).waitFor();
    await page.goBack();
    await page.locator("[data-project=postcard]").first().click();
    await until("the other project is open", async () => (await page.locator("#where").textContent()) === "Postcard");
    app.web.build = "another";
    link.emit("change");
    await until("the phone has the new files", () => page.evaluate(async () => (await caches.keys()).join() === "page-another"));
    await hide(true);
    const loaded = page.waitForEvent("load");
    await hide(false).catch(() => {});
    await loaded;
    await until("the new page is there", async () => (await page.evaluate(() => document.documentElement.dataset.build).catch(() => null)) === "another");
    await until("it's where it was", async () => (await page.locator("#where").textContent()) === "Postcard");
  });

  for (const [from, away] of [["home", true], ["a project", true], ["a project", false], ["the office", false], ["its room", false], ["an agent", true]] as const) test(`a tap on a team's alert goes to its card: from ${from}, ${away ? "phone" : "Mac"}`, async (t) => {
    const made: Record<string, StandTeam> = {}, { page, service, hide, deliver, tapped, shown, view } = await start(t, chats(), { away, size: away ? "short" : "wide", teams: (stand) => Object.assign(made, { "Trail Map": stand.make("trail", MADE["Weather Desk"]) }) });
    await turnOn(page);
    if (away) await page.locator("#back").click();
    if (from === "a project") await page.locator("[data-project=two]").first().click();
    if (from === "an agent" || from === "its room") await page.locator(".project", { hasText: "Trail Map" }).click();
    if (from === "an agent") { await page.getByRole("tab", { name: "Room" }).click(); await view.locator("[data-agent]").nth(1).click(); }
    if (from === "the office" || from === "its room") await page.getByRole("tab", { name: "Office" }).click();
    await hide(true);
    await made["Trail Map"].team.ask({ name: "coordinator", role: "coordinator" }, BODY, ["The old one", "The new one"]);
    await until("the alert", () => service.shown.length === 2);
    assert.deepEqual(await deliver(service.data[1]), ["Trail Map", BODY]);
    await hide(false);
    assert.deepEqual(await tapped(BODY), []);
    const card = page.locator("#view .ask", { hasText: BODY });
    await until("the card is on the screen", async () => (await card.count()) === 1 && card.evaluate((el) => { const { top, bottom, height } = el.getBoundingClientRect(), view = document.querySelector("#view")!.getBoundingClientRect(); return height > 0 && top >= view.top - 1 && bottom <= view.bottom + 1; }));
    await until("the alert is gone", async () => !(await shown()).some((one) => one.body === BODY));
  });

  test("while a team's page is in use nothing is sent about it, and on a phone another one doesn't count", async (t) => {
    const made: Record<string, StandTeam> = {}, { page, service, looking, store } = await start(t, chats(), { away: true, teams: (stand) => Object.assign(made, { "Trail Map": stand.make("trail", MADE["Weather Desk"]) }) }), [{ id }] = store.teams();
    const asks = (text: string) => made["Trail Map"].team.ask({ name: "coordinator", role: "coordinator" }, text);
    await turnOn(page);
    await page.locator("#back").click();
    await page.locator(".project", { hasText: "Trail Map" }).click();
    await until("the server knows that someone looks", () => [...looking.values()].some(({ view, project }) => view === "chat" && project === id));
    await asks("Seen at once?");
    await page.locator("#view .ask", { hasText: "Seen at once?" }).waitFor();
    await pause(1600);
    assert.equal(service.shown.length, 1);
    await page.locator("#back").click();
    await page.locator("[data-project=two]").first().click();
    await until("the server knows where they went", () => [...looking.values()].some(({ project }) => project === "two"));
    await asks("Seen elsewhere?");
    await until("the alert", () => service.shown.length === 2);
    assert.deepEqual([service.shown[1].title, service.shown[1].body], ["Trail Map", "Seen elsewhere?"]);
  });

  for (const away of [false, true]) test(`the alert about a team's question that has left the chat leads to where it waits (${away ? "phone" : "computer"})`, async (t) => {
    const made: Record<string, StandTeam> = {}, { page, store } = await start(t, chats(), { away, teams: (stand) => Object.assign(made, { "Trail Map": stand.make("trail", MADE["Weather Desk"]) }) }), [{ id }] = store.teams(), { keeps } = made["Trail Map"];
    const number = made["Trail Map"].ask("Which color?");
    made["Trail Map"].told("coordinator", "Go on.", Date.now() + 1);
    const card = `a${number}-${Number(keeps.one("select at from asks where id=?", number)!.at).toString(36)}`;
    await page.locator("#list").getByText("Which color?").waitFor(); // an alert goes out only once the app knows the question
    if (!away) await page.locator("#shut").click();
    await page.evaluate((to) => { navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=${to}` } })); }, `${id}.${card}`);
    await page.locator("#lists .ask", { hasText: "Which color?" }).waitFor();
    assert.equal(await page.locator("#view .ask").count(), 0);
  });

  test("the alert about the teams' access to T3 leads to where it's renewed", async (t) => {
    const { page, app, store } = await start(t, {}, { away: true, teams: (stand) => { stand.t3(5); return { "Trail Map": stand.make("trail", MADE["Weather Desk"]) }; } }), [{ id }] = store.teams();
    await until("it's known", () => app.teams.t3?.is === "on");
    await page.evaluate((id) => { navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead: `#open=${id}.t3` } })); }, id);
    await page.getByRole("button", { name: "Connect again" }).last().waitFor();
    await page.getByRole("heading", { name: "T3", exact: true }).waitFor();
  });

  test("a tap with the page closed opens it at the card", async (t) => {
    const { threads, board } = team(), { page, context, base, service, store, hide, deliver, tapped, prepare, worker } = await start(t, threads, { away: true, board });
    await turnOn(page);
    await hide(true);
    asks(store);
    await until("the alert", () => service.shown.length === 2);
    const { body, navigate } = service.shown[1];
    await deliver(service.data[1]);
    await page.goto("about:blank");
    await until("the browser knows that no page is open", () => worker().evaluate(async () => (await (globalThis as any).clients.matchAll({ type: "window", includeUncontrolled: true })).length === 0));
    assert.deepEqual(await tapped(body), [navigate]);
    assert.ok(navigate.startsWith(`${base}/#open=juniper.`), navigate);
    const next = await context.newPage();
    await prepare(next);
    await next.goto(navigate);
    await next.locator("#view .ask", { hasText: body }).waitFor();
    assert.equal(await next.locator("#where").textContent(), "Juniper");
    assert.equal(next.url(), `${base}/`);
    await next.locator("#back").click();
    await next.locator("#list").waitFor();
  });

  test("a card that's gone opens the chat, and a suggestion that is another card by now is found", async (t) => {
    const { threads, board } = team(), { page, view } = await start(t, threads, { away: true, board, fill: (store, user) => {
      homes(store, `${user}/Coordinators`);
      store.pages.run("INSERT INTO suggestions (projectId, page, old, new, question, why, askedAt, state) SELECT 'lantern', 'project', NULL, 'Another line.', 'Add this line?', 'You asked twice.', ?, 'open'", Date.now());
    } });
    const at = async (hash: string) => { await page.evaluate((hash) => { location.hash = hash; }, hash); };
    await at("#open=juniper.q99");
    await view.locator(".log").waitFor();
    assert.equal(await page.locator("#where").textContent(), "Juniper");
    assert.equal(await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2), true);
    await at("#open=lantern.s1-v999");
    await page.locator("#view .ask", { hasText: "Add this line?" }).waitFor();
    assert.equal(await page.locator("#where").textContent(), "Lantern");
  });

  test("a file changed outside opens its page under Instructions", async (t) => {
    const { threads, board } = team(), { page } = await start(t, threads, { away: true, board, fill: (store, user) => {
      homes(store, `${user}/Coordinators`);
      store.pages.run("INSERT INTO outside (page, projectId, body, seenAt, state) VALUES ('project', 'lantern', 'Something else.', ?, 'open')", Date.now());
    } });
    await page.evaluate(() => { location.hash = "#open=lantern.o1"; });
    await page.getByText(/This was changed outside the app/).waitFor();
    await page.locator("#back").click();
    await until("the chat is behind it", async () => (await page.locator("#where").textContent()) === "Lantern");
    await page.evaluate(() => { location.hash = "#open=lantern.o99"; });
    await pause(300);
    assert.equal(await page.locator("#where").textContent(), "Lantern");
  });

  test("answered on one page, its alert closes on the other, and one that's still open stays", async (t) => {
    const { threads, board } = team(), { page, service, store, hide } = await start(t, threads, { board, clock: true });
    await turnOn(page);
    // Without a window Chrome forgets what it shows after a moment, so the page finds them here.
    const tags: string[] = [];
    await page.exposeFunction("standTags", (closed?: string) => { if (closed && tags.includes(closed)) tags.splice(tags.indexOf(closed), 1); return tags; });
    await page.evaluate(() => { ServiceWorkerRegistration.prototype.getNotifications = async () => (await (window as any).standTags()).map((tag: string) => ({ tag, close: () => (window as any).standTags(tag) })); });
    await hide(true);
    const { id } = asks(store);
    store.board.ask("postcard", 6, { text: "Another one?", why: "Because.", answers: ["Yes", "No"] });
    await until("both alerts", () => service.data.length === 3);
    const [first, second] = service.data.slice(1).map((one) => JSON.parse(one).notification).sort((a, b) => Number(b.body === BODY) - Number(a.body === BODY)).map(({ tag }) => tag);
    tags.push(first, second);
    let asked = 0;
    page.on("requestfinished", (request) => { if (request.url().endsWith("/api/alerts")) asked++; });
    // The minute itself can take long on a slow computer, so the wait for what came of it begins after it.
    const minute = async () => { const before = asked; await page.clock.runFor(60_000); await until("the page has asked which are open", () => asked > before); await pause(200); };
    await minute();
    assert.deepEqual(tags, [first, second]);
    store.board.close("juniper", id, "Yes");
    await until("it's dealt with", () => store.pages.all("SELECT * FROM alerts WHERE state = 'over' AND body = ?", BODY).length === 1);
    await minute();
    await until("its alert is closed", () => !tags.includes(first));
    assert.deepEqual(tags, [second]);
  });

  for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) test(`${size}: each state fits`, async (t) => {
    const away = ["phone", "slim", "short", "sideways"].includes(size), { page, service, store } = await start(t, chats(), { size, away });
    if (away) store.pages.run("UPDATE devices SET name = 'iPhone'");
    await settings(page);
    const look = async (name: string, says: RegExp) => { await page.getByText(says).waitFor(); assert.deepEqual(await sideways(page), [], name); await picture(page, `${size}-alerts-${name}`); };
    await look("off", /^Off for/);
    service.answer = () => 403;
    await button(page, "Turn on").click();
    await look("trouble", /can’t be sent/);
    service.answer = () => 201;
    await button(page, "Try again").click();
    await look("on", /^On for/);
    await page.evaluate(() => { (window as any).allow("denied"); document.dispatchEvent(new Event("visibilitychange")); });
    await look("refused", /blocking them/);
  });
});
