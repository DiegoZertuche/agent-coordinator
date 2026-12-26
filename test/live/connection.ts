// 19 checks of T3's connection, through the app's server, and what the chat adds to them.
// Calls a model: about 12 short turns.
//   node test/live/connection.ts [folder]
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { NotAllowed } from "../../src/gate.ts";
import { parts } from "../../src/parts.ts";
import { Store } from "../../src/store.ts";
import { connect } from "../../src/t3.ts";
import * as client from "../../vendor/t3-client/client.js";
import { SIZES, problemsOf, sideways, windowOf, type Size } from "../look.ts";
import { Page, Window, cable } from "./client.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until } from "./throwaway.ts";

const base = ownFolder();
const { note, check, end } = report();
const t3 = await throwaway(join(base, "server"), 3799);
const closing: (() => unknown)[] = [() => t3.stop()];
try {
  const { version } = await t3.start();
  const line = await cable(t3.url);
  closing.unshift(line.close);
  const app = join(base, "app"), window = join(base, "window");
  await t3.pair(app);
  await t3.pair(window);
  const owner = await connect({ t3Url: t3.url, dir: window }), W = new Window(owner);
  closing.unshift(owner.close);

  const store = new Store(app), projectId = await newProject(t3, "live"), cwd = join(t3.work, "live");
  const ids = {} as Record<"shared" | "stop" | "requests" | "drop" | "notes", string>;
  for (const id of ["shared", "stop", "requests", "drop", "notes"] as const) {
    ids[id] = await newThread(owner, projectId, id, { runtimeMode: id === "requests" ? "approval-required" : "full-access" });
    store.addProject({ id, name: id, t3ProjectId: projectId, threadId: ids[id], threadProjectId: projectId });
    await W.watch(ids[id]);
  }
  const unlisted = await newThread(owner, projectId, "UNLISTED-TITLE");
  await W.watch(unlisted);

  /** What T3 sent the app's server, which the page never gets to see. */
  const received: { at: number; threadId: string; after: number | undefined; item: any }[] = [];
  const { link, web, ...whole } = parts({
    store, port: 0, dir: app, homes: join(app, "homes"), user: join(app, "user"), coord: "coord",
    connect: async () => {
      const connection = await connect({ t3Url: line.url, dir: app });
      const { follow } = connection.t3;
      connection.t3.follow = (threadId, after, onItem) => follow(threadId, after, (item) => { received.push({ at: Date.now(), threadId, after, item }); onItem(item); });
      return connection;
    },
  }), url = await web.listen();
  whole.start();
  closing.unshift(async () => { await whole.stop(); store.close(); });
  await until("the app's connection", () => link.status === "connected", 20_000);
  const A = await Page.open(web.signInLink()), B = await Page.open(web.signInLink());
  closing.unshift(() => { A.close(); B.close(); });
  note(`throwaway T3 ${version} on ${t3.url}, the app on ${url}`);
  const settings = (id: string) => { const { modelSelection, runtimeMode, interactionMode } = W.view(id).thread; return JSON.stringify({ modelSelection, runtimeMode, interactionMode }); };
  const settingsBefore = Object.values(ids).map(settings);

  /** 1, 2 and 3: two pages on one thread. */
  const shared = async () => {
    const id = ids.shared;
    await B.send("shared", "Write ten short paragraphs about rivers, with a blank line between them. Begin the first with the word ALPHA.");
    await until("the turn in A", () => A.of("shared")!.mood === "working" && A.has("shared", "ALPHA"));
    check("3 a message sent in window B appears in window A", true);
    await W.queue(id, "Reply with only: QUEUED-OK");
    const waiting = await until("the queued message", () => A.has("shared", "QUEUED-OK"));
    check("also: a message queued in T3's own window shows as waiting", waiting.waiting === "queued");
    await until("both turns to end", () => W.ended(id).length === 2 && A.of("shared")!.mood === "resting");
    const sent = W.view(id).messages.find((message: any) => message.text.includes("ALPHA") && message.role === "user");
    check("1 send while idle: stored as from the user", sent.createdBy === "user" && sent.creationSource === "web", `createdBy=${sent.createdBy}, source=${sent.creationSource}`);
    check("1 queued message got its own reply", A.items("shared").some((item) => item.who === "them" && item.html!.includes("QUEUED-OK")));
    const lengths = A.frames.filter((frame) => frame.id === "shared" && frame.mood === "working").map((frame) => frame.live);
    const growth = lengths.filter((n, i) => n > (lengths[i - 1] ?? 0)).length;
    check("2 reply text grew live, before the run ended", growth >= 3, `${growth} steps`);
    check("2 window A asked the server for nothing while this happened", !A.asked.includes("shared"), "it only listened");

    await A.send("shared", "Run the shell command `sleep 6; echo second`. Afterwards reply with only: PLAIN");
    await until("the tool to run", () => W.view(id).turnItems.some((item: any) => item.type === "command_execution" && item.status === "running"));
    const status = await B.send("shared", "Change of plan: reply with only STEERED-OK instead of PLAIN.");
    const steer = await until("the second message", () => W.view(id).messages.find((message: any) => message.role === "user" && message.text.includes("STEERED-OK")));
    check("1 send while busy: accepted during a run, stored as from the user", status === 204 && Boolean(W.running(id)) && steer.createdBy === "user", `createdBy=${steer.createdBy}`);
    await until("the steered reply", () => A.of("shared")!.mood === "resting" && A.items("shared").some((item) => item.who === "them" && item.html!.includes("STEERED-OK")));
    check("1 steering a running turn", !W.replies(id).includes("PLAIN") && W.view(id).runs.length === 3, `${W.view(id).runs.length} runs for 4 messages, so it joined the running one`);
    let state: any = client.initialThreadStreamState;
    const tool = new Map<string, number>();
    for (const { at, threadId, item } of received) {
      if (threadId !== id) continue;
      state = client.applyThreadStreamItem(state, item);
      for (const row of state.projection?.turnItems ?? []) if (row.type === "command_execution" && !tool.has(row.status)) tool.set(row.status, at);
    }
    const apart = tool.get("completed")! - tool.get("running")!;
    check("2 tool activity arrived live: running, then completed", apart > 2000, `${apart}ms apart, on the server's own connection`);
    check("also: the page got no tool activity", !A.raw.includes("command_execution") && !A.has("shared", "echo second\n"));
    await sleep(300);
    const late = await Page.open(web.signInLink());
    const [a, b, c] = [A, B, late].map((page) => JSON.stringify(page.items("shared")));
    check("3 windows A, B and one opened later show identical history", a === b && a === c, `${A.items("shared").length} messages`);
    late.close();
  };

  /** 4: stopping, with a message waiting behind the stopped turn. */
  const stop = async () => {
    const id = ids.stop;
    await A.send("stop", "Write 40 short paragraphs about the sea, separated by blank lines.");
    await until("some text", () => W.replies(id).length > 50);
    await W.queue(id, "Reply with only: AFTER-STOP");
    await until("the waiting message", () => A.has("stop", "AFTER-STOP")?.waiting === "queued");
    const { runId } = A.of("stop")!, at = Date.now();
    await A.act("stop", "stop", { runId });
    const run = await until("the turn to end", () => W.view(id).runs.find((entry: any) => entry.id === runId && !["running", "starting"].includes(entry.status)));
    check("4 stop a run", run.status === "interrupted", `status=${run.status} after ${Date.now() - at}ms`);
    await until("the note", () => A.has("stop", "Stopped."));
    await sleep(3000);
    check("also: after Stop the queued message waits where the user sees it", A.has("stop", "AFTER-STOP")?.waiting === "held" && A.of("stop")!.mood === "resting");
    await A.act("stop", "resume");
    await until("its reply", () => A.items("stop").some((item) => item.who === "them" && item.html!.includes("AFTER-STOP")));
    check("also: Send now runs it", A.has("stop", "AFTER-STOP")!.waiting === undefined);
  };

  /** 4: approving, denying and answering in T3. The page says that it's needed, then recovers. */
  const requests = async () => {
    const id = ids.requests;
    const pending = (question: boolean) => W.view(id).runtimeRequests.find((request: any) => request.status === "pending" && (request.kind === "user_input") === question);
    for (const [decision, file] of [["accept", "approved.txt"], ["decline", "denied.txt"]] as const) {
      const turns = W.ended(id).length;
      await A.send("requests", `Run exactly this shell command once: \`mkfifo ${file}\`. If it is refused, don't retry; reply DONE.`);
      const request = await until(`the approval for ${file}`, () => pending(false));
      await until("the page to need the user", () => A.of("requests")!.mood === "needs");
      const need = A.need("requests"), before = existsSync(join(cwd, file));
      await W.command(id, { type: "runtime-request.respond", requestId: request.id, decision });
      await until("the turn to end", () => W.ended(id).length > turns && A.of("requests")!.mood === "resting");
      const after = existsSync(join(cwd, file));
      check(`4 ${decision === "accept" ? "approve" : "deny"} a permission request`, !before && after === (decision === "accept"), `page: "${need}", then resting; command ${after ? "ran" : "did not run"}`);
    }
    await A.send("requests", "Use the AskUserQuestion tool to ask me one question, 'Which colour?', with options Teal and Amber. Then reply with only: CHOSEN <my answer>.");
    const request = await until("the question", () => pending(true));
    await until("the page to need the user", () => A.of("requests")!.mood === "needs");
    const need = A.need("requests");
    const item = await until("the question's text", () => W.view(id).turnItems.find((row: any) => row.type === "user_input_request" && row.requestId === request.id));
    await W.command(id, { type: "runtime-request.respond", requestId: request.id, answers: { [item.questions[0].id]: "Amber" } });
    await until("the turn to end", () => W.ended(id).length === 3 && A.of("requests")!.mood === "resting");
    check("4 answer an agent's question", /CHOSEN\W+Amber/i.test(A.text("requests")) && need === "Which colour?", `page: "${need}", then the reply`);
  };

  /** A message sent to the user in the middle of a turn. */
  const notes = async () => {
    await A.send("notes", "Call the send_to_user tool with exactly this message: NOTE-ONE. Then run the shell command `sleep 4`. Then reply with only: NOTE-DONE.");
    await until("the message", () => A.items("notes").some((item) => item.who === "them" && item.html!.includes("NOTE-ONE")));
    const live = A.of("notes")!.mood === "working";
    await until("the reply", () => A.of("notes")!.mood === "resting" && A.items("notes").some((item) => item.who === "them" && item.html!.includes("NOTE-DONE")));
    const late = await Page.open(web.signInLink());
    check("also: a send-to-user message shows during the turn, and after a reload", live && late.items("notes").filter((item) => item.html?.includes("NOTE-ONE")).length === 1);
    late.close();
  };

  /** 5: the app loses T3 in the middle of a reply. Runs last, because the cut hits every thread. */
  const drop = async () => {
    const id = ids.drop, message = randomUUID(), text = "Write 12 short paragraphs about mountains, separated by blank lines, numbered 1 to 12.";
    await A.send("drop", text, message);
    await until("part of the reply", () => (A.items("drop").find((item) => item.live)?.html ?? "").length > 80);
    line.cut();
    await until("the page to notice", () => A.status !== "connected", 10_000);
    const shown = A.text("drop").length, busy = Boolean(W.running(id));
    check("5 the drop was seen, mid-reply", busy, `status ${A.status}, ${shown} characters still shown`);
    const offline = randomUUID();
    check("also: a message sent while cut off is refused, so it stays in the box", (await A.send("drop", "Reply with only: SENT-AGAIN", offline)) === 502);
    await W.queue(id, "Reply with only: SENT-DURING-OUTAGE");
    const reach = W.replies(id).length;
    await until("T3 to move on", () => W.replies(id).length > reach + 100);
    const from = received.length;
    line.mend();
    await until("the page to recover", () => A.status === "connected", 20_000);
    // The page can't know if its message arrived, so it repeats it with the same ID.
    const repeat = await A.send("drop", text, message);
    const again = [await A.send("drop", "Reply with only: SENT-AGAIN", offline), await A.send("drop", "Reply with only: SENT-AGAIN", offline)];
    await until("everything to end", () => !W.running(id) && !W.view(id).runs.some((run: any) => run.status === "queued") && A.of("drop")!.mood === "resting" && W.replies(id).includes("SENT-DURING-OUTAGE"));
    await sleep(1000);
    const later = received.slice(from).filter((entry) => entry.threadId === id);
    check("5 resumed from the last position, without reloading history", later.length > 0 && later.every((entry) => entry.after !== undefined && entry.item.kind !== "snapshot"), `resumed after #${later[0]?.after}`);
    const late = await Page.open(web.signInLink());
    const fresh = new Window(owner);
    await fresh.watch(id);
    const same = (view: any) => JSON.stringify(view.messages.map((entry: any) => [entry.id, entry.text]).sort());
    const copy = client.applyThreadStreamItem;
    let mine: any = client.initialThreadStreamState;
    for (const entry of received) if (entry.threadId === id) mine = copy(mine, entry.item);
    check("5 nothing missing or repeated after reconnecting", same(mine.projection) === same(fresh.view(id)) && JSON.stringify(A.items("drop")) === JSON.stringify(late.items("drop")), `${fresh.view(id).messages.length} messages, ${fresh.replies(id).length} characters`);
    check("5 the message sent during the outage is there", Boolean(A.has("drop", "SENT-DURING-OUTAGE")));
    const count = (text: string) => fresh.view(id).messages.filter((entry: any) => entry.role === "user" && entry.text === text).length;
    check("5 repeating a send with the same IDs doesn't duplicate it", repeat === 204 && again.every((status) => status === 204) && count(text) === 1 && count("Reply with only: SENT-AGAIN") === 1);
    late.close();
  };

  const settle = async (parts: Record<string, () => Promise<void>>) => {
    const results = await Promise.allSettled(Object.values(parts).map((part) => part()));
    results.forEach((result, i) => { if (result.status === "rejected") check(`${Object.keys(parts)[i]} ran to the end`, false, String(result.reason?.message ?? result.reason)); });
  };
  await settle({ shared, stop, requests, notes });
  await settle({ drop });

  // Another thread of the same T3, even in the same T3 project.
  const statuses = [await A.act(unlisted, "send", { id: randomUUID(), text: "No" }), await A.act(unlisted, "older"), await A.act(unlisted, "seen", { at: new Date().toISOString() })];
  const refused = await link.gate.send(unlisted, { id: randomUUID(), text: "No" }).then(() => false, (error) => error instanceof NotAllowed);
  check("also: a thread that isn't on the list is refused by the server", statuses.every((status) => status === 404) && refused && W.view(unlisted).messages.length === 0 && !(A.raw + B.raw).includes("UNLISTED") && !A.raw.includes(unlisted));
  check("also: model, effort, permission mode and interaction mode are as before", JSON.stringify(Object.values(ids).map(settings)) === JSON.stringify(settingsBefore), settingsBefore[0]);

  // The real page, once, on the real thing.
  const browser = await chromium.launch({ channel: "chrome" });
  closing.unshift(() => browser.close());
  const looks = await Promise.all((Object.keys(SIZES) as Size[]).map(async (size) => {
    const context = await browser.newContext(windowOf(size)), page = await context.newPage(), problems = problemsOf(page, url);
    await page.goto(web.signInLink());
    await page.locator("[data-project=shared]").click();
    await page.locator(".msg.them", { hasText: "STEERED-OK" }).waitFor();
    const wide = await sideways(page);
    if (size === "phone") {
      await page.locator("#text").fill("Reply with only: FROM-THE-PHONE");
      await page.locator("#send").tap();
      await page.locator(".typing").waitFor();
      await page.locator(".msg.them", { hasText: "FROM-THE-PHONE" }).waitFor({ timeout: 60_000 });
    }
    await page.screenshot({ path: join(base, `${size}.png`) });
    return [size, ...problems, ...wide];
  }));
  check("also: the page in Chrome at every size, and a message from it gets a reply", looks.every((found) => found.length === 1), looks.map((found) => found.join(": ")).join(", "));

  const records = join(homedir(), ".claude/projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  const files = existsSync(records) ? readdirSync(records).filter((file) => file.endsWith(".jsonl")) : [];
  const given = files.map((file) => readFileSync(join(records, file), "utf8")).join("\n");
  check("1 the model gets no 'came through T3 Code's tools' note", given.includes("QUEUED-OK") && given.includes("STEERED-OK") && !given.includes("came through T3 Code"), `searched ${files.length} session records`);
  note(`session records: ${records}`);
} catch (error) {
  check("ran to the end", false, String((error as Error).stack));
} finally {
  for (const close of closing) await close();
}
end();
process.exit();
