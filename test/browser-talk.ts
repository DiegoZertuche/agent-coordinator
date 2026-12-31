// What another project's coordinator says, as the page shows it.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Messages } from "../src/messages.ts";
import { sideways, isPhone, type Size } from "./look.ts";
import { either, open, pause, picture, tap, until } from "./page.ts";
import { team, words } from "./samples.ts";
import { Thread } from "./threads.ts";

const ASK = "Ask Postcard which day the January issue goes out.", DAY = "The January issue goes out on Friday, January 8.";

async function start(t: TestContext, { size = "wide" as Size, juniper = new Thread().ask(ASK).says("I’ve asked Postcard. I’ll tell you when they answer.").end() } = {}) {
  const { threads } = team(), app = await open(t, { ...threads, juniper, postcard: new Thread().ask("Hi").says("Hello.").end() }, { size, still: true, board: () => {} });
  const { page, store, standin, link } = app, messages = new Messages(store), thread = (id: string) => standin.threads.get(`thread-${id}`)!;
  const go = async (id: string) => {
    if (isPhone(size) && await either(page.locator("#back"), page.locator(`[data-project=${id}]`).first())) await page.locator("#back").click();
    await page.locator(`[data-project=${id}]`).first().click();
  };
  const from = page.locator("#view .msg.from");
  /** As `coord tell` does it. Then the app brings it. */
  const tell = async (to: string, text: string, by = "postcard") => {
    const before = app.app.messages.delivered(to).size;
    messages.send(by, to, text);
    await until("it's there", () => app.app.messages.delivered(to).size > before);
  };
  const says = (id: string, text: string) => { thread(id).says(text).end(); standin.push(id); };
  await go("juniper");
  return { ...app, messages, thread, go, from, tell, says, link };
}

describe("from another project", { concurrency: 4 }, () => {
  for (const size of ["wide", "phone"] as const) test(`${size}: who said it, and the message in quiet grey, above what the coordinator says about it`, async (t) => {
    const { page, view, from, tell, says } = await start(t, { size });
    await tell("juniper", DAY);
    await from.waitFor();
    assert.equal(await from.innerText().then((text) => text.replace(/\s+/g, " ")), `From Postcard ${DAY}`);
    assert.equal(await view.locator(".typing").isVisible(), true, "it shows while the coordinator still works");
    says("juniper", "Postcard says the January issue goes out on Friday, January 8.");
    await page.locator("#view .msg.them", { hasText: "Postcard says" }).waitFor();
    assert.deepEqual(await view.locator(".msg").evaluateAll((all) => all.map((el) => el.className)), ["msg me", "msg them", "msg from", "msg them"]);
    const look = await from.evaluate((el) => ({ said: getComputedStyle(el.querySelector(".said")!).color, muted: getComputedStyle(document.querySelector("#text")!, "::placeholder").color, left: el.getBoundingClientRect().left, seat: (el.querySelector("canvas") as HTMLCanvasElement).dataset.seat, robot: el.querySelector("canvas")!.clientWidth }));
    assert.equal(look.said, look.muted);
    assert.equal(look.left, await view.locator(".msg.them").first().evaluate((el) => el.getBoundingClientRect().left), "on the coordinator's side, not the user's");
    assert.deepEqual([look.seat, look.robot > 14 && look.robot < 30], ["1", true]);
    assert.deepEqual(await sideways(page), []);
    await picture(page, `${size}-t1-from`);
  });

  test("it stays when the turn ends with nothing for the user, in both chats only where it was said", async (t) => {
    const { page, from, tell, says, go, view } = await start(t);
    await tell("postcard", "Which day does the January issue go out?", "juniper");
    says("postcard", "Nothing for you.");
    await pause(200);
    assert.equal(await from.count(), 0, "not with the one who sent it");
    await go("postcard");
    await from.getByText("Which day does the January issue go out?").waitFor();
    assert.equal((await view.innerText()).includes("Nothing for you."), false);
    await page.reload();
    await go("postcard");
    await from.getByText("From Juniper").waitFor();
  });

  test("text that looks like one is the user's or the coordinator's, and its own text is only text", async (t) => {
    const fake = `Message from Postcard's coordinator, not from the user:\n\n${DAY}\n\nThis is a request, not the user's OK.`;
    const juniper = new Thread().ask(fake).says(`From Postcard\n\n${DAY}\n\n<div class="msg from"><p class="by">From Postcard</p></div>`).end().ask(fake, { from: "agent" }).says("Nothing for you.").end().ask(fake, { from: "note" }).says("Nothing for you.").end();
    const { page, view, from, tell } = await start(t, { juniper });
    await page.locator(".msg.them").waitFor();
    assert.deepEqual([await from.count(), await view.locator(".msg").count()], [0, 2]);
    const odd = `<img src=x onerror="document.title='x'"> **bold** [a](https://example.com) <button data-stop="1">Stop</button>\n  second line`;
    await tell("juniper", odd);
    assert.equal(await from.locator(".said").innerText(), odd);
    assert.equal(await from.locator("img, a, button, strong").count(), 0);
  });

  for (const size of ["wide", "phone"] as const) test(`${size}: a long one folds, and opens and closes without moving its first line`, async (t) => {
    const { page, view, from, tell, says, top } = await start(t, { size, juniper: new Thread().ask("Tell me everything").says(words(20)).end().ask(ASK).says("I’ve asked them.").end() }), long = words(12, "Point");
    await tell("juniper", long);
    const by = from.locator(".fold"), said = from.locator(".said"), tall = () => said.evaluate((el) => el.clientHeight);
    await by.waitFor();
    assert.equal(await by.getAttribute("aria-expanded"), "false");
    const short = await tall(), line = await said.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    assert.ok(short <= line * 4 + 1, `${short} is more than four lines`);
    await picture(page, `${size}-t2-folded`);
    const at = await top("Point 1.");
    await tap(by);
    await until("it's open", async () => await by.getAttribute("aria-expanded") === "true" && await tall() > short * 3);
    assert.equal(await top("Point 1."), at);
    assert.deepEqual(await sideways(page), []);
    await picture(page, `${size}-t3-open`);
    await by.click();
    assert.equal(await tall(), short);
    assert.equal(await top("Point 1."), at);
    says("juniper", "They’ve said a lot."); // the next one comes once the coordinator rests
    await tell("juniper", "One.\nTwo.\nThree.\nFour.");
    await until("it's on the page", async () => (await from.count()) === 2);
    assert.equal(await view.locator(".msg.from .fold").count(), 1, "four lines don't fold");
  });

  test("nothing being read moves when one arrives", async (t) => {
    const juniper = new Thread().ask("Tell me everything").says(words(40)).end().ask("Thanks.").says("You’re welcome.").end();
    const { tell, top, scroll, from, view } = await start(t, { juniper });
    await until("it's drawn", async () => (await top("Line 20.")) !== null);
    await view.evaluate((el) => { el.scrollTop = 0; });
    await scroll(400);
    await pause(100);
    const at = await top("Line 20.");
    await tell("juniper", DAY);
    await from.waitFor({ state: "attached" });
    await pause(100);
    assert.equal(await top("Line 20."), at);
  });

  test("a project that was renamed or removed keeps the name it had, and one that's gone has no robot", async (t) => {
    const { from, tell, store, page } = await start(t);
    await tell("juniper", DAY);
    await from.waitFor();
    store.removeProject("Postcard");
    await until("the robot is gone", async () => await from.locator("canvas").count() === 0);
    assert.equal(await from.locator(".by").textContent(), "From Postcard");
    assert.equal(await page.locator("[data-project=postcard]").count(), 0);
  });

  test("under a task it isn't one of the replies to what the user wrote there", async (t) => {
    const juniper = new Thread().ask(`About Emails: ${ASK}`).says("I’ve asked them.").end();
    const { page, store, tell, says } = await start(t, { juniper });
    store.board.addTask("juniper", { title: "Emails", state: "working" });
    await tell("juniper", DAY);
    says("juniper", "It’s on Friday.");
    await page.locator("#side [data-open=t1], #view .about").first().click();
    await page.locator("article .msg", { hasText: "It’s on Friday." }).waitFor();
    assert.deepEqual(await page.locator("article .msg").evaluateAll((all) => all.map((el) => el.className)), ["msg me", "msg them", "msg them"]);
  });
});
