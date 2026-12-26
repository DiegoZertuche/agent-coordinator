import { test } from "node:test";
import assert from "node:assert/strict";
import { latestOf, workerOf } from "../src/worker.ts";
import { Thread } from "./threads.ts";

const of = (thread: Thread) => workerOf(thread.state());

test("a working thread shows the steps of this turn", () => {
  const thread = new Thread().ask("Build it", { from: "agent" }).says("On it.").plan(["Read", "completed"], ["Build", "running"], ["Test", "pending"]).tool();
  thread.title = "Reminder emails";
  assert.deepEqual(of(thread), {
    title: "Reminder emails", state: "working", says: null, failed: false,
    steps: [{ text: "Read", state: "done" }, { text: "Build", state: "now" }, { text: "Test", state: "next" }],
  });
});

test("steps of an earlier turn don't count", () => {
  const thread = new Thread().ask("One").plan(["Old", "completed"]).says("Done with one.").end().ask("Two").tool();
  assert.deepEqual([of(thread).steps, of(thread).says], [null, "Done with one."]);
});

test("without steps it's the latest finished text the thread wrote for its reader", () => {
  const thread = new Thread().ask("x", { from: "agent" }).thinks().says("I'll look at the form first.").tool();
  assert.deepEqual([of(thread).state, of(thread).says], ["working", "I'll look at the form first."]);
  thread.says("Half a sen", { streaming: true });
  assert.equal(of(thread).says, "I'll look at the form first.");
  thread.update({ streaming: false, text: "All done." }).end();
  assert.deepEqual([of(thread).state, of(thread).says], ["done", "All done."]);
  thread.ask("Ok?", { from: "agent" }).says("Nothing for you.").end();
  assert.equal(of(thread).says, "All done.");
  thread.ask("Go", { from: "agent" }).says("From a subagent.", { parentItemId: "item-1" });
  assert.equal(of(thread).says, "All done.");
});

test("a thread that asks for something needs the user", () => {
  assert.equal(of(new Thread().ask("x").wants({ input: "ls" })).state, "needs");
  assert.equal(of(new Thread().ask("x").wants({ type: "file_change" })).state, "needs");
  assert.equal(of(new Thread().ask("x").needs("secret_request", { secretStatus: "pending" })).state, "needs");
});

test("nothing of commands, their output or thoughts gets out", () => {
  const thread = new Thread().ask("SECRET BRIEF", { from: "agent" }).thinks().tool({ input: "SECRET COMMAND" }).tool({ type: "file_change", fileName: "SECRET FILE" }).says("Fine.").end();
  assert.doesNotMatch(JSON.stringify(of(thread)), /SECRET/);
});

test("before T3 has sent anything there's nothing to show", () => {
  assert.deepEqual(workerOf({ projection: null }), { title: "", state: "done", steps: null, says: null, failed: false });
});

test("a thread whose latest turn ended with an error says so, until it works again", () => {
  const thread = new Thread().ask("x").says("Half done.").end("failed");
  assert.deepEqual([of(thread).failed, of(thread).says], [true, "Half done."]);
  thread.ask("Again");
  assert.equal(of(thread).failed, false);
  thread.end("interrupted");
  assert.equal(of(thread).failed, false);
});

test("a thread that goes on once its own background work ends is still working", () => {
  const command = { taskId: "b1", kind: "command" }, thread = () => new Thread().ask("x").says("I'll go on when the tests are through.").end();
  assert.equal(of(thread().background({ ...command, awaited: true })).state, "working");
  assert.equal(of(thread().background({ taskId: "b1", kind: "subagent" })).state, "working");
  assert.equal(of(thread().background({ taskId: "b1", kind: "background_task" })).state, "working");
  assert.equal(of(thread().background(command)).state, "done", "a server it left running");
  assert.equal(of(thread().background({ taskId: "b1", kind: "monitor" })).state, "done");
  assert.equal(of(thread().background()).state, "done");
});

test("after an error it doesn't go on by itself, whatever still runs", () => {
  const thread = new Thread().ask("x").end("failed").background({ taskId: "b1", kind: "command", awaited: true });
  assert.deepEqual([of(thread).state, of(thread).failed], ["done", true]);
});

test("what an earlier agent of the thread left behind doesn't count", () => {
  const thread = new Thread().ask("x").end().background({ taskId: "b1", kind: "command", awaited: true }), state = thread.state();
  state.projection.thread.activeProviderThreadId = "behind-2";
  assert.equal(workerOf(state).state, "done");
  state.projection.thread.activeProviderThreadId = "behind-1";
  assert.equal(workerOf(state).state, "working");
});

test("a thread that watches a pull request works as long as T3 says it waits for it", () => {
  const of = (watch: object | undefined, more: object = {}) => {
    const state = new Thread().ask("x").says("Opened it.").end().state();
    state.projection.thread.pullRequests = [{ host: "github.com", repository: "a/b", number: 7, source: "agent", snapshot: { state: "open" }, watch, ...more }];
    return [workerOf(state).state, latestOf(state)!.state];
  };
  assert.deepEqual(of({ checksPending: true }), ["working", "working"]);
  assert.deepEqual(of({}), ["working", "working"], "its checks aren't known yet");
  assert.deepEqual(of({ checksPending: false, until: "merged" }), ["working", "working"]);
  assert.deepEqual(of({ checksPending: false }, { snapshot: { state: "merged" } }), ["working", "working"]);
  assert.deepEqual(of({ checksPending: false }), ["done", "ended"], "a person moves it on next");
  assert.deepEqual(of({ checksPending: false }, { snapshot: null }), ["done", "ended"]);
  assert.deepEqual(of({ checksPending: true }, { source: "stack-dismissed" }), ["done", "ended"]);
  assert.deepEqual(of(undefined), ["done", "ended"]);
});

test("work it handed over counts as long as it's open, as in T3's own list", () => {
  const of = (item: object) => {
    const state = new Thread().ask("x").says("I'll wait.").end().state();
    state.projection.turnItems = [{ id: "item-x", status: "running", ...item }];
    return [workerOf(state).state, latestOf(state)!.state];
  };
  assert.deepEqual(of({ type: "subagent" }), ["working", "working"]);
  assert.deepEqual(of({ type: "dynamic_tool", input: {} }), ["working", "working"]);
  assert.deepEqual(of({ type: "dynamic_tool", input: { persistent: true } }), ["done", "ended"]);
  assert.deepEqual(of({ type: "subagent", status: "completed" }), ["done", "ended"]);
  assert.deepEqual(of({ type: "command_execution" }), ["done", "ended"], "a server it left running");
});

test("what a rewound turn had left open doesn't count, only a pull request that's still watched", () => {
  const of = (...status: ("rolled_back" | "completed")[]) => {
    const thread = new Thread();
    for (const one of status) thread.ask("x").says("I'll wait.").end(one as any);
    const state = thread.background({ taskId: "b1", kind: "command", ...(status.at(-1) === "rolled_back" ? { awaited: true } : {}) }).state();
    state.projection.turnItems = [{ id: "item-x", runId: state.projection.runs[0].id, type: "subagent", status: "running" }];
    return state;
  };
  for (const state of [of("rolled_back", "completed"), of("rolled_back")]) {
    assert.deepEqual([workerOf(state).state, latestOf(state)!.state], ["done", "ended"]);
    state.projection.thread.pullRequests = [{ host: "github.com", repository: "a/b", number: 7, source: "agent", snapshot: null, watch: { checksPending: true } }];
    assert.equal(workerOf(state).state, "working");
  }
});
