// The real page with projects that are made up, for the pictures in the README. T3 is the stand-in from the tests, so nothing real can be touched.
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { Board } from "../../src/board.ts";
import { tell } from "../../src/changes.ts";
import { parts } from "../../src/parts.ts";
import { Store } from "../../src/store.ts";
import { problemsOf } from "../../test/look.ts";
import { madeTeams } from "../../test/made-teams.ts";
import { proxy } from "../../test/proxy.ts";
import { StandTeams } from "../../test/stand-teams.ts";
import { Standin } from "../../test/standin.ts";
import { temp } from "../../test/temp.ts";
import { Thread } from "../../test/threads.ts";

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const QUESTION = { text: "When should reminders go out?", why: "Most people book a week ahead, so I’d go with the day before.", answers: ["The day before", "That morning"] };
export const NAMES = { juniper: "Juniper", postcard: "Postcard", harbor: "Harbor", lantern: "Lantern" };
export type Name = keyof typeof NAMES;

/** Four projects in the middle of their work. Nobody needs the user yet. */
function cast() {
  const threads: Record<Name, Thread> = {
    juniper: new Thread().ask("How’s the checkout going?").says("The new layout is in, and the tests are running now. The sign-in link works again too.").end().ask("Lovely. Reminder emails next.").tool(),
    postcard: new Thread().ask("Search feels slow with all my photos.").says("Found it. Search was opening every photo before it showed the first result, so a big library felt stuck.\n\nTwo things are different now:\n\n- Results show up as you type.\n- Photos load only when you scroll to them.").end()
      .ask("So much better already. Does it hold up with everything in it?").tool(),
    harbor: new Thread().ask("Can people see the tides for next week?").says("Not yet. I’m adding a week to the chart, and a line for each day.").end().ask("Good.").tool(),
    lantern: new Thread().ask("Can you put up a simple page for now?").says("It’s up. Nothing else is planned, so this can rest until you need it.").end(),
  };
  const tasks: Partial<Record<string, number>> = {};
  const fill = (board: Board, standin: Standin) => {
    const task = (key: string, project: Name, title: string, state: "working" | "todo" | "done", now: string, steps: string[] = [], stepsDone = 0) => { tasks[key] = board.addTask(project, { title, state, now, steps, stepsDone }).id; };
    const link = (key: string, project: Name, name: string, title: string, asked: string, thread: Thread) => board.link(project, tasks[key]!, standin.work(project, name, Object.assign(thread, { title })), asked);
    const builder = () => new Thread().ask("Its brief", { from: "agent" }).tool();
    task("remind", "juniper", "Reminder emails", "working", "Writing the email.", ["Write the email", "Pick a send time", "Try it on a real booking"]);
    task("checkout", "juniper", "Checkout on phones", "working", "The new layout is in. It’s being tested on new and old phones.", ["Move the pay button up", "Shorten the form", "Test it on phones"], 2);
    task("welcome", "juniper", "Welcome page", "todo", "A short hello for first-time visitors.");
    task("gift", "juniper", "Gift cards", "todo", "Let people buy a visit for someone else.");
    task("search", "postcard", "Faster search", "working", "Checking that it stays quick with a big library.", ["Find what’s slow", "Show results as you type", "Try it on a big library"], 2);
    task("captions", "postcard", "Photo captions", "todo", "A line of text under any photo.");
    task("tides", "harbor", "Tides for a week", "working", "The chart gets seven days.");
    task("page", "lantern", "Simple page", "done", "The page is up.");
    link("checkout", "juniper", "layout", "Fit checkout on a phone", "Make checkout easy to finish on a small phone.", builder());
    link("checkout", "juniper", "old", "Try it on old phones", "Go through checkout on three older phones.", builder());
    link("search", "postcard", "search", "Speed up photo search", "Find out why search is slow, and make it feel instant.", builder());
    link("tides", "harbor", "tides", "Draw a week of tides", "Show seven days of tides in one chart.", builder());
  };
  return { threads, fill, tasks };
}

export type Look = { phone?: boolean; width?: number; height?: number; scale?: number; /** With a few teams on the list as well. */ teams?: boolean };

/** Opens the page. Everything that happens on it afterwards is told to it by the scene. */
export async function stage(browser: Browser, { phone = false, width = phone ? 390 : 1440, height = phone ? 844 : 900, scale = phone ? 3 : 2, teams = false }: Look = {}) {
  const dir = realpathSync(temp(null, { name: "coordinator-pictures-" })), user = join(dir, "user"), standin = new Standin(), store = new Store(join(dir, "data")), { threads, fill, tasks } = cast();
  mkdirSync(join(dir, "work"));
  mkdirSync(user);
  for (const [id, thread] of Object.entries(threads)) store.addProject({ ...standin.add(id, thread), name: NAMES[id as Name] });
  standin.folders = Object.keys(threads).map((id) => ({ id: `t3-${id}`, workspaceRoot: join(dir, "work") }));
  fill(store.board, standin);
  for (const id of Object.keys(threads)) tell(store, id, { stuck: "1" }); // or each gets the note for coordinators from before, and looks busy
  const stand = teams ? await new StandTeams(dir).listen() : null;
  if (stand) for (const [name, team] of Object.entries(madeTeams(stand))) {
    if (team.keeps.one("select 1 from asks")) team.asksOnBoard();
    store.addTeam({ name, repo: team.repo, place: team.place });
  }
  const between = phone ? await proxy(() => app.web.phonePort) : null;
  const app = parts({
    phone: between ? { port: 0, address: () => between.address, reach: () => ({ state: "on" }), publish: async () => ({ state: "on" }) } : undefined,
    store, connect: standin.connect, port: 0, dir: join(dir, "data"), homes: join(user, "Coordinators"), user, coord: "coord", every: 20, tendEvery: 20, ...(stand && { teamHome: stand.home, act: stand.act, t3Home: stand.t3Home, agentSession: false }),
    post: async () => new Response(null, { status: 201 }), // nothing is sent to a real push service
  }), { web } = app;
  const mac = await web.listen();
  if (between) await web.openPhone();
  app.start();
  const unwatch = store.board.watch(100);
  // Without the page's own rules for what may load, because the film adds a line of text and a pointer.
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, bypassCSP: true, reducedMotion: "no-preference", ...(phone && { isMobile: true, hasTouch: true }) });
  const page: Page = await context.newPage(), problems = problemsOf(page, between ? between.address.origin : mac);
  await page.goto(phone ? web.phoneCode()!.link : web.signInLink());
  await page.locator(".project, .need").first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  const last = (id: Name) => threads[id];
  return {
    page, standin, store, threads, tasks, web,
    /** A coordinator writes its reply bit by bit, and ends its turn. */
    async writes(id: Name, text: string) {
      const words = text.split(" ");
      let reply: any;
      for (let i = 3; i < words.length + 3; i += 3) {
        const part = words.slice(0, i).join(" ");
        if (reply === undefined) { last(id).says(part, { streaming: true }); reply = last(id).items.at(-1)!.item; } else reply.text = part;
        standin.push(id);
        await pause(70);
      }
      reply.streaming = false;
      last(id).end();
      standin.push(id);
    },
    /** A coordinator ends its turn with a question on a card. */
    async asks(id: Name, task: string, question: typeof QUESTION, before: string) {
      store.board.changeTask(id, tasks[task]!, { now: "The email is written. It only needs a send time.", stepsDone: 1 });
      store.board.ask(id, tasks[task]!, question);
      last(id).says(`${before}\n\n${question.text} (${question.answers.join(" / ")})`).end();
      standin.push(id);
    },
    async close() {
      await context.close();
      unwatch();
      await between?.close();
      await app.stop();
      await stand?.close();
      store.close();
      if (problems.length > 0) throw new Error(`The page had problems:\n${problems.join("\n")}`);
    },
  };
}
export type Stage = Awaited<ReturnType<typeof stage>>;
export const chrome = () => chromium.launch({ channel: "chrome" });
