// The Instructions screen in the installed Chrome. The server is real, T3 is the stand-in.
// Run: npm run test:browser. With PICTURES=<folder> it also saves what the screens look like.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Page as Text } from "../src/render.ts";
import type { Store } from "../src/store.ts";
import { lineFor, suggest, type Given } from "../src/suggest.ts";
import { SIZES, isPhone, sideways, type Size } from "./look.ts";
import { LIMIT, atOnce, button, open, pause, picture, tap, until } from "./page.ts";
import { homes, team } from "./samples.ts";

const TABLE = "| Part | Who |\n|:--|--:|\n| a \\| b | me |\n";

async function start(t: TestContext, { size = "wide", ways, asking = false, fill, ...more }: { size?: Size; ways?: string; asking?: boolean; fill?: (store: Store) => void; hold?: number; noteWait?: number; noteAgain?: number; still?: boolean } = {}) {
  const { threads, board } = team({ asking });
  const app = await open(t, threads, { board, size, ...more, fill: (store, user) => {
    homes(store, user);
    if (ways !== undefined) store.pages.addVersion({ page: "ways", projectId: null, name: null, body: ways, by: "user", suggestedBy: null, label: "Changed it" });
    fill?.(store);
  } });
  const { page, store } = app, now = (text: Text = "ways", project: string | null = null) => store.pages.current(text, project)!;
  const rules = async (page = app.page) => {
    await page.locator("#listdots").click();
    await page.getByRole("menuitem", { name: "Instructions" }).click();
    await page.locator(".rules").waitFor();
  };
  const doc = async (key: string, page = app.page) => { await page.locator(`[data-doc="${key}"]`).click(); await page.locator(".doc .text, .doc .ask").first().waitFor(); };
  const edit = async (key = "ways", page = app.page) => { await rules(page); await doc(key, page); await button(page, "Edit").click(); await page.locator("#editor").waitFor(); };
  const editor = page.locator("#editor");
  /** Puts the caret at the end of the line that starts with this. */
  const caret = async (text: string, { at = "end", page = app.page }: { at?: "start" | "end"; page?: Page } = {}) => {
    await page.evaluate(({ text, at }) => {
      const el = [...document.querySelectorAll("#editor :is(h1, h2, h3, p, li, pre)")].find((el) => el.textContent!.startsWith(text))!;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(at === "start");
      (document.querySelector("#editor") as HTMLElement).focus();
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    }, { text, at });
  };
  const save = async (page = app.page) => { await button(page, /^Save for/).click(); };
  const saved = async (page = app.page) => { await save(page); await page.locator("#editor").waitFor({ state: "detached" }); };
  const keys = page.keyboard, note = page.locator("#note");
  /** Undo of what was just saved or chosen. The app takes that back for a minute, which a slow computer may have needed already, so here it's new again. */
  const undo = async () => { store.pages.run("UPDATE versions SET at = ? WHERE id = (SELECT max(id) FROM versions)", Date.now()); await button(note, "Undo").click(); };
  /** The lines of the editor, each with what it is. */
  const lines = () => page.evaluate(() => [...document.querySelectorAll("#editor :is(h1, h2, h3, p, li, pre)")].map((el) => `${el.nodeName.toLowerCase()} ${el.textContent}`));
  return { ...app, now, rules, doc, edit, editor, caret, save, saved, keys, lines, note, undo, article: page.locator("#view article") };
}
const heading = (page: Page) => page.locator("#view h1");
const NOTE = "Something after it.\n";

describe("reading", { concurrency: 4 }, () => {
  test("the pages, one page with parts that fold, and what comes with the app", async (t) => {
    const { page, rules, doc, article } = await start(t);
    await rules();
    assert.equal(await page.locator("#where").textContent(), "Instructions");
    assert.deepEqual(await page.locator(".rules h2").allTextContents(), ["For all projects", "Only for one project"]);
    assert.deepEqual(await page.locator(".rules .link .t").allTextContents(), ["Ways of working", "Checklists", "Juniper", "Postcard", "Lantern"]);
    assert.equal(await page.locator(".rules h2 canvas").getAttribute("data-seats"), "0,1,3", "only those that get the text");
    assert.equal(await page.locator("#box").isVisible(), false);
    assert.equal(await page.locator("#groups [aria-current]").count(), 0);
    await picture(page, "wide-instructions");

    await doc("ways");
    assert.equal(await heading(page).textContent(), "Ways of working");
    assert.equal(await page.evaluate(() => document.activeElement!.nodeName), "H1");
    assert.equal(await article.locator(".scope").textContent(), "For all projects");
    assert.deepEqual(await article.locator(".text h2").allTextContents(), ["Talking to me", "When to interrupt me", "Always ask me before", "Default model", "Setting up a project", "Doing the work"]);
    assert.equal(await article.getByText("A small project only needs").count(), 0);
    assert.equal(...(await page.evaluate(() => [".earlier", ".hint, .st, #title"].map((of) => getComputedStyle(document.querySelector(of)!).color)) as [string, string]), "Earlier versions is as quiet as in the mockup");
    await button(article, "More").click();
    await article.getByText("A small project only needs").waitFor();
    assert.deepEqual(await article.locator("ol > li").evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.n)), ["1.", "2.", "3.", "4.", "5.", "6.", "7."]);
    await button(article, "Less").click();
    await picture(page, "wide-ways");

    await button(page, "Instructions").click();
    await page.locator(".rules").waitFor();
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.doc), "ways", "the focus goes back to its row");
    await doc("fixed");
    assert.equal(await article.locator(".hint").textContent(), "Every coordinator gets this. Here it is as Juniper gets it.");
    const parts = await article.locator(".text h2").allTextContents();
    assert.equal(parts.at(-1), "Start now");
    await button(article, "Start now").click();
    assert.equal(await button(article, "Start now").getAttribute("aria-expanded"), "true");
    assert.equal(await button(page, "Edit").count(), 0);
    await picture(page, "wide-fixed");
    await page.keyboard.press("Escape");
    await page.locator(".rules").waitFor();
    await button(page, "Back to chat").click();
    await page.locator("#box").waitFor();
  });

  test("earlier versions, one of them, Restore and Undo", async (t) => {
    const { page, rules, doc, article, now, note, undo } = await start(t, { fill: (store) => {
      const { body } = store.pages.current("ways")!, add = (body: string, more: object) => store.pages.addVersion({ page: "ways", projectId: null, name: null, body, by: "user", suggestedBy: null, label: "Changed “Talking to me”", ...more });
      add(body.replace("Keep it short, in plain words.", "Keep it short."), {});
      add(body.replace("Keep it short, in plain words.", "Keep it short.").replace("in one line.", "in one line.\n- One more."), { by: "suggestion", suggestedBy: "postcard", label: "Added a line to “Doing the work”" });
    } });
    const before = now();
    await rules();
    await doc("ways");
    await button(page, "Earlier versions").click();
    assert.equal(await heading(page).textContent(), "Earlier versions");
    assert.deepEqual(await article.locator(".link .t").allTextContents(), ["Added a line to “Doing the work”Today, suggested by Postcard. In use now", "Changed “Talking to me”Today, by you", "The text it started withToday"]);
    await picture(page, "wide-versions");
    await article.locator(".link").nth(1).click();
    assert.equal(await heading(page).textContent(), "Today");
    assert.deepEqual(await article.locator(".diff :is(del, ins)").allTextContents(), [", in plain words"]);
    assert.deepEqual(await article.locator(".lab").allTextContents(), ["Before", "After"]);
    assert.equal(await article.locator(".back-to .hint").textContent(), "The change made after it goes back.");
    await picture(page, "wide-version");
    await button(article, "Restore this version").click();
    await note.getByText("Restored.").waitFor();
    assert.equal(await heading(page).textContent(), "Ways of working");
    assert.ok(!now().body.includes("One more.") && now().body.includes("Keep it short."));
    await undo();
    await article.getByText("One more.").waitFor();
    assert.equal(now().id, before.id);
  });
});

describe("writing", { concurrency: 4 }, () => {
  test("Edit and Save without a change makes no version, and one word changes one line of the file", async (t) => {
    const { page, edit, now, saved, caret, keys, note, undo, editor } = await start(t), before = now();
    await edit();
    await picture(page, "wide-editing");
    await saved();
    assert.equal(now().id, before.id);
    await button(page, "Edit").click();
    await editor.waitFor();
    await caret("Keep it short, in plain words.");
    await keys.press("Backspace");
    await keys.type(" and no jargon.");
    await saved();
    await note.getByText("Saved for all projects.").waitFor();
    assert.equal(now().body, before.body.replace("in plain words.", "in plain words and no jargon."));
    await picture(page, "wide-saved");
    await undo();
    await until("it's back", () => now().id === before.id);
    await page.locator(".text li", { hasText: /^Keep it short, in plain words\.$/ }).waitFor();
  });

  test("what the editor doesn't touch stays byte for byte", async (t) => {
    const odd = `Intro with \\*stars\\* and &amp; and <https://example.com>  \nafter a hard break\nand a soft one.\n\n\n* star list\n* __bold__ \`\`a \` b\`\`\n  - deeper\n  - and [a link](docs/x.md "T")\n\n${TABLE}\nUnder it\n========\n\n1) one\n1) two\n\n<!-- a note -->\n\n\`\`\`js\nlet a = "<b>";\n\`\`\`\n\nLast line.\n`;
    const { edit, now, saved, caret, keys, editor } = await start(t, { ways: odd });
    await edit();
    assert.equal(await editor.locator("b, script").count(), 0);
    await caret("Last line.");
    await keys.type(" Really.");
    await saved();
    assert.equal(now().body, odd.replace("Last line.", "Last line. Really."));
  });

  test("typing changes only the words: marks, code and links around them stay", async (t) => {
    const { page, edit, now, saved, caret, keys } = await start(t, { ways: "Use **very** `high` effort, see [the page](docs/x.md).\n\n- a\n- b\n" });
    await edit();
    await caret("Use");
    await keys.type(" It \\* stays.");
    await saved();
    assert.equal(now().body, "Use **very** `high` effort, see [the page](docs/x.md). It \\* stays.\n\n- a\n- b\n");
    await button(page, "Edit").click();
    await caret("a");
    await keys.press("Enter");
    await keys.type("new & <i>plain</i>");
    await saved();
    assert.equal(now().body, "Use **very** `high` effort, see [the page](docs/x.md). It \\* stays.\n\n- a\n- new & <i>plain</i>\n- b\n");
    assert.equal(await page.locator(".text i").count(), 0);
  });

  test("Enter, Backspace, headings and lists, and a dash that starts a list", async (t) => {
    const { page, edit, now, saved, caret, keys, lines } = await start(t, { ways: "## One\nFirst.\n\nSecond.\n\n1. a\n2. b\n" });
    await edit();
    await caret("First.");
    await keys.press("Enter");
    await keys.type("- x");
    assert.deepEqual(await lines(), ["h2 One", "p First.", "li x", "p Second.", "li a", "li b"]);
    await keys.press("Enter");
    await keys.press("Enter"); // an empty item ends the list
    await keys.type("Title");
    await button(page, "Heading").click();
    assert.equal(await button(page, "Heading").getAttribute("aria-pressed"), "true");
    await keys.press("Enter");
    await keys.type("Under");
    assert.deepEqual(await lines(), ["h2 One", "p First.", "li x", "h2 Title", "p Under", "p Second.", "li a", "li b"]);
    await caret("a", { at: "start" });
    await keys.press("Backspace"); // out of the list
    await keys.press("Backspace"); // and onto the line before it
    assert.deepEqual((await lines()).slice(-2), ["p Second.a", "li b"]);
    await caret("b");
    await keys.press("Enter");
    await keys.type("c");
    await saved();
    assert.equal(now().body, "## One\nFirst.\n\n- x\n\n## Title\nUnder\n\nSecond.a\n\n2. b\n3. c\n".replace("2. b\n3. c", "1. b\n2. c"));
  });

  test("a selection over several lines can be replaced, cut and made a list", async (t) => {
    const { page, edit, now, saved, caret, keys, lines, editor } = await start(t, { ways: "One.\n\nTwo **bold**.\n\nThree.\n\nFour.\n" });
    await edit();
    await caret("One.", { at: "start" });
    await keys.press("Shift+ArrowDown");
    await keys.press("Shift+ArrowDown");
    await button(page, "List").click();
    assert.deepEqual(await lines(), ["li One.", "li Two bold.", "li Three.", "p Four."]);
    await button(page, "List").click();
    assert.deepEqual(await lines(), ["p One.", "p Two bold.", "p Three.", "p Four."]);
    await editor.focus();
    await keys.press("ControlOrMeta+a");
    await keys.type("New");
    assert.deepEqual(await lines(), ["p New"]);
    await saved();
    assert.equal(now().body, "New\n");
  });

  test("On a Mac: ⌘Z and ⇧⌘Z go through typing, headings, lists and paste", async (t) => {
    const { page, edit, caret, keys, lines, editor, saved, now } = await start(t, { ways: "One.\n\nTwo.\n" }), seen: string[][] = [];
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const step = async (work: () => Promise<unknown>) => { await work(); seen.push(await lines()); };
    await edit();
    await caret("One.");
    await step(async () => {});
    await step(() => atOnce(page, () => keys.type(" More"))); // words typed within a second are one step
    await step(() => button(page, "Heading").click());
    await step(() => caret("Two.").then(() => button(page, "List").click()));
    await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob(["pasted\nlines"], { type: "text/plain" }), "text/html": new Blob(["<b onclick=x>pasted</b><img src=x>"], { type: "text/html" }) })]));
    await step(() => keys.press("ControlOrMeta+v"));
    await step(() => keys.press("Enter"));
    assert.deepEqual(seen.at(-1), ["h2 One. More", "li Two.pasted", "li lines", "li "]);
    assert.equal(await editor.locator("b, img").count(), 0);
    for (const was of seen.slice(0, -1).reverse()) {
      await keys.press("ControlOrMeta+z");
      assert.deepEqual(await lines(), was);
    }
    await keys.press("ControlOrMeta+z");
    assert.deepEqual(await lines(), seen[0]);
    for (const next of seen.slice(1)) {
      await keys.press("ControlOrMeta+Shift+z");
      assert.deepEqual(await lines(), next);
    }
    await keys.press("ControlOrMeta+z");
    await keys.type("!");
    await saved();
    assert.equal(now().body, "## One. More\n- Two.pasted\n- lines!\n");
  });

  test("a table or code is edited as its Markdown", async (t) => {
    const { edit, now, saved, caret, keys, editor } = await start(t, { ways: `Before.\n\n${TABLE}\n\`\`\`\ncode\n\`\`\`\n\nAfter.\n` });
    await edit();
    assert.equal(await editor.locator("pre").first().textContent(), TABLE.trimEnd());
    await caret("| Part");
    await keys.press("Enter");
    await keys.type("| c | you |");
    await saved();
    assert.equal(now().body, `Before.\n\n${TABLE}| c | you |\n\n\`\`\`\ncode\n\`\`\`\n\nAfter.\n`);
  });

  test("a project's page: its name can change too, and a name that's taken says so", async (t) => {
    const { page, edit, now, save, saved, note, article } = await start(t);
    await edit("project/juniper");
    assert.equal(await button(page, /^Save for/).textContent(), "Save for Juniper");
    await picture(page, "wide-editing-project");
    const name = page.getByLabel("Name");
    await name.fill("Postcard");
    await save();
    await note.getByText("There is already a project called Postcard.").waitFor();
    assert.equal(await name.inputValue(), "Postcard", "what was typed stays");
    await name.fill("Juniper garden");
    await saved();
    await note.getByText("Saved for Juniper garden.").waitFor();
    assert.equal(now("project", "juniper").name, "Juniper garden");
    assert.equal(await article.locator("h1").textContent(), "Juniper garden");
    await page.locator("[data-project=juniper] .name", { hasText: "Juniper garden" }).waitFor();
  });
});

describe("text that isn't saved", { concurrency: 4 }, () => {
  test("it survives leaving and a reload, and the row says so", async (t) => {
    const { page, edit, rules, caret, keys, editor, doc, now, saved } = await start(t), before = now();
    await edit();
    await caret("Keep it short, in plain words.");
    await keys.type(" Always.");
    await page.locator("[data-project=postcard]").click();
    await page.locator("#box").waitFor();
    await rules();
    assert.equal(await page.locator("[data-doc=ways] small").textContent(), "Not saved yet");
    await page.reload();
    await page.locator(".project").first().waitFor();
    await rules();
    assert.equal(await page.locator("[data-doc=ways] small").textContent(), "Not saved yet");
    await picture(page, "wide-not-saved");
    await doc("ways");
    await editor.getByText("Keep it short, in plain words. Always.").waitFor();
    await saved();
    assert.equal(now().body, before.body.replace("in plain words.", "in plain words. Always."));
    await button(page, "Instructions").click();
    assert.equal(await page.locator("[data-doc=ways] small").count(), 0);
  });

  test("Cancel, then Get it back", async (t) => {
    const { page, edit, caret, keys, editor, note, now } = await start(t), before = now();
    await edit();
    await caret("Keep it short");
    await keys.type(" Always.");
    await button(page, "Cancel").click();
    await note.getByText("Not saved.").waitFor();
    assert.equal(await editor.count(), 0);
    assert.equal(await page.getByText("Always.").count(), 0);
    await button(note, "Get it back").click();
    await editor.getByText("in plain words. Always.").waitFor();
    await button(page, "Cancel").click();
    assert.equal(now().id, before.id);
  });

  test("a newer version is never overwritten: the choice shows both, and either can be taken back", async (t) => {
    const { page, edit, caret, keys, save, article, note, undo, editor, now, app } = await start(t), before = now();
    await edit();
    await caret("Keep it short, in plain words.");
    await keys.type(" Mine.");
    app.instructions.save("ways", null, { base: before.id, body: before.body.replace("in plain words.", "in plain words. Theirs.") });
    const theirs = now();
    await save();
    const card = article.locator(".ask");
    await card.waitFor();
    assert.equal(await card.locator(".q").textContent(), "Which one do you want to keep?");
    assert.equal(await card.locator(".why").textContent(), "This page changed while you were writing.");
    assert.deepEqual(await card.locator(".lab").allTextContents(), ["Newer", "Yours"]);
    assert.deepEqual(await card.locator(":is(del, ins)").allTextContents(), ["Theirs", "Mine"]);
    await picture(page, "wide-newer-yours");
    assert.equal(now().id, theirs.id);

    await tap(button(card, "Newer"));
    await note.getByText("Not saved.").waitFor();
    await article.getByText("Theirs.").waitFor();
    await button(note, "Get it back").click();
    await editor.getByText("Mine.").waitFor();
    await save();
    await tap(button(card, "Yours"));
    await note.getByText("Saved for all projects.").waitFor();
    assert.ok(now().body.includes("in plain words. Mine."));
    await undo();
    await until("the newer one is back", () => now().id === theirs.id);
  });

  test("a suggestion accepted in between goes into both", async (t) => {
    const { page, edit, caret, keys, editor, store, now, saved, app } = await start(t, { hold: 50 });
    await edit();
    await caret("Keep it short, in plain words.");
    await keys.type(" Mine.");
    const { id } = suggest(store, "juniper", "ways", { new: "Say what it costs.", under: "Talking to me", question: "Add it?", why: "You asked twice." });
    app.instructions.tap("juniper", `s${id}-v${now().id}`, 0);
    await editor.getByText("Say what it costs.").waitFor();
    assert.equal(await editor.getByText("in plain words. Mine.").count(), 1);
    await keys.type(" Still here.");
    await saved();
    assert.match(now().body, /plain words\. Mine\. Still here\.\n[^#]*- Say what it costs\.\n/);
    assert.equal(await page.locator(".ask").count(), 0);
  });

  test("open without a change, the editor follows a newer version", async (t) => {
    const { edit, editor, now, app, saved } = await start(t), before = now();
    await edit();
    app.instructions.save("ways", null, { base: before.id, body: `${before.body}\n${NOTE}` });
    await editor.getByText("Something after it.").waitFor();
    const id = now().id;
    await saved();
    assert.equal(now().id, id);
  });

  test("when the app doesn't answer, the text stays in the editor", async (t) => {
    const { page, edit, caret, keys, save, editor, note } = await start(t);
    await edit();
    await caret("Keep it short, in plain words.");
    await keys.type(" Mine.");
    await page.route("**/api/pages/ways/save", (route) => route.abort());
    await save();
    await note.getByText("That didn’t work. Try again.").waitFor();
    assert.equal(await editor.getByText("Mine.").count(), 1);
  });
});

test("the keyboard gets everywhere, and the focus is never lost", async (t) => {
  const { page, rules, keys, editor, caret } = await start(t);
  const focused = () => page.evaluate(() => { const el = document.activeElement as HTMLElement; return el.id || el.dataset.k || el.nodeName; });
  await rules();
  await page.locator("[data-doc=ways]").focus();
  await keys.press("Enter");
  await editor.or(page.locator(".doc .text")).first().waitFor();
  await button(page, "Edit").focus();
  await keys.press("Enter");
  await editor.waitFor();
  assert.equal(await focused(), "editor");
  await keys.press("Shift+Tab"); // the page itself, which scrolls with the keys
  await keys.press("Shift+Tab");
  assert.equal(await focused(), "save", "Tab leaves the text");
  await keys.press("Tab");
  await keys.press("Tab");
  assert.equal(await focused(), "editor");
  await caret("Keep it short");
  await keys.type(" x");
  await keys.press("Escape");
  assert.equal(await editor.count(), 1, "Escape doesn't throw text away");
  await button(page, "Cancel").focus();
  await keys.press("Enter");
  await editor.waitFor({ state: "detached" });
  assert.equal(await focused(), "edit");
  await button(page, "Earlier versions").focus();
  await keys.press("Enter");
  await page.locator(".history").waitFor();
  await keys.press("Escape");
  await page.locator(".doc .text").waitFor();
  assert.equal(await focused(), "versions");
});

describe("on every screen", { concurrency: 4 }, () => {
  for (const size of Object.keys(SIZES) as Size[]) {
    test(`${size}: nothing scrolls sideways, and the way back works`, async (t) => {
      const { page, rules, doc, article } = await start(t, { size, still: true, ways: `## A heading that is quite long for a small phone to show\n${TABLE}\n- ${"a_very_long_word_".repeat(9)}\n- \`${"code/".repeat(30)}\`\n\n${"One more line.\n\n".repeat(30)}` });
      const fits = async (name: string) => { assert.deepEqual(await sideways(page), [], name); await picture(page, `${size}-${name}`); };
      await rules();
      await fits("instructions");
      await doc("ways");
      await fits("ways");
      await button(page, "Edit").click();
      await page.locator("#editor").waitFor();
      await fits("editing");
      assert.equal(await button(page, "List").isVisible(), true);
      assert.equal(await button(page, "Back").count(), 0, "Cancel is the way back");
      await button(page, "Cancel").click();
      await button(page, "Earlier versions").click();
      await article.locator(".link").first().click();
      await article.locator(".diff").first().waitFor();
      await fits("version");
      const back = () => (isPhone(size) ? page.goBack() : page.locator("[data-do=up]").click());
      for (const title of ["Earlier versions", "Ways of working"]) { await back(); await until(title, async () => (await heading(page).textContent()) === title); }
      await back();
      await page.locator(".rules").waitFor();
      await doc("project/juniper");
      await button(page, "Edit").click();
      await fits("editing-project");
    });
  }
});

const ADD: Given = { new: "When something is ready, start with how I can try it.", under: "Talking to me", question: "Add a rule about trying things?", why: "Twice this week you had to ask me how to open what was ready." };
const MODEL = "Claude Opus 5.6 (`claude-opus-5-6`) with `high` effort for every thread you start, unless I name another agent, model or effort.";
const CHANGE: Given = { old: MODEL, new: MODEL.replace("every thread you start", "every thread that changes something, and `medium` effort for looking things up"), question: "Use less effort for small questions?", why: "Most of today’s threads only looked something up." };

describe("what the coordinators hear", { concurrency: 4 }, () => {
  test("a note is on no page, while its turn runs and after it", async (t) => {
    const { page, store, link, standin, view, now } = await start(t, { noteWait: 100 }), before = await view.locator(".msg").count();
    store.pages.addVersion({ page: "ways", projectId: null, name: null, body: `${now().body}\n- NOTE-WORD\n`, by: "user", suggestedBy: null, label: "Changed it" });
    await until("the note", () => standin.notes.some(([thread, text]) => thread === "thread-juniper" && text.includes("NOTE-WORD")));
    await page.locator("[data-project=juniper] canvas[data-mood=working]").waitFor();
    assert.deepEqual([await view.locator(".msg").count(), await page.getByText("NOTE-WORD").count()], [before, 0]);
    standin.threads.get("thread-juniper")!.says("Nothing for you.").end();
    standin.push("juniper");
    await until("it rests", () => link.chat("juniper").mood === "resting");
    await pause(200);
    assert.deepEqual([await view.locator(".msg").count(), await page.getByText("NOTE-WORD").count()], [before, 0]);
  });
});

describe("who hasn't heard", { concurrency: 3 }, () => {
  for (const size of ["wide", "phone"] as const) test(`on ${size} the page says so quietly, and it goes away by itself`, async (t) => {
    const app = await start(t, { size, noteWait: 50, noteAgain: 500 }), { page, standin, article, edit, caret, keys, saved } = app;
    let off = true;
    standin.before = (what) => { if (what === "note" && off) throw new Error("off"); };
    await edit("project/juniper");
    await caret("A shop");
    await keys.type(" Open on Sundays.");
    await saved();
    const line = article.getByText("Juniper hasn’t heard about this yet.");
    await line.waitFor();
    assert.equal(await line.evaluate((el) => getComputedStyle(el).color), await article.locator(".earlier").evaluate((el) => getComputedStyle(el).color), "as quiet as Earlier versions");
    assert.equal(await line.locator("xpath=..").getAttribute("role"), "status");
    assert.deepEqual(await sideways(page), []);
    await picture(page, `${size}-not-heard`);
    off = false;
    await line.waitFor({ state: "detached" });
  });
});

describe("a coordinator suggests a change", { concurrency: 4 }, () => {
  test("a new line: the card, Add, Undo, Add again", async (t) => {
    const { page, store, now, view, sent, standin, pass } = await start(t), before = now();
    const line = lineFor(suggest(store, "juniper", "ways", ADD)), lines = view.locator(".msg", { hasText: "Open the app to tap" });
    standin.threads.get("thread-juniper")!.ask("And?").says(`I have an idea.\n\n${line}`).end();
    standin.push("juniper");
    await view.getByText("I have an idea.").waitFor();
    assert.equal(await lines.count(), 0, "the card stands for the line");
    const card = view.locator(".ask"), settled = view.locator(".settled");
    await card.waitFor();
    assert.equal(await card.locator(".q").textContent(), ADD.question);
    assert.equal(await card.locator(".why").textContent(), ADD.why);
    assert.deepEqual(await card.locator(".diff .lab, .diff ins, .diff del, .into, .scope").allTextContents(), ["New line", ADD.new, "Ways of working", "For all projects"]);
    assert.deepEqual(await card.locator(".btn").allTextContents(), ["Add", "Don’t"]);
    assert.equal(await page.locator("[data-project=juniper] .says").textContent(), ADD.question);
    assert.equal(await page.locator("[data-project=juniper] canvas").getAttribute("data-mood"), "needs");
    await picture(page, "wide-suggestion-new-line");
    await tap(button(card, "Add"));
    await settled.waitFor();
    assert.equal(await settled.locator("span").textContent(), "Added to Ways of working");
    assert.equal(await page.evaluate(() => document.activeElement!.textContent), "Undo");
    await picture(page, "wide-suggestion-added");
    await tap(button(settled, "Undo"));
    await card.waitFor();
    await pass();
    assert.equal(now().id, before.id);
    await tap(button(card, "Add"));
    await settled.waitFor();
    await pause(450);
    assert.equal(now().id, before.id, "not before the time is over");
    await pass();
    await until("it's in force", () => now().id !== before.id);
    assert.ok(now().body.includes(`answers I can tap.\n- ${ADD.new}\n`));
    await until("Undo is over", async () => (await button(settled, "Undo").count()) === 0);
    assert.equal(await settled.locator("span").textContent(), "Added to Ways of working");
    assert.equal(await lines.count(), 0, "there's nothing to tap any more");
    assert.deepEqual(sent(), [], "the coordinator gets a note, and no message from the user");
  });

  test("a changed line shows both, a line taken out is struck through, and Don’t changes nothing", async (t) => {
    const { page, store, now, view } = await start(t, { hold: 50 }), before = now();
    suggest(store, "juniper", "ways", CHANGE);
    const card = view.locator(".ask"), settled = view.locator(".settled");
    await card.waitFor();
    assert.deepEqual(await card.locator(".lab").allTextContents(), ["Now", "New"]);
    assert.equal(await card.locator(".was p").textContent(), CHANGE.old);
    assert.equal(await card.locator(".will p").textContent(), CHANGE.new);
    assert.deepEqual(await card.locator(".will ins").allTextContents(), ["that changes something, and `medium` effort for looking things up"]);
    await picture(page, "wide-suggestion-changed-line");
    await tap(button(card, "Don’t"));
    await settled.getByText("Not changed").waitFor();
    suggest(store, "juniper", "checklists", { old: "The goal and why it matters, not the steps", question: "Take this out?", why: "It says so twice." });
    await card.waitFor();
    assert.deepEqual(await card.locator(".btn").allTextContents(), ["Remove", "Don’t"]);
    assert.deepEqual(await card.locator(".lab, del, .into").allTextContents(), ["Now", "The goal and why it matters, not the steps", "Checklists"]);
    assert.equal(await card.locator(".will").count(), 0);
    await tap(button(card, "Remove"));
    await settled.getByText("Taken out of Checklists").waitFor();
    assert.equal(now().id, before.id);
    await until("it's gone", () => !now("checklists").body.includes("The goal and why it matters"));
  });

  test("a card for its own project says so, and a very long one is shown whole, from its beginning", async (t) => {
    const long = `${"It has a lot to say about this. ".repeat(31)}The end.`;
    const { page, store, view } = await start(t, { size: "short" });
    suggest(store, "juniper", "project", { new: long, under: "Its own rules", question: "Add this?", why: "You said so." });
    const card = view.locator(".ask");
    await button(page, "Read it").tap();
    await card.waitFor();
    assert.equal(await card.locator("ins").textContent(), long);
    assert.deepEqual(await card.locator(".into, .scope").allTextContents(), ["Juniper", "Only for Juniper"]);
    await until("its beginning shows", () => page.evaluate(() => { const top = document.querySelector("#view .q")!.getBoundingClientRect().top - document.querySelector("#view")!.getBoundingClientRect().top; return top >= 0 && top < 200; }));
    assert.deepEqual(await sideways(page), []);
  });

  test("a page that changed since makes it another card, and a tap on the old one does nothing", async (t) => {
    const { page, store, now, app, view } = await start(t, { hold: 50 }), before = now();
    suggest(store, "juniper", "ways", CHANGE);
    const card = view.locator(".ask");
    await card.waitFor();
    await card.locator(".btn").first().evaluate((el) => { (window as any).old = el; });
    app.instructions.save("ways", null, { base: before.id, body: before.body.replace("`high` effort", "`max` effort") });
    await card.getByText("The page has changed since. This no longer fits.").waitFor();
    assert.deepEqual(await card.locator(".btn").allTextContents(), ["OK"]);
    assert.equal(await page.evaluate(() => (window as any).old.isConnected), false);
    await tap(button(card, "OK"));
    await card.waitFor({ state: "detached" });
    assert.ok(now().body.includes("`max` effort"));
    assert.equal(await view.locator(".settled").count(), 0);
  });

  test("phone: home shows the question and Read it, which leads to the whole card", async (t) => {
    const { page, store, view } = await start(t, { size: "phone", hold: 50 });
    suggest(store, "postcard", "ways", CHANGE);
    const need = page.locator(".need");
    await need.waitFor();
    assert.equal(await need.locator(".q").textContent(), CHANGE.question);
    assert.deepEqual(await need.locator(".btn").allTextContents(), ["Read it"]);
    assert.equal(await need.locator(".diff").count(), 0);
    await picture(page, "phone-home-suggestions");
    await need.locator(".btn").tap();
    await view.locator(".ask .diff").waitFor();
    assert.ok(await page.evaluate(() => document.querySelector("#view .q")!.getBoundingClientRect().top >= document.querySelector("#view")!.getBoundingClientRect().top), "its beginning shows, also with the dots under it");
    assert.deepEqual(await sideways(page), []);
    await picture(page, "phone-suggestion-changed-line");
    await tap(button(view, "Change"));
    await view.getByText("Changed in Ways of working").waitFor();
  });
});

describe("a file changed outside the app", { concurrency: 4 }, () => {
  /** An agent changes Juniper's own copy. */
  async function outside(app: Awaited<ReturnType<typeof start>>, was: string, is: string) {
    const file = join(app.user, "juniper", "checklists.md");
    await until("the file is there", () => { try { return readFileSync(file, "utf8").includes(was); } catch { return false; } });
    writeFileSync(file, readFileSync(file, "utf8").replace(was, is));
    await until("the app has seen it", () => app.store.pages.outside().length === 1);
    return file;
  }
  test("a red dot leads to the card, and either one can be kept and taken back", async (t) => {
    const app = await start(t), { page, rules, now, article, note, undo } = app, before = now("checklists");
    assert.equal(await page.locator(".told").count(), 0);
    const file = await outside(app, "Run it, or see proof that it ran", "Run it yourself. A summary is not proof");
    await page.locator("#listdots.told").waitFor();
    assert.equal(await page.locator("#title").textContent(), "Projects");
    assert.ok(readFileSync(file, "utf8").includes("Run it, or see proof that it ran"), "the approved text is back in the file");
    await page.locator("#listdots").click();
    await picture(page, "wide-menu");
    await page.getByRole("menuitem", { name: "Instructions" }).click();
    assert.equal(await page.locator("[data-doc=checklists] small").textContent(), "Changed outside the app");
    await picture(page, "wide-instructions-outside");
    await page.locator("[data-doc=checklists]").click();
    const card = article.locator(".ask");
    await card.waitFor();
    assert.match((await card.locator(".why").textContent())!, /^This was changed outside the app, today at \d{1,2}:\d\d\.$/);
    assert.deepEqual(await card.locator(".at, .lab").allTextContents(), ["Checking finished work", "In the app", "Outside"]);
    assert.equal(await button(page, "Edit").count(), 0);
    await picture(page, "wide-changed-outside");

    await tap(button(card, "In the app"));
    await note.getByText("Kept the one in the app.").waitFor();
    assert.equal(now("checklists").id, before.id);
    await undo();
    await card.waitFor();
    await tap(button(card, "Outside"));
    await note.getByText("Kept the one from outside.").waitFor();
    await article.getByText("Run it yourself.").waitFor();
    assert.ok(now("checklists").body.includes("Run it yourself."));
    await until("the dot is gone", async () => (await page.locator(".told").count()) === 0);
    await undo();
    await card.waitFor();
    assert.equal(now("checklists").id, before.id);
  });

  test("a text that changes again while its card is open is shown, and only what was shown can be kept", async (t) => {
    const app = await start(t), { page, rules, doc, now, article, note, store } = app, before = now("checklists"), card = article.locator(".ask");
    const file = await outside(app, "Run it, or see proof that it ran", "Run it twice"), approved = readFileSync(file, "utf8");
    const again = async (text: string) => {
      writeFileSync(file, approved.replace("Run it, or see proof that it ran", text));
      await until("the app has seen it", () => store.pages.outside()[0].body.includes(text));
    };
    await rules();
    await doc("checklists");
    await card.getByText("twice").waitFor();
    // A tap in the instant the card changes counts for nothing.
    await page.evaluate((limit) => void ((window as any).tapped = new Promise<void>((done, no) => {
      setTimeout(() => no(new Error("the card never changed")), limit);
      const seen = new MutationObserver(() => {
        const button = document.querySelector("[data-keep=outside]");
        if (!button || !document.querySelector(".ask")!.textContent!.includes("Skip it")) return;
        seen.disconnect();
        button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        done();
      });
      seen.observe(document.querySelector("#view")!, { subtree: true, childList: true, characterData: true, attributes: true });
    })), LIMIT);
    await again("Skip it");
    await page.evaluate(() => (window as any).tapped);
    await pause(300);
    assert.equal(now("checklists").id, before.id);
    // The page hasn't heard of the next text yet, so the card still shows the old one.
    let go = () => {};
    const held = new Promise<void>((resolve) => { go = resolve; });
    await page.route("**/api/pages/checklists", async (route) => { await held; await route.continue(); });
    await again("Never run it");
    await tap(button(card, "Outside"));
    go();
    await note.getByText("This has changed. Look at it again.").waitFor();
    await card.getByText("Never").waitFor();
    assert.equal(now("checklists").id, before.id);
    await tap(button(card, "Outside"));
    await note.getByText("Kept the one from outside.").waitFor();
    assert.ok(now("checklists").body.includes("Never run it"));
  });

  test("someone who is writing isn't interrupted, and gets the card afterwards", async (t) => {
    const app = await start(t), { page, edit, caret, keys, editor, saved, article, now } = app;
    await edit("checklists");
    await caret("The goal and why");
    await keys.type(" Mine.");
    await outside(app, "Run it, or see proof that it ran", "Trust me");
    await page.locator("#listdots.told").waitFor();
    assert.equal(await editor.getByText("Mine.").count(), 1);
    await saved();
    await article.locator(".ask").waitFor();
    assert.ok(now("checklists").body.includes("Mine.") && !now("checklists").body.includes("Trust me"));
  });
});
