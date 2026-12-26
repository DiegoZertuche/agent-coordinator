// An update of T3 on the same data, with a coordinator, a linked thread that waits, a question, a queued and a held message.
// Costs nothing: a stand-in for the model. About a minute.
//   node test/live/update.ts [folder] <the t3 command to update to>
// It starts with the installed `t3`, or the one in T3_UNDER_TEST. The same T3 twice shows what a plain restart does.
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { ROOT, set } from "./app.ts";
import { Page, Window } from "./client.ts";
import { model } from "./model.ts";
import { T3, newProject, newThread, ownFolder, report, until, words } from "./throwaway.ts";

const { note, check, end } = report();
const base = ownFolder(), [NEXT] = words, TURNS = 13;
if (!NEXT) throw new Error("Which t3 command should it update to?");

async function world(name: "off" | "on", t3Port: number, appPort: number) {
  const place = join(base, name);
  mkdirSync(place, { recursive: true });
  const flag = join(place, "go");
  const fake = await model(place, ({ last }) =>
    last.includes("RESULT") ? "Done."
    : last.includes("WORK-ON") ? { tool: "Bash", input: { command: `while [ ! -e '${flag}' ]; do sleep 0.05; done`, description: "Work", timeout: 600_000 } }
    : last.includes("ASK-ME") ? { tool: "AskUserQuestion", input: { questions: [{ question: "Which size?", header: "Size", multiSelect: false, options: [{ label: "Small", description: "s" }, { label: "Large", description: "l" }] }] } }
    : last.includes("TOUCH-IT") ? { tool: "Bash", input: { command: "touch touched.txt", description: "Touch a file" } }
    : last.includes("Say hello") ? "Hi, I’m looking after it."
    : /SAY-(\w+)/.test(last) ? `HEARD-${/SAY-(\w+)/.exec(last)![1]}` : "Nothing for you.");
  const app = await set(place, t3Port, appPort, fake), { t3, dir, finish, start, stopApp, coord, keyless, said, stop } = app;
  let { owner, W } = app, page: Page | undefined;
  /** T3's command, as the app calls it. */
  const useCommand = (command: string) => writeFileSync(join(place, "t3"), `#!/bin/sh\nexec '${command}' "$@" --base-dir '${t3.data}'\n`, { mode: 0o755 });
  const key = () => JSON.stringify(JSON.parse(readFileSync(join(dir, "t3-device.json"), "utf8")).key);
  const say = (what: string, ok: boolean, detail = "") => check(`${name}: ${what}`, ok, detail);
  try {
    const make = async (title: string) => {
      const low = title.toLowerCase(), home = await newProject(t3, `${low}-home`), work = await newProject(t3, low), thread = await newThread(owner, home, `${title} (coordinator)`);
      await W.watch(thread);
      const added = await finish(ROOT, "add", "--name", title, "--thread", thread, "--project", work);
      if (added.code !== 0) throw new Error(added.text);
      return { home, work, thread, place: join(t3.work, `${low}-home`), id: "" };
    };
    const juniper = await make("Juniper"), postcard = await make("Postcard");
    const asks = await newThread(owner, juniper.work, "Asks"), wants = await newThread(owner, juniper.work, "Wants", { runtimeMode: "approval-required" });
    for (const thread of [asks, wants]) await W.watch(thread);
    const link = await start();
    page = await Page.open(link);
    await until("the projects", () => page!.projects().length === 2 && page!.projects().every((id) => page!.of(id)!.loaded), 40_000);
    for (const one of [juniper, postcard]) one.id = page.projects().find((id) => page!.of(id)!.name.toLowerCase() === one.place.split("/").at(-1)!.replace("-home", ""))!;
    const ends = (thread: string, count: number) => until(`turn ${count}`, () => W.ended(thread).length === count && !W.running(thread), 40_000);
    for (let i = 1; i <= TURNS; i++) { await page.send(juniper.id, `SAY-${i}`); await ends(juniper.thread, i); }

    for (const args of [["add", "Welcome page"], ["link", "t1", asks, "--asked", "Ask."], ["link", "t1", wants, "--asked", "Want."]]) await coord(juniper.place, ...args);
    await W.send(asks, "ASK-ME");
    await W.send(wants, "TOUCH-IT");
    await page.send(juniper.id, "WORK-ON");
    await page.send(postcard.id, "WORK-ON");
    // Not only started: before Claude has the message, T3 would hand the whole chat over as text later.
    await until("both to work", () => [juniper, postcard].every(({ id }) => page!.of(id)!.runId !== null) && fake.asked.filter(({ last }) => last.includes("WORK-ON")).length >= 2, 40_000);
    await W.queue(juniper.thread, "SAY-QUEUED");
    await W.queue(postcard.thread, "SAY-HELD");
    await until("both to wait", () => page!.has(juniper.id, "SAY-QUEUED")?.waiting === "queued" && page!.has(postcard.id, "SAY-HELD")?.waiting === "queued", 20_000);
    await page.act(postcard.id, "stop", { runId: page.of(postcard.id)!.runId });
    await until("the hold", () => page!.has(postcard.id, "SAY-HELD")?.waiting === "held", 20_000);
    // Asked last: an open question steps aside once the user has written something.
    await coord(juniper.place, "ask", "t1", "Is it blue?", "--why", "Both fit.", "--answer", "Yes", "--answer", "No");
    await coord(postcard.place, "tell", "Juniper", "NOTE-WAITS");
    await until("the cards", () => page!.of(juniper.id)!.cards.length === 3, 40_000);
    /** The chat as it stands on the page. */
    const chat = (id: string) => page!.items(id).map((item) => `${item.who}: ${(item.text ?? item.html)!.replace(/<[^>]+>/g, "").trim()}${item.waiting ? ` (${item.waiting})` : ""}`);
    const texts = (id: string) => JSON.stringify(chat(id)), cards = () => page!.of(juniper.id)!.cards;
    const all = Array.from({ length: TURNS }, (_, i) => [`me: SAY-${i + 1}`, `them: HEARD-${i + 1}`]).flat();
    const connected = () => until("the connection", () => page!.status === "connected" && page!.projects().length === 2 && page!.projects().every((id) => page!.of(id)!.loaded), 60_000);
    /** T3's own view has to start again after T3 did. */
    const look = async () => {
      owner = await connect({ t3Url: t3.url, dir: join(place, "window") });
      W = new Window(owner);
      for (const thread of [juniper.thread, postcard.thread, asks, wants]) await W.watch(thread);
    };
    const was = key(), asked = cards().map(({ id }) => id), copy = join(place, "t3-before");
    say("before: the whole chat, three cards, a message that waits and one on hold", texts(juniper.id) === JSON.stringify([...all, "me: WORK-ON", "me: SAY-QUEUED (queued)"]) && chat(postcard.id).at(-1) === "me: SAY-HELD (held)");

    if (name === "off") { page.close(); await stopApp(); }
    await owner.close().catch(() => {});
    await t3.stop();
    if (name === "on") await until("the page to say so", () => page!.status === "offline", 20_000);
    cpSync(t3.data, copy, { recursive: true });
    const { version } = await t3.start(NEXT);
    note(`${name}: updated to T3 ${version}`);
    useCommand(NEXT);
    if (name === "off") page = await Page.open(await start());
    await connected();
    await look();
    say("it's connected by itself, with the same key, and without a line about the version", key() === was && page.versionNote === null, `T3 ${version}`);
    while (page.of(juniper.id)!.hasOlder) await page.act(juniper.id, "older");
    say("the whole chat is there, each message once and in order", texts(juniper.id).startsWith(JSON.stringify([...all, "me: WORK-ON", "note: Stopped."]).slice(0, -1)), chat(juniper.id).slice(-4).join(" / "));
    say("both messages that waited are there, on hold", [chat(juniper.id).at(-1), chat(postcard.id).at(-1)].join() === "me: SAY-QUEUED (held),me: SAY-HELD (held)");
    say("the question and T3's own question are the same cards", JSON.stringify(cards().map(({ id }) => id)) === JSON.stringify(asked.slice(0, 2)), cards().map(({ question }) => question).join(" / "));
    say("the permission request is over, because the turn that asked is", W.view(wants).runtimeRequests.every((request: any) => request.status !== "pending") && W.ended(wants).length === 1, W.ended(wants)[0]?.status);
    writeFileSync(flag, "");

    // Everything goes on from there.
    const mine = (thread: string, text: string) => W.view(thread).messages.filter((message: any) => message.createdBy === "user" && message.text === text).length;
    await until("the turn T3 resumed", () => !W.running(juniper.thread), 40_000);
    await page.act(juniper.id, "answer", { card: asked[1], pick: 1 });
    await until("the answer in the thread", () => mine(asks, "Which size?\nLarge") > 0, 20_000);
    await until("its turn", () => !W.running(asks) && W.ended(asks).length === 2, 40_000);
    say("T3's question can still be answered from its card, and the thread goes on", cards().length === 1 && mine(asks, "Which size?\nLarge") === 1, W.view(asks).messages.slice(-2).map((message: any) => `${message.createdBy}: ${message.text}`).join(" / "));
    for (const [one, text] of [[juniper, "SAY-QUEUED"], [postcard, "SAY-HELD"]] as const) {
      await page.act(one.id, "resume");
      await until(`the reply to ${text}`, () => page!.has(one.id, text.replace("SAY", "HEARD")), 40_000);
    }
    say("the messages on hold run once the user goes on, once each", mine(juniper.thread, "SAY-QUEUED") === 1 && mine(postcard.thread, "SAY-HELD") === 1);
    await until("the note", () => page!.has(juniper.id, "NOTE-WAITS"), 40_000);
    await page.act(juniper.id, "answer", { card: asked[0], pick: 0 });
    await until("the answer", () => mine(juniper.thread, "Welcome page: Yes") === 1, 30_000);
    await until("the coordinator to rest", () => !W.running(juniper.thread), 40_000);
    await page.send(juniper.id, "SAY-AFTER");
    await until("the reply", () => page!.has(juniper.id, "HEARD-AFTER"), 40_000);
    say("a tap on the question and a new message arrive once", mine(juniper.thread, "Welcome page: Yes") === 1 && mine(juniper.thread, "SAY-AFTER") === 1 && cards().length === 0);
    say("the message from the other coordinator that waited came once, and not as the user", page.items(juniper.id).filter((item) => item.who === "from").length === 1 && W.view(juniper.thread).messages.filter((message: any) => message.text.includes("NOTE-WAITS") && message.createdBy !== "user").length === 1);
    await W.send(wants, "TOUCH-IT");
    const allow = await until("the permission card", () => cards().find((card) => card.kind === "allow"), 40_000);
    await page.act(juniper.id, "answer", { card: allow.id, pick: 0 });
    await until("the command", () => existsSync(join(t3.work, "juniper", "touched.txt")), 20_000);
    say("a new permission request is allowed from the page", allow.detail![0].text === "touch touched.txt");
    const id = randomUUID();
    await page.post("new", { id, name: "Picnic", purpose: "Plan picnics.", folder: join(place, "Projects", "Picnic") });
    await until("the hello", () => page!.of(id) && page!.has(id, "looking after it"), 60_000);
    say("New project works", page.feed.setups.length === 0, page.items(id).map((item) => item.who).join());

    // And back again: the old T3 with the copy from before.
    if (name === "on") {
      await owner.close().catch(() => {});
      await t3.stop();
      await until("the page to say so", () => page!.status === "offline", 20_000);
      renameSync(t3.data, join(place, "t3-after"));
      renameSync(copy, t3.data);
      const { version: old } = await t3.start(T3);
      useCommand(T3);
      await until("the connection", () => page!.status === "connected", 60_000);
      await look();
      await until("the chat as it was", () => texts(juniper.id).endsWith('"me: SAY-QUEUED (held)"]') && !page!.has(juniper.id, "SAY-AFTER"), 40_000);
      say("back on the old T3 with the copy: connected by itself, and the chat is as it was", key() === was && page.versionNote === null, `T3 ${old}: ${chat(juniper.id).slice(-3).join(" / ")}`);
      say("the new project, which that copy doesn't know, is said to be gone", page.of(id)!.refused === "gone", String(page.of(id)!.refused));
      await until("the turn T3 resumed", () => !W.running(juniper.thread), 40_000);
      await page.act(juniper.id, "resume");
      await until("the reply", () => page!.has(juniper.id, "HEARD-QUEUED"), 40_000);
      await page.send(juniper.id, "SAY-BACK");
      await until("the reply", () => page!.has(juniper.id, "HEARD-BACK"), 40_000);
      say("and it goes on there", mine(juniper.thread, "SAY-BACK") === 1);
    }
    say("the key for T3 is in nothing the page got, nor in what the app printed", keyless(page.raw));
  } catch (error) {
    say("ran to the end", false, `${(error as Error).stack}\n${said.text.slice(-1500)}`);
  } finally {
    page?.close();
    await owner.close().catch(() => {});
    await stop();
    fake.close();
  }
}

await Promise.all([world("off", 3783, 4767), world("on", 3782, 4768)]);
end();
process.exit();
