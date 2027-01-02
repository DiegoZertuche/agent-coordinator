// Opens the app in the installed Chrome for a test. The server is real, T3 is the stand-in.
import { after, before, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { Board } from "../src/board.ts";
import { parts } from "../src/parts.ts";
import type { Reach } from "../src/tailscale.ts";
import { Store } from "../src/store.ts";
import { ownPort } from "../team/test/port.ts";
import { problemsOf, windowOf, type Size } from "./look.ts";
import { proxy } from "./proxy.ts";
import { NAMES } from "./samples.ts";
import { StandTeams, type StandTeam } from "./stand-teams.ts";
import { Standin } from "./standin.ts";
import { TeamLife } from "./team-life.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { LIMIT, pause, until } from "./until.ts";

export { LIMIT, pause, until };

export const PICTURE = new URL("./picture.png", import.meta.url);

let browser: Browser;
/** Both take less of the computer, and the page is the same: no graphics card, and no process kept ready for a page that never comes. */
before(async () => { browser = await chromium.launch({ channel: "chrome", args: ["--disable-gpu", "--renderer-process-limit=1"] }); });
after(() => browser.close());

export const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: true });
/** Waits until the page shows one of the two, and gives whether it's the first. Whoever looks only once can take the wrong way right after a page has loaded: neither may be there yet, or a button that's
 *  part of the empty page and goes once the page is drawn. So the projects have to be there first. */
export async function either(one: Locator, other: Locator) {
  await one.page().locator("#groups [data-project]").first().waitFor({ state: "attached" });
  await one.or(other).filter({ visible: true }).first().waitFor();
  return one.first().isVisible();
}
/** Scrolls to something. Playwright's own way fails if the page draws it anew right then. */
export const scrollTo = (one: Locator) => until("it's in view", () => one.evaluate((el) => { (el as any).scrollIntoViewIfNeeded(); return el.isConnected; }));
/** Waits until the page itself has seen a button in its place for a moment. The page looks once per frame, and on a busy computer the next frame can be long in coming. If the page puts another one in its place meanwhile, as when more has come, it begins with that one. */
export async function rest(button: Locator) {
  await until("it stays in its place", () => button.evaluate((el) => new Promise<boolean>((done) => {
    let was: DOMRect | null = null, since = 0;
    (el as any).scrollIntoViewIfNeeded();
    requestAnimationFrame(function look() {
      const is = el.getBoundingClientRect(), now = performance.now();
      if (!el.isConnected) return done(false);
      if (!was || Math.abs(is.x - was.x) > 1 || Math.abs(is.y - was.y) > 1) [was, since] = [is, now];
      if (now - since >= 450) done(true);
      else requestAnimationFrame(look);
    });
  })));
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

/** Holds the page's next request to an address, with the sign-in it was made with, until the test lets it go. That gives how the app answered. */
export async function holding(page: Page, url: string) {
  const come = Promise.withResolvers<void>(), free = Promise.withResolvers<void>(), status = Promise.withResolvers<number>();
  await page.route(url, async (route) => {
    come.resolve();
    await free.promise;
    try {
      const response = await route.fetch({ timeout: LIMIT });
      status.resolve(response.status());
      await route.fulfill({ response }).catch(() => {}); // a page that was loaded again has given it up
    } catch (error) { status.reject(error); }
  }, { times: 1 });
  return { asked: come.promise, go: () => { free.resolve(); return status.promise; } };
}

/** A page gives up on an answer that takes longer than 20 seconds. A slow computer can need longer, and so can a test that holds the answer back, so here it waits. */
export const unhurried = (context: BrowserContext) => context.addInitScript((limit) => {
  const { timeout } = AbortSignal;
  AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms === 20_000 ? limit : ms);
}, LIMIT);
/** The page has drawn what it shows now, and has seen to what only a drawn page tells it, such as another size. */
export const drawn = (page: Page) => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));

const HOUR = 3_600_000;
type Options = { size?: Size; /** How many pixels the screen has for each point, if it's not as many as a window of this size has. */ density?: number; still?: boolean; dir?: string; before?: (page: Page) => Promise<unknown>;
  /** Fills the board before anything starts. */
  board?: (board: Board, standin: Standin) => void;
  /** Fills the instructions. */
  fill?: (store: Store, user: string) => void;
  /** How long an answer waits for Undo. Far longer than a test takes on the slowest computer, so that only `pass` makes it go by. */
  hold?: number;
  /** How long nothing may change before a coordinator gets a note. Just as long, because the app has one for each of them, and it starts a turn. */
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
  /** Makes the teams that are on the list, by their names. */
  teams?: (stand: StandTeams) => Record<string, StandTeam>;
  /** How quickly their agents answer. Without it they say only what a test has them say. */
  pace?: ConstructorParameters<typeof TeamLife>[2];
  /** The app was started by an agent, so it may do nothing for the user in a team. */
  agentSession?: boolean;
  /** How often it looks for threads of done tasks. */
  settleEvery?: number;
  /** Gets what the app would write in its log. */
  log?: (line: string) => void;
  /** How long a phone's second road stays without a sign-in or a request. Long enough for the slowest computer. */
  patience?: number;
};

/** Starts the app with these threads and opens its page, signed in. */
export async function open(t: TestContext, threads: Record<string, Thread>, { size = "wide", density, still = false, before, board, fill, hold = HOUR, noteWait = HOUR, noteAgain, away = false, reach, beat, post, alertWait, settleEvery, log, patience = HOUR, teams, agentSession, pace = { reads: 0, busy: 0, says: Infinity } }: Options = {}) {
  const dir = realpathSync(temp(t));
  const standin = new Standin();
  const store = new Store(join(dir, "data"));
  // Known from the start, because opening the page can fail at any step, and whatever goes on then would keep the tests from ever ending.
  const ends: { [part in "context" | "unwatch" | "between" | "life" | "app" | "stand" | "store"]?: () => unknown } = { store: () => store.close() };
  let problems: string[] = [];
  t.after(async () => {
    const wrong: unknown[] = []; // all of it ends, also when one of them can't
    for (const part of ["context", "unwatch", "between", "life", "app", "stand", "store"] as const) try { await ends[part]?.(); } catch (error) { wrong.push(error); }
    if (wrong.length > 0) throw wrong[0];
    assert.deepEqual(problems, []);
  });
  for (const [id, thread] of Object.entries(threads)) store.addProject({ ...standin.add(id, thread), name: (board && NAMES[id]) ?? id });
  mkdirSync(join(dir, "work"));
  copyFileSync(PICTURE, join(dir, "work", "the new page.png"));
  standin.folders = Object.keys(threads).map((id) => ({ id: `t3-${id}`, workspaceRoot: join(dir, "work") }));
  board?.(store.board, standin);
  const stand = await new StandTeams(dir).listen(), life = new TeamLife(stand, standin, pace);
  ends.stand = () => stand.close();
  ends.life = () => life.stop();
  for (const [name, team] of Object.entries(teams?.(stand) ?? {})) {
    store.addTeam({ name, repo: team.repo, place: team.place });
    life.begin(team, name);
  }
  const time = { shift: 0 }, user = join(dir, "user");
  mkdirSync(user);
  fill?.(store, user);
  const between = away || reach ? await proxy(() => app.web.phonePort) : null;
  ends.between = () => between?.close();
  const make = (port: number) => parts({
    phone: between ? { port: 0, address: () => between.address, reach: () => reach ?? { state: "on" }, publish: async () => reach ?? { state: "on" } } : undefined, beat,
    store, connect: standin.connect, port, dir: join(dir, "data"), homes: join(user, "Coordinators"), user, coord: "coord", teamHome: stand.home, act: (what) => stand.act(what), t3Home: stand.t3Home, teamEvery: 100, talkEvery: 50, agentSession,
    delay: () => new Promise((resolve) => setTimeout(resolve, 30)), tendEvery: 20, hold, every: 20, noteWait, noteAgain, post, alertWait, settleEvery, log, patience, now: () => Date.now() + time.shift,
  });
  let app = make(await ownPort()); // `restart` opens it again
  ends.app = () => app.stop();
  const { link, web } = app;
  const mac = await web.listen(), base = away ? between!.address.origin : mac;
  if (between) await web.openPhone();
  app.start();
  ends.unwatch = store.board.watch(100);

  const context = await browser.newContext({ ...windowOf(size), ...(density && { deviceScaleFactor: density }), reducedMotion: still ? "reduce" : "no-preference" });
  ends.context = () => context.close();
  context.setDefaultTimeout(LIMIT);
  const page = await context.newPage();
  problems = problemsOf(page, base);
  await page.addInitScript(() => {
    (window as any).away = false;
    Object.defineProperty(document, "visibilityState", { get: () => ((window as any).away ? "hidden" : "visible") });
  });
  // Counts what the page has read of the live feed, whole lines only.
  await page.addInitScript(() => {
    const { read } = ReadableStreamDefaultReader.prototype;
    (window as any).heard = 0;
    ReadableStreamDefaultReader.prototype.read = function (this: any) { return read.call(this).then((part: any) => { if (String(part.value).endsWith("\n")) (window as any).heard++; return part; }); } as any;
  });
  await before?.(page);
  // What the page says under the chat goes away after a few seconds. Here it stays until the next one, so no test has to be quicker.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => later(run, run.name === "unnote" ? 2 ** 31 - 1 : ms, ...rest)) as typeof setTimeout;
  });
  await unhurried(context);
  await page.goto(away ? web.phoneCode()!.link : web.signInLink());
  if (Object.keys(threads).length || teams) await page.locator(".project, .need").first().waitFor();
  // A phone gets its worker right after the first page. A test that cuts the connection means a phone that has it, and Chrome would write an error of its own about one that's cut off.
  if (away) await page.evaluate(async () => { if ("Notification" in window) await navigator.serviceWorker?.ready; });

  const heard = () => page.evaluate(() => (window as any).heard as number);
  const view = page.locator("#view"), box = page.locator("#text"), line = page.locator("#line");
  return {
    page, context, app, user, stand, life, between: between!, standin, store, link, web, base, dir, view, box, line, time,
    says: (text: string) => page.locator(".msg", { hasText: text }),
    /** Where something is, measured from the top of the conversation. */
    top: (text: string) => page.evaluate((text) => {
      const el = [...document.querySelectorAll("#view .msg p, #view .end")].find((el) => el.textContent!.includes(text));
      return el ? Math.round(el.getBoundingClientRect().top - document.querySelector("#view")!.getBoundingClientRect().top) : null;
    }, text),
    /** The time for Undo goes by, for every tap that the app has: first see "Undo", because a tap still on its way isn't one of them. The app looks for what's due every 200 ms at most. What comes of it can take longer, so wait for that. */
    async pass() {
      for (const table of ["answers", "suggestions", "teamTaps"]) store.pages.run(`UPDATE ${table} SET due = due - ?`, hold);
      await pause(450);
    },
    /**
     * The page has heard all that the app had to say until now, and what it does then is done: it only reads on after that. Its first part may
     * still be from before, the second one isn't, and with the third one the second is dealt with.
     */
    async hears() {
      const before = await heard();
      for (const more of [1, 2, 3]) {
        app.web.onDevices();
        await until("the page hears from the app", async () => (await heard()) >= before + more);
      }
    },
    /** The app ends and starts again at the same address, with the data it had. `meanwhile` runs in between. What this gave before is the old one's. */
    async restart(meanwhile = () => {}) {
      await app.stop();
      meanwhile();
      app = make(Number(new URL(base).port));
      await app.web.listen();
      app.start();
      await until("the page is back", () => page.evaluate(() => document.querySelector("#line")!.textContent === ""));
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

