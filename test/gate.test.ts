import { test } from "node:test";
import assert from "node:assert/strict";
import type { Linked } from "../src/board.ts";
import { FilesGone, Gate, NotAllowed, Unwritable, type T3 } from "../src/gate.ts";
import type { Project } from "../src/store.ts";

const project: Project = { id: "mine", name: "Mine", t3ProjectId: "p-mine", threadId: "t-mine", threadProjectId: "p-home" };
const snapshot = (projectId: string) => ({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { projectId } } });

/** Records what reaches T3. */
function fake(items: any[] = [snapshot("p-home")]) {
  const calls: any[] = [];
  const t3: T3 = {
    async follow(threadId, after, onItem) { calls.push(["follow", threadId, after]); for (const item of items) onItem(item); },
    async history(threadId, cursor) { calls.push(["history", threadId, cursor]); return { items: [] }; },
    async dispatch(command) { calls.push(["dispatch", command]); },
    async upload(file) { calls.push(["upload", file]); return `pending-${calls.length}`; },
    async discard(id) { calls.push(["discard", id]); },
    async file(id) { calls.push(["file", id]); return null; },
    async catalog() { return []; },
    async projects() {
      return [
        { id: "p-mine", workspaceRoot: "/dev/mine" }, { id: "p-home", workspaceRoot: "/dev/home" }, { id: "p-other", workspaceRoot: "/dev/other" },
      ];
    },
    async threads() {
      return [
        { projectId: "p-mine", worktreePath: "/w/mine/a" }, { projectId: "p-mine", worktreePath: null },
        { projectId: "p-other", worktreePath: "/elsewhere/mine/a" }, { projectId: "p-home", worktreePath: "/w/home/a" },
      ];
    },
  };
  return { calls, gate: new Gate(t3, () => [project]) };
}
const ready = async (items?: any[]) => {
  const f = fake(items);
  await f.gate.follow("mine", undefined, () => {});
  f.calls.length = 0;
  return f;
};

for (const [name, id] of [["an unknown project", "nope"], ["a thread ID used as a project ID", "t-mine"], ["T3's own project ID", "p-mine"], ["an object's built-in name", "__proto__"]]) {
  test(`${name} throws NotAllowed and T3 receives no call`, async () => {
    const { gate, calls } = await ready();
    for (const attempt of [
      () => gate.follow(id, undefined, () => {}), () => gate.history(id, "c"), () => gate.folders(id),
      () => gate.send(id, { id: "12345678", text: "x" }), () => gate.stop(id, "r"), () => gate.resume(id), () => gate.seen(id, "2026-01-01T00:00:00.000Z"),
    ]) await assert.rejects(attempt, NotAllowed);
    assert.deepEqual(calls, []);
  });
}

test("a listed thread that sits in another T3 project is refused, and nothing from it is passed on", async () => {
  const { gate, calls } = fake([snapshot("p-other"), { kind: "event", sequence: 2 }]);
  const passed: any[] = [];
  await assert.rejects(() => gate.follow("mine", undefined, (item) => passed.push(item)), NotAllowed);
  assert.deepEqual(passed, []);
  calls.length = 0;
  await assert.rejects(() => gate.send("mine", { id: "12345678", text: "x" }), NotAllowed);
  await assert.rejects(() => gate.history("mine", "c"), NotAllowed);
  assert.deepEqual(calls, []);
});

test("a thread that moves to another T3 project is refused from then on", async () => {
  const moved = { kind: "event", sequence: 2, event: { type: "thread.metadata-updated", payload: { projectId: "p-other" } } };
  const { gate, calls } = fake([snapshot("p-home"), moved]);
  await assert.rejects(() => gate.follow("mine", undefined, () => {}), NotAllowed);
  calls.length = 0;
  await assert.rejects(() => gate.send("mine", { id: "12345678", text: "x" }), NotAllowed);
  assert.deepEqual(calls, []);
});

test("nothing is sent before T3 has shown where the thread sits", async () => {
  const { gate, calls } = fake();
  await assert.rejects(() => gate.send("mine", { id: "12345678", text: "x" }), NotAllowed);
  assert.deepEqual(calls, []);
});

test("send builds the same command and message IDs from the same id, and names no model or mode", async () => {
  const { gate, calls } = await ready();
  await gate.send("mine", { id: "12345678", text: "Hello" });
  await gate.send("mine", { id: "12345678", text: "Hello" });
  await gate.send("mine", { id: "87654321", text: "Hello" });
  const [first, second, third] = calls.map((call) => call[1]);
  assert.deepEqual(first, second);
  assert.notEqual(first.commandId, third.commandId);
  assert.notEqual(first.messageId, third.messageId);
  assert.deepEqual(first, {
    type: "message.dispatch", commandId: first.commandId, messageId: first.messageId, threadId: "t-mine",
    createdBy: "user", creationSource: "web", text: "Hello", attachments: [],
    deliveryIntent: "auto", dispatchMode: { type: "start_immediately" },
  });
});

test("a file reaches T3 only for a thread it has shown, and a message takes only what was uploaded for its own project", async () => {
  const file = { picture: true, name: "a.png", type: "image/png", size: 3 }, body = async function* () { yield Buffer.from("abc"); };
  const early = fake();
  await assert.rejects(() => early.gate.upload("mine", "file-0001", file, body()), NotAllowed);
  await assert.rejects(() => early.gate.picture("mine", "thread-1", 100), NotAllowed);
  assert.deepEqual(early.calls, []);
  const { gate, calls } = await ready();
  for (const id of ["nope", "t-mine", "p-mine"]) await assert.rejects(() => gate.upload(id, "file-0001", file, body()), NotAllowed);
  await gate.upload("mine", "file-0001", file, body());
  for (const files of [["pending-1"], ["thread-of-another"], ["file-0001", "file-0002"]]) await assert.rejects(() => gate.send("mine", { id: "12345678", text: "x", files }), FilesGone);
  assert.equal(calls.length, 1);
  await gate.send("mine", { id: "12345678", text: "x", files: ["file-0001"] });
  assert.deepEqual(calls[1][1].attachments, [{ type: "image", id: "pending-1", name: "a.png", mimeType: "image/png", sizeBytes: 3 }]);
});

test("send, stop, resume, seen and another model are the only commands for a coordinator that's there, and the gate offers nothing else", async () => {
  const { gate, calls } = await ready();
  await gate.stop("mine", "run-1");
  await gate.resume("mine");
  await gate.seen("mine", "2026-01-01T00:00:00.000Z");
  assert.deepEqual(calls.map(([, { commandId, ...command }]) => command), [
    { type: "run.interrupt", threadId: "t-mine", runId: "run-1", holdQueue: true },
    { type: "queue.resume", threadId: "t-mine" },
    { type: "thread.visit", threadId: "t-mine", visitedAt: "2026-01-01T00:00:00.000Z" },
  ]);
  const methods = Object.getOwnPropertyNames(Gate.prototype).sort();
  assert.deepEqual(methods, ["agentHistory", "catalog", "check", "constructor", "drop", "exists", "folders", "follow", "followAgent", "followLinked", "hello", "history", "linkedHistory", "makeThread", "note", "picture", "respond", "resume", "roots", "seen", "send", "setModel", "settle", "snooze", "standing", "stop", "t3Project", "takeOff", "upload", "write"]);
});

test("folders are the two projects' folders and the worktrees T3 reports for the allowed one", async () => {
  const { gate } = await ready();
  assert.deepEqual(await gate.folders("mine"), ["/dev/mine", "/dev/home", "/w/mine/a"]);
});

/** Two projects. The threads and what each says about itself can be changed while the test runs. */
function linked() {
  const other: Project = { id: "other", name: "Other", t3ProjectId: "p-other", threadId: "t-other", threadProjectId: "p-other" };
  const link = (id: number, threadId: string): Linked => ({ id, taskId: 1, threadId, asked: "x", problem: null });
  const links: Record<string, Linked[]> = { mine: [link(1, "t-in"), link(2, "t-foreign"), link(3, "t-deleted"), link(4, "t-home")], other: [link(5, "t-foreign")] };
  const crew = new Set<string>(), looks: string[] = [];
  const calls: any[] = [], due = new Map<string, number>(), asked: string[] = [], runs = [{ id: "r-1", ordinal: 1, status: "completed" }], messages: any[] = [];
  const list = [
    { id: "t-mine", projectId: "p-home" }, { id: "t-in", projectId: "p-mine" }, { id: "t-foreign", projectId: "p-other" }, { id: "t-home", projectId: "p-home" },
  ].map((entry) => ({ ...entry, worktreePath: null, title: `Title of ${entry.id}`, status: "idle", pendingRuntimeRequest: false }));
  let push: (item: any) => void = () => {}, end: () => void = () => {};
  /** What happens between a question for older parts and T3's answer. */
  const older = { meanwhile: async () => {} };
  const t3: T3 = {
    follow: (threadId, after, onItem) => new Promise((resolve, reject) => {
      calls.push(["follow", threadId, after]);
      end = resolve;
      push = (item) => { try { onItem(item); } catch (error) { reject(error); } };
      push(snapshot(list.find((entry) => entry.id === threadId)!.projectId));
    }),
    async history(threadId, cursor) { calls.push(["history", threadId, cursor]); await older.meanwhile(); return { items: ["SECRET"], nextCursor: null }; },
    async dispatch(command) { calls.push(["dispatch", command]); },
    async upload() { throw new Error("not used"); },
    async discard() {},
    async file() { return null; },
    async projects() { return [{ id: "p-mine", workspaceRoot: "/dev/mine" }, { id: "p-home", workspaceRoot: "/dev/home" }]; },
    async threads() { return list as any; },
    async whole(threadId) { asked.push(threadId); return { runs, messages }; },
  };
  return { older, asked, runs, crew, looks, gate: new Gate(t3, () => [project, other], { crew: { has: (threadId) => crew.has(threadId), look: async () => { looks.push("now"); } }, links: (id) => links[id] ?? [], due: (threadId) => (due.has(threadId) ? { threadId, id: "7", at: due.get(threadId)!, done: 7, checked: null, checkedAt: null } : undefined) }), calls, links, list, due, push: (item: any) => push(item), end: () => end() };
}
const accept = { decision: "accept" as const };

test("T3 says where each linked thread sits, and only the project's own T3 project counts", async () => {
  const { gate, calls } = linked();
  const verdicts = await gate.check("mine");
  assert.deepEqual([...verdicts].map(([id, { verdict }]) => [id, verdict]), [[1, "ok"], [2, "elsewhere"], [3, "gone"], [4, "elsewhere"]]);
  assert.deepEqual(verdicts.get(1), { verdict: "ok", title: "Title of t-in", busy: false });
  assert.equal(verdicts.get(2)!.title, "", "nothing about a thread of another project, not even its title");
  assert.deepEqual(calls, []);
});

test("a thread that goes on after its own background work is busy, although T3's list calls its turn completed", async () => {
  const { gate, list } = linked(), busy = async (more: object) => { Object.assign(list[1], more); return (await gate.check("mine")).get(1)!.busy; };
  assert.equal(await busy({ status: "completed", pendingBackgroundTasks: [{ taskId: "b1", kind: "command", awaited: true }] }), true);
  assert.equal(await busy({ status: "failed" }), false);
  assert.equal(await busy({ status: "completed", pendingBackgroundTasks: [{ taskId: "b1", kind: "command" }] }), false);
});

test("a thread of another T3 project is never followed or answered", async () => {
  const { gate, calls } = linked();
  await gate.check("mine");
  for (const id of [2, 3, 4, 5, 99]) {
    await assert.rejects(() => gate.followLinked("mine", id, undefined, () => assert.fail("passed on")), NotAllowed, String(id));
    await assert.rejects(() => gate.respond("mine", id, "r", accept, "12345678"), NotAllowed, String(id));
  }
  assert.deepEqual(calls, []);
});

test("without T3's word, a linked thread isn't followed, also on the next connection", async () => {
  const { gate, calls, end } = linked();
  await assert.rejects(() => gate.followLinked("mine", 1, undefined, () => {}), NotAllowed);
  await gate.check("mine");
  const first = gate.followLinked("mine", 1, 7, () => {});
  assert.deepEqual(calls, [["follow", "t-in", 7]]);
  end();
  await first;
  await assert.rejects(() => gate.followLinked("mine", 1, undefined, () => {}), NotAllowed);
  await assert.rejects(() => gate.respond("mine", 1, "r", accept, "12345678"), NotAllowed);
  assert.equal(calls.length, 1);
});

test("what the stream itself says counts too, so a thread that moved after the check shows nothing", async () => {
  const { gate, list } = linked();
  await gate.check("mine");
  list[1].projectId = "p-other";
  await assert.rejects(() => gate.followLinked("mine", 1, undefined, () => assert.fail("passed on")), NotAllowed);
});

test("a thread that moves away while it's followed ends the stream, and can't be answered any more", async () => {
  const { gate, calls, push } = linked(), passed: any[] = [];
  await gate.check("mine");
  const following = assert.rejects(gate.followLinked("mine", 1, undefined, (item) => passed.push(item)), NotAllowed);
  push({ kind: "event", sequence: 2, event: { type: "turn-item.updated", payload: {} } });
  await gate.respond("mine", 1, "r", accept, "12345678");
  push({ kind: "event", sequence: 3, event: { type: "thread.metadata-updated", payload: { projectId: "p-other" } } });
  await following;
  assert.equal(passed.length, 2);
  await assert.rejects(() => gate.respond("mine", 1, "r", accept, "12345679"), NotAllowed);
  assert.equal(calls.filter(([what]) => what === "dispatch").length, 1);
});

test("once the link is removed, or its project is off the list, the next item isn't passed on", async () => {
  const { gate, links, push } = linked(), passed: any[] = [];
  await gate.check("mine");
  const following = assert.rejects(gate.followLinked("mine", 1, undefined, (item) => passed.push(item)), NotAllowed);
  links.mine = links.mine.filter((link) => link.id !== 1);
  push({ kind: "event", sequence: 2 });
  await following;
  assert.equal(passed.length, 1);
  await assert.rejects(() => gate.respond("mine", 1, "r", accept, "12345678"), NotAllowed);
});

test("older parts of a linked thread come only while it's followed, and never by a link that isn't the project's", async () => {
  const { gate, calls, end } = linked(), read = () => gate.linkedHistory("mine", 1, "c-1");
  await assert.rejects(read, NotAllowed, "nobody has checked it");
  await gate.check("mine");
  await assert.rejects(read, NotAllowed, "T3's stream hasn't shown where it sits");
  const following = gate.followLinked("mine", 1, undefined, () => {});
  calls.length = 0;
  assert.deepEqual(await read(), { items: ["SECRET"], nextCursor: null });
  for (const [project, id] of [["mine", 2], ["mine", 3], ["mine", 4], ["mine", 5], ["mine", 99], ["other", 1], ["nope", 1], ["__proto__", 1]] as const) await assert.rejects(() => gate.linkedHistory(project, id, "c-1"), NotAllowed, `${project} ${id}`);
  assert.deepEqual(calls, [["history", "t-in", "c-1"]]);
  end();
  await following;
  await assert.rejects(read, NotAllowed, "the connection it was shown on is gone");
  assert.equal(calls.length, 1);
});

for (const [what, change] of [
  ["it has moved to another T3 project", ({ list }) => { list[1].projectId = "p-other"; }],
  ["it was deleted", ({ list }) => { list.splice(1, 1); }],
  ["its link is gone", ({ links }) => { links.mine = []; }],
  ["its link stands for another thread", ({ links }) => { links.mine[0] = { ...links.mine[0], threadId: "t-foreign" }; }],
  ["it turns out to be a team's agent", ({ crew }) => { crew.add("t-in"); }],
] as [string, (all: ReturnType<typeof linked>) => void][]) test(`an older part that T3 was asked for is dropped if by its answer ${what}`, async () => {
  const all = linked(), { gate, older, looks } = all;
  await gate.check("mine");
  void gate.followLinked("mine", 1, undefined, () => {}).catch(() => {});
  older.meanwhile = async () => change(all);
  await assert.rejects(() => gate.linkedHistory("mine", 1, "c-1"), NotAllowed);
  assert.ok(looks.length > 0, "the teams are read anew");
  older.meanwhile = async () => {};
  all.calls.length = 0;
  await assert.rejects(() => gate.linkedHistory("mine", 1, "c-1"), NotAllowed);
  if (what.includes("moved") || what.includes("deleted")) await assert.rejects(() => gate.respond("mine", 1, "r", accept, "12345678"), NotAllowed, "nothing else goes there either");
  assert.deepEqual(all.calls, []);
});

test("an answer is only yes once, no, or the chosen words, with the same ID each time", async () => {
  const { gate, calls } = linked();
  void gate.follow("mine", undefined, () => {});
  await gate.check("mine");
  void gate.followLinked("mine", 1, undefined, () => {});
  calls.length = 0;
  await gate.respond("mine", 1, "r-1", accept, "12345678");
  await gate.respond("mine", null, "r-2", { decision: "decline" }, "12345679");
  await gate.respond("mine", null, "r-3", { answers: { size: "Small" } }, "12345680");
  assert.deepEqual(calls.map((call) => call[1]), [
    { type: "runtime-request.respond", commandId: "coordinator-ui:mine:answer:12345678", threadId: "t-in", requestId: "r-1", decision: "accept" },
    { type: "runtime-request.respond", commandId: "coordinator-ui:mine:answer:12345679", threadId: "t-mine", requestId: "r-2", decision: "decline" },
    { type: "runtime-request.respond", commandId: "coordinator-ui:mine:answer:12345680", threadId: "t-mine", requestId: "r-3", answers: { size: "Small" } },
  ]);
  calls.length = 0;
  for (const bad of ["acceptForSession", "acceptAlways", "cancel"]) await assert.rejects(() => gate.respond("mine", 1, "r", { decision: bad } as any, "12345678"), NotAllowed);
  assert.deepEqual(calls, []);
});

test("what the user writes to a linked thread goes there as theirs, with the same IDs each time and others than in the coordinator's chat", async () => {
  const { gate, calls } = linked();
  void gate.follow("mine", undefined, () => {});
  calls.length = 0;
  await gate.write("mine", 1, { id: "12345678", text: "Smaller, please." });
  await gate.write("mine", 1, { id: "12345678", text: "Smaller, please." });
  await gate.send("mine", { id: "12345678", text: "Smaller, please." });
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0][1], {
    type: "message.dispatch", commandId: "coordinator-ui:mine:write:h1:12345678", messageId: "coordinator-ui:mine:message:h1:12345678", threadId: "t-in",
    createdBy: "user", creationSource: "web", text: "Smaller, please.", attachments: [], deliveryIntent: "auto", dispatchMode: { type: "start_immediately" },
  });
  assert.notEqual(calls[2][1].commandId, calls[0][1].commandId);
  assert.equal(calls[2][1].threadId, "t-mine");
});

test("only a thread that's linked and that T3 says sits in the project right now can be written to", async () => {
  const { gate, calls, list, links } = linked(), write = (link: number, project = "mine") => gate.write(project, link, { id: "12345678", text: "x" });
  for (const id of [2, 3, 4, 5, 99, NaN]) await assert.rejects(() => write(id), NotAllowed, String(id));
  await assert.rejects(() => write(1, "nope"), NotAllowed);
  await assert.rejects(() => write(1, "other"), NotAllowed, "a link of another project");
  await gate.check("mine");
  list[1].projectId = "p-other";
  await assert.rejects(() => write(1), NotAllowed, "it moved after the last check");
  list[1].projectId = "p-mine";
  links.mine = [];
  await assert.rejects(() => write(1), NotAllowed);
  assert.deepEqual(calls, []);
});

test("a link that's taken away while T3 is asked, or a project that's taken off, gets nothing", async () => {
  const all = linked(), { calls, links } = all, slow = new Gate({ dispatch: async (command: any) => { calls.push(command); }, threads: async () => { links.mine = []; return all.list; } } as any, () => [project], { links: (id) => links[id] ?? [] });
  await assert.rejects(() => slow.write("mine", 1, { id: "12345678", text: "x" }), NotAllowed);
  assert.deepEqual(calls, []);
});

test("nothing is written to a thread that waits for an answer, is archived, or is a coordinator's own", async () => {
  const { gate, calls, list, links } = linked(), entry: any = list[1], why = (link = 1) => gate.write("mine", link, { id: "12345678", text: "Yes" }).then(() => "sent", (error) => (error instanceof Unwritable ? error.why : error));
  entry.pendingRuntimeRequest = { id: "r" };
  assert.equal(await why(), "asks", "T3 would take it as the answer");
  Object.assign(entry, { pendingRuntimeRequest: null, archivedAt: "2026-12-01T09:00:00.000Z" });
  assert.equal(await why(), "archived");
  entry.archivedAt = null;
  list.push({ ...entry, id: "t-other" });
  list.at(-1)!.projectId = "p-mine";
  links.mine.push({ id: 6, taskId: 1, threadId: "t-other", asked: "x", problem: null });
  assert.equal(await why(6), "own");
  assert.deepEqual(calls, []);
  for (const status of ["running", "queued", "failed"]) { entry.status = status; assert.equal(await why(), "sent", status); }
  entry.settledOverride = "settled";
  assert.equal(await why(), "sent");
});

test("the project's folder and its coordinator's come from T3", async () => {
  const { gate } = linked();
  assert.deepEqual(await gate.roots("mine"), { folder: "/dev/mine", home: "/dev/home" });
  assert.deepEqual(await gate.roots("other"), { folder: null, home: null });
});

const MINUTE = 60_000, soon = () => Date.now() + 5 * MINUTE;
/** The coordinator's thread and the linked one are followed, and both have a turn. */
async function working() {
  const all = linked(), { gate, calls, list } = all;
  await gate.check("mine");
  void gate.follow("mine", undefined, () => {}).catch(() => {});
  void gate.followLinked("mine", 1, undefined, () => {}).catch(() => {});
  for (const entry of list) entry.status = "running";
  calls.length = 0;
  return all;
}

test("a snooze is only ever set, and only for a time that runs out by itself soon", async () => {
  const { gate, calls } = await working(), until = soon();
  assert.equal(await gate.snooze("mine", null, until), "set");
  assert.equal(await gate.snooze("mine", 1, until), "set");
  assert.deepEqual(calls.map(([, { commandId, ...command }]) => command), ["t-mine", "t-in"].map((threadId) => ({ type: "thread.snooze", threadId, snoozedUntil: new Date(until).toISOString() })));
  assert.notEqual(calls[0][1].commandId, calls[1][1].commandId);
  calls.length = 0;
  for (const wrong of [soon() + MINUTE, Date.now() - 1, 0, NaN, Infinity]) await assert.rejects(() => gate.snooze("mine", 1, wrong), NotAllowed, String(wrong));
  assert.deepEqual(calls, []);
});

test("a thread is only snoozed during a turn, and not while something waits for the user", async () => {
  const { gate, calls, list } = await working(), entry = list.find(({ id }) => id === "t-in")!;
  for (const status of ["idle", "completed", "failed", "queued"]) {
    entry.status = status;
    assert.equal(await gate.snooze("mine", 1, soon()), "refused", status);
  }
  Object.assign(entry, { status: "running", pendingRuntimeRequest: true });
  assert.equal(await gate.snooze("mine", 1, soon()), "refused");
  assert.deepEqual(calls, []);
});

test("a thread of another T3 project, one that isn't linked, and one T3 hasn't confirmed are never snoozed", async () => {
  const fresh = linked();
  for (const entry of fresh.list) entry.status = "running";
  for (const id of [null, 1]) await assert.rejects(() => fresh.gate.snooze("mine", id, soon()), NotAllowed, String(id));
  assert.deepEqual(fresh.calls, []);
  const { gate, calls, list, links } = await working();
  for (const id of [2, 3, 4, 5, 99]) await assert.rejects(() => gate.snooze("mine", id, soon()), NotAllowed, String(id));
  await assert.rejects(() => gate.snooze("nope", null, soon()), NotAllowed);
  list.find(({ id }) => id === "t-in")!.projectId = "p-other";
  await assert.rejects(() => gate.snooze("mine", 1, soon()), NotAllowed);
  links.mine = [];
  await assert.rejects(() => gate.snooze("mine", 1, soon()), NotAllowed);
  assert.deepEqual(calls, []);
});

test("the thread of a team's agent is never taken for a linked one, whoever linked it: nothing is read, written, answered, snoozed or settled there", async () => {
  const fresh = linked(), nothing = async ({ gate, calls, asked }: typeof fresh) => {
    calls.length = 0;
    await assert.rejects(() => gate.write("mine", 1, { id: "12345678", text: "x" }), (error) => error instanceof Unwritable && error.why === "team");
    await assert.rejects(() => gate.respond("mine", 1, "r", accept, "12345678"), NotAllowed);
    await assert.rejects(() => gate.snooze("mine", 1, soon()), NotAllowed);
    await assert.rejects(() => gate.settle("mine", 1, 0), NotAllowed);
    assert.deepEqual([...await gate.standing("mine")], []);
    assert.equal((await gate.check("mine")).get(1)!.verdict, "team");
    await assert.rejects(() => gate.followLinked("mine", 1, undefined, () => {}), NotAllowed);
    await assert.rejects(() => gate.linkedHistory("mine", 1, "c-1"), NotAllowed);
    assert.deepEqual([calls, asked], [[], []]);
  };
  fresh.crew.add("t-in");
  fresh.due.set("t-in", 1);
  await nothing(fresh);
  assert.ok(fresh.looks.length >= 3, "the teams are read before a thread is written to or settled");

  // It's known only once it's followed already.
  const late = linked(), passed: any[] = [];
  await late.gate.check("mine");
  const ends = assert.rejects(late.gate.followLinked("mine", 1, undefined, (item) => passed.push(item)), NotAllowed);
  late.crew.add("t-in");
  late.push({ kind: "event", sequence: 2 });
  await ends;
  assert.equal(passed.length, 1);
  late.due.set("t-in", 1);
  await nothing(late);
});

test("a linked thread is settled only when it's due, with the run T3 showed, and the same try is one command to T3", async () => {
  const { gate, calls, list, due } = linked(), entry: any = list.find(({ id }) => id === "t-in");
  entry.latestRunId = "r-1";
  await assert.rejects(() => gate.settle("mine", 1, 0), NotAllowed, "its task isn't done");
  assert.deepEqual([...await gate.standing("mine")], []);
  due.set("t-in", Date.now());
  assert.deepEqual([...await gate.standing("mine")], [[1, "free"]]);
  assert.equal(await gate.settle("mine", 1, 0), "settled");
  await gate.settle("mine", 1, 0);
  await gate.settle("mine", 1, 1);
  const { commandId, ...command } = calls[0][1];
  assert.deepEqual(command, { type: "thread.settle", threadId: "t-in", expectedLatestRunId: "r-1" });
  assert.deepEqual([calls[1][1].commandId === commandId, calls[2][1].commandId === commandId], [true, false]);
  calls.length = 0;
  entry.pendingBackgroundTasks = [{ kind: "command" }];
  assert.equal(await gate.settle("mine", 1, 0), "open");
  Object.assign(entry, { pendingBackgroundTasks: [], settledOverride: "active" });
  assert.equal(await gate.settle("mine", 1, 0), "left");
  assert.deepEqual(calls, []);
});

test("the run it names is the newest of the thread, which T3's list can leave out, and none of them may be open", async () => {
  const { gate, calls, list, due, runs } = linked();
  Object.assign(list.find(({ id }) => id === "t-in")!, { latestRunId: "r-1" });
  due.set("t-in", Date.now());
  runs.push({ id: "r-3", ordinal: 3, status: "cancelled" }, { id: "r-2", ordinal: 2, status: "completed" });
  await gate.settle("mine", 1, 0);
  assert.equal(calls[0][1].expectedLatestRunId, "r-3");
  runs[2].status = "queued";
  assert.equal(await gate.settle("mine", 1, 0), "open");
  runs.length = 0;
  assert.equal(await gate.settle("mine", 1, 0), "open");
  assert.equal(calls.length, 1);
});

test("a coordinator's thread, one of another T3 project and one that isn't linked are never settled, also when they're due", async () => {
  const { gate, calls, list, links, due, asked } = linked();
  for (const entry of list) { Object.assign(entry, { latestRunId: "r-1" }); due.set(entry.id, 1); }
  links.mine.push({ id: 6, taskId: 1, threadId: "t-other", asked: "x", problem: null }, { id: 7, taskId: 1, threadId: "t-mine", asked: "x", problem: null });
  list.push({ ...list[0], id: "t-other" });
  for (const entry of list) if (entry.id === "t-other" || entry.id === "t-mine") entry.projectId = "p-mine";
  assert.deepEqual([...await gate.standing("mine")], [[1, "free"]]);
  for (const id of [2, 3, 4, 5, 6, 7, 99]) await assert.rejects(() => gate.settle("mine", id, 0), NotAllowed, String(id));
  await assert.rejects(() => gate.settle("nope", 1, 0), NotAllowed);
  assert.deepEqual(asked, [], "nothing is read of them either");
  const late = gate.settle("mine", 1, 0);
  links.mine = [];
  await assert.rejects(() => late, NotAllowed, "it was unlinked while T3 was asked");
  assert.deepEqual(calls, []);
});
