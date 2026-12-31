// How long it takes from a tap on an alert to the right screen, on a phone with a slow connection. It's a stopwatch, not a test: it says numbers and never fails for one.
// Run: node test/run.ts test/speed/how-fast.ts. ENGINE=webkit takes Safari's engine, if Playwright has it, ROUNDS=5 measures more often, and ONLY=<words> only some cases.
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { chromium, webkit, type Page } from "playwright-core";
import { windowOf } from "../look.ts";
import { MADE } from "../made-teams.ts";
import { open, pause, until } from "../page.ts";
import { months, team, words } from "../samples.ts";
import { slowLine } from "./slow-line.ts";
import { temp } from "../temp.ts";
import { Thread } from "../threads.ts";

const TRIP = 200, SPEED = 1000; // 200 ms for a round trip, and 8 Mbit/s
const ROUNDS = Number(process.env.ROUNDS) || 3, ENGINE = process.env.ENGINE === "webkit" ? webkit : chromium, ONLY = process.env.ONLY ?? "";
const BODY = "Which phone should I try first?";
/** What the page has when it comes to the front: how it is, and what the tap is about. */
const CASES = ["open", "open, with a dead connection", "open, and the new version is there", "open, about a thread", "not open"] as const;

/** Sentences of words that come in no order. */
function prose(seed: string, parts: number) {
  let at = 0;
  const all = "the a page photo list search first now quick phone small large result change test old new week plan button form total people booking email reminder point draft review branch release copy font color margin panel answer question wait start finish slow under over before after while still only never again maybe because".split(" ");
  const pick = () => all[createHash("sha256").update(`${seed} ${at++}`).digest()[0] % all.length];
  return Array.from({ length: parts }, () => `- **${pick()} ${pick()}:** ${Array.from({ length: 28 }, pick).join(" ")}.`).join("\n");
}

/** Several projects with months behind them, their tasks, and three teams. */
async function app(t: TestContext) {
  const { threads, board } = team({ two: true }), long = Object.fromEntries(["garden", "library", "bakery"].map((name) => [name, new Thread()]));
  const it = await open(t, { ...threads, ...long }, { away: true, board, size: "phone", teams: (stand) => Object.fromEntries(["Trail Map", "Weather Desk", "Recipe Box"].map((name) => [name, stand.make(name, MADE[name])])) });
  for (const [name, thread] of Object.entries(long)) {
    Object.assign(thread, months(it.dir), { projectId: `home-${name}` });
    // Its answers are as long as a coordinator's often are, and no two are the same, or packing would have it too easy.
    for (let i = 1; i <= 60; i++) thread.ask(`What about part ${i}?`).says(`## Part ${i}\n\n${prose(`${name} ${i}`, 9)}`).end();
    it.standin.push(name);
  }
  for (const name of ["juniper", "postcard"]) { for (let i = 1; i <= 40; i++) threads[name as "juniper"].ask(`And part ${i}?`).says(`Part ${i} is in.\n\n${words(4)}`).end(); it.standin.push(name); }
  await it.page.close();
  return it;
}

test("how fast", { timeout: 300_000 }, async (t) => {
  const it = await app(t), line = await slowLine(it.between.address, temp(t), { trip: TRIP, speed: SPEED });
  const browser = await ENGINE.launch(ENGINE === chromium ? { channel: "chrome", args: ["--disable-gpu", "--ignore-certificate-errors"] } : {});
  t.after(async () => { await browser.close(); await line.close(); });
  const context = await browser.newContext({ ...windowOf("phone"), ignoreHTTPSErrors: true });
  /** When each thing was first seen, by the clock of this computer. */
  const seen = new Map<string, number>();
  await context.exposeFunction("seen", (what: string, at: number) => { if (!seen.has(what)) seen.set(what, at); });
  await context.addInitScript((body) => {
    const own = window as any, was = new Set<string>();
    own.away = false;
    Object.defineProperty(navigator, "standalone", { get: () => true }); // as an app on the home screen
    Object.defineProperty(document, "visibilityState", { get: () => (own.away ? "hidden" : "visible") });
    own.forget = () => was.clear();
    (function look() {
      const shows = (el: Element | null | undefined) => Boolean(el && el.getClientRects().length > 0);
      const place = document.querySelector("#where"), card = [...document.querySelectorAll("#view .ask, #view .msg")].find((el) => el.textContent!.includes(body) || el.textContent!.includes("The pay button is up"));
      const is = { project: shows(place) && place!.textContent === "Juniper" && document.querySelector("#view")!.childElementCount > 0, card: shows(card) && card!.getBoundingClientRect().top < innerHeight };
      if (!own.away) for (const [what, now] of Object.entries(is)) if (now && !was.has(what)) { was.add(what); own.seen(what, Date.now()); }
      requestAnimationFrame(look);
    })();
  }, BODY);
  /** It has the live data, whatever it shows. */
  const there = (page: Page) => page.waitForFunction(() => document.querySelectorAll(".project, .need, #view .msg").length > 0, null, { timeout: 20_000 });
  let page = await context.newPage();
  await page.goto(`${line.origin}/${new URL(it.web.phoneCode()!.link).hash}`);
  await there(page);
  line.count.bytes = 0;
  await page.reload();
  await there(page);
  await pause(1500);
  console.log(`${ENGINE.name()}: ${await page.evaluate(() => performance.getEntriesByType("navigation").map((one: any) => one.nextHopProtocol).join())}, ${Math.round(line.count.bytes / 1024)} KB for a start of the page`);
  const cached = () => page.evaluate(async () => navigator.serviceWorker?.controller != null && (await caches.keys()).length > 0);
  if (ENGINE === chromium) await until("the phone keeps the page", cached);

  const thread = `h${it.store.board.links("juniper").find(({ threadId }) => threadId === "thread-layout")!.id}`, results: Record<string, string> = {};
  for (const what of CASES.filter((name) => name.includes(ONLY))) {
    if (what.includes("version") && ENGINE !== chromium) continue;
    const times: { project: number; card: number }[] = [];
    let size = 0;
    for (let round = 0; round < ROUNDS; round++) {
      // Someone reads in another project and puts the phone away.
      if (await page.locator("#back").isVisible()) await page.evaluate(() => (document.querySelector("#back") as HTMLElement).click());
      await page.evaluate(() => (document.querySelector("[data-project=lantern]") as HTMLElement).click());
      await until("the other project is open", async () => (await page.locator("#where").textContent()) === "Lantern");
      if (what.includes("version")) {
        const next = it.web.build = `another-${round}`;
        it.link.emit("change");
        // After the dead connection that takes more than a minute, because the browser gets them on the usual way only.
        await until("the phone has the new files", () => page.evaluate(async (next) => (await caches.keys()).join() === `page-${next}`, next), 150_000);
      }
      await pause(600);
      await page.evaluate(() => { (window as any).away = true; document.dispatchEvent(new Event("visibilitychange")); });
      const { id } = it.store.board.ask("juniper", 2, { text: BODY, why: "I can only try one today.", answers: ["The old one", "The new one"] });
      await pause(600);
      const hash = `#open=juniper.${what.includes("thread") ? thread : `q${id}`}`;
      let from: number;
      if (what === "not open") {
        await page.close();
        line.cut();
        page = await context.newPage();
        seen.clear();
        line.count.bytes = 0;
        from = Date.now();
        await page.goto(`${line.origin}/${hash}`, { waitUntil: "commit" });
      } else {
        if (what.includes("dead")) line.freeze();
        seen.clear();
        line.count.bytes = 0;
        from = await page.evaluate((lead) => {
          const own = window as any, now = Date.now();
          own.forget();
          // As the service worker does it: where to go, and then the page comes to the front.
          navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { lead } }));
          setTimeout(() => { own.away = false; document.dispatchEvent(new Event("visibilitychange")); }, 5);
          return now;
        }, hash);
      }
      await until("the card is there", () => seen.has("card") && seen.has("project"), 45_000).catch(() => {});
      times.push({ project: (seen.get("project") ?? Infinity) - from, card: (seen.get("card") ?? Infinity) - from });
      size = line.count.bytes;
      it.store.board.close("juniper", id);
      await there(page).catch(() => {});
      await pause(400);
    }
    const middle = (all: number[]) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)];
    results[what] = `right project ${middle(times.map(({ project }) => project))} ms, card ${middle(times.map(({ card }) => card))} ms, ${Math.round(size / 1024)} KB   (${times.map(({ project, card }) => `${project}/${card}`).join(", ")})`;
    console.log(`${what}: ${results[what]}`);
  }
});
