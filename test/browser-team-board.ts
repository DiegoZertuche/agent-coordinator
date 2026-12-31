// A team's board on the page: from the wall of its room to its threads, one of them, and the user's own words there. The teams are made up, with agent-team's own rules.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isPhone, sideways } from "./look.ts";
import { PLAN } from "./made-teams.ts";
import { start } from "./page-teams.ts";
import { button, picture, tap, until } from "./page.ts";
import type { Made } from "./stand-teams.ts";

const SIZES = ["wide", "phone"] as const;
type App = Awaited<ReturnType<typeof start>>;
const spot = (app: App) => app.page.locator(".spot:visible");
const threads = (app: App) => app.view.locator(".link .t").evaluateAll((all) => all.map((one) => (one.firstChild as Text).data));
const lines = (app: App) => app.view.locator(".link small").allTextContents();
const title = (app: App) => app.view.locator("h1").textContent();
const thread = (app: App, name: string) => app.view.getByRole("button", { name });
const place = (app: App) => app.box.getAttribute("placeholder");
const msgs = (app: App) => app.view.locator(".log .msg").allTextContents();
const mine = (app: App, name: string) => app.made[name].board.posts.filter((post) => post.person).map((post) => post.text);
async function write(app: App, words: string) {
  await app.box.fill(words);
  await app.page.locator("#send").click();
}
/** One step back on a phone. Its history takes a moment, and a second tap before that could go too far. */
async function back({ page }: App) {
  const view = () => page.locator("#app").getAttribute("data-view"), was = await view();
  await page.locator("#back").click();
  await until("a step back", async () => (await view()) !== was);
}
async function toRoom(app: App, name: string) {
  if (!isPhone(app.size as never)) await app.page.locator("[data-main=office]:visible").click();
  if (isPhone(app.size as never)) { await app.row(name).click(); await app.page.getByRole("tab", { name: "Room" }).click(); }
  else await app.page.locator(`[data-room-of="${app.ids[name]}"]`).click();
  await spot(app).waitFor();
}
async function toBoard(app: App, name: string) {
  await toRoom(app, name);
  await spot(app).click();
  await app.view.getByText("You can join in.").waitFor();
}

describe("a team's board on the page", { concurrency: 4 }, () => {
for (const size of SIZES) test(`the board on the wall opens, a thread on it too, and the way back leads the same way (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { page } = app;
  await toBoard(app, "Weather Desk");
  await until("its threads", async () => (await threads(app)).length === 3);
  assert.deepEqual(await threads(app), ["Where does a day open?", "Day ten is right about half the time", "New numbers come once an hour"]);
  assert.deepEqual(await lines(app), ["Question from Engineer 2, no replies", "Finding from Researcher 1, 2 replies", "Decision from Engineer 3, 1 reply"]);
  assert.equal(await place(app), "Write on the board");
  await picture(page, `team-board-${size}`);
  assert.deepEqual(await sideways(page), []);
  await thread(app, "Day ten is right").click();
  await app.view.getByText("Then I’ll draw the last days lighter.").waitFor();
  assert.equal(await title(app), "Day ten is right about half the time"); assert.equal(await place(app), "Reply on the board");
  assert.deepEqual(await app.view.locator(".by b").allTextContents(), ["Researcher 1", "Engineer 1", "Coordinator"]);
  await picture(page, `team-topic-${size}`);
  assert.deepEqual(await sideways(page), []);
  assert.equal(await page.evaluate(() => document.querySelector("#view")!.scrollTop), 0);
  if (isPhone(size)) await page.locator("#back").click(); else await button(page, "All threads").click();
  await app.view.getByText("You can join in.").waitFor();
  await until("the focus is where it was", () => page.evaluate(() => document.activeElement?.textContent?.startsWith("Day ten") ?? false));
  if (isPhone(size)) { await page.locator("#back").click(); await spot(app).waitFor(); }
  else { await button(page, "Back to the coordinator").click(); await until("the coordinator’s chat", async () => (await place(app)) === "Message the coordinator"); }
});

for (const size of SIZES) test(`words in a thread go there as the user's, and a new thread opens by itself (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { page, made, stand } = app, desk = made["Weather Desk"];
  await toBoard(app, "Weather Desk");
  await thread(app, "New numbers come").click();
  await app.view.getByText("Fine for the hours too.").waitFor();
  await write(app, "Is that **often** enough?");
  await until("it stands there", async () => (await msgs(app)).at(-1) === "Is that **often** enough?");
  await until("the box is empty", async () => (await app.box.inputValue()) === "");
  const root = desk.board.posts.find((post) => post.text.includes("New numbers"))!.id;
  assert.deepEqual(desk.board.posts.filter((post) => post.person).map(({ thread, author }) => [thread, author]), [[root, "you"]]);
  // What an agent says to that shows by itself.
  desk.post("engineer-3", "Yes. **Nothing** changes in between.", root);
  await until("the answer", async () => (await msgs(app)).at(-1) === "Engineer 3Yes. Nothing changes in between.");
  await picture(page, `team-topic-answered-${size}`);
  if (isPhone(size)) await page.locator("#back").click(); else await button(page, "All threads").click();
  await until("it counts there", async () => (await lines(app)).at(-1) === "Decision from Engineer 3, 3 replies");

  await write(app, "Can we show the wind too? It matters to cyclists.");
  await until("its own thread is open", async () => (await title(app)) === "Can we show the wind too?");
  await until("the rest of it stands below", async () => (await msgs(app)).join() === "It matters to cyclists.");
  assert.deepEqual([await place(app), await app.view.locator("header .quiet").textContent()], ["Reply on the board", "From you"]);
  assert.equal(await app.box.inputValue(), "");
  if (isPhone(size)) await page.locator("#back").click(); else await page.keyboard.press("Escape");
  await until("it's on top", async () => (await threads(app))[0] === "Can we show the wind too?");
  assert.equal((await lines(app))[0], "From you, no replies"); assert.equal(await app.box.inputValue(), "");
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["write", "write"]); assert.equal(mine(app, "Weather Desk").length, 2);
});

test("a double tap, a lost answer and a lost connection never make two of it", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page, stand, line } = app;
  await toBoard(app, "Weather Desk");
  await thread(app, "New numbers come").click();
  await app.view.getByText("Fine for the hours too.").waitFor();
  await app.box.fill("Twice?");
  await page.evaluate(() => { const send = document.querySelector<HTMLElement>("#send")!; send.click(); send.click(); });
  await until("it stands there", async () => (await msgs(app)).at(-1) === "Twice?");
  await app.hears();
  assert.deepEqual(mine(app, "Weather Desk"), ["Twice?"]);

  stand.cut = ["after"]; // the team has it, and the page doesn't know
  await app.box.fill("Lost?");
  await page.locator("#send").click();
  await until("it stands there all the same", async () => (await msgs(app)).at(-1) === "Lost?");
  await until("and isn't left to send", async () => (await app.box.inputValue()) === "");
  assert.deepEqual(mine(app, "Weather Desk"), ["Twice?", "Lost?"]);

  stand.cut = ["before"];
  await write(app, "Never came");
  await until("the page says so", async () => (await line.textContent()) === "Not sent. Your message is still here.");
  assert.equal(await app.box.inputValue(), "Never came");
  await page.locator("#send").click();
  await until("it stands there", async () => (await msgs(app)).at(-1) === "Never came");
  assert.deepEqual(mine(app, "Weather Desk"), ["Twice?", "Lost?", "Never came"]);

  // The same for one that begins a thread.
  await page.keyboard.press("Escape");
  await app.view.getByText("You can join in.").waitFor();
  stand.cut = ["after"];
  await write(app, "A new thread");
  await until("it's on the board", async () => (await threads(app))[0] === "A new thread" || (await title(app)) === "A new thread");
  await until("and isn't left to send", async () => (await app.box.inputValue()) === "");
  await app.hears();
  assert.deepEqual(mine(app, "Weather Desk").slice(3), ["A new thread"]);
});

test("each thread and the board keep words of their own, also after the page was loaded again", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page } = app;
  await toBoard(app, "Weather Desk");
  await app.box.fill("For the board");
  await thread(app, "Where does a day open?").click();
  await until("the box is empty", async () => (await place(app)) === "Reply on the board" && (await app.box.inputValue()) === "");
  await app.box.fill("For the question");
  await button(page, "All threads").click();
  await until("its own words", async () => (await app.box.inputValue()) === "For the board");
  await button(page, "Back to the coordinator").click();
  await until("the coordinator's", async () => (await place(app)) === "Message the coordinator" && (await app.box.inputValue()) === "");
  await page.reload();
  await toBoard(app, "Weather Desk");
  assert.equal(await app.box.inputValue(), "For the board");
  await thread(app, "Where does a day open?").click();
  await until("still there", async () => (await app.box.inputValue()) === "For the question");
  assert.deepEqual(mine(app, "Weather Desk"), []);
});

for (const size of SIZES) test(`"approve" on the board approves nothing, and the thread says where that's done (${size})`, async (t) => {
  const app = { ...(await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }] }) }) })), size }, { page, made } = app, lab = made.Lab;
  const ask = lab.plan(PLAN);
  lab.asksOnBoard();
  await toBoard(app, "Lab");
  await app.view.locator("[data-topic]").first().click();
  await app.view.getByText("What you write here answers and approves nothing. What waits for you is with the coordinator.").waitFor();
  assert.deepEqual([await title(app), await app.view.getByText('Reply "approve"').count()], ["Here is the plan", 0], "it doesn't tell the user to do what does nothing here");
  await picture(page, `team-topic-waits-${size}`);
  await write(app, "approve");
  await until("it stands there", async () => (await msgs(app)).at(-1) === "approve");
  await app.hears();
  assert.deepEqual([lab.keeps.all("select 1 from tasks").length, lab.keeps.one("select answer from asks where id=?", ask)!.answer], [0, null]);
  if (isPhone(size)) { await back(app); await back(app); await page.getByRole("tab", { name: "Chat" }).click(); }
  else { await button(page, "All threads").click(); await button(page, "Back to the coordinator").click(); }
  await tap(button(page, "Approve the plan"));
  await button(page, "Undo").waitFor();
  await app.pass();
  await until("only the button does", () => lab.keeps.all("select 1 from tasks").length === 3);
});

for (const size of SIZES) test(`a stopped team's board can be read, and says that it's stopped instead of offering a box (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { page, made, stand } = app, desk = made["Weather Desk"];
  desk.stop();
  await toBoard(app, "Weather Desk");
  await page.locator("#down").getByText("The team is stopped.").waitFor();
  assert.equal(await app.box.isVisible(), false);
  await until("its threads", async () => (await threads(app)).length === 3);
  await thread(app, "Day ten is right").click();
  await app.view.getByText("Then I’ll draw the last days lighter.").waitFor();
  assert.equal(await app.box.isVisible(), false);
  await picture(page, `team-topic-stopped-${size}`);
  await button(page, "Start again").click();
  await until("the box is back", () => app.box.isVisible());
  assert.deepEqual(stand.calls, []);
});

test("a team whose program can't take that yet says so in a line, and one tap starts it again", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page, stand } = app;
  stand.forgets = "board";
  await toBoard(app, "Weather Desk");
  await page.locator("#down").getByText("To write here, start the team again. Its program is from an earlier version.").waitFor();
  assert.equal(await app.box.isVisible(), false);
  await until("its threads", async () => (await threads(app)).length === 3);
  await picture(page, "team-board-old");
  await button(page, "Back to the coordinator").click();
  await until("the chat works as always", () => app.box.isVisible());
  await write(app, "How far are we?");
  await until("the coordinator has it", () => stand.calls.some(({ cmd }) => cmd === "tell"));
  await spot(app).click();
  await until("no box here", async () => !(await app.box.isVisible()));
  stand.onStart = () => { stand.forgets = null; }; // what starts now is this version
  await button(page, "Start again").click();
  await until("the box is there", () => app.box.isVisible());
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["tell"]);
});

test("words that couldn't go stay in the box, also when the team stops meanwhile", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page, made, line } = app, desk = made["Weather Desk"];
  await toBoard(app, "Weather Desk");
  await app.box.fill("Wait for me");
  desk.stop();
  await page.locator("#down").waitFor();
  assert.equal(await app.box.inputValue(), "Wait for me"); assert.equal(await app.box.isVisible(), true);
  await page.locator("#send").click();
  await until("the page says so", async () => (await line.textContent()) === "The team isn’t running, so nothing was sent. Your words are still here.");
  assert.deepEqual([await app.box.inputValue(), mine(app, "Weather Desk")], ["Wait for me", []]);
});

for (const size of SIZES) test(`everything on the board can be done with the keyboard (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { page } = app, focus = () => page.evaluate(() => document.activeElement!.textContent!.trim() || document.activeElement!.getAttribute("aria-label"));
  await toRoom(app, "Weather Desk");
  await spot(app).focus();
  assert.equal(await focus(), "The board");
  await page.keyboard.press("Enter");
  await until("the threads", async () => (await threads(app)).length === 3);
  await until("its title has the focus", async () => (await focus()) === "The board");
  await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
  assert.match((await focus())!, /^Day ten is right/);
  await page.keyboard.press("Enter");
  await app.view.getByText("Then I’ll draw the last days lighter.").waitFor();
  await until("its title has the focus", async () => (await focus()) === "Day ten is right about half the time");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement!.id), "text");
  await page.keyboard.type("Good to know.");
  await page.keyboard.press("Enter");
  await until("it stands there", async () => (await msgs(app)).at(-1) === "Good to know.");
  await page.keyboard.press("Escape");
  await until("back on the board", async () => (await focus())!.startsWith("Day ten is right"));
  await page.keyboard.press("Escape");
  await until("back where it began", async () => (await focus()) === "The board" && !(await app.view.getByText("You can join in.").isVisible()));
});

test("a tap on the wall while the board is open goes back to the coordinator on a computer", async (t) => {
  const app = { ...(await start(t)), size: "wide" };
  await toBoard(app, "Weather Desk");
  await spot(app).click();
  await until("the coordinator", async () => (await place(app)) === "Message the coordinator");
  await spot(app).click();
  await thread(app, "New numbers come").click();
  await until("a thread", async () => (await place(app)) === "Reply on the board");
  await spot(app).click();
  await until("all threads again", async () => (await place(app)) === "Write on the board");
});

const LONG: Made = { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1" }], topics: [{ by: "engineer-1", text: "Finding: How it began. A long time ago.", replies: Array.from({ length: 400 }, (_, i) => [i % 2 ? "coordinator" : "engineer-1", `Reply ${i + 1}. ${"Some more words. ".repeat(i % 7)}`]) }, ...Array.from({ length: 120 }, (_, i) => `Thread number ${i + 1}`)] };
for (const size of SIZES) test(`a board with hundreds of posts comes in parts, and nothing that's being read moves (${size})`, async (t) => {
  const app = { ...(await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", LONG) }) })), size }, { page, made } = app, asked: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/board")) asked.push(new URL(request.url()).search); });
  await toBoard(app, "Lab");
  await until("the newest", async () => (await threads(app)).length === 50);
  assert.equal((await threads(app))[0], "Thread number 120");
  await button(page, "Older threads").click();
  await until("more", async () => (await threads(app)).length === 100);
  await button(page, "Older threads").click();
  await until("all of them", async () => (await threads(app)).length === 121);
  assert.equal(await button(page, "Older threads").count(), 0);
  // A new thread comes in above what's being read.
  const at = (name: string) => page.evaluate((name) => [...document.querySelectorAll("#view .link .t")].find((one) => one.textContent!.startsWith(name))!.getBoundingClientRect().top, name);
  await page.evaluate(() => { document.querySelector("#view")!.scrollTop = 2000; });
  const [seen] = await page.evaluate(() => [...document.querySelectorAll("#view .link .t")].filter((one) => one.getBoundingClientRect().top > 300).map((one) => (one.firstChild as Text).data)), was = await at(seen);
  made.Lab.post("engineer-1", "Something new");
  await until("it's there", async () => (await threads(app))[0] === "Something new");
  const now = await at(seen);
  assert.ok(Math.abs(now - was) <= 1, `and what was being read stays: ${seen} was at ${was} and is at ${now}`);

  await thread(app, "How it began").click();
  await app.view.getByText("Reply 400.").waitFor();
  assert.equal(await title(app), "How it began");
  await until("it opens at its end", async () => (await app.end()) < 40);
  assert.equal(await page.locator("#view .msg").count(), 50);
  await page.evaluate(() => { document.querySelector("#view")!.scrollTop = 0; });
  await until("the ones before come by themselves", async () => (await page.locator("#view .msg").count()) >= 100);
  const scrolled = async () => { await page.evaluate(() => { document.querySelector("#view")!.scrollTop = 0; }); return page.locator("#view .msg").count(); };
  await until("as many as a page takes", async () => (await scrolled()) >= 300);
  await app.view.getByText("These are the latest 300 replies.").waitFor();
  await scrolled(); await app.hears();
  assert.equal(await scrolled(), 300);
  assert.deepEqual(await sideways(page), []);

  // Nobody looks at the board any more, so nothing of it is asked for.
  if (isPhone(size)) { await back(app); await back(app); } else { await button(page, "All threads").click(); await button(page, "Back to the coordinator").click(); }
  await until("nothing is under way", async () => { const n = asked.length; await app.hears(); return n === asked.length; });
  const before = asked.length;
  for (let i = 0; i < 5; i++) { made.Lab.post("engineer-1", `Nobody looks ${i}`); await app.hears(); }
  made.Lab.keeps.set("goal", "Measure it twice."); // what comes after them has come, so they have too
  await until("the page heard of them", async () => (await page.locator("#app").textContent())!.includes("Measure it twice."));
  assert.equal(asked.length, before);
});

test("when the board can't be read the page says so, tries again, and shows what it had", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page, made, line } = app;
  await toBoard(app, "Weather Desk");
  await until("its threads", async () => (await threads(app)).length === 3);
  let fails = true;
  await page.route("**/board?*", (route) => (fails ? route.fulfill({ status: 502, body: "{}" }) : route.continue()));
  made["Weather Desk"].post("engineer-1", "Something new");
  await until("a line", async () => (await line.textContent()) === "The board can’t be read right now. Trying again.");
  assert.equal((await threads(app)).length, 3);
  fails = false;
  await until("it's there", async () => (await threads(app))[0] === "Something new");
  await until("and the line is gone", async () => (await line.textContent()) === "");
});

for (const size of SIZES) test(`a board with something on it that makes no sense says so, and everything else goes on (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { page, made, line } = app, { keeps } = made["Weather Desk"], [{ id, text }] = keeps.all("select id, text from posts where thread=id limit 1");
  const odd = (text: unknown) => keeps.run("update posts set text=? where id=?", text, id);
  const away = async () => { if (size === "wide") return page.getByRole("tab", { name: "Projects" }).click(); while (await page.locator("#back").isVisible()) await back(app); };
  odd(new Uint8Array([1, 2]));
  await toBoard(app, "Weather Desk");
  await until("a line", async () => (await line.textContent()) === "The board can’t be read right now. Trying again.");
  assert.deepEqual([await threads(app), await app.view.getByText("Nothing yet.").count(), await sideways(page)], [[], 0, []], "it doesn't say that the board is empty");
  await picture(page, `team-board-unread-${size}`);
  made["Weather Desk"].ask("Which town first? I’d take Bergen.");
  await away();
  await page.locator("#groups", { hasText: "Which town first?" }).first().waitFor();
  assert.equal(await page.locator("#groups", { hasText: "Can’t be read" }).count(), 0, "the team itself can be read");
  await toBoard(app, "Choir Site");
  await until("the other team's board", async () => (await threads(app)).length > 0);
  await away();
  await toBoard(app, "Weather Desk");
  odd(text);
  await until("it's back", async () => (await threads(app)).length === 3);
  await until("and the line is gone", async () => (await line.textContent()) === "");
});

test("what agents write there can't bring anything else onto the page", async (t) => {
  const bad = "<img src=x onerror=\"document.title='broken'\"> [x](javascript:alert(1)) ![p](https://example.com/p.png) <script>document.title='broken'</script>";
  const app = { ...(await start(t, { names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1" }], topics: [{ by: "engineer-1", text: bad, replies: [["engineer-1", bad]] }] }) }) })), size: "wide" }, { page } = app;
  await toBoard(app, "Lab");
  await app.view.locator("[data-topic]").first().click();
  await until("it's open", async () => (await msgs(app)).length === 2);
  assert.equal(await page.locator("#app img, #app script, #app a[href^=javascript]").count(), 0);
  assert.notEqual(await page.title(), "broken");
});

for (const size of ["small", "slim", "sideways"] as const) test(`long words on the board fit (${size})`, async (t) => {
  const word = "Donaudampfschifffahrtsgesellschaftskapitaen".repeat(3), app = { ...(await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1" }], topics: [{ by: "a-kind-of-agent-with-a-long-name-1", text: `Finding: ${word}. ${word}`, replies: [["engineer-1", `\`\`\`\n${word}${word}\n\`\`\`\n${word}`], ["you", word]] }] }) }) })), size }, { page } = app;
  await toBoard(app, "Lab");
  await app.view.locator("[data-topic]").first().waitFor();
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-board-long-${size}`);
  await app.view.locator("[data-topic]").first().click();
  await until("it's open", async () => (await msgs(app)).length === 3);
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-topic-long-${size}`);
});

test("a team without a word on its board says so", async (t) => {
  const app = { ...(await start(t, { names: ["Trail Map"], solo: false })), size: "wide" };
  await toBoard(app, "Trail Map");
  await app.view.getByText("Nothing yet. It fills up once the team is at work.").waitFor();
  assert.equal(await place(app), "Write on the board");
});

for (const size of SIZES) test(`a long message is all there, in the parts that the board makes of it (${size})`, async (t) => {
  const app = { ...(await start(t, { size })), size }, { made } = app, desk = made["Weather Desk"], parts = ["How it begins,", "how it goes on,", "and how it ends."];
  desk.board.longest = 20;
  await toBoard(app, "Weather Desk");
  await thread(app, "New numbers come").click();
  await app.view.getByText("Fine for the hours too.").waitFor();
  await write(app, parts.join("\n"));
  await until("all of it stands there", async () => (await msgs(app)).slice(-3).join() === parts.join());
  await until("the box is empty", async () => (await app.box.inputValue()) === "");
  await app.page.reload();
  if (!isPhone(size)) { await toBoard(app, "Weather Desk"); await thread(app, "New numbers come").click(); }
  await until("also when it's read anew", async () => (await msgs(app)).slice(-3).join() === parts.join());
  assert.deepEqual(mine(app, "Weather Desk"), parts);
});

test("a team that's only too busy doesn't say that its program is from an earlier version", async (t) => {
  const app = { ...(await start(t, { extra: (stand) => { stand.silent = true; return {}; } })), size: "wide" }, { stand } = app;
  await toBoard(app, "Weather Desk");
  await until("its threads", async () => (await threads(app)).length === 3);
  assert.equal(await app.page.getByText("earlier version").count(), 0);
  stand.silent = false;
  await write(app, "Now?");
  await until("it takes it", async () => (await title(app)) === "Now?");
});

test("a thread that wasn't there for a moment can be opened again", async (t) => {
  const app = { ...(await start(t)), size: "wide" }, { page } = app;
  await toBoard(app, "Weather Desk");
  let gone = true;
  await page.route("**/board?*thread=*", (route) => (gone ? route.fulfill({ status: 410, body: "{}" }) : route.continue()));
  await thread(app, "New numbers come").click();
  await until("the page leaves it", async () => (await place(app)) === "Message the coordinator");
  gone = false;
  await spot(app).click();
  await thread(app, "New numbers come").click();
  await app.view.getByText("Fine for the hours too.").waitFor();
});
});
