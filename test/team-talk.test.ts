import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { talkOf } from "../src/chat.ts";
import { START, Thread } from "./threads.ts";

const RUN = "[team runner]\nA brief for you, from coordinator.";
/** What shows of an agent's conversation, if the user's messages were read at these moments of it. */
const shown = (thread: Thread, reads: number[] = [], since = 0) => talkOf(thread.state(), reads, since).items.map((item) => `${item.who}${item.live ? " live" : item.earlier ? " earlier" : ""}: ${item.text}`);

describe("the conversation with an agent of a team", () => {
  test("what the team's program or another agent sends isn't there, and what a turn ends with is", () => {
    const thread = new Thread().ask(RUN, { from: "note" }).says("Let me look.").tool().says("Handed in.").end().ask("From another", { from: "agent" }).says("Thanks for that.").end();
    assert.deepEqual(shown(thread), ["them: Handed in.", "them: Thanks for that."]);
  });
  test("what the user wrote in T3 itself shows, with the answer", () => {
    assert.deepEqual(shown(new Thread().ask(RUN, { from: "note" }).says("Handed in.").end().ask("Why tabs?").says("Because of the linter.").end()), ["them: Handed in.", "me: Why tabs?", "them: Because of the linter."]);
  });
  test("a turn that goes on for the team stays quiet until it ends", () => {
    const thread = new Thread().ask(RUN, { from: "note" }).says("First part.\n\nSecond part.");
    assert.deepEqual(shown(thread), []);
  });
  test("an answer in the middle of its work shows at once, and what came before the message doesn't", () => {
    const thread = new Thread().ask(RUN, { from: "note" }).says("I read the code first.").tool(), read = thread.now + 30_000;
    thread.tool().says("The user prefers tabs, so I changed that.").tool();
    assert.deepEqual(shown(thread, [read]), ["them: The user prefers tabs, so I changed that."]);
    assert.deepEqual(shown(thread.says("Handed in.").end(), [read]), ["them: The user prefers tabs, so I changed that.", "them: Handed in."]);
  });
  test("a message that starts a turn is answered by that turn, and grows while it's written", () => {
    const thread = new Thread().ask("[team runner]\nFrom your person:\nHow far are you?", { from: "note" }), read = START + 300;
    assert.deepEqual(shown(thread.says("Half of it is done.\n\nThe rest", { streaming: true }), [read]), ["them live: Half of it is done.\n\nThe rest"]);
    assert.deepEqual(shown(thread.update({ streaming: false }).end(), [read]), ["them: Half of it is done.\n\nThe rest"]);
  });
  test("what only set it up isn't part of it", () => {
    const thread = new Thread().ask("[team runner] You are being set up", { from: "note" }).says("READY").end(), since = thread.now + 30_000;
    assert.deepEqual(shown(thread.ask(RUN, { from: "note" }).says("Handed in.").end(), [], since), ["them: Handed in."]);
  });
  test("a turn that failed says so only if the user was talking to it", () => {
    const failed = () => new Thread().ask(RUN, { from: "note" }).says("I got this far.").end("failed");
    assert.ok(!shown(failed()).some((line) => line.startsWith("note")));
    assert.ok(shown(failed(), [START + 300]).includes("note: This turn ended with an error."));
  });
});
