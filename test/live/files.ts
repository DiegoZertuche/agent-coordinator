// Pictures and files from the real page to the model, on a throwaway T3 with the app as a user runs it: T3 stopped and the app
// killed in the middle of an upload, T3's answer lost, files T3 has no more, and a thread settled while a file about it is on its way.
//   node test/live/files.ts [folder]    a stand-in for the model, so it costs nothing: about 40 seconds
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { connect } from "../../src/t3.ts";
import { Store } from "../../src/store.ts";
import { problemsOf } from "../look.ts";
import { ROOT, set } from "./app.ts";
import { Window, cable } from "./client.ts";
import { model } from "./model.ts";
import { newProject, newThread, ownFolder, report, sleep, until } from "./throwaway.ts";

const { check, note, end } = report(), MB = 1024 * 1024;
const base = ownFolder(), hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const flag = join(base, "go");
const fake = await model(base, ({ last }) => (last.includes("RESULT") ? "Done." : last.includes("WORK") ? { tool: "Bash", input: { command: `while [ ! -e '${flag}' ]; do sleep 0.05; done`, description: "Work" } } : "Fine."));
const { t3, home, dir, finish, start, stopApp, stop, said, keyless, coord, ...app } = await set(join(base, "files"), 3778, 4771, fake), browser = await chromium.launch({ channel: "chrome" });
let owner = app.owner, W = app.W, line: Awaited<ReturnType<typeof cable>> | undefined;
try {
  const project = await newProject(t3, "juniper"), thread = await newThread(owner, project, "Juniper (coordinator)", { runtimeMode: "full-access" });
  await W.watch(thread);
  const added = await finish(ROOT, "add", "--name", "Juniper", "--thread", thread);
  if (added.code !== 0) throw new Error(added.text);
  line = await cable(t3.url);
  const open = () => start({ COORDINATOR_T3_URL: line!.url }), link = await open(), context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await context.newPage(), problems = problemsOf(page, new URL(link).origin);
  let answers = ""; // everything the page got as text
  page.on("response", (response) => { if (!response.url().includes("/api/live") && !response.url().includes("/sent?")) response.text().then((text) => { answers += text; }, () => {}); });
  await page.goto(link);
  const box = page.locator("#text"), send = page.getByRole("button", { name: "Send", exact: true }), going = page.locator("#going"), add = (...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.locator("#pick").setInputFiles(files);
  const mine = (text: string) => W.view(thread).messages.filter((message: any) => message.role === "user" && message.text.includes(text)), rest = (n: number) => until("the turn's end", () => W.ended(thread).length >= n && !W.running(thread), 40_000);
  const stored = () => readdirSync(join(t3.data, "userdata", "attachments")), fileOf = (id: string) => readFileSync(join(t3.data, "userdata", "attachments", stored().find((name) => name.startsWith(id))!));
  const there = async () => until("everything uploaded", async () => (await page.locator("#added li").count()) > 0 && !(await going.isVisible()), 30_000);
  /** As over a phone's connection, so there's a middle. One session, because each keeps a limit of its own. */
  const network = await context.newCDPSession(page), slow = (perSecond: number) => network.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: perSecond });
  const again = async () => { await owner.close().catch(() => {}); owner = await connect({ t3Url: t3.url, dir: join(home, "window") }); W = new Window(owner); await W.watch(thread); };
  await box.waitFor();
  const png = readFileSync(join(ROOT, "page/icon-512.png")), list = Buffer.from("three apples, two pears\n");

  await add({ name: "the logo.png", mimeType: "image/png", buffer: png }, { name: "nöte <b> \"x\".txt", mimeType: "text/plain", buffer: list });
  await there();
  await box.fill("FIRST look at these");
  await send.click();
  await rest(1);
  const [first] = mine("FIRST"), heard = fake.asked.find(({ last }) => last.includes("FIRST"))!;
  check("both are in T3, byte for byte", first.attachments.length === 2 && hash(fileOf(first.attachments[0].id)) === hash(png) && hash(fileOf(first.attachments[1].id)) === hash(list), JSON.stringify(first.attachments.map((one: any) => [one.type, one.name, one.mimeType])));
  check("the model gets the picture itself, and the path of the file", heard.all.includes('"media_type":"image/png"') && heard.all.includes(png.toString("base64").slice(0, 200)) && heard.all.includes(first.attachments[1].id));
  await page.locator(".msg.me [data-large] img[src^='blob:']").waitFor();
  await until("T3 to let go of its first copies", () => !stored().some((name) => name.startsWith("pending")), 5_000);
  check("T3 keeps one copy of each", stored().length === 2, stored().length.toString());
  await page.reload();
  await page.locator(".msg.me [data-large] img[src^='blob:']").waitFor();
  await page.locator(".msg.me [data-large]").click();
  await page.locator("#large img.loaded").waitFor();
  check("after a reload the page gets the picture from T3, also large", (await page.locator("#large img").evaluate((img: HTMLImageElement) => img.naturalWidth)) === 512);
  await page.keyboard.press("Escape");

  // T3's own window sends one, and one without words comes from here while the coordinator works.
  const bytes = async function* () { yield png; }, id = await owner.t3.upload({ picture: true, name: "from T3.png", type: "image/png", size: png.length }, bytes());
  await W.send(thread, "WORK on SECOND", { attachments: [{ type: "image", id, name: "from T3.png", mimeType: "image/png", sizeBytes: png.length }], deliveryIntent: "auto", dispatchMode: { type: "start_immediately" } });
  await page.getByRole("button", { name: "Open from T3.png" }).locator("img[src^='blob:']").waitFor();
  check("a picture that was sent in T3 shows here", true);
  await until("the turn to work", () => fake.asked.some(({ last }) => last.includes("SECOND")), 30_000);
  await add({ name: "alone.png", mimeType: "image/png", buffer: png });
  await there();
  await send.click();
  await until("it in T3", () => W.view(thread).messages.some((message: any) => message.attachments?.[0]?.name === "alone.png"), 10_000);
  const alone = page.locator(".msg.me", { has: page.getByRole("button", { name: "Open alone.png" }) });
  await alone.waitFor();
  check("one without words arrives during a turn, and shows without T3's own words for it", !(await alone.textContent())!.includes("attached"), W.view(thread).messages.find((message: any) => message.attachments?.[0]?.name === "alone.png").text.slice(0, 60));
  writeFileSync(flag, "");
  await until("the turns to end", () => !W.running(thread) && W.ended(thread).length >= 2, 40_000);

  // 12 MB at 4 MB/s. In the middle T3 stops, and later the app is killed.
  await slow(4 * MB);
  const large = Buffer.alloc(12 * MB);
  for (let i = 0; i < large.length; i += 4) large.writeUInt32LE(i, i);
  const middle = () => until("the middle", async () => { const part = Number(/(\d+)%/.exec((await going.textContent()) ?? "")?.[1]); return part > 15 && part < 85; }, 20_000);
  await add({ name: "large one.bin", mimeType: "", buffer: large });
  await box.fill("THIRD while T3 stops");
  await send.click();
  await middle();
  await t3.stop();
  note(`T3 stopped at ${(await going.textContent())!}`);
  await sleep(1_000);
  await t3.start();
  await again();
  await until("it in T3", () => mine("THIRD").length > 0, 40_000);
  check("T3 stopped in the middle: it went on by itself, whole, and once", mine("THIRD").length === 1 && hash(fileOf(mine("THIRD")[0].attachments[0].id)) === hash(large));
  await until("the turn's end", () => !W.running(thread), 40_000);

  await add({ name: "large two.bin", mimeType: "", buffer: large });
  await box.fill("FOURTH while the app dies");
  await send.click();
  await middle();
  await stopApp("SIGKILL");
  note(`the app was killed at ${(await going.textContent())!}`);
  await sleep(500);
  await open();
  await until("it in T3", () => mine("FOURTH").length > 0, 40_000);
  await sleep(500);
  check("the app killed in the middle: the open page goes on by itself, whole, and once", mine("FOURTH").length === 1 && hash(fileOf(mine("FOURTH")[0].attachments[0].id)) === hash(large));
  await until("the turn's end", () => !W.running(thread), 40_000);

  await slow(-1);
  await add({ name: "kept.txt", mimeType: "text/plain", buffer: list });
  await there();
  await box.fill("FIFTH after a new start");
  await stopApp("SIGKILL");
  await open();
  await page.reload();
  await until("the page to be back", async () => (await box.inputValue()) === "FIFTH after a new start" && (await page.locator("#added li").count()) === 1, 20_000);
  await until("the connection", async () => (await page.locator("#line").textContent()) === "", 20_000);
  await send.click();
  await until("it in T3", () => mine("FIFTH").length > 0, 20_000);
  check("the app and the page start again before Send: the words and the file are still there, and go once", mine("FIFTH").length === 1 && hash(fileOf(mine("FIFTH")[0].attachments[0].id)) === hash(list));
  await until("the turn's end", () => !W.running(thread), 40_000);

  await add({ name: "answer.txt", mimeType: "text/plain", buffer: list });
  await there();
  await box.fill("SIXTH with its answer lost");
  const lost = line.loseAnswerTo('"message.dispatch"');
  await send.click();
  await lost;
  await until("it in T3", () => mine("SIXTH").length > 0, 10_000);
  line.cut();
  await sleep(300);
  line.mend();
  await until("the box to be empty", async () => (await box.inputValue()) === "" && (await page.locator("#added li").count()) === 0, 40_000);
  await sleep(500);
  check("T3's answer lost: it's there once, and the box is empty", mine("SIXTH").length === 1 && (await page.locator(".msg.me", { hasText: "SIXTH" }).count()) === 1);

  // The user writes about a thread, and its task gets done while the file goes. The app looks for such threads every 10 seconds.
  // At the end, because Chrome keeps the slow speed on a connection it has.
  const worker = await newThread(owner, project, "Draw the logo"), cwd = join(t3.work, "juniper"), ink = Buffer.alloc(9 * MB, 5);
  await W.watch(worker);
  await W.send(worker, "Draw it");
  await until("the thread's turn to end", () => W.ended(worker).length >= 1 && !W.running(worker), 40_000);
  for (const args of [["add", "Logo", "--working"], ["link", "t1", worker, "--asked", "Draw it."]]) { const { code, text } = await coord(cwd, ...args); if (code !== 0) throw new Error(text); }
  await page.locator("#lists [data-open=t1]").click();
  await page.locator("#view [data-open=h1]").click();
  await page.getByRole("button", { name: "Write to the coordinator" }).click();
  await slow(0.55 * MB);
  await add({ name: "ink.bin", mimeType: "", buffer: ink });
  await box.fill("ABOUT it");
  await send.click();
  await going.filter({ hasText: "Sends when" }).waitFor();
  await coord(cwd, "change", "t1", "--state", "done");
  const standing = async (id: string) => ((await owner.t3.threads(true)).find((one) => one.id === id) as any)?.settledOverride ?? null;
  await until("the thread to be settled", async () => (await standing(worker)) === "settled", 15_000);
  note(`the thread was settled at ${(await going.textContent())!}`);
  const early = mine("ABOUT").length === 0;
  await slow(-1);
  await until("it in T3", () => mine("ABOUT").length > 0, 30_000);
  await until("the box to be empty", async () => (await box.inputValue()) === "" && (await page.locator("#added li").count()) === 0, 10_000);
  check("a file about a thread that's settled meanwhile gets to the coordinator, whole, and once", early && mine("ABOUT").length === 1 && mine("ABOUT")[0].text === "About Draw the logo: ABOUT it" && hash(fileOf(mine("ABOUT")[0].attachments[0].id)) === hash(ink), mine("ABOUT")[0].text);
  await until("the turn's end", () => !W.running(thread), 40_000);
  check("the coordinator isn't settled, and the thread stays so", (await standing(thread)) === null && (await standing(worker)) === "settled");

  const kept = JSON.stringify(readdirSync(dir)), store = new Store(dir);
  store.close();
  check("the app keeps no file of its own for them", !/large|logo|answer|note/.test(kept) && readdirSync(dir).length < 12, kept);
  check("the key for T3 and T3's addresses for files are in nothing the page got, nor in what the app printed", keyless(answers) && !/api\/(attachments|assets)\/|pending-/.test(answers + said.text));
  check("no errors on the page, and nothing from outside", problems.length === 0, problems.join("; "));
} catch (error) {
  check("the check ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
} finally {
  await browser.close();
  line?.close();
  await owner.close().catch(() => {});
  await stop();
  fake.close();
}
end();
process.exit();
