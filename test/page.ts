// Opens the app in the installed Chrome for a test. The server is real, T3 is the stand-in.
import { after, before, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import type { Board } from "../src/board.ts";
import { parts } from "../src/parts.ts";
import type { Reach } from "../src/tailscale.ts";
import { Store } from "../src/store.ts";
import { problemsOf, windowOf, type Size } from "./look.ts";
import { proxy } from "./proxy.ts";
import { NAMES } from "./samples.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";

export const PICTURE = new URL("./picture.png", import.meta.url);

let browser: Browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(() => browser.close());

/** How long something that has to happen may take. A busy or slow computer needs more than a moment. */
const PATIENCE = 10_000;
export const until = async (what: string, check: () => unknown, ms = PATIENCE) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Still not true after ${ms / 1000} s: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: true });
/** Waits until the page itself has seen a button in its place for a moment. The page looks once per frame, and on a busy computer the next frame can be long in coming. */
export async function rest(button: Locator) {
  await button.scrollIntoViewIfNeeded();
  await button.evaluate((el) => new Promise<void>((done) => {
    let was: DOMRect | null = null, since = 0;
    requestAnimationFrame(function look() {
      const is = el.getBoundingClientRect(), now = performance.now();
      if (!was || Math.abs(is.x - was.x) > 1 || Math.abs(is.y - was.y) > 1) [was, since] = [is, now];
      if (now - since >= 450) done();
      else requestAnimationFrame(look);
    });
  }));
}
/** Taps a button that has been in its place for a moment, as a person does. */
export async function tap(button: Locator) {
  await rest(button);
  await button.click();
}
/** Does something in one moment of the page, however long it takes here. */
export async function atOnce(page: Page, work: () => Promise<unknown>) {
  await page.evaluate(() => { const at = performance.now(); performance.now = () => at; });
  await work();
  await page.evaluate(() => { delete (performance as { now?: unknown }).now; });
}

type Options = { size?: Size; still?: boolean; dir?: string; before?: (page: Page) => Promise<unknown>;
  /** Fills the board before anything starts. */
  board?: (board: Board, standin: Standin) => void;
  /** Fills the instructions. */
  fill?: (store: Store, user: string) => void;
  /** How long an answer waits for Undo. Far longer than a test takes, so that only `pass` makes it go by. */
  hold?: number;
  /** How long nothing may change before a coordinator gets a note. */
  noteWait?: number;
  /** How long it waits after a note couldn't be sent. */
  noteAgain?: number;
  /** Comes in as a phone does, through something like Tailscale Serve. */
  away?: boolean;
  /** What Tailscale would say when a phone is to be added, for the Mac's own page. */
  reach?: Reach;
  /** How often the server says that it's still there. */
  beat?: number;
  /** Stands in for the push services, and how long a reason waits before it's an alert. */
  post?: typeof fetch;
  alertWait?: number;
  /** How often it looks for threads of done tasks. */
  settleEvery?: number;
};

/** Starts the app with these threads and opens its page, signed in. */
export async function open(t: TestContext, threads: Record<string, Thread>, { size = "wide", still = false, before, board, fill, hold = 60_000, noteWait, noteAgain, away = false, reach, beat, post, alertWait, settleEvery }: Options = {}) {
  const dir = realpathSync(temp(t));
  const standin = new Standin();
  const store = new Store(join(dir, "data"));
  for (const [id, thread] of Object.entries(threads)) store.addProject({ ...standin.add(id, thread), name: (board && NAMES[id]) ?? id });
  mkdirSync(join(dir, "work"));
  copyFileSync(PICTURE, join(dir, "work", "the new page.png"));
  standin.folders = Object.keys(threads).map((id) => ({ id: `t3-${id}`, workspaceRoot: join(dir, "work") }));
  board?.(store.board, standin);
  const time = { shift: 0 }, user = join(dir, "user");
  mkdirSync(user);
  fill?.(store, user);
  const between = away || reach ? await proxy(() => app.web.phonePort) : null;
  const app = parts({
    phone: between ? { port: 0, address: () => between.address, reach: () => reach ?? { state: "on" }, publish: async () => reach ?? { state: "on" } } : undefined, beat,
    store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(user, "Coordinators"), user, coord: "coord",
    delay: () => new Promise((resolve) => setTimeout(resolve, 30)), tendEvery: 20, hold, every: 20, noteWait, noteAgain, post, alertWait, settleEvery, now: () => Date.now() + time.shift,
  }), { link, web } = app;
  const mac = await web.listen(), base = away ? between!.address.origin : mac;
  if (between) await web.openPhone();
  app.start();
  const unwatch = store.board.watch(100);

  const context = await browser.newContext({ ...windowOf(size), reducedMotion: still ? "reduce" : "no-preference" });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  const problems = problemsOf(page, base);
  await page.addInitScript(() => {
    (window as any).away = false;
    Object.defineProperty(document, "visibilityState", { get: () => ((window as any).away ? "hidden" : "visible") });
  });
  await before?.(page);
  // What the page says under the chat goes away after a few seconds. Here it stays until the next one, so no test has to be quicker.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => later(run, run.name === "unnote" ? 2 ** 31 - 1 : ms, ...rest)) as typeof setTimeout;
  });
  t.after(async () => {
    await context.close();
    unwatch();
    await between?.close();
    await app.stop();
    store.close();
    assert.deepEqual(problems, []);
  });
  await page.goto(away ? web.phoneCode()!.link : web.signInLink());
  if (Object.keys(threads).length) await page.locator(".project, .need").first().waitFor();

  const view = page.locator("#view"), box = page.locator("#text"), line = page.locator("#line");
  return {
    page, context, app, user, between: between!, standin, store, link, web, base, dir, view, box, line, time,
    says: (text: string) => page.locator(".msg", { hasText: text }),
    /** Where something is, measured from the top of the conversation. */
    top: (text: string) => page.evaluate((text) => {
      const el = [...document.querySelectorAll("#view .msg p, #view .end")].find((el) => el.textContent!.includes(text));
      return el ? Math.round(el.getBoundingClientRect().top - document.querySelector("#view")!.getBoundingClientRect().top) : null;
    }, text),
    /** The time for Undo goes by, for every tap until now. The app looks for what's due every 200 ms at most. */
    async pass() {
      for (const table of ["answers", "suggestions"]) store.pages.run(`UPDATE ${table} SET due = due - ?`, hold);
      await pause(450);
    },
    end: () => view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    scroll: (by: number) => view.evaluate((el, by) => { el.scrollTop += by; }, by),
    sent: () => standin.calls.filter((call) => call[0] === "dispatch" && call[1].type === "message.dispatch").map((call) => call[1]),
    seen: () => standin.calls.filter((call) => call[0] === "dispatch" && call[1].type === "thread.visit").length,
  };
}

export const picture = async (page: Page, name: string) => {
  if (!process.env.PICTURES) return;
  await pause(300); // what fades in is there then
  await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`) });
};

