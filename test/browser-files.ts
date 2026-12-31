// Pictures and files at the message box, in the installed Chrome. Run with the others: npm run test:browser.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Request } from "playwright-core";
import { Declined } from "../src/t3.ts";
import { sideways } from "./look.ts";
import { LIMIT, PICTURE, button, holding, open, pause, picture, until } from "./page.ts";
import { mockup } from "./samples.ts";
import { Thread } from "./threads.ts";

const PNG = readFileSync(new URL("../page/icon-192.png", import.meta.url)), MB = 1024 * 1024;
type File = { name: string; mimeType: string; buffer: Buffer };
const file = (name: string, buffer: Buffer | string = "some text", mimeType = "text/plain"): File => ({ name, mimeType, buffer: Buffer.from(buffer) });
const photo = (name = "the page.png") => file(name, PNG, "image/png");
/** A picture of this size, as noise if it has to be large in bytes too. */
const made = async (page: Page, w: number, h: number, type = "image/jpeg", noise = false) => Buffer.from(await page.evaluate(async ([w, h, type, noise]) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h }), pen = canvas.getContext("2d")!;
  pen.fillStyle = "#2f5bd0"; pen.fillRect(0, 0, w, h);
  if (noise) for (let y = 0; y < h; y += 128) { const part = pen.createImageData(w, 128); for (let i = 0; i < part.data.length; i++) part.data[i] = i % 4 === 3 ? 255 : Math.random() * 256; pen.putImageData(part, 0, y); }
  const bytes = new Uint8Array(await (await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!), type, 1))).arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 30_000) text += String.fromCharCode(...bytes.subarray(i, i + 30_000));
  return btoa(text);
}, [w, h, type, noise] as const), "base64");
/** Something to look at in the pictures for the docs. */
const garden = async (page: Page) => file("the garden.jpg", Buffer.from(await page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1200, height: 900 }), pen = canvas.getContext("2d")!;
  const paint = (color: string, draw: () => void) => { pen.fillStyle = color; pen.beginPath(); draw(); pen.fill(); };
  paint("#cfe0f7", () => pen.rect(0, 0, 1200, 900));
  paint("#ffd9a0", () => pen.arc(780, 250, 90, 0, 7));
  paint("#8fc3a4", () => pen.ellipse(250, 760, 620, 330, 0, 0, 7));
  paint("#5da37c", () => pen.ellipse(980, 860, 660, 330, 0, 0, 7));
  for (const [x, y, r] of [[420, 420, 95], [350, 480, 80], [500, 485, 85]]) paint("#1f7a55", () => pen.arc(x, y, r, 0, 7));
  paint("#5a4636", () => pen.rect(405, 520, 32, 150));
  return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
}), "base64"), "image/jpeg");
/** From here on no picture gets prepared until it's let go, as a large photo takes its time on a phone. */
const holdPictures = async (page: Page) => {
  await page.evaluate(() => {
    const { decode } = HTMLImageElement.prototype, held = new Promise<void>((done) => { (window as any).letGo = done; });
    HTMLImageElement.prototype.decode = async function () { await held; return decode.call(this); };
  });
  return () => page.evaluate(() => (window as any).letGo());
};
/** How many files the browser keeps. */
const kept = (page: Page) => page.evaluate(() => new Promise<number>((done) => { indexedDB.open("files").onsuccess = (e: any) => { const db = e.target.result; db.transaction("files").objectStore("files").count().onsuccess = (e: any) => { db.close(); done(e.target.result); }; }; }));
const chat = () => new Thread().ask("One").says("First.").end();

async function start(t: Parameters<typeof open>[0], options: Parameters<typeof open>[2] = {}, threads: Record<string, Thread> = { mine: chat() }) {
  const app = await open(t, threads, options), { page, standin } = app;
  // An upload that hasn't moved for 30 seconds begins again. One that a test holds back can take longer than that on a slow computer.
  const patient = (limit: number) => { const later = window.setTimeout; window.setTimeout = ((run: () => void, ms?: number, ...more: unknown[]) => later(run, ms === 30_000 ? limit : ms, ...more)) as typeof setTimeout; };
  await page.addInitScript(patient, 10 * LIMIT);
  await page.evaluate(patient, 10 * LIMIT);
  const tiles = page.locator("#added li"), going = page.locator("#going"), send = button(page, "Send");
  /** Taps Send. While a message is being sent the box takes no tap, also when T3 already shows it. */
  const press = () => page.locator("#box:not(.sending) #send").click();
  /** Holds every upload after its first part until it's let go. */
  const stuck = () => { let go = () => {}; const gone = new Promise<void>((resolve) => { go = resolve; }); standin.taking = () => gone; return () => { standin.taking = () => {}; go(); }; };
  /** Holds the next send. `lose` lets T3 take it, loses the answer and keeps T3 away until `back`. */
  const holdSend = async () => {
    let held = () => {}, go = () => {};
    const isHeld = new Promise<void>((resolve) => { held = resolve; });
    await page.route("**/send", async (route) => { held(); await new Promise<void>((resolve) => { go = resolve; }); await route.continue(); });
    return { isHeld, go: () => go(),
      lose: async () => {
        const { onCommand } = standin;
        standin.dropAfterDispatch = true;
        standin.onCommand = (command) => { standin.drop(); onCommand(command); standin.onCommand = onCommand; standin.problem = new Error("cut"); };
        go();
        await app.line.filter({ hasText: /connect/i }).waitFor();
        await page.unroute("**/send");
      },
      back: async () => { standin.problem = null; await until("connected", () => app.link.status === "connected"); } };
  };
  /** From here on nobody hears what T3 does, and no send gets an answer. T3 takes it, never hears of it, or gets it only with `late`. */
  const unheard = async () => {
    let how: "taken" | "never" | "late" = "taken", asked = 0, late: Request | null = null;
    standin.push = () => {};
    await page.route("**/send", async (route) => {
      if (how === "taken") await route.fetch({ timeout: LIMIT });
      if (how === "late") late = route.request();
      await route.abort();
      asked++;
    });
    return {
      /** Taps Send and waits until the page has given up. */
      send: async (next: typeof how = "taken") => { const before = asked; how = next; await press(); await until("the page gave up", async () => asked > before && (await page.locator("#box.sending").count()) === 0); },
      answers: () => page.unroute("**/send"),
      show: () => { delete (standin as { push?: unknown }).push; standin.push("mine"); },
      late: async () => { await page.context().request.fetch(late!); },
    };
  };
  /** What T3 took: the words, without what the app says about files, and the names of the files. */
  const took = () => standin.took("message.dispatch").map(({ text, attachments }) => [text.split("\n").at(-1), attachments.map((one: any) => one.name)]);
  return { ...app, tiles, going, send, press, stuck, holdSend, unheard, took, add: (...files: File[]) => page.locator("#pick").setInputFiles(files),
    /** One byte more than what's taken. */
    addTooLarge: (name: string) => { const path = join(app.dir, name); writeFileSync(path, Buffer.alloc(50 * MB + 1)); return page.locator("#pick").setInputFiles(path); },
    uploaded: (n: number) => until(`${n} are uploaded`, async () => (await tiles.count()) === n && (await page.locator("#added .open").count()) === 0),
    /** Hands the page files as a paste or a drop does. */
    hand: (kind: "paste" | "drop", at: string, files: File[], texts: Record<string, string> = {}) => page.evaluate(([kind, at, files, texts]) => {
      const data = new DataTransfer();
      for (const { name, mimeType, bytes } of files) data.items.add(new window.File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: mimeType }));
      for (const [type, text] of Object.entries(texts)) data.setData(type, text);
      const how = { bubbles: true, cancelable: true }, el = document.querySelector(at)!;
      if (kind === "drop") el.dispatchEvent(new DragEvent("dragover", { ...how, dataTransfer: data }));
      const marked = document.querySelector("#box")!.classList.contains("drop"), event = kind === "drop" ? new DragEvent("drop", { ...how, dataTransfer: data }) : new ClipboardEvent("paste", { ...how, clipboardData: data });
      el.dispatchEvent(event);
      return { marked, prevented: event.defaultPrevented };
    }, [kind, at, files.map(({ buffer, ...rest }) => ({ ...rest, bytes: buffer.toString("base64") })), texts] as const) };
}

describe("files", { concurrency: 4 }, () => {
  test("nothing but one button until something is added, and then a message with a picture and a file", async (t) => {
    const { page, box, tiles, going, send, add, uploaded, sent, says, standin } = await start(t);
    assert.equal(await tiles.count(), 0);
    assert.deepEqual([await going.isVisible(), await send.isVisible()], [false, false]);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(page, "Add pictures or files").click()]);
    assert.equal(chooser.isMultiple(), true);
    await chooser.setFiles([photo(), file("list.csv", "a,b", "text/csv")]);
    await uploaded(2);
    assert.equal(await page.locator("#added img[alt='the page.png']").isVisible(), true);
    assert.equal(await tiles.nth(1).textContent(), "list.csv");
    await box.fill("Look at these");
    await box.press("Enter");
    await says("Look at these").waitFor();
    assert.deepEqual(sent().map(({ text, attachments }) => [text, attachments.map(({ id: _, ...rest }: any) => rest)]), [["Look at these", [
      { type: "image", name: "the page.png", mimeType: "image/png", sizeBytes: PNG.length }, { type: "file", name: "list.csv", mimeType: "text/csv", sizeBytes: 3 }]]]);
    const mine = says("Look at these");
    await mine.locator("img[src^='blob:']").waitFor();
    assert.equal(await mine.locator(".file").textContent(), "list.csv");
    assert.equal(standin.calls.filter(([what]) => what === "file").length, 0, "the page knows its own picture already");
    assert.deepEqual([await tiles.count(), await box.inputValue()], [0, ""]);
    await until("the browser has let go of them", async () => (await kept(page)) === 0);
    await page.reload();
    await mine.locator("img[src^='blob:']").waitFor(); // from T3 now
    assert.equal(await tiles.count(), 0);
    assert.equal(await page.evaluate(() => new Promise((done) => { indexedDB.open("files").onsuccess = (e: any) => { e.target.result.transaction("files").objectStore("files").count().onsuccess = (e: any) => done(e.target.result); }; })), 0, "nothing stays in the browser");
  });

  test("only files, also about a task, show without the words T3 sends for them", async (t) => {
    const { page, add, uploaded, press, sent, view } = await start(t, { board: (board) => { board.addTask("mine", { title: "Logo" }); } });
    await add(photo());
    await uploaded(1);
    await press();
    await until("sent", () => sent().length === 1);
    await view.locator(".msg.me [data-large]").waitFor();
    assert.equal((await view.textContent())!.includes("attached one or more"), false);
    await page.locator("#lists [data-open]", { hasText: "Logo" }).click();
    await add(file("notes.txt"));
    await uploaded(1);
    await press();
    await until("sent", () => sent().length === 2);
    assert.equal(sent()[1].text, "About Logo:");
    await view.locator(".msg.me .file", { hasText: "notes.txt" }).waitFor();
    await page.locator("#tochat").click();
    await view.locator(".msg.me .about", { hasText: "Logo" }).waitFor();
  });

  test("pasted and dropped files are added, text stays text, and the browser never opens a dropped file", async (t) => {
    const { hand, uploaded, tiles, page, going } = await start(t);
    assert.equal((await hand("paste", "#text", [photo("image.png")])).prevented, true);
    await uploaded(1);
    assert.equal((await hand("paste", "#text", [photo("cells.png")], { "text/plain": "a b", "text/html": "<b>a b</b>" })).prevented, false, "cells of a table are text");
    assert.deepEqual(await hand("drop", "#view", [file("a.txt"), file("b.txt")]), { marked: true, prevented: true });
    await uploaded(3);
    assert.equal(await page.locator("#box.drop").count(), 0);
    assert.deepEqual(await hand("drop", "#list", [file("c.txt")]), { marked: false, prevented: true });
    await page.locator("#addbox").focus();
    assert.equal((await hand("paste", "#addbox", [photo()])).prevented, false);
    await pause(200);
    assert.deepEqual([await tiles.count(), await going.isVisible()], [3, false]);
  });

  test("a large photo becomes as small as T3's own window makes it, and what isn't a picture goes as it is", async (t) => {
    const { page, add, uploaded, standin } = await start(t);
    await add(file("IMG 1.JPG", await made(page, 5000, 3000), "image/jpeg"), file("wide.png", await made(page, 2600, 1300, "image/png"), "image/png"), file("drawing.svg", "<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9' onload='alert(1)'/>", "image/svg+xml"), file("broken.png", "not a picture", "image/png"));
    await uploaded(4);
    assert.deepEqual(standin.uploads.map(({ name, type, picture }) => [name, type, picture]).sort(), [["IMG 1.jpg", "image/jpeg", true], ["broken.png", "application/octet-stream", false], ["drawing.svg", "image/svg+xml", false], ["wide.png", "image/png", true]]);
    const sizes = await page.evaluate(async (all) => Promise.all(all.map(async (bytes) => { const img = new Image(); img.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))])); await img.decode(); return `${img.naturalWidth}x${img.naturalHeight}`; })),
      [...standin.files.values()].filter((bytes) => bytes.length > 100).map((bytes) => bytes.toString("base64")));
    assert.deepEqual(sizes.sort(), ["2000x1000", "2000x1200"]);
  });

  test("too large, empty and iPhone photos this browser can't open are said at once, and the rest stays", async (t) => {
    const { page, box, line, add, addTooLarge, uploaded, tiles } = await start(t);
    await box.fill("Look");
    await addTooLarge("film.mov");
    await line.filter({ hasText: "“film.mov” is too large, so it wasn’t added. A file can have up to 50 MB." }).waitFor();
    await add(photo(), file("empty.txt", ""), file("IMG_2.HEIC", "\0\0\0\x18ftypheic", ""));
    await line.filter({ hasText: "“empty.txt” is empty, so it wasn’t added. “IMG_2.HEIC” is an iPhone photo (HEIC), which this browser can’t open. Use Safari, or save it as JPEG." }).waitFor();
    await uploaded(1);
    assert.equal(await box.inputValue(), "Look");
    await box.press("End");
    await box.pressSequentially("!");
    assert.equal(await line.textContent(), "");
    assert.equal(await tiles.count(), 1);
    assert.equal(await page.locator("#send").isVisible(), true);
  });

  test("30 photos at once, the same one twice and strange names all arrive in their order, once", async (t) => {
    const { add, uploaded, press, sent, line, tiles, page, view } = await start(t, { size: "phone" }, { mine: chat() });
    await page.locator("[data-project=mine]").click();
    const names = [...Array.from({ length: 28 }, (_, i) => `photo ${i + 1}.png`), "same.png", "same.png"];
    await add(...names.map(photo));
    await uploaded(30);
    await add(file("nöte <b>\"x\" 📎.txt"));
    await uploaded(31);
    assert.deepEqual(await sideways(page), []);
    await add(...Array.from({ length: 70 }, (_, i) => file(`more ${i}.txt`)));
    await line.filter({ hasText: "A message can have up to 100 files, so “more 69.txt” wasn’t added." }).waitFor();
    await uploaded(100);
    await press();
    await until("sent", () => sent().length === 1);
    assert.deepEqual(sent()[0].attachments.map((one: any) => one.name).slice(0, 31), [...names, "nöte <b>\"x\" 📎.txt".replace("/", "_")]);
    await until("the box is empty", async () => (await tiles.count()) === 0);
    await view.locator(".file", { hasText: "nöte" }).waitFor();
    assert.deepEqual(await sideways(page), []);
  });

  test("each one can be taken off, also with the keyboard and while it's on its way", async (t) => {
    const { page, add, uploaded, tiles, standin, stuck, going, send, box } = await start(t);
    await add(file("a.txt"), file("b.txt"), file("c.txt"));
    await uploaded(3);
    await button(page, "Take off b.txt").press("Enter");
    assert.deepEqual(await tiles.allTextContents(), ["a.txt", "c.txt"]);
    assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("aria-label")), "Take off c.txt");
    await until("T3 has let go of it", () => [...standin.files.keys()].length === 2);
    const go = stuck();
    await add(file("d.txt"));
    await going.filter({ hasText: "Uploading 3 of 3" }).waitFor();
    await button(page, "Take off d.txt").click();
    go();
    await until("only the two are left", async () => (await tiles.count()) === 2 && !(await going.isVisible()));
    await button(page, "Take off a.txt").click();
    await button(page, "Take off c.txt").click();
    assert.equal(await send.isVisible(), false);
    await until("T3 has none", () => standin.files.size === 0);
    await box.fill("Only words");
    await box.press("Enter");
    await page.locator(".msg", { hasText: "Only words" }).waitFor();
  });

  test("Send before a file is there waits for it, and other words wait for another Send", async (t) => {
    const { page, box, add, going, press, sent, stuck, says } = await start(t);
    let go = stuck();
    await add(photo());
    await going.filter({ hasText: "Uploading, " }).waitFor();
    await box.pressSequentially("Look"); // typing goes on
    await press();
    await going.filter({ hasText: "Sends when it’s uploaded, " }).waitFor();
    await box.pressSequentially(" here");
    await going.filter({ hasText: "Uploading, " }).waitFor();
    go();
    await until("it's there", async () => !(await going.isVisible()));
    await pause(200);
    assert.equal(sent().length, 0);
    go = stuck();
    await add(file("a.txt"));
    await press();
    await page.locator(".project").first().waitFor();
    go();
    await says("Look here").waitFor();
    await pause(200);
    assert.deepEqual(sent().map(({ text, attachments }) => [text, attachments.length]), [["Look here", 2]]);
  });

  test("T3 going away in the middle of a file: it starts again by itself, and arrives once", async (t) => {
    const { page, box, add, press, sent, standin, says, line } = await start(t);
    let cut = 0;
    standin.taking = (_name, bytes) => { if (bytes > MB && cut++ === 0) { standin.problem = new Error("cut"); standin.drop(); } };
    await add(file("large.bin", Buffer.alloc(6 * MB, 7), "application/octet-stream"));
    await box.fill("Look");
    await press();
    await line.filter({ hasText: "Reconnecting" }).waitFor();
    assert.equal(sent().length, 0);
    standin.problem = null;
    await says("Look").waitFor();
    await pause(200);
    assert.deepEqual(sent().map((one) => one.attachments.map((file: any) => file.sizeBytes)), [[6 * MB]]);
    await until("the box is empty again", async () => (await page.locator("#added li").count()) === 0);
  });

  test("a question asked while the files of a sent message are still going stays in the chat", async (t) => {
    const { page, box, add, press, stuck, says, store, going, holdSend } = await start(t), go = stuck(), it = await holdSend(), asks = page.locator("#view .ask .q");
    store.board.addTask("mine", { title: "Logo", state: "working" });
    await add(photo());
    await box.fill("Look here");
    await press();
    await going.waitFor();
    await pause(100);
    store.board.ask("mine", 1, { text: "Blue or green?", why: "Both fit.", answers: ["Blue", "Green"] });
    await asks.waitFor();
    go();
    // The message itself is on its way for longer than the question took to come after the tap.
    await it.isHeld;
    await pause(300);
    it.go();
    await says("Look here").waitFor();
    await pause(300);
    assert.deepEqual([await asks.allTextContents(), [...store.board.away("mine")]], [["Blue or green?"], []]);
  });

  for (const size of ["wide", "phone"] as const) test(`a question asked while a message is on its way stays in the chat, and leaves once the user writes after it (${size})`, async (t) => {
    const { page, box, press, says, store, holdSend } = await start(t, { size }), asks = page.locator("#view .ask .q"), left = () => [...store.board.away("mine")];
    if (size === "phone") await page.locator("[data-project=mine]").first().tap();
    store.board.addTask("mine", { title: "Logo", state: "working" });
    const it = await holdSend();
    await box.fill("Go on");
    await press();
    await it.isHeld;
    store.board.ask("mine", 1, { text: "Blue or green?", why: "Both fit.", answers: ["Blue", "Green"] });
    await asks.waitFor();
    it.go();
    await says("Go on").waitFor();
    await pause(300);
    assert.deepEqual([await asks.allTextContents(), left()], [["Blue or green?"], []]);
    // The next one gets lost on its way. Sent again it counts from that tap, with the question on the screen.
    await page.unroute("**/send");
    await page.route("**/send", (route) => route.abort(), { times: 1 });
    await box.fill("Take the usual one");
    await press();
    await page.getByText("Not sent").filter({ visible: true }).first().waitFor();
    assert.deepEqual(left(), []);
    await press();
    await says("Take the usual one").waitFor();
    await until("it has left the chat", async () => left().join() === "1" && (await asks.count()) === 0);
  });

  test("a question that hasn't got to the page yet stays, also if it was asked before the user tapped", async (t) => {
    const { app, page, box, press, says, store, hears } = await start(t), heard = () => page.evaluate(() => (window as any).heard as number);
    await hears();
    // The page's connection has gone silent, and it hasn't noticed yet. What it was waiting for still comes.
    const was = await page.evaluate(() => { ReadableStreamDefaultReader.prototype.read = () => new Promise(() => {}); return (window as any).heard as number; });
    app.web.onDevices();
    await until("the last that it hears", async () => (await heard()) > was);
    store.board.addTask("mine", { title: "Logo", state: "working" });
    store.board.ask("mine", 1, { text: "Blue or green?", why: "Both fit.", answers: ["Blue", "Green"] });
    await pause(50);
    await box.fill("Go on");
    await press();
    await until("it's sent", async () => (await box.inputValue()) === "");
    await pause(300);
    assert.deepEqual([...store.board.away("mine")], []);
    await page.reload();
    await says("Go on").waitFor();
    assert.deepEqual(await page.locator("#view .ask .q").allTextContents(), ["Blue or green?"]);
  });

  test("a page closed in the middle still has the words and the files, and they go on", async (t) => {
    const { page, box, add, tiles, going, stuck, uploaded, press, sent, says } = await start(t), go = stuck();
    await box.fill("Look");
    await add(photo(), file("a.txt"), file("b.txt"));
    await until("they're there", async () => (await tiles.count()) === 3);
    await press();
    await page.reload();
    await until("still there", async () => (await tiles.count()) === 3);
    await page.locator("#added img[src^='blob:']").waitFor();
    assert.equal(await box.inputValue(), "Look");
    go();
    await uploaded(3);
    assert.equal(await going.isVisible(), false);
    assert.equal(sent().length, 0, "it waits for another tap");
    await press();
    await says("Look").waitFor();
    assert.deepEqual(sent().map((one) => one.attachments.length), [3]);
  });

  test("a file that was on its way while the page signed in again is refused with the old sign-in, and goes once more with the new one", async (t) => {
    const { page, web, box, add, uploaded, press, sent, line, tiles } = await start(t), old = await page.evaluate(() => localStorage.token);
    const before = await holding(page, "**/upload?*");
    await box.fill("Look");
    await add(photo());
    await before.asked;
    const isIn = page.waitForResponse((response) => response.url().endsWith("/api/live") && response.request().headers()["x-page-token"] !== old && response.ok());
    await page.evaluate((hash) => { location.hash = hash; }, new URL(web.signInLink()).hash);
    await isIn;
    assert.equal(await before.go(), 401);
    await uploaded(1);
    assert.deepEqual([await line.textContent(), await tiles.count()], ["", 1]);
    await press();
    await until("it's sent", () => sent().length === 1);
    assert.equal(sent()[0].attachments.length, 1);
  });

  test("signed out while a file is on its way, the page says so at once if only the upload tells it", async (t) => {
    const { page, add, line, store, box } = await start(t), before = await holding(page, "**/upload?*");
    await box.fill("Look");
    await add(photo());
    await before.asked;
    await page.route("**/api/live", (route) => route.abort());
    store.devices.out(store.devices.list()[0].id);
    assert.equal(await before.go(), 401);
    await line.filter({ hasText: "This page isn’t signed in. Run npm start for a new link." }).waitFor();
  });

  test("files T3 has no more go once more by themselves, and a lost answer doubles nothing", async (t) => {
    const { box, add, uploaded, send, press, sent, standin, says, link } = await start(t);
    await box.fill("One more");
    await add(photo());
    await uploaded(1);
    standin.files.clear();
    await press();
    await says("One more").waitFor();
    assert.equal(standin.took("message.dispatch").length, 1);
    await box.fill("Another");
    await add(photo());
    await uploaded(1);
    standin.dropAfterDispatch = true;
    await press();
    await says("Another").waitFor();
    await until("connected", () => link.status === "connected");
    await until("the box is empty", async () => (await box.inputValue()) === "" && !(await send.isVisible()));
    assert.equal(standin.took("message.dispatch").length, 2);
    assert.ok(sent().length >= 2);
  });

  test("a file added while a message is being sent belongs to the next one", async (t) => {
    const { box, add, uploaded, press, sent, standin, says, page, tiles, holdSend } = await start(t), it = await holdSend();
    await box.fill("First words");
    await press();
    await it.isHeld;
    await page.locator("#box.sending").waitFor();
    await add(file("next.txt"));
    await pause(200);
    assert.equal(await tiles.count(), 0);
    it.go();
    await says("First words").waitFor();
    await uploaded(1);
    await page.unroute("**/send");
    await press();
    await until("sent", () => sent().length === 2);
    assert.deepEqual(standin.took("message.dispatch").map((one) => one.attachments.length), [0, 1]);
  });

  test("only files, with Send tapped while they're still being prepared, go out by themselves", async (t) => {
    const { page, add, addTooLarge, going, press, sent, line, tiles } = await start(t);
    let go = await holdPictures(page);
    await add(photo());
    await going.filter({ hasText: "Adding 1 of 1" }).waitFor();
    await press();
    await going.filter({ hasText: "Sends when" }).waitFor();
    assert.equal(sent().length, 0);
    await go();
    await until("sent", () => sent().length === 1);
    await until("the box is empty", async () => (await tiles.count()) === 0 && !(await going.isVisible()));
    // One that can't be added stops it, and an empty message never goes out.
    await addTooLarge("film.mov");
    await line.filter({ hasText: "too large" }).waitFor();
    go = await holdPictures(page);
    await add(photo(), file("empty.txt", ""));
    await press();
    await going.filter({ hasText: "Sends when" }).waitFor();
    await go();
    await line.filter({ hasText: "“empty.txt” is empty" }).waitFor();
    await until("it's there", async () => (await tiles.count()) === 1 && !(await going.isVisible()));
    await pause(300);
    assert.equal(sent().length, 1, "it waits, because something is missing");
  });

  test("a file added while a message is on its way whose answer gets lost: neither is lost, and nothing is doubled", async (t) => {
    const { box, add, uploaded, press, standin, tiles, says, holdSend } = await start(t);
    await box.fill("Deploy it");
    await add(file("a.txt"));
    await uploaded(1);
    const it = await holdSend();
    await press();
    await it.isHeld;
    await add(file("next.txt"));
    await it.lose();
    await until("the next one has joined", async () => (await tiles.count()) === 2);
    await it.back();
    await says("Deploy it").waitFor();
    await uploaded(1);
    assert.deepEqual([await box.inputValue(), await tiles.allTextContents()], ["", ["next.txt"]], "only what T3 doesn't have is left");
    await press();
    await until("sent", () => standin.took("message.dispatch").length === 2);
    assert.deepEqual(standin.took("message.dispatch").map(({ text, attachments }) => [text.slice(0, 9), attachments.map((one: any) => one.name)]), [["Deploy it", ["a.txt"]], ["[User att", ["next.txt"]]]);
  });

  test("a file that waits behind another project's never joins a message T3 may have", async (t) => {
    const { page, box, add, press, standin, tiles, holdSend, uploaded } = await start(t, {}, { mine: chat(), other: chat() });
    const go = await holdPictures(page);
    await add(photo("mine 1.png"), photo("mine 2.png"));
    await page.locator("[data-project=other]").click();
    await box.fill("Second project");
    const it = await holdSend();
    await press();
    await it.isHeld;
    await add(file("later.txt"));
    await it.lose();
    await go();
    await until("the file has joined", async () => (await tiles.count()) === 1);
    await it.back();
    await until("the words are in T3", async () => (await box.inputValue()) === "");
    await uploaded(1);
    assert.deepEqual(await tiles.allTextContents(), ["later.txt"]);
    assert.equal(standin.took("message.dispatch").length, 1);
  });

  test("words sent again about another task aren't taken for the ones T3 has", async (t) => {
    const { page, box, add, uploaded, press, unheard, took, line, stuck, going, tiles } = await start(t, { board: (board) => { for (const title of ["Logo", "Fonts"]) board.addTask("mine", { title }); } });
    const task = (name: string) => page.locator("#lists [data-open]", { hasText: name }).click();
    await task("Logo");
    await box.fill("Looks good");
    const it = await unheard();
    await it.send("taken");
    await task("Fonts");
    await it.send("never");
    it.show();
    await pause(500);
    assert.deepEqual([await box.inputValue(), await line.textContent()], ["Looks good", "Not sent. Your message is still here."]);
    await it.answers();
    await press();
    await until("both are there", () => took().length === 2);
    await until("the box is empty", async () => (await box.inputValue()) === "");
    // The same while the second one waits for a file.
    await task("Logo");
    await add(file("a.txt"));
    await uploaded(1);
    await box.fill("This one");
    const again = await unheard(), go = stuck();
    await again.send("taken");
    await task("Fonts");
    await add(file("b.txt"));
    await until("it's added", async () => (await tiles.count()) === 2);
    await again.answers();
    await press();
    await going.filter({ hasText: "Sends when" }).waitFor();
    again.show();
    await pause(300);
    go();
    await until("it's there too", () => took().length === 4);
    assert.deepEqual(took().at(-1)![1], ["a.txt", "b.txt"]);
  });

  for (const files of [0, 1]) test(`a phone signed out and in again doesn't send twice what T3 has${files ? ", also with a file" : ""}`, async (t) => {
    const { page, web, box, add, uploaded, standin, between, line, took, tiles } = await start(t, { size: "phone", away: true });
    await page.locator("[data-project=mine]").click();
    await box.fill("Deploy it");
    if (files) { await add(photo()); await uploaded(1); }
    standin.push = () => {};
    between.state.lose = "/send";
    await button(page, "Send").click();
    await line.filter({ hasText: "Not sent." }).waitFor();
    between.state.lose = null;
    assert.equal(took().length, 1);
    await page.evaluate(() => localStorage.setItem("token", "not any more"));
    await page.reload();
    await page.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    await until("no file is kept", async () => !(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes("the page.png"));
    await page.getByRole("textbox").fill(web.phoneCode()!.digits);
    await page.getByRole("button", { name: "Continue" }).click();
    await until("the words are still there", async () => (await box.inputValue()) === "Deploy it");
    await button(page, "Send").click();
    await until("the box is empty", async () => (await box.inputValue()) === "" && (await tiles.count()) === 0);
    assert.equal(took().length, 1);
  });

  test("a message that is the same again is the same message, whatever was added in between", async (t) => {
    const { page, box, add, uploaded, press, unheard, took, line } = await start(t);
    await box.fill("Deploy it");
    const it = await unheard();
    await it.send("taken");
    await add(file("empty.txt", ""));
    await line.filter({ hasText: "“empty.txt” is empty" }).waitFor();
    await add(file("b.txt"));
    await uploaded(1);
    await button(page, "Take off b.txt").click();
    await it.answers();
    await press();
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.deepEqual(took(), [["Deploy it", []]]);
    it.show();
  });

  test("a second try that arrives after the first one leaves nothing to send again", async (t) => {
    const { box, add, uploaded, unheard, took, tiles } = await start(t);
    await box.fill("Look");
    const it = await unheard();
    await it.send("taken");
    await add(file("b.txt"));
    await uploaded(1);
    await it.send("late");
    it.show();
    await until("the words are gone", async () => (await box.inputValue()) === "");
    assert.deepEqual(await tiles.allTextContents(), ["b.txt"]);
    await it.late();
    await until("the file is gone too", async () => (await tiles.count()) === 0);
    assert.deepEqual(took(), [["Look", []], ["Look", ["b.txt"]]]);
  });

  test("a file added just as T3 has lost the others: the message goes, or the page says that it didn't", async (t) => {
    const { page, box, add, uploaded, press, standin, took, line, holdSend, stuck, tiles } = await start(t);
    await box.fill("Look");
    await add(file("a.txt"));
    await uploaded(1);
    standin.files.clear();
    const it = await holdSend(), go = stuck();
    await press();
    await it.isHeld;
    await add(file("b.txt"));
    await until("it's ready to join", async () => (await kept(page)) === 2);
    await it.go();
    await until("it has joined", async () => (await tiles.count()) === 2); // before the other one is there again
    go();
    await uploaded(2);
    assert.equal(took().length, 0);
    assert.equal(await line.textContent(), "Not sent. Your message is still here.");
    await page.unroute("**/send");
    await press();
    await until("sent", () => took().length === 1);
    assert.deepEqual(took(), [["Look", ["a.txt", "b.txt"]]]);
  });

  test("a message that waits for its files still goes when the one before turns up", async (t) => {
    const { box, add, uploaded, press, unheard, took, tiles, going, stuck } = await start(t);
    await box.fill("Look");
    await add(file("a.txt"));
    await uploaded(1);
    const it = await unheard(), go = stuck();
    await it.send("taken");
    await it.answers();
    await add(file("b.txt"));
    await box.fill("And this one");
    await press();
    await going.filter({ hasText: "Sends when" }).waitFor();
    it.show();
    await until("only the new one is left", async () => (await tiles.count()) === 1);
    assert.match((await going.textContent())!, /^Sends when/);
    go();
    await until("sent", () => took().length === 2);
    assert.deepEqual(took(), [["Look", ["a.txt"]], ["And this one", ["b.txt"]]]);
  });

  test("why a file wasn't added stays when the message on its way arrives", async (t) => {
    const { box, add, press, says, line, holdSend } = await start(t);
    await box.fill("First words");
    const it = await holdSend();
    await press();
    await it.isHeld;
    await add(file("empty.txt", ""));
    await line.filter({ hasText: "“empty.txt” is empty" }).waitFor();
    await it.go();
    await says("First words").waitFor();
    await until("the box is empty", async () => (await box.inputValue()) === "");
    assert.match((await line.textContent())!, /“empty.txt” is empty/);
  });

  for (const lose of [false, true]) test(`a file sent about a thread that is settled meanwhile still goes to the coordinator, once${lose ? ", also with T3 gone in between" : ""}`, async (t) => {
    const { page, box, add, press, standin, store, stuck, going, took, tiles, link } = await start(t, { settleEvery: 20, board: (board, standin) => { board.addTask("mine", { title: "Logo", state: "working" }); board.link("mine", 1, standin.work("mine", "worker", new Thread().ask("Draw it.", { from: "agent" }).says("Drawn.").end()), "Draw it."); } });
    standin.threads.get("thread-worker")!.title = "Draw the logo";
    standin.push("worker");
    await page.locator("#lists [data-open=t1]").click();
    await page.locator("#view [data-open=h1]").click();
    await page.locator("#view h1", { hasText: "Draw the logo" }).waitFor();
    await page.getByRole("button", { name: "Write to the coordinator" }).click();
    const go = stuck();
    await add(file("sketch.txt"));
    await box.fill("Like this");
    await press();
    await going.filter({ hasText: "Sends when" }).waitFor();
    store.board.changeTask("mine", 1, { state: "done" });
    await until("the thread is settled", () => standin.took("thread.settle").length === 1);
    if (lose) { standin.problem = new Error("cut"); standin.drop(); await pause(100); standin.problem = null; await until("connected", () => link.status === "connected"); }
    go();
    await until("it's in T3", () => took().length > 0);
    await until("the box is empty", async () => (await box.inputValue()) === "" && (await tiles.count()) === 0);
    await pause(300);
    const [message] = standin.took("message.dispatch");
    assert.deepEqual([took().length, message.threadId, message.text, message.attachments.map((one: any) => one.name)], [1, "thread-mine", "About Draw the logo: Like this", ["sketch.txt"]]);
    assert.deepEqual(standin.took("thread.settle").map(({ threadId }) => threadId), ["thread-worker"], "only the linked thread, and once");
    assert.equal(standin.files.size, 1, "the message has its file");
  });

  test("the browser's storage failing once loses no file", async (t) => {
    const { page, add, uploaded, box, press, says, line } = await start(t);
    await page.evaluate(() => {
      const { get } = IDBObjectStore.prototype;
      let left = 3; // as when an iPhone has closed the connection to it
      IDBObjectStore.prototype.get = function (key) { if (left-- > 0) throw new DOMException("Connection lost", "UnknownError"); return get.call(this, key); };
    });
    await add(file("a.txt"));
    await uploaded(1);
    assert.equal(await line.textContent(), "");
    await box.fill("Look");
    await press();
    await says("Look").waitFor();
  });

  test("Send in a second tab waits for what the first one uploads", async (t) => {
    const { page, context, base, add, box, stuck, going, sent, tiles } = await start(t), go = stuck();
    await add(photo());
    await box.fill("Two tabs");
    await going.filter({ hasText: "Uploading" }).waitFor();
    const second = await context.newPage();
    await second.goto(base);
    await until("the second shows it", async () => (await second.locator("#added li").count()) === 1);
    await second.locator("#send").click();
    await second.locator("#going", { hasText: "Sends when" }).waitFor();
    go();
    await until("sent", () => sent().length > 0);
    await until("both are empty", async () => (await tiles.count()) + (await second.locator("#added li").count()) === 0 && (await box.inputValue()) === "");
  });

  test("a second tab that was too slow for a step still catches up with what's typed", async (t) => {
    const { context, base, box } = await start(t);
    await box.pressSequentially("Two w");
    const second = await context.newPage(), there = second.locator("#text");
    await second.goto(base);
    await until("the second shows it", async () => (await there.inputValue()) === "Two w");
    await there.evaluate((el: HTMLTextAreaElement) => { el.value = "Two "; }); // as Chrome can leave it when the computer is busy
    await box.pressSequentially("indows");
    await until("it has caught up", async () => (await there.inputValue()) === "Two windows");
  });

  test("after T3 has said no for a while, Send works again", async (t) => {
    const { box, add, uploaded, press, standin, line, says } = await start(t);
    await box.fill("Look");
    await add(file("a.txt"));
    await uploaded(1);
    standin.before = (what) => { if (what === "message.dispatch") throw new Declined("T3 has trouble."); };
    await press();
    await line.filter({ hasText: "Not sent. Your message is still here." }).waitFor();
    assert.ok(standin.uploads.length <= 3, `${standin.uploads.length} uploads`);
    standin.before = () => {};
    await press();
    await says("Look").waitFor();
    assert.equal(standin.took("message.dispatch").length, 1);
  });

  test("a file too large for the connection is said, and isn't tried again and again", async (t) => {
    const { page, add, line } = await start(t);
    let asked = 0;
    await page.route("**/upload?*", async (route) => { asked++; await page.evaluate(() => { const { now } = Date; Date.now = () => now() + 295_000; }); await route.abort(); });
    await add(file("a.txt"));
    await line.filter({ hasText: "“a.txt” took longer than 5 minutes, so it didn’t go through. Try again with a faster connection." }).waitFor();
    await pause(1200);
    assert.equal(asked, 1);
  });

  test("a picture in the chat comes back by itself after trouble", async (t) => {
    const thread = new Thread().ask("From T3", { attachments: [{ type: "image", mimeType: "image/png", name: "old.png", id: "thread-old" }] }).says("Seen.").end();
    const { page, standin, view } = await start(t, { before: async (page) => {
      // Only once the page is connected, because it gives its first connection a time too.
      await page.addInitScript(() => { const later = window.setTimeout; window.setTimeout = ((run: () => void, ms?: number) => later(run, ms && ms >= 2000 && ms <= 30_000 && document.querySelector(".project") ? ms / 100 : ms)) as typeof setTimeout; });
      let bad = 9;
      await page.route("**/sent?*", (route) => (bad-- > 0 ? route.fulfill({ status: 502, body: "{}" }) : route.continue()));
    } }, { mine: thread });
    standin.files.set("thread-old", PNG);
    await button(page, "Open old.png").locator("img[src^='blob:']").waitFor();
    assert.equal(await view.locator(".file").count(), 0);
  });

  for (const from of ["from the phone itself", "from the Mac"]) test(`a phone signed out ${from} keeps none of the files`, async (t) => {
    const { page, add, uploaded } = await start(t, { size: "phone", away: true });
    await page.locator("[data-project=mine]").click();
    await add(photo());
    await uploaded(1);
    assert.equal(await kept(page), 1);
    if (from === "from the Mac") {
      await page.evaluate(() => localStorage.setItem("token", "not any more"));
      await page.reload();
    } else {
      await page.locator("#headdots").click();
      await page.getByRole("menuitem", { name: "Devices and alerts" }).click();
      await page.locator(".device button").click();
    }
    await page.getByRole("heading", { name: "Type the code from your Mac" }).waitFor();
    await until("nothing is kept", async () => (await kept(page)) === 0 && !(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes("the page.png"));
  });

  test("a file that doesn't go through is said, and Send tries again", async (t) => {
    const { box, page, add, line, press, says } = await start(t);
    await page.route("**/upload?*", (route) => route.fulfill({ status: 502, body: "{}" }));
    await box.fill("Look");
    await add(file("a.txt"));
    await press();
    await line.filter({ hasText: "“a.txt” didn’t go through. Tap Send to try again." }).waitFor();
    await page.unroute("**/upload?*");
    await press();
    await says("Look").waitFor();
  });

  test("pictures from T3 show small, and large with a tap, and one that's gone shows by its name", async (t) => {
    const at = [{ type: "image", mimeType: "image/png", name: "old.png", id: "thread-old" }, { type: "image", mimeType: "image/png", name: "gone.png", id: "thread-gone" }, { type: "file", mimeType: "application/pdf", name: "plan.pdf", id: "thread-plan" }];
    const { page, view, standin } = await start(t, { before: async () => {} }, { mine: new Thread().ask("From T3", { attachments: at }).says("Seen.").end() });
    await view.locator(".file", { hasText: "gone.png" }).waitFor();
    standin.files.set("thread-old", PNG);
    await page.reload();
    const open = button(page, "Open old.png");
    await open.locator("img[src^='blob:']").waitFor();
    await view.locator(".file", { hasText: "gone.png" }).waitFor();
    assert.equal(await view.locator("a.file", { hasText: "plan.pdf" }).count(), 1);
    const before = await view.evaluate((el) => el.scrollTop);
    await open.press("Enter");
    await page.locator("#large img.loaded").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("aria-label")), "Close");
    await page.keyboard.press("Escape");
    await until("it's closed", async () => (await page.locator("#large").count()) === 0);
    assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("aria-label")), "Open old.png");
    assert.equal(await view.evaluate((el) => el.scrollTop), before);
    await open.click();
    await page.locator("#large img.loaded").click();
    await until("it's closed", async () => (await page.locator("#large").count()) === 0);
  });

  for (const size of ["wide", "phone", "slim", "sideways"] as const) test(`${size}: what's added, on its way, too large and sent`, async (t) => {
    const { page, add, addTooLarge, box, going, tiles, line, press, view, standin } = await start(t, { size, still: true, board: () => {} }, mockup());
    await page.locator("[data-project=postcard]").first().click();
    await page.getByText("So much better already.").waitFor();
    await add(await garden(page), file("the front page.png", readFileSync(PICTURE), "image/png"), file("price list.pdf", "x", "application/pdf"));
    await until("they're there", async () => (await tiles.count()) === 3 && !(await going.isVisible()));
    await box.fill("Can you use these for the front page?");
    assert.deepEqual(await sideways(page), []);
    assert.equal(await page.locator("#added span").last().evaluate((el) => getComputedStyle(el).color), "rgb(31, 42, 68)");
    // What is tapped is as large as a thumb needs, and nothing covers something else.
    for (const [what, least] of [["#added button", 44], ["#add", 36], ["#send", 36]] as const) { const { width, height } = (await page.locator(what).first().boundingBox())!; assert.ok(width >= least && height >= least, `${what} is ${width}x${height}`); }
    await picture(page, `${size}-files-added`);
    // As fast as a phone's connection, so there's something to see.
    const network = await page.context().newCDPSession(page), speed = (perSecond: number) => network.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: perSecond });
    await speed(3 * MB);
    let go = () => {};
    const more = new Promise<void>((resolve) => { go = resolve; });
    standin.taking = (_name, bytes) => { if (bytes > 5 * MB) return more; };
    await add(photo("the logo.png"), file("the plan.pdf", Buffer.alloc(9 * MB, 1), "application/pdf"));
    await until("half of it is there", async () => Number(/(\d+)%/.exec((await going.textContent()) ?? "")?.[1]) >= 45);
    await picture(page, `${size}-files-going`);
    await speed(-1);
    go();
    await until("done", async () => !(await going.isVisible()));
    await addTooLarge("the whole film.mov");
    await line.filter({ hasText: "too large" }).waitFor();
    assert.deepEqual(await sideways(page), []);
    await picture(page, `${size}-files-too-large`);
    await press();
    await view.locator(".msg.me [data-large] img[src]").nth(2).waitFor();
    await until("at the end", async () => (await view.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)) < 2);
    assert.deepEqual(await sideways(page), []);
    assert.equal(standin.uploads.length, 5);
    await picture(page, `${size}-files-sent`);
    await view.locator(".msg.me [data-large]").first().click();
    await page.locator("#large img.loaded").waitFor();
    // It fits, also on a phone on its side, and nothing lies under the button that closes it.
    const seen = (await page.locator("#large img").boundingBox())!, [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(seen.x >= 0 && seen.y >= 0 && seen.x + seen.width <= w && seen.y + seen.height <= h, JSON.stringify(seen));
    await picture(page, `${size}-files-large`);
    await button(page, "Close").click();
  });
});
