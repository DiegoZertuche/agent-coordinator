// Talking to a team and answering it on the page: its chat, its agents, the plan, questions and goals. The teams are made up, with agent-team's own rules.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { isPhone, sideways } from "./look.ts";
import { PLAN } from "./made-teams.ts";
import { start } from "./page-teams.ts";
import { atOnce, button, holding, open, pause, picture, rest, tap, until } from "./page.ts";
import { Thread } from "./threads.ts";
import { PUT_AWAY } from "../src/team-answers.ts";
import { command } from "../team/src/core/commands.ts";

const SIZES = ["wide", "phone"] as const;
type App = Awaited<ReturnType<typeof start>>;
const msg = (app: App, text: string) => app.view.locator(".msg", { hasText: text });
async function write(app: App, words: string) {
  await app.box.fill(words);
  await app.page.locator("#send").click();
}
/** One team with nothing said and nobody at work. */
const small = (t: TestContext, options: Parameters<typeof start>[1] = {}) => start(t, { names: [], solo: false, ...options, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", agents: [{ name: "coordinator" }, { name: "engineer-1", busy: true }] }), ...options.extra?.(stand) }) });
const tasks = (app: App, name = "Lab") => app.made[name].keeps.all("select 1 from tasks").length;
const row = async (app: App, name: string) => { await app.row(name).click(); await app.box.waitFor(); };

describe("talking to a team", { concurrency: 4 }, () => {
for (const size of SIZES) test(`a message goes to the coordinator, waits to be read, and its answer comes from T3 (${size})`, async (t) => {
  const app = await start(t, { size }), { page, made, life, standin, stand, says } = app, desk = made["Weather Desk"];
  await row(app, "Weather Desk");
  assert.equal(await app.box.getAttribute("placeholder"), "Message Weather Desk");
  await says("Good. How far are we?").waitFor();
  assert.equal((await app.view.textContent())!.includes("team runner"), false);
  const sent = page.waitForRequest("**/say");
  await write(app, "Is snow easy to tell from rain?");
  assert.ok((await sent).postDataJSON().saw > 0, "the last news that the page had");
  await msg(app, "Is snow easy").getByText("Waiting to be read").waitFor();
  await until("the box is empty", async () => (await app.box.inputValue()) === "");
  await picture(page, `team-unread-${size}`);
  assert.match(life.reads(desk, "coordinator").join(), /Is snow easy to tell from rain\?/);
  await until("it was read", async () => (await msg(app, "Is snow easy").textContent()) === "Is snow easy to tell from rain?");
  life.says(desk, "coordinator", "Not yet. **Engineer 1** is on it.");
  await says("Not yet. Engineer 1 is on it.").waitFor();
  assert.equal(await msg(app, "Is snow easy").count(), 1);
  assert.deepEqual([stand.calls.map(({ cmd }) => cmd), standin.taken.filter(({ threadId }) => threadId.includes("weather")), standin.notes], [["tell"], [], []]);
  // What the user writes in T3 itself shows too, once.
  const thread = life.thread(desk, "coordinator");
  thread.now = Date.now();
  thread.steer("And at night?");
  standin.push(desk.session("coordinator"));
  await says("And at night?").waitFor();
  assert.equal(await msg(app, "And at night?").count(), 1);
});

for (const size of SIZES) test(`an agent has a chat of its own (${size})`, async (t) => {
  const app = await start(t, { size }), { page, made, life, says, stand } = app, desk = made["Weather Desk"];
  await app.row("Weather Desk").click();
  await app.box.fill("For the coordinator");
  if (isPhone(size)) await page.getByRole("tab", { name: "Room" }).click();
  else await button(page, "Go to the room").click();
  await app.who("engineer-1").click();
  await until("the box is the agent’s", async () => (await app.box.getAttribute("placeholder")) === "Message Engineer 1");
  assert.equal(await app.box.inputValue(), "", "each has its own words");
  await app.view.getByText("Picking the icons").waitFor();
  await says("I’ve read the brief and what’s there already. Starting now.").waitFor();
  await write(app, "Use small stars for snow.");
  await msg(app, "Use small stars").getByText("Waiting to be read").waitFor();
  assert.deepEqual(stand.calls.map(({ cmd, args }) => [cmd, args.agent]), [["tell", "engineer-1"]]);
  life.reads(desk, "engineer-1");
  life.says(desk, "engineer-1", "Got it, stars.");
  await says("Got it, stars.").waitFor();
  assert.deepEqual(await sideways(page), []);
  await picture(page, `agent-chat-${size}`);
  await page.locator(isPhone(size) ? "#back" : "#tochat").click();
  if (isPhone(size)) await page.getByRole("tab", { name: "Chat" }).click();
  await until("the coordinator’s words are back", async () => (await app.box.inputValue()) === "For the coordinator");
  assert.equal(await says("Got it, stars.").count(), 0);
});

for (const size of SIZES) test(`a plan is approved with its button, once, and Undo takes it back (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made, pass, stand } = app;
  made.Lab.plan(PLAN);
  await row(app, "Lab");
  await tap(button(view, "Start"));
  await view.locator(".settled", { hasText: "You approved the plan" }).waitFor();
  assert.equal(stand.calls.length, 0, "it waits for Undo");
  await tap(button(view, "Undo"));
  await button(view, "Start").waitFor();
  await pass();
  assert.equal(tasks(app), 0);
  await tap(button(view, "Start"));
  await button(view, "Undo").waitFor();
  await pass();
  await until("the work begins", () => tasks(app) === 3);
  await view.locator(".log .end", { hasText: "You approved the plan" }).waitFor();
  await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);
  assert.deepEqual(stand.calls.map(({ cmd, args }) => [cmd, args.yes]), [["answer", true]]);
  if (isPhone(size)) await page.getByRole("tab", { name: "Briefs" }).click();
  await page.locator("#lists").getByText(PLAN.briefs[0].title).waitFor();
});

test("words never approve a plan, in the chat or under “Ask for changes”", async (t) => {
  const app = await small(t), { page, view, made, life, stand } = app;
  made.Lab.plan(PLAN);
  await row(app, "Lab");
  await button(view, "Start").waitFor();
  for (const words of ["yes", "Approve"]) { await write(app, words); await msg(app, words).waitFor(); }
  assert.equal(await button(view, "Start").count(), 1);
  await button(view, "Ask for changes").click();
  await page.locator("#about", { hasText: "Changes to the plan" }).waitFor();
  assert.equal(await app.box.getAttribute("placeholder"), "What should be different?");
  await write(app, "ok");
  await msg(app, "ok").getByText("Changes to the plan").waitFor();
  await until("the card is gone", async () => (await view.locator(".ask").count()) === 0);
  await page.locator("#about").waitFor({ state: "hidden" });
  assert.equal(tasks(app), 0);
  assert.deepEqual(stand.calls.map(({ cmd, args }) => [cmd, args.yes]), [["tell", undefined], ["tell", undefined], ["answer", false]]);
  assert.match(life.reads(made.Lab, "coordinator").join("\n"), /ok/);
});

test("a question is answered with a tap, or in the user’s own words", async (t) => {
  const app = await small(t), { page, view, made, pass, stand } = app;
  made.Lab.ask("Which size? I’d take small.", "question", "coordinator", ["Small", "Large"]);
  await row(app, "Lab");
  await tap(button(view, "Large"));
  await view.locator(".settled", { hasText: "Large" }).waitFor();
  await pass();
  await until("it has the answer", () => made.Lab.keeps.one("select answer from asks")!.answer === "Large");
  await msg(app, "Large").waitFor();
  made.Lab.ask("Which colour?");
  await button(view, "Answer in your own words").click();
  await page.locator("#about", { hasText: "Answer to: Which colour?" }).waitFor();
  await app.box.fill("Green, like");
  await page.keyboard.press("Escape");
  assert.deepEqual([await app.box.inputValue(), await page.locator("#about").isVisible()], ["", false]);
  await button(view, "Answer in your own words").click();
  assert.equal(await app.box.inputValue(), "Green, like", "what was typed is still there");
  await write(app, "Green, like the logo.");
  await msg(app, "Green, like the logo.").getByText("Answer to: Which colour?").waitFor();
  assert.deepEqual(stand.calls.map(({ cmd, args }) => [cmd, args.text]), [["answer", "Large"], ["answer", "Green, like the logo."]]);
});

/** The coordinator got what the user wrote, and is at work on it. */
const begins = ({ life, made }: App) => { made.Lab.keeps.set("activity:coordinator", "busy"); life.reads(made.Lab, "coordinator"); };
for (const size of SIZES) test(`after the user wrote, they see the coordinator at work, and its old question waits under Briefs (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made, pass, stand } = app, lists = page.locator("#lists"), briefs = page.getByRole("tab", { name: "Briefs" }), dots = view.locator(".dots3");
  made.Lab.ask("Which size? I’d take small.", "question", "coordinator", ["Small", "Large"]);
  await row(app, "Lab");
  await button(view, "Large").waitFor();
  assert.equal(await lists.locator(".ask").count(), 0, "it stands in the chat");
  await write(app, "yes, and how far are we?");
  await msg(app, "how far are we?").getByText("Waiting to be read").waitFor();
  await until("the card has left the chat", async () => (await view.locator(".ask").count()) === 0);
  begins(app);
  await dots.waitFor();
  await view.getByText("1 at work.").waitFor();
  await picture(page, `team-old-question-${size}`);
  assert.equal(made.Lab.keeps.one("select answer from asks")!.answer, null, "words answer nothing");
  if (isPhone(size)) {
    await briefs.locator(".dot").waitFor();
    assert.equal(await page.getByRole("tab", { name: "Chat" }).locator(".dot").count(), 0);
    await briefs.click();
  } else {
    assert.match((await app.row("Lab").textContent())!, /Which size\?.*1 at work/);
    await page.locator("#sidetabs").getByRole("tab", { name: "Agents" }).click();
    await briefs.locator(".dot").waitFor();
    await briefs.click();
    await button(page, "Close the panel").click();
    await page.locator("#toggle .dot").waitFor();
    await page.locator("#toggle").click();
  }
  await lists.getByRole("heading", { name: "Needs you" }).waitFor();
  await picture(page, `team-old-question-briefs-${size}`);
  assert.deepEqual(await sideways(page), []);
  await tap(button(lists, "Large"));
  await tap(button(lists, "Undo"));
  await tap(button(lists, "Large"));
  await button(lists, "Undo").waitFor();
  assert.equal(await view.locator(".settled").count(), 0, "once, where its card stood");
  await pass();
  await until("it has the answer", () => made.Lab.keeps.one("select answer from asks")!.answer === "Large");
  await until("nothing waits", async () => (await lists.locator(".ask, .settled, h2:text-is('Needs you')").count()) === 0);
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["tell", "answer"]);
});

/** A question asked so many seconds ago. With `old` the user wrote something else 5 seconds after that, so it has left the chat. Both are far enough back that a tap of this test and its time for Undo come after them. */
function asked(team: App["made"][string], text: string, { ago = 60, answers = [] as string[], old = true } = {}) {
  const id = team.ask(text, "question", "coordinator", answers), at = Date.now() - ago * 1000;
  team.keeps.run("update asks set at=? where id=?", at, id);
  if (old) team.told("coordinator", `After ${text}`, at + 5000);
  return id;
}
for (const size of SIZES) test(`an old question is put away with one tap, and nothing says any more that it waits (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made, pass, stand, life } = app, lists = page.locator("#lists"), home = page.locator("#list"), not = "Not needed any more";
  asked(made.Lab, "Which pictures may I make smaller?", { answers: ["All of them", "Only the big ones"], old: false });
  await row(app, "Lab");
  await button(view, "All of them").waitFor();
  assert.equal(await button(page, not).count(), 0, "not in the chat");
  made.Lab.told("coordinator", "How far are we?", Date.now() - 30_000);
  await until("the card has left the chat", async () => (await view.locator(".ask").count()) === 0);
  if (isPhone(size)) await page.getByRole("tab", { name: "Briefs" }).click();
  await button(lists, not).waitFor();
  const [words, away] = await Promise.all(["Answer in your own words", not].map(async (name) => ({ box: (await button(lists, name).boundingBox())!, style: await button(lists, name).evaluate((el) => { const { fontSize, color, textDecorationLine } = getComputedStyle(el); return [fontSize, color, textDecorationLine]; }) })));
  assert.deepEqual([away.style, away.box.x], [words.style, words.box.x], "it looks like the one above it");
  assert.ok(away.box.y >= words.box.y + words.box.height && away.box.height >= 44, "below it, and as easy to hit");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `not-needed-1-before-${size}`);
  await tap(button(lists, not));
  await lists.locator(".settled", { hasText: "You put this question away" }).waitFor();
  await picture(page, `not-needed-2-tapped-${size}`);
  await tap(button(lists, "Undo"));
  await button(lists, not).waitFor();
  await pass();
  assert.deepEqual(stand.calls, [], "Undo took it back");
  await tap(button(lists, not));
  await button(lists, "Undo").waitFor();
  await pass();
  await until("the team has it", () => made.Lab.keeps.one("select answer from asks")!.answer === PUT_AWAY);
  await until("nothing waits", async () => (await lists.locator(".ask, .settled, h2:text-is('Needs you')").count()) === 0);
  assert.equal(await page.locator("#toggle .dot, #tabs .dot").filter({ visible: true }).count(), 0);
  if (isPhone(size)) await page.getByRole("tab", { name: "Chat" }).click();
  await view.locator(".log .end", { hasText: "You put away “Which pictures may I make smaller?”" }).waitFor();
  assert.equal(await view.getByText("Nothing was decided").count(), 0, "the words for the agent aren't the user's");
  await picture(page, `not-needed-3-after-${size}`);
  if (isPhone(size)) await page.locator("#back").click();
  await app.row("Lab").getByText("1 at work").waitFor();
  assert.equal(await home.getByText(/Asks you|Which pictures/).count(), 0);
  await page.getByRole("tab", { name: "Office" }).filter({ visible: true }).click();
  await page.locator(".room .sign", { hasText: "1 at work" }).waitFor();
  assert.equal(await page.locator(".caller").count(), 0);
  assert.match(life.reads(made.Lab, "coordinator").join(), /Nothing was decided and nothing was approved/);
});

test("a phone’s home puts an old question away too, and nothing else has that button", async (t) => {
  const app = await small(t, { size: "phone" }), { page, view, made, pass, stand } = app, card = (text: string) => page.locator(".need", { hasText: text }), not = "Not needed any more";
  asked(made.Lab, "Which size?");
  await row(app, "Lab");
  made.Lab.ask("Which colour?", "question", "coordinator", ["Red"]);
  made.Lab.plan(PLAN);
  made.Lab.ask("engineer-1 took 40 steps.", "limit");
  await button(view, "Start").waitFor();
  assert.deepEqual([await view.locator(".ask").count(), await button(view, not).count()], [3, 0]);
  await page.locator("#back").click();
  await card("Which colour?").waitFor();
  assert.deepEqual([await button(page, not).count(), await button(card("Which size?"), not).count()], [1, 1]);
  await picture(page, "not-needed-home-1-before");
  await tap(button(card("Which size?"), not));
  await page.locator("#list .settled", { hasText: "Lab: You put this question away" }).waitFor();
  await picture(page, "not-needed-home-2-tapped");
  await pass();
  await until("the team has it", () => made.Lab.keeps.one("select answer from asks")!.answer === PUT_AWAY);
  await until("it's gone", async () => (await page.locator("#list .settled").count()) === 0);
  assert.deepEqual([await page.locator(".need").count(), await button(page, not).count()], [3, 0], "the newest one is still in the chat, and so is the rest");
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["answer"]);
});

test("putting a question away counts once from two windows, does nothing once it was withdrawn, and a team that’s off or from before has no button for it", async (t) => {
  const app = await small(t), { page, made, web, context, pass, stand } = app, lists = page.locator("#lists"), not = "Not needed any more";
  const old = async (text: string, ago: number) => { const id = asked(made.Lab, text, { ago }); await button(lists.locator(".ask", { hasText: text }), not).waitFor(); return id; };
  const answer = (id: number) => made.Lab.keeps.one("select answer from asks where id=?", id)!.answer;
  await row(app, "Lab");
  const first = await old("Which size?", 60), other: Page = await context.newPage();
  await other.goto(web.signInLink());
  await button(other.locator("#lists"), not).waitFor();
  for (const one of [page, other]) await rest(button(one.locator("#lists"), not));
  // The other window is behind: its tap waits on its way until this one's are made.
  const late = await holding(other, "**/answer");
  await button(other.locator("#lists"), not).click();
  await late.asked;
  await atOnce(page, () => button(lists, not).dblclick());
  await button(lists, "Undo").waitFor();
  assert.equal(await late.go(), 204, "it's the same answer");
  await other.locator("#lists .settled").waitFor();
  await pass();
  await until("the team has it", () => answer(first) === PUT_AWAY);
  await until("it's gone in both", async () => (await lists.locator(".settled").count()) + (await other.locator("#lists .settled").count()) === 0);
  await other.close();
  const puts = () => stand.calls.filter(({ cmd }) => cmd === "answer").length;
  assert.equal(puts(), 1);

  const second = await old("Which colour?", 40);
  await tap(button(lists, not));
  await button(lists, "Undo").waitFor();
  made.Lab.answered(second);
  await pass();
  await lists.getByText("This was dealt with elsewhere, so nothing was sent.").waitFor();
  assert.equal(answer(second), "yes");

  const third = await old("Which paper?", 20);
  made.Lab.stop();
  await lists.getByText("You can answer once the team runs again.").waitFor();
  assert.equal(await button(lists, not).count(), 0);
  stand.old = true;
  made.Lab.up();
  await lists.getByText("You can answer once the team was started again.").waitFor();
  assert.equal(await button(lists, not).count(), 0);
  stand.old = false;
  await button(lists, not).waitFor();
  assert.equal(answer(third), null);
});

for (const size of SIZES) test(`a plan and a limit stay in the chat below newer messages, with the coordinator at work (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made } = app;
  made.Lab.plan(PLAN);
  made.Lab.ask("engineer-1 took 40 steps.", "limit");
  await row(app, "Lab");
  await write(app, "Approve");
  await msg(app, "Approve").waitFor();
  begins(app);
  await view.locator(".dots3").waitFor();
  assert.deepEqual([await button(view, "Start").count(), await button(view, "OK").count(), await page.locator("#lists .ask").count(), tasks(app)], [1, 1, 0, 0]);
  // In its own session it waits for them, so it isn't at work.
  made.Lab.ask("coordinator is waiting for you in its own session", "session:coordinator", "runner");
  await until("nothing says it's at work", async () => (await view.locator(".dots3").count()) === 0);
});

test("the office shows a coordinator at work at its desk, and its old question, which opens where it can be answered", async (t) => {
  const app = await small(t), { page, made } = app, office = page.locator("#office"), at = async () => (await office.locator(".who", { hasText: "Coordinator" }).textContent());
  made.Lab.ask("Which size?");
  await row(app, "Lab");
  await app.view.locator(".ask", { hasText: "Which size?" }).waitFor(); // what they haven't seen yet stays in the chat
  await write(app, "Go on.");
  await msg(app, "Go on.").waitFor();
  await page.getByRole("tab", { name: "Office" }).click();
  await page.locator("[data-room-of]").click();
  await until("it needs the user", async () => /needs you/.test((await at()) ?? ""));
  begins(app);
  await until("it works", async () => /working/.test((await at()) ?? ""));
  assert.match((await office.locator(".inside > header").textContent())!, /Asks you.*1 at work/);
  await button(page, "Back to the office").click();
  await picture(page, "team-old-question-office");
  assert.match((await office.locator(".room .sign").textContent())!, /Asks you.*1 at work/);
  await office.locator(".caller", { hasText: "Which size?" }).click();
  await page.locator("#lists .ask", { hasText: "Which size?" }).waitFor();
});

test("a phone’s home answers a question, and opens the chat for the user’s own words", async (t) => {
  const app = await start(t, { size: "phone" }), { page, made, pass } = app, card = page.locator(".need", { hasText: "Recipe Box" });
  await tap(button(card, "Save both"));
  await page.locator("#list .settled", { hasText: "Recipe Box: Save both" }).waitFor();
  await tap(button(page.locator("#list"), "Undo"));
  await button(card, "Answer in your own words").click();
  await page.locator("#about", { hasText: "Answer to: Save both recipes?" }).waitFor();
  await write(app, "Both, but ask first.");
  await msg(app, "Both, but ask first.").waitFor();
  await pass();
  assert.equal(made["Recipe Box"].keeps.one("select answer from asks")!.answer, "Both, but ask first.");
});

for (const size of SIZES) test(`a wish after a met goal becomes one card with the goal and the plan, and Start sets the one and begins the other (${size})`, async (t) => {
  const briefs = [{ title: "Write twelve lessons", who: "engineer-1", state: "done" as const, done: "They are there." }], GOAL = "Every lesson is easy to follow on one reading. Code and numbers stay as they are.";
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Write a course.", begun: Date.now() - 7_200_000, state: "finished", report: "The course has twelve lessons now.", briefs, agents: [{ name: "coordinator" }, { name: "engineer-1" }] }) }) }), { page, view, made, life, pass, stand } = app, { Lab } = made;
  const card = view.locator(".ask"), goal = card.locator(".forgoal .goal"), step = (n: number, name: string) => picture(page, `goal-${n}-${name}-${size}`);
  await row(app, "Lab");
  await view.locator(".metcard").getByText("The goal is met").waitFor();
  assert.equal(await app.box.getAttribute("placeholder"), "Message Lab");
  assert.equal(await button(view, "Set the next goal").count(), 0);
  await step(1, "met");
  // The wish: seen at once, and then as a plan that's being written. The dots are in one place only.
  await write(app, "Make every lesson easy to follow on one reading. Don’t touch the code or the numbers.");
  await msg(app, "Make every lesson").waitFor();
  await view.getByText("The coordinator is reading your message.").waitFor();
  begins(app);
  await view.locator(".dots3").waitFor();
  await command(Lab.team, { name: "coordinator", role: "coordinator" }, "plan", { begin: true });
  await view.getByText("The coordinator is writing a plan.").waitFor();
  assert.equal(await view.locator(".dots3").count(), 1);
  assert.deepEqual([Lab.keeps.get("goal"), await card.count()], ["Write a course.", 0]);
  await step(2, "writing");
  // The card. Its last result isn't merged, and that stands there before anyone taps.
  const plans = (text: string) => { life.says(Lab, "coordinator", "I’ve read all twelve lessons, and this is how I’d do it."); Lab.agent({ name: "coordinator" }); return Lab.plan({ goal: text, briefs: [{ key: "a", role: "engineer", title: "Rewrite lessons 1 to 11", done: "Each can be followed on one reading.", files: ["lessons/**"] }, { key: "b", role: "engineer", title: "Check each one", done: "Someone else has read it.", files: [], needs: ["a"] }] }); };
  Lab.merge(false); plans(GOAL);
  await card.getByText("Here’s the plan. Shall we start?").waitFor();
  assert.equal(await goal.innerText(), GOAL);
  await card.getByText("The last result isn’t merged, so this starts without it. If it should build on that, ask for changes.").waitFor();
  assert.deepEqual(await card.locator(".answers .btn").allTextContents(), ["Start", "Ask for changes"]);
  assert.doesNotMatch(await card.innerText(), /also sets/);
  assert.deepEqual(await sideways(page), []);
  await until("nothing says any more that it writes", async () => (await view.getByText("is writing a plan").count()) === 0);
  await step(3, "card");
  // Words never start it. They can change it, and the new card takes its place.
  await write(app, "ok, start");
  await msg(app, "ok, start").waitFor();
  assert.deepEqual([Lab.keeps.get("goal"), tasks(app), await card.count()], ["Write a course.", 1, 1]);
  await button(card, "Ask for changes").click();
  assert.equal(await app.box.getAttribute("placeholder"), "What should be different?");
  await write(app, "Only the first five lessons.");
  await msg(app, "Only the first five").getByText("Changes to the plan").waitFor();
  await card.waitFor({ state: "detached" });
  await step(4, "changes");
  begins(app); Lab.merge(true); plans("The first five lessons are easy to follow on one reading.");
  await until("the new goal is on the card", async () => (await card.count()) === 1 && (await goal.innerText()).startsWith("The first five"));
  assert.equal(await card.getByText("isn’t merged").count(), 0);
  await step(5, "new-card");
  // Start: what the card showed, once, and after the time for Undo.
  await tap(button(card, "Start"));
  await button(view, "Undo").waitFor();
  assert.deepEqual([Lab.keeps.get("goal"), tasks(app)], ["Write a course.", 1]);
  await step(6, "start");
  await pass();
  await until("the goal is set and the work is out", () => Lab.keeps.get("goal") === "The first five lessons are easy to follow on one reading." && tasks(app) === 3);
  Lab.agent({ name: "engineer-1", busy: true, steps: ["Reading lesson 1"] }); Lab.move(2, "working", "engineer-1");
  await view.getByText("You approved the plan").waitFor();
  await view.getByText("1 at work.").first().waitFor();
  assert.deepEqual([await card.count(), stand.calls.map(({ cmd }) => cmd)], [0, ["tell", "tell", "answer", "answer"]]);
  await step(7, "work");
});

for (const size of SIZES) test(`the card says right below its goal that it replaces the one you set, and only then (${size})`, async (t) => {
  const MINE = "Every lesson is easy to follow.", SAYS = "This replaces the goal you set.", LAST = "This builds on the last result, which isn’t merged yet.";
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: MINE, agents: [{ name: "coordinator" }] }) }) }), { page, view, made } = app, { Lab } = made;
  const card = view.locator(".ask"), box = card.locator(".forgoal"), foot = card.locator(".planfoot"), plans = async (goal: string, more = {}) => { Lab.plan({ ...PLAN, goal, ...more }); await until(goal, async () => (await card.count()) === 1 && (await card.locator(".goal").textContent()) === goal); };
  await row(app, "Lab");
  await plans("Every lesson  is easy\nto follow. ");
  assert.equal(await card.getByText("replaces").count(), 0, "it’s the same goal");
  await plans("Lessons 1 to 5 are easy to follow on one reading. Code and numbers stay as they are.");
  const reads = async (goal: string) => {
    assert.deepEqual(await box.locator("p").allTextContents(), ["The goal", goal, SAYS]); assert.equal(await card.getByText(SAYS).count(), 1, "in one place only");
    assert.equal(await box.ariaSnapshot(), ["The goal", goal, SAYS].map((text) => `- paragraph: ${text}`).join("\n"), "a screen reader says it right after the goal");
    const [words, note, all] = await Promise.all([box.locator(".goal"), box.getByText(SAYS), box].map(async (it) => (await it.boundingBox())!)); assert.ok(note.y >= words.y + words.height && note.y + note.height <= all.y + all.height && note.x >= all.x && note.x + note.width <= all.x + all.width);
  };
  await reads("Lessons 1 to 5 are easy to follow on one reading. Code and numbers stay as they are.");
  assert.ok(!(await card.innerText()).includes(MINE), "nothing more about it");
  assert.deepEqual(await sideways(page), []);
  await box.evaluate((it) => it.scrollIntoView({ block: "center" }));
  await picture(page, `goal-replaced-${size}`);
  const long = `${"Every lesson is easy to follow on one reading, and code and numbers stay as they are. ".repeat(21)}${"x".repeat(190)}`; // as long as a goal can be
  await plans(long); await reads(long); assert.deepEqual(await sideways(page), []);
  await box.getByText(SAYS).evaluate((it) => it.scrollIntoView({ block: "center" }));
  await picture(page, `goal-replaced-long-${size}`);
  Lab.merge(false); await plans("Only lesson 1 is easy to follow.", { builds_on_last: true });
  await reads("Only lesson 1 is easy to follow."); assert.equal(await foot.locator("p").last().textContent(), LAST, "where the work begins stays above Start");
  Lab.merge(true); Lab.keeps.set("goal_state", "finished"); await plans("The next one.");
  assert.equal(await card.getByText("replaces").count(), 0, "the one before is met");
  Lab.keeps.set("goal", null); Lab.keeps.set("goal_state", "none"); await plans("The first one.");
  assert.equal(await card.getByText("replaces").count(), 0, "there was none");
});

for (const size of SIZES) test(`the first words to a team without a goal are a wish too (${size})`, async (t) => {
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => ({ Fresh: stand.make("fresh", { agents: [{ name: "coordinator" }] }) }) }), { page, view, made, pass } = app, { Fresh } = made;
  await row(app, "Fresh");
  const line = view.locator("[data-k=line]"), fits = async () => assert.deepEqual([await sideways(page), await line.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= document.querySelector("#box")!.getBoundingClientRect().top)], [[], true]);
  await until("it says what to do", async () => (await line.textContent()) === "The team has no goal yet. Write what you want, and you get a plan.");
  assert.equal(await app.box.getAttribute("placeholder"), "Message Fresh");
  await fits();
  await picture(page, `no-goal-yet-${size}`);
  // Twice as large: on a phone the text grows, and on a computer the window holds half as much.
  const was = page.viewportSize()!, one = (await line.boundingBox())!.height;
  if (isPhone(size)) await page.evaluate(() => document.body.style.setProperty("-webkit-text-size-adjust", "200%", "important"));
  else await page.setViewportSize({ width: was.width / 2, height: was.height / 2 });
  if (isPhone(size)) assert.ok((await line.boundingBox())!.height > one * 2, "it's larger, and has more lines");
  await until("nothing runs over", async () => (await sideways(page)).length === 0); // the window's parts move to their places first
  await fits();
  await picture(page, `no-goal-yet-large-${size}`);
  await page.evaluate(() => document.body.style.removeProperty("-webkit-text-size-adjust"));
  await page.setViewportSize(was);
  await write(app, "Make a page for our choir.");
  await view.getByText("The coordinator is reading your message.").waitFor();
  Fresh.plan({ ...PLAN, goal: "Our choir has a page." });
  await until("the card", async () => (await view.locator(".ask .forgoal .goal").innerText()) === "Our choir has a page.");
  await picture(page, `goal-first-${size}`);
  await tap(button(view, "Start"));
  await button(view, "Undo").waitFor();
  await pass();
  await until("it’s set", () => Fresh.keeps.get("goal") === "Our choir has a page.");
});

for (const size of SIZES) test(`only the chat of a team that hears you asks for what you want (${size})`, async (t) => {
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => ({ Fresh: stand.make("fresh", { agents: [{ name: "coordinator" }, { name: "engineer-1" }] }) }) }), { page, view, made } = app, asks = page.getByText("Write what you want").filter({ visible: true });
  const list = page.locator("#groups");
  await list.getByText("No goal yet").first().waitFor();
  assert.equal(await list.getByText("Write what you want").count(), 0, "the list");
  await row(app, "Fresh");
  await asks.waitFor();
  await (isPhone(size) ? page.getByRole("tab", { name: "Room" }) : button(page, "Go to the room")).click();
  await page.locator(".hallsign, .roomsign, canvas.floor").filter({ visible: true }).first().waitFor();
  assert.equal(await asks.count(), isPhone(size) ? 0 : 1, "the room has it only in the chat beside it");
  await app.who("engineer-1").click();
  await until("the box is the agent’s", async () => (await app.box.getAttribute("placeholder")) === "Message Engineer 1");
  assert.equal(await asks.count(), 0, "an agent’s own chat");
  if (isPhone(size)) { await page.locator("#back").click(); await page.getByRole("tab", { name: "Chat" }).click(); }
  else { await page.reload(); await row(app, "Fresh"); }
  await asks.waitFor();
  made.Fresh.stop();
  await page.locator("#down", { hasText: "The team is stopped." }).waitFor();
  assert.deepEqual([await asks.count(), await app.box.isVisible()], [0, false]);
  assert.equal(await view.locator("[data-k=line]").textContent(), "Nothing is lost. The team goes on where it was.");
});

for (const size of SIZES) test(`where the program takes no goal with a plan, you set the next one after one that’s met, and the first one of all (${size})`, async (t) => {
  const app = await start(t, { size, names: ["Choir Site"], extra: (stand) => { stand.forgets = "goal"; return { Fresh: stand.make("fresh", { agents: [{ name: "coordinator" }] }) }; } }), { page, view, made, stand } = app;
  await row(app, "Choir Site");
  await view.locator(".metcard").getByText("The goal is met").waitFor();
  await button(view, "Set the next goal").click();
  assert.equal(await app.box.getAttribute("placeholder"), "What do you want next?");
  await write(app, "Remind singers the day before.");
  await msg(app, "Remind singers").getByText("Goal").waitFor();
  assert.equal(made["Choir Site"].keeps.get("goal"), "Remind singers the day before.");
  await until("nothing offers another one", async () => (await button(view, "Set the next goal").count()) === 0);
  assert.equal(await view.locator(".metcard").count(), 1);
  if (isPhone(size)) await page.locator("#back").click();
  await row(app, "Fresh");
  await until("the box is for the goal", async () => (await app.box.getAttribute("placeholder")) === "What do you want done?");
  assert.equal(await view.locator("[data-k=line]").textContent(), "The team has no goal yet.", "here your words set the goal");
  await write(app, "Make a page.");
  await until("it’s the goal", () => made.Fresh.keeps.get("goal") === "Make a page.");
  await until("the box is for messages again", async () => (await app.box.getAttribute("placeholder")) === "Message Fresh");
  assert.deepEqual(stand.calls.map(({ cmd }) => cmd), ["goal", "goal"]);
});

for (const size of SIZES) test(`there the button for the next one is at the end of the chat, whatever else is open there (${size})`, async (t) => {
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => { stand.forgets = "goal"; return { Lab: stand.make("lab", { goal: "Measure it.", state: "finished", report: "All measured.", agents: [{ name: "coordinator" }] }) }; } }), { page, view, made, life } = app, next = button(view, "Set the next goal"), report = view.locator(".metcard");
  const ends = () => next.evaluate((el) => { const last = [...document.querySelectorAll("#view .msg, #view .metcard, #view .ask")].at(-1)!; return last.contains(el) ? "in it" : last.getBoundingClientRect().bottom <= el.getBoundingClientRect().top + 1 ? "below it" : "above it"; });
  await row(app, "Lab");
  await report.getByRole("button", { name: "Set the next goal" }).waitFor();
  assert.deepEqual([await next.count(), await ends()], [1, "in it"], "the report is the last thing there");
  for (let i = 1; i <= 4; i++) life.says(made.Lab, "coordinator", Array.from({ length: 20 }, (_, n) => `Point ${i}.${n + 1} of it.`).join("\n\n"));
  await app.says("Point 4.20 of it.").waitFor();
  const waits = async (when: string) => {
    await until(`it stands below all of it ${when}`, async () => (await next.count()) === 1 && (await ends()) === "below it");
    assert.equal(await report.getByRole("button").count(), 0, when);
  };
  await waits("as it comes in");
  made.Lab.ask("Which size?", "question", "coordinator", ["Small", "Large"]);
  await button(view, "Large").waitFor();
  await waits("with a question");
  await write(app, "Can you measure the roof too?");
  await until("the question has left the chat", async () => (await view.locator(".ask").count()) === 0);
  await waits("with an old question under Briefs");
  await page.reload();
  await app.box.waitFor().catch(() => {});
  if (!(await next.count())) await row(app, "Lab").catch(() => {});
  await msg(app, "measure the roof").waitFor();
  await waits("after a reload");
  await until("it’s on the screen", () => next.evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }));
  await picture(page, `team-next-goal-${size}`);
  await next.click();
  assert.equal(await app.box.getAttribute("placeholder"), "What do you want next?");
  await write(app, "Measure the roof.");
  await until("it’s the goal", () => made.Lab.keeps.get("goal") === "Measure the roof.");
  await until("nothing offers another one", async () => (await next.count()) === 0);
});

for (const size of SIZES) test(`words after a met goal arrive and are worked on, whatever card of an engineer is still there (${size})`, async (t) => {
  const briefs = [{ title: "Measure the walls", who: "engineer-1", state: "done", done: "it is there" }];
  const app = await start(t, { size, names: [], solo: false, extra: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it.", state: "finished", report: "All measured.", briefs, agents: [{ name: "coordinator" }, { name: "engineer-1" }] }) }) }), { page, view, made, life } = app, next = button(view, "Set the next goal");
  made.Lab.ask("engineer-1 is waiting for you in its own session", "session:engineer-1", "runner");
  await row(app, "Lab");
  await view.locator(".metcard").getByText("The goal is met").waitFor();
  await write(app, "yes");
  await msg(app, "yes").getByText("Waiting to be read").waitFor();
  begins(app);
  await view.locator(".dots3").waitFor();
  await view.getByText("The coordinator is reading your message.").waitFor();
  assert.deepEqual([await msg(app, "yes").getByText("Waiting to be read").count(), await view.locator(".ask").count()], [0, 0], "the card holds nothing up");
  assert.deepEqual([await next.count(), await view.locator(".metcard").count()], [0, 1]);
  await picture(page, `team-met-yes-${size}`);
  // With an open brief it does hold something up. Then the card is there, and hides nothing of this.
  made.Lab.brief({ title: "Measure the roof", who: "engineer-1", state: "working", done: "it is there" });
  await view.locator(".ask", { hasText: "Engineer 1 waits for you in T3" }).waitFor();
  assert.deepEqual([await view.locator(".dots3").count(), await next.count(), await msg(app, "yes").count()], [1, 0, 1]);
  life.says(made.Lab, "coordinator", "I’m ready for it.");
  await app.says("I’m ready for it.").waitFor();
  if (isPhone(size)) await page.locator("#back").click();
  // The list on a computer says what waits beside the name, and a phone's home has the card itself.
  await (isPhone(size) ? page.locator(".need", { hasText: "Lab" }) : app.row("Lab")).getByText("Engineer 1 waits for you in T3").waitFor();
  made.Lab.keeps.run("update tasks set state='done'");
  await app.row("Lab").getByText("Goal met").waitFor();
});

test("a tap on what was dealt with elsewhere does nothing and says so, and words for it stay", async (t) => {
  const app = await small(t), { page, view, made, pass, stand } = app;
  const first = made.Lab.plan(PLAN);
  await row(app, "Lab");
  await tap(button(view, "Start"));
  await button(view, "Undo").waitFor();
  const second = made.Lab.plan({ briefs: PLAN.briefs.slice(0, 1) });
  await button(view, "Start").waitFor();
  await pass();
  await view.getByText("This was dealt with elsewhere, so nothing was sent.").waitFor();
  assert.deepEqual([tasks(app), made.Lab.keeps.one("select answer from asks where id=?", second)!.answer], [0, null]);
  assert.equal(made.Lab.keeps.one("select answer from asks where id=?", first)!.answer, "replaced by a new plan");
  await button(view, "Ask for changes").click();
  await app.box.fill("Smaller, please.");
  made.Lab.answered(second);
  await page.locator("#line", { hasText: "This was dealt with elsewhere, so nothing was sent. Your words are still here." }).waitFor();
  assert.equal(await app.box.inputValue(), "Smaller, please.");
  await page.locator("#about").waitFor({ state: "hidden" });
  assert.equal(stand.calls.filter(({ cmd }) => cmd === "tell").length, 0);
});

test("two windows and two taps are one answer", async (t) => {
  const app = await small(t), { page, view, made, web, context, pass, stand } = app;
  made.Lab.plan(PLAN);
  await row(app, "Lab");
  const other: Page = await context.newPage();
  await other.goto(web.signInLink());
  await button(other.locator("#view"), "Start").waitFor();
  const both = [page, other].map((one) => button(one.locator("#view"), "Start"));
  for (const one of both) await rest(one);
  // The other window's tap waits on its way until this one's are made. Or the first answer could take the button away before the others.
  let tapped = false, go = () => {};
  const first = new Promise<void>((resolve) => { go = resolve; });
  await other.route("**/answer", async (route) => { tapped = true; await first; await route.continue(); });
  await both[1].click();
  await until("the other window's tap is on its way", () => tapped);
  // In one moment: on a busy computer the second tap could come so late that it rightly counts for Undo.
  await atOnce(page, () => both[0].dblclick());
  go();
  await other.locator("#view .settled").waitFor();
  await pass();
  await until("it’s approved", () => tasks(app) === 3);
  await pause(500);
  assert.equal(stand.calls.length, 1);
  // The same draft in both windows goes once, whoever sends it.
  await write(app, "Only once");
  await msg(app, "Only once").waitFor();
  await until("and the other window has it", async () => (await other.locator("#view .msg", { hasText: "Only once" }).count()) === 1);
  await until("where the box is empty too", async () => (await other.locator("#text").inputValue()) === "");
  await other.close();
});

test("a team that’s stopped gets nothing, and what was typed stays", async (t) => {
  const app = await small(t), { page, view, made, stand } = app;
  made.Lab.ask("Which size?", "question", "coordinator", ["Small"]);
  await row(app, "Lab");
  await app.box.fill("Wait for me.");
  made.Lab.stop();
  await view.getByText("You can answer once the team runs again.").waitFor();
  assert.equal(await button(view, "Small").count(), 0);
  await page.locator("#send").click();
  await page.locator("#line", { hasText: "The team isn’t running, so nothing was sent. Your words are still here." }).waitFor();
  await page.reload();
  await until("it's still in the box", async () => (await app.box.inputValue()) === "Wait for me.");
  made.Lab.up();
  await button(view, "Small").waitFor();
  await page.locator("#send").click();
  await msg(app, "Wait for me.").waitFor();
  assert.equal(stand.calls.length, 1);
});

test("a lost connection sends a message once, or leaves it in the box", async (t) => {
  const app = await small(t), { page, made, stand } = app;
  await row(app, "Lab");
  stand.cut = ["before"];
  await write(app, "Are you there?");
  await page.locator("#line", { hasText: "Not sent. Your message is still here." }).waitFor();
  assert.equal(await app.box.inputValue(), "Are you there?");
  await page.locator("#send").click();
  await msg(app, "Are you there?").waitFor();
  await until("the box is empty", async () => (await app.box.inputValue()) === "");
  // Only the answer gets lost: the team has it, so the box is empty once that shows.
  stand.cut = ["after"];
  await write(app, "And now?");
  await msg(app, "And now?").waitFor();
  await until("the box is empty", async () => (await app.box.inputValue()) === "");
  assert.deepEqual(made.Lab.hears("coordinator").length, 2);
});

for (const size of SIZES) test(`with T3 gone, answering works and the chat says what it can’t show (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made, standin, pass, life } = app;
  made.Lab.plan(PLAN);
  await row(app, "Lab");
  life.says(made.Lab, "coordinator", "Here’s how I’d do it.");
  await app.says("Here’s how I’d do it.").waitFor();
  standin.problem = new Error("cut");
  standin.drop();
  await page.locator("#line", { hasText: "Until then no new answers show here, but what you send still gets there." }).waitFor();
  await app.says("Here’s how I’d do it.").waitFor();
  await tap(button(view, "Start"));
  await button(view, "Undo").waitFor();
  await pass();
  await until("it’s approved", () => tasks(app) === 3);
  await write(app, "Thanks!");
  await msg(app, "Thanks!").getByText("Waiting to be read").waitFor();
  life.reads(made.Lab, "coordinator");
  life.says(made.Lab, "coordinator", "On it.");
  standin.problem = null;
  await app.says("On it.").waitFor();
});

test("everything else a team can ask has its way: work to approve, a failed agent, hours, a thread that rests, a limit, and a session that waits in T3", async (t) => {
  const app = await small(t), { page, view, made, pass, stand } = app, { Lab } = made;
  const work = Lab.brief({ title: "The ruler", who: "engineer-1", state: "review", reviewer: "you", done: "It measures." });
  Lab.agent({ name: "engineer-1", state: "failed" });
  Lab.keeps.set("paused", "hours");
  await row(app, "Lab");
  for (const [kind, name] of [["hours", "Let the team go on"], ["agent:engineer-1", "Start it again"], [`review:${work}`, "Approve it"], ["loop", "Let them go on"], ["limit", "OK"]]) {
    const id = Lab.ask("A line about it.", kind, "runner");
    await tap(button(view, name));
    await button(view, "Undo").waitFor();
    await pass();
    await until(`${kind} was answered`, () => Lab.keeps.one("select answer from asks where id=?", id)!.answer !== null);
    await until("the card is gone", async () => (await view.locator(".ask, .settled").count()) === 0);
  }
  assert.deepEqual([Lab.keeps.one("select state from tasks where id=?", work)!.state, Lab.keeps.get("paused")], ["done", null]);
  assert.ok(stand.calls.every(({ cmd, args }) => cmd === "answer" && args.yes === true));
  // Started again, it has a new session.
  Lab.keeps.run("update agents set state='active', session='session-engineer-1' where name='engineer-1'");
  Lab.brief({ title: "The scale", who: "engineer-1", state: "working", done: "It weighs." });
  Lab.ask("It asks for a permission.", "session:engineer-1", "runner");
  assert.match((await view.locator(".ask").getByRole("link", { name: "Open in T3" }).getAttribute("href"))!, /^t3code:\/\/threads\/[^/]+\/session-engineer-1$/);
  Lab.keeps.run("update asks set answer='gone' where kind like 'session:%'");
  // An agent that can't go on, and nothing asks about it: its own page has the button.
  Lab.agent({ name: "engineer-1", state: "failed" });
  await page.getByRole("tab", { name: "Agents" }).click();
  await page.locator("#side").getByText("Engineer 1").click();
  await view.getByText("Engineer 1 can’t go on").waitFor();
  await tap(button(view, "Start it again"));
  await button(view, "Undo").waitFor();
  await pass();
  await until("it was started again", () => stand.calls.at(-1)?.cmd === "retry");
});

test("what an agent writes in T3 is only text", async (t) => {
  const BAD = `<img src=x onerror="document.title='broken'"><script>document.title='broken'</script>`;
  const app = await small(t), { page, view, made, life } = app;
  made.Lab.ask(`Which ${BAD}?`, "question", "coordinator", [`Yes ${BAD}`, "No"]);
  await row(app, "Lab");
  life.says(made.Lab, "coordinator", `Look ${BAD} [x](javascript:alert(1)) ![p](https://example.com/p.png)`);
  await view.locator(".msg.them", { hasText: "Look" }).waitFor();
  await button(view, `Yes ${BAD}`).waitFor();
  await tap(button(view, `Yes ${BAD}`));
  await view.locator(".settled").waitFor();
  assert.equal(await page.locator("#app img, #app script, #app a[href^=javascript]").count(), 0);
  assert.notEqual(await page.title(), "broken");
});

test("a new answer never moves what’s being read, and nothing in a project changed", async (t) => {
  const app = await small(t), { view, made, life } = app, long = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of it.`).join("\n\n");
  await row(app, "Lab");
  life.says(made.Lab, "coordinator", long);
  await app.says("Line 60 of it.").waitFor();
  await view.evaluate((el) => { el.scrollTop = 700; });
  const top = () => view.getByText("Line 25 of it.").evaluate((el) => Math.round(el.getBoundingClientRect().top)), was = await top();
  life.says(made.Lab, "coordinator", "Something new.");
  made.Lab.ask("Which size?");
  await app.says("Something new.").waitFor({ state: "attached" });
  await view.locator(".ask").waitFor({ state: "attached" });
  assert.ok(Math.abs((await top()) - was) <= 1);
});

test("a project with just a coordinator writes to T3 as before, next to a team", async (t) => {
  const { page, box, says, sent, stand } = await open(t, { juniper: new Thread().ask("Hi.").says("Hello.").end() }, { teams: (stand) => ({ Lab: stand.make("lab", { goal: "Measure it." }) }) });
  await page.locator("#groups .project", { hasText: "juniper" }).click();
  await says("Hello.").waitFor();
  await box.fill("For you only");
  await page.locator("#send").click();
  await until("T3 has it", () => sent().length === 1);
  assert.deepEqual([sent()[0].text, stand.calls.length], ["For you only", 0]);
});

const GONE = "This was dealt with elsewhere, so nothing was sent. Your words are still here.";
const you = { name: "you", role: "person" } as const;

test("a first goal that’s being typed stays when another is set elsewhere", async (t) => {
  const app = await start(t, { names: [], solo: false, extra: (stand) => { stand.forgets = "goal"; return { Fresh: stand.make("fresh", { agents: [{ name: "coordinator" }] }) }; } }), { page, made } = app;
  await row(app, "Fresh");
  await until("the box is for the goal", async () => (await app.box.getAttribute("placeholder")) === "What do you want done?");
  await app.box.fill("A long first goal.");
  await command(made.Fresh.team, you, "goal", { text: "From the terminal." });
  await until("the box is for messages", async () => (await app.box.getAttribute("placeholder")) === "Message Fresh");
  assert.equal(await app.box.inputValue(), "A long first goal.");
  await page.locator("#line", { hasText: GONE }).waitFor();
});

test("words for a card that’s dealt with go back to the box, also from another page, and join what’s there", async (t) => {
  const app = await small(t, { extra: (stand) => ({ Other: stand.make("other", { goal: "h", agents: [{ name: "coordinator" }] }) }) }), { page, made, stand } = app;
  const [one, two] = [made.Lab.ask("Which colour?"), made.Lab.ask("Which size?")];
  await row(app, "Lab");
  await app.box.fill("A message.");
  for (const [card, words] of [["Which colour?", "Green."], ["Which size?", "Small."]]) {
    await button(page.locator("#lists .ask, #view .ask", { hasText: card }), "Answer in your own words").click();
    await app.box.fill(words);
    await page.keyboard.press("Escape");
  }
  await row(app, "Other");
  await until("the other one is open", async () => (await app.box.getAttribute("placeholder")) === "Message Other");
  made.Lab.answered(one);
  await until("the first words are back", () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("#")).length === 1));
  await row(app, "Lab");
  await until("they’re in the box", async () => (await app.box.inputValue()) === "A message.\n\nGreen.");
  await page.locator("#line", { hasText: GONE }).waitFor();
  made.Lab.answered(two); // while the box is open, and nothing is written for this card
  await until("these too", async () => (await app.box.inputValue()) === "A message.\n\nGreen.\n\nSmall.");
  assert.deepEqual(stand.calls, []);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("#"))), []);
});

test("that words are back is said in each window and after a reload, until the user writes on", async (t) => {
  const app = await small(t), { page, view, made, web, context } = app, ask = made.Lab.ask("Which colour?"), line = (one: Page) => one.locator("#line", { hasText: GONE });
  await row(app, "Lab");
  const other: Page = await context.newPage();
  await other.goto(web.signInLink());
  await button(other.locator("#view"), "Answer in your own words").waitFor();
  await button(view, "Answer in your own words").click();
  await app.box.fill("Green.");
  await page.keyboard.press("Escape");
  made.Lab.answered(ask);
  for (const one of [page, other]) {
    await line(one).waitFor();
    assert.equal(await one.locator("#text").inputValue(), "Green.");
  }
  await page.reload();
  await line(page).waitFor();
  await app.box.fill("Green!");
  for (const one of [page, other]) await line(one).waitFor({ state: "detached" });
  await until("the other window has what's typed", async () => (await other.locator("#text").inputValue()) === "Green!");
});

test("words for a card stay with it while a tap on it can be undone", async (t) => {
  const app = await small(t), { page, view, made } = app;
  made.Lab.ask("Which size?", "question", "coordinator", ["Small"]);
  await row(app, "Lab");
  await button(view, "Answer in your own words").click();
  await app.box.fill("Something between.");
  await page.keyboard.press("Escape");
  await tap(button(view, "Small"));
  await tap(button(view, "Undo"));
  await button(view, "Answer in your own words").click();
  assert.equal(await app.box.inputValue(), "Something between.");
  assert.equal(await page.locator("#line", { hasText: GONE }).count(), 0);
});

for (const size of SIZES) test(`an approval that the team can’t do never looks done, and its card comes back and says why (${size})`, async (t) => {
  const app = await small(t, { size }), { page, view, made, pass, stand } = app, { tx } = made.Lab.keeps, note = "The team couldn’t do it, so nothing changed. It said: the disk is full";
  t.mock.method(console, "error", () => {});
  made.Lab.plan(PLAN);
  await row(app, "Lab");
  await tap(button(view, "Start"));
  await view.locator(".settled", { hasText: "You approved the plan" }).waitFor();
  stand.silent = true;
  await pass();
  await view.locator(".settled", { hasText: "The team doesn’t answer. The app keeps trying, and your answer counts once." }).waitFor();
  assert.equal(await view.locator(".settled svg").count(), 0, "no tick");
  assert.equal(await view.getByText("You approved the plan").count(), 0);
  await picture(page, `team-stuck-${size}`);
  made.Lab.keeps.tx = () => { throw new Error("the disk is full"); };
  stand.silent = false;
  await view.locator(".ask", { hasText: note }).waitFor();
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-not-done-${size}`);
  assert.equal(await view.locator(".settled").count(), 0, "it’s said once");
  assert.equal(tasks(app), 0);
  made.Lab.keeps.tx = tx;
  await tap(button(view, "Start"));
  await button(view, "Undo").waitFor();
  await pass();
  await until("the work begins", () => tasks(app) === 3);
});

for (const size of SIZES) test(`a team whose program is from an earlier version says that it has to be started again (${size})`, async (t) => {
  const app = await small(t, { size, extra: (stand) => ({ Met: stand.make("met", { goal: "Done.", state: "finished", report: "All done.", agents: [{ name: "coordinator" }] }) }) }), { page, view, made, stand } = app;
  made.Lab.ask("Which size?", "question", "coordinator", ["Small"]);
  await row(app, "Lab");
  await button(view, "Small").waitFor();
  await app.box.fill("Wait for me.");
  stand.old = true;
  await view.getByText("You can answer once the team was started again.").waitFor();
  await view.locator(".end", { hasText: "Start it again, and it can. Nothing is lost." }).waitFor();
  assert.equal(await button(view, "Small").count(), 0);
  await page.locator("#send").click();
  await page.locator("#line", { hasText: "The team has to be started again first, so nothing was sent. Your words are still here." }).waitFor();
  assert.equal(await app.box.inputValue(), "Wait for me.");
  assert.deepEqual(await sideways(page), []);
  await picture(page, `team-earlier-${size}`);
  if (isPhone(size)) await page.locator("#back").click();
  await app.row("Met").click();
  await view.getByText("All done.").waitFor();
  const bar = page.locator("#down");
  await bar.getByText("The team can’t hear you yet.").waitFor();
  assert.equal(await button(view, "Set the next goal").count(), 0);
  assert.equal(await app.box.isVisible(), false);
  assert.deepEqual(stand.calls, []);
  // One tap stops the old program and starts this version's.
  assert.deepEqual(await sideways(page), []);
  await button(bar, "Start again").click();
  await bar.waitFor({ state: "hidden" });
  await app.box.waitFor();
  assert.equal(await button(view, "Set the next goal").count(), 0, "from now on your words are enough");
  assert.deepEqual([stand.acts.map(({ do: what }) => what), stand.calls], [["stop", "start"], []]);
});
});
