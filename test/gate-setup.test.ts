import { mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Device } from "../src/device.ts";
import { Gate, NotAllowed, type T3 } from "../src/gate.ts";
import type { Setup } from "../src/pages.ts";
import { createProject, Declined, sendNote } from "../src/t3.ts";
import { program } from "../team/test/program.ts";
import { FakeT3 } from "./fake-signin.ts";
import { temp } from "./temp.ts";

function setup() {
  const base = realpathSync(temp()), at = (name: string) => { mkdirSync(join(base, name), { recursive: true }); return join(base, name); };
  const one = { id: "setup-one", name: "Café 🌱", purpose: "p", folder: at("Café"), home: at("homes/cafe"), selection: { instanceId: "claudeAgent", model: "claude-x", options: [{ id: "effort", value: "low" }] }, isNew: true, t3ProjectId: "p-1", homeT3ProjectId: "p-2", threadId: "thread-1", step: "t3", attempt: 0, problem: null, at: 1 } as Setup;
  const calls: any[] = [], projects: any[] = [], threads: any[] = [{ id: "t-mine", projectId: "p-home", worktreePath: null, title: "C", status: "idle" }];
  const t3 = {
    follow: async (_id: string, _after: any, onItem: any) => onItem({ kind: "snapshot", projection: { thread: { projectId: "p-home" } } }),
    projects: async () => projects, threads: async () => threads,
    dispatch: async (command: any) => { calls.push(command); },
    createProject: async (given: any) => { calls.push(given); projects.push({ id: given.projectId, workspaceRoot: given.folder }); },
    note: async (...args: any[]) => { calls.push(["note", ...args]); return "message-1"; },
  } as unknown as T3;
  const gate = new Gate(t3, () => [{ id: "mine", name: "Mine", t3ProjectId: "p-mine", threadId: "t-mine", threadProjectId: "p-home" }], { setups: () => [one] });
  return { base, at, one, calls, projects, threads, t3, gate };
}

test("a T3 project is made once for each folder, with the setup's own IDs", async () => {
  const { gate, calls, one } = setup();
  const id = await gate.t3Project(one.id, "folder");
  assert.equal(await gate.t3Project(one.id, "folder"), id);
  const home = await gate.t3Project(one.id, "home");
  assert.notEqual(home, id);
  assert.deepEqual(calls, [
    { commandId: "coordinator-ui:setup-one:folder:0", projectId: id, title: "Café 🌱", folder: one.folder },
    { commandId: "coordinator-ui:setup-one:home:0", projectId: home, title: "Café 🌱 (coordinator)", folder: one.home },
  ]);
});

test("On a Mac: the project T3 already has for a folder is used, however its path is written", async (t) => {
  const { gate, calls, projects, one, base } = setup();
  symlinkSync(one.folder, join(base, "way-in"));
  for (const path of [join(base, "way-in"), join(base, "CAFÉ"), one.folder.normalize("NFD")]) {
    try { realpathSync(path); } catch { t.diagnostic(`this disk tells ${path} apart`); continue; }
    projects.splice(0, 9, { id: "gone", workspaceRoot: join(base, "gone") }, { id: "theirs", workspaceRoot: path });
    assert.equal(await gate.t3Project(one.id, "folder"), "theirs", path);
  }
  assert.deepEqual(calls, []);
});

test("if T3 says no because someone else was faster, theirs is used", async () => {
  const { gate, projects, one, t3 } = setup();
  t3.createProject = async () => { projects.push({ id: "theirs", workspaceRoot: one.folder }); throw new Declined("no"); };
  assert.equal(await gate.t3Project(one.id, "folder"), "theirs");
  t3.createProject = async () => { throw new Declined("no"); };
  await assert.rejects(() => gate.t3Project(one.id, "home"), Declined);
});

test("the coordinator's thread is in auto mode, whatever the setup holds, and its first message can be repeated", async () => {
  const { gate, calls, one } = setup();
  Object.assign(one, { runtimeMode: "full-access", interactionMode: "plan" });
  await gate.makeThread(one.id);
  await gate.hello(one.id);
  await gate.hello(one.id);
  const [thread, first, again] = calls;
  assert.deepEqual(thread, {
    type: "thread.create", commandId: "coordinator-ui:setup-one:thread:0", createdBy: "user", creationSource: "web", threadId: "thread-1", projectId: "p-2", title: "Café 🌱 (coordinator)",
    modelSelection: { instanceId: "claudeAgent", model: "claude-x", options: [{ id: "effort", value: "low" }] }, runtimeMode: "auto", interactionMode: "default", branch: null, worktreePath: null,
  });
  assert.deepEqual([first.type, first.threadId, first.messageId, first.text.startsWith("## Start now")], ["message.dispatch", "thread-1", "coordinator-ui:setup-one:hello", true]);
  assert.deepEqual(first, again);
});

test("a thread that is there isn't made again", async () => {
  const { gate, calls, one, threads } = setup();
  threads.push({ id: "thread-1", projectId: "p-2" });
  one.attempt = 1;
  await gate.makeThread(one.id);
  assert.deepEqual(calls, []);
});

test("only a setup that's under way can make anything", async () => {
  const { gate, calls } = setup();
  for (const id of ["mine", "setup-two", "p-1", "__proto__"]) for (const attempt of [() => gate.t3Project(id, "folder"), () => gate.t3Project(id, "home"), () => gate.makeThread(id), () => gate.hello(id)]) await assert.rejects(attempt, NotAllowed);
  assert.deepEqual(calls, []);
});

test("a note goes only to a coordinator on the list, in its confirmed place, while it rests", async () => {
  const { gate, calls, threads } = setup();
  await assert.rejects(() => gate.note("mine", "x"), NotAllowed, "not before T3 has confirmed the thread");
  await gate.follow("mine", undefined, () => {});
  for (const id of ["t-mine", "setup-one", "other"]) await assert.rejects(() => gate.note(id, "x"), NotAllowed);
  for (const busy of [{ status: "running" }, { status: "queued" }, { status: "idle", pendingRuntimeRequest: {} }]) {
    Object.assign(threads[0], busy);
    assert.equal(await gate.note("mine", "x"), "busy");
  }
  assert.deepEqual(calls, []);
  Object.assign(threads[0], { status: "idle", pendingRuntimeRequest: undefined });
  assert.deepEqual(await gate.note("mine", "x"), { messageId: "message-1" });
  assert.deepEqual(calls, [["note", "t-mine", "x"]]);
  threads[0].projectId = "p-other";
  await assert.rejects(() => gate.note("mine", "x"), NotAllowed);
  threads.length = 0;
  await assert.rejects(() => gate.note("mine", "x"), NotAllowed);
});

test("what another coordinator says goes only from one on the list, also if it's removed while T3 is asked", async () => {
  const { calls, threads, t3 } = setup(), mine = { id: "mine", name: "Mine", t3ProjectId: "p-mine", threadId: "t-mine", threadProjectId: "p-home" }, other = { ...mine, id: "other", threadId: "t-other" };
  let listed: any[] = [mine, other];
  const gate = new Gate(t3, () => listed);
  await gate.follow("mine", undefined, () => {});
  for (const from of ["t-other", "gone", "__proto__", ""]) await assert.rejects(() => gate.note("mine", "x", from), NotAllowed);
  t3.threads = async () => { listed = [mine]; return threads; };
  await assert.rejects(() => gate.note("mine", "x", "other"), NotAllowed);
  assert.deepEqual(calls, []);
  listed = [mine, other];
  t3.threads = async () => threads;
  await gate.note("mine", "x", "other");
  assert.deepEqual(calls, [["note", "t-mine", "x"]]);
});

test("the note's text goes through standard input, and what goes wrong is said without it", async () => {
  const { base } = setup(), command = join(base, "t3"), seen = join(base, "seen"), script = (end: string) => { program(command, `#!/bin/sh\necho "$@" > '${seen}'\ncat >> '${seen}'\n${end}\n`); };
  script("echo '{\"threadId\":\"thread-1\",\"messageId\":\"message:1\"}'");
  assert.equal(await sendNote(command, "thread-1", "SECRET $(x) `y`\nline", join(base, "t3-home")), "message:1");
  assert.equal(readFileSync(seen, "utf8"), "thread send thread-1 - --json\nSECRET $(x) `y`\nline");
  for (const said of ["", "Sent.", "null", "{}", '{"messageId":7}']) {
    script(`echo '${said}'`);
    assert.equal(await sendNote(command, "thread-1", "x", join(base, "t3-home")), null, "it arrived, and the app looks for it in the thread");
  }
  script("echo 'No running T3 Code server.' >&2; exit 1");
  await assert.rejects(() => sendNote(command, "thread-1", "SECRET", join(base, "t3-home")), (error: Error) => /No running T3 Code server/.test(error.message) && !error.message.includes("SECRET"));
  await assert.rejects(() => sendNote(join(base, "none"), "thread-1", "SECRET", join(base, "t3-home")), /The t3 command wasn't found/);
  await assert.rejects(() => sendNote(command, "--help", "x"), /thread ID/);
});

test("a project is made with the app's own sign-in, and T3's no is told apart from a lost connection", async (t) => {
  const t3 = new FakeT3(), dir = temp();
  await new Promise<void>((resolve) => t3.server.listen(0, "127.0.0.1", resolve));
  t.after(() => { t3.server.closeAllConnections(); t3.server.close(); });
  t3.url = `http://127.0.0.1:${(t3.server.address() as { port: number }).port}`;
  const device = await Device.pair("SECRET-CODE", t3.url, dir), given = { commandId: "c", projectId: "p", title: "Café", folder: "/x" };
  await createProject(device, given);
  assert.equal(t3.requests.at(-1)!.path, "/api/projects/mutate");
  assert.deepEqual(JSON.parse(t3.requests.at(-1)!.raw), { type: "project.create", commandId: "c", projectId: "p", title: "Café", workspaceRoot: "/x" });
  for (const status of [400, 500]) {
    t3.next = { status, body: { reason: "invalid_command" } };
    await assert.rejects(() => createProject(device, given), Declined);
  }
  t3.next = { status: 503, body: {} };
  await assert.rejects(() => createProject(device, given), (error) => !(error instanceof Declined));
  t3.server.closeAllConnections();
  t3.server.close();
  await assert.rejects(() => createProject(device, given), (error: Error) => !(error instanceof Declined) && !error.message.includes("SECRET"));
});
