// What T3 does with a thread that is snoozed over this app's connection. Calls a model: 6 very short turns.
//   node test/live/snooze.ts [folder] [only this part]
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { Window } from "./client.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until, words } from "./throwaway.ts";

const base = ownFolder(), [only] = words;
const { note, check, end } = report();
const t3 = await throwaway(join(base, "server"), 3795);
let connection: Awaited<ReturnType<typeof connect>> | undefined;
try {
  await t3.start();
  await t3.pair(join(base, "app"));
  connection = await connect({ t3Url: t3.url, dir: join(base, "app") });
  const W = new Window(connection), projectId = await newProject(t3, "snooze"), start = Date.now();
  const ms = (date: any) => (date == null ? null : date.epochMilliseconds as number);
  const clock = (date: any) => (date == null ? "none" : `${((ms(date)! - start) / 1000).toFixed(1)}s`);
  const thread = async (title: string) => { const id = await newThread(connection!, projectId, title); await W.watch(id); return id; };
  const work = async (id: string, seconds: number) => {
    await W.send(id, `Run the shell command \`sleep ${seconds}\`. Then reply with only: DONE`);
    await until("the turn", () => W.view(id).turnItems.some((item: any) => item.type === "command_execution"));
  };
  const snooze = (id: string, seconds: number) => W.command(id, { type: "thread.snooze", snoozedUntil: new Date(Date.now() + seconds * 1000).toISOString() });
  const done = (id: string) => until("the turn to end", () => W.ended(id).length > 0 && !W.running(id));

  const silent = (id: string) => W.silent(id);
  const tell = (what: string, id: string) => {
    const { snoozedUntil, snoozedAt } = W.view(id).thread;
    note(`${what}: now ${((Date.now() - start) / 1000).toFixed(1)}s, snoozedAt ${clock(snoozedAt)}, snoozedUntil ${clock(snoozedUntil)}, last turn ended ${clock(W.ended(id).at(-1)?.completedAt)}, snoozedCompletion would be ${silent(id)}`);
  };
  const snoozed = (id: string) => W.view(id).thread.snoozedUntil != null;

  const runsOut = async () => {
    const id = await thread("runs out");
    await work(id, 8);
    await snooze(id, 30);
    await until("the snooze", () => snoozed(id), 5_000);
    tell("runs out, during the turn", id);
    check("a running thread can be snoozed over this connection", Boolean(W.running(id)));
    await done(id);
    tell("runs out, after the turn", id);
    check("a turn that ends inside the snooze doesn't end the snooze, and counts as silent", snoozed(id) && silent(id));
    const wakes = ms(W.view(id).thread.snoozedUntil)!;
    await sleep(wakes - Date.now() - 1_000);
    const { sequence } = W.state(id);
    await sleep(6_000);
    tell("runs out, 5s after the wake time", id);
    check("ending 1, it runs out by itself: T3 sends no event, the fields stay, and it stays silent", W.state(id).sequence === sequence && snoozed(id) && silent(id));
  };
  const ended = async (name: string, wake: (id: string) => Promise<void>) => {
    const id = await thread(name);
    await work(id, 5);
    await snooze(id, 300);
    await done(id);
    tell(`${name}, before`, id);
    const before = silent(id);
    await wake(id);
    await sleep(1_000);
    tell(`${name}, after`, id);
    return { id, before, after: silent(id) };
  };
  const unsnooze = async () => {
    const { id, before, after } = await ended("unsnooze", (id) => W.command(id, { type: "thread.unsnooze", reason: "user" }));
    check("ending 2, thread.unsnooze: the fields are emptied, and the ended turn no longer counts as silent", before && !after && !snoozed(id));
  };
  const shorter = async () => {
    const { id, before, after } = await ended("shorter snooze", (id) => snooze(id, 2));
    check("ending 3, a new and shorter snooze: it starts after the turn's end, so the turn no longer counts as silent", before && !after && snoozed(id));
    await sleep(3_000);
    tell("shorter snooze, after its wake time", id);
    check("ending 3 after its wake time: still not silent", !silent(id));
  };
  const message = async () => {
    const id = await thread("message");
    await work(id, 8);
    await snooze(id, 300);
    await until("the snooze", () => snoozed(id), 5_000);
    await W.send(id, "Reply with only: STEERED");
    await until("the message", () => W.view(id).messages.some((entry: any) => entry.text.includes("STEERED")));
    await sleep(500);
    tell("message from the user in the middle", id);
    check("a message from the user ends the snooze", !snoozed(id));
    await done(id);
  };
  const queued = async () => {
    const id = await thread("queued");
    await work(id, 8);
    await W.queue(id, "Reply with only: QUEUED");
    const refused = await snooze(id, 300).then(() => "accepted", (error) => String(error?.message ?? error));
    note(`queued message, then snooze: ${refused.slice(0, 160)}`);
    check("a thread with a queued message from the user can't be snoozed", refused !== "accepted" && !snoozed(id));
    await until("both turns", () => W.ended(id).length === 2);
  };
  for (const result of await Promise.allSettled([runsOut, unsnooze, shorter, message, queued].filter((part) => only === undefined || part.name === only).map((part) => part()))) if (result.status === "rejected") check("ran to the end", false, String(result.reason?.stack ?? result.reason));
} catch (error) {
  check("ran to the end", false, String((error as Error).stack));
} finally {
  await connection?.close().catch(() => {});
  await t3.stop();
}
end();
process.exit();
