import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chatOf, endedOf, handledOf, pictureOf, writtenOf } from "../src/chat.ts";
import { Thread } from "./threads.ts";

const LONG = "First paragraph.\n\nSecond paragraph.";
/** "who: text", with the marks that matter. */
const shown = (thread: Thread) =>
  chatOf(thread.state()).items.map((item) =>
    [item.who, ...(["live", "earlier", "waiting"] as const).flatMap((key) => (item[key] ? [item[key] === true ? key : item[key]] : []))].join(" ") + `: ${item.text}`);

describe("shown", () => {
  test("a finished turn: the user's message and only the final reply", () => {
    const thread = new Thread().ask("Do it").thinks().says("Let me look.").tool().says("Done.").end();
    assert.deepEqual(shown(thread), ["me: Do it", "them: Done."]);
  });
  test("a message in the middle of a turn, in its place", () => {
    const thread = new Thread().ask("Do it").tool().steer("Also this").says("Done.").end();
    assert.deepEqual(shown(thread), ["me: Do it", "me: Also this", "them: Done."]);
  });
  test("a queued message once, before and after it runs, under the same id", () => {
    const thread = new Thread().ask("One").tool().queue("Two");
    assert.deepEqual(shown(thread), ["me: One", "me queued: Two"]);
    const before = chatOf(thread.state()).items.at(-1)!.id;
    const message = thread.messages.at(-1);
    thread.says("Done.").end();
    thread.runs.pop();
    thread.ask("Two");
    thread.items.at(-1).item.messageId = message.id;
    assert.deepEqual(shown(thread), ["me: One", "them: Done.", "me: Two"]);
    assert.equal(chatOf(thread.state()).items.at(-1)!.id, before);
  });
  test("a held message is marked held", () => {
    assert.deepEqual(shown(new Thread().ask("One").end("interrupted").queue("Two", { held: true })), ["me: One", "note: Stopped.", "me held: Two"]);
  });
  test("send-to-user messages, in order, also in a hidden turn", () => {
    const thread = new Thread().ask("Do it").sendToUser("Draft").says("Done.").end()
      .ask("Report", { from: "agent" }).sendToUser("Look at this").says("Nothing for you.").end();
    assert.deepEqual(shown(thread), ["me: Do it", "them: Draft", "them: Done.", "them: Look at this"]);
  });
  test("a turn the user didn't start, with something for them", () => {
    assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says("It's ready.").end()), ["them: It's ready."]);
  });
});

describe("a turn that went on after its answer, because T3 told it something", () => {
  test("the answer shows, and what it says to T3 doesn't", () => {
    for (const from of ["agent", "me"] as const) {
      const thread = new Thread().ask("Go", { from }).tool().notice().answers("It's done.").says("Nothing for you.").end();
      assert.deepEqual(shown(thread).slice(from === "me" ? 1 : 0), ["them: It's done."], from);
    }
    assert.deepEqual(shown(new Thread().ask("Go", { from: "agent" }).notice().answers("It's done.").tool().thinks().says("Nothing for you.").end()), ["them: It's done."]);
  });
  test("each answer shows if there's more than one, and at once, also in a turn that the user didn't start", () => {
    const thread = new Thread().ask("Report", { from: "agent" }).answers("One is done.").notice().answers("Nothing for you.").says("Let me look.");
    assert.deepEqual(shown(thread), ["them: One is done."], "nobody knows yet if the rest is for the user");
    assert.deepEqual(shown(thread.says("Two is done.").end()).filter((line) => line.endsWith("done.")), ["them: One is done.", "them: Two is done."]);
  });
  test("what comes before an answer shows as in a turn of its own, and what leads to Nothing for you. doesn't", () => {
    const narration = "Reading what the thread wrote and what is left of it. ".repeat(9).trim();
    const thread = () => new Thread().ask("Report", { from: "agent" }).says(LONG).tool().notice().answers("It's done.");
    const { items } = chatOf(thread().end().state());
    assert.deepEqual(items.map(({ text, earlier }) => [text, earlier === true]), [[LONG, true], ["It's done.", false]]);
    for (const text of [narration, LONG]) {
      const after = thread().says(text).tool();
      assert.deepEqual(chatOf(after.state()).items.map((item) => item.text), [LONG, "It's done."], "while it goes on");
      assert.deepEqual(chatOf(after.tool().says("Nothing for you.").end().state()).items.map((item) => item.text), [LONG, "It's done."]);
      assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says(text).tool().answers("Nothing for you.").says("Two is done.").end()), ["them: Two is done."]);
    }
  });
  test("an answer that's still being written isn't there yet", () => {
    for (const from of ["agent", "me"] as const) assert.deepEqual(shown(new Thread().ask("Go", { from }).answers("Nothing fo").update({ streaming: true })).slice(from === "me" ? 1 : 0), [], from);
  });
  test("with nothing for the user in any of them it stays hidden", () => {
    assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says("Let me look.").tool().notice().answers("Nothing for you.").says("Nothing for you.").end()), []);
  });
  test("the user's answer shows at once, also while the turn goes on", () => {
    assert.deepEqual(shown(new Thread().ask("Go").notice().answers("It's done.").tool()), ["me: Go", "them: It's done."]);
  });
  test("each answer is a reply of its own, from the one before it until it was given, and what the turn ends with is one more", () => {
    const replies = (thread: Thread) => endedOf(thread.state()).map(({ reply }) => reply && thread.items.find(({ item }) => item.id === reply).item.text);
    const report = () => new Thread().ask("Report", { from: "agent" });
    const thread = report().answers("One is done.").notice().answers("Two is done.").notice();
    assert.deepEqual(replies(thread), ["One is done.", "Two is done."], "while it goes on");
    const [one, two] = endedOf(thread.state()), at = (text: string) => thread.items.find(({ item }) => item.text === text).item.completedAt.epochMilliseconds;
    assert.deepEqual([one.startedAt, one.endedAt, two.startedAt, two.endedAt], [thread.runs[0].startedAt.epochMilliseconds, at("One is done."), at("One is done."), at("Two is done.")]);
    assert.deepEqual(endedOf(thread.says("Nothing for you.").end().state()), [one, two], "the same ones after the end");
    assert.deepEqual(replies(report().answers("One is done.").says("And two.").end()), ["One is done.", "And two."]);
    assert.deepEqual(replies(report().answers("One is done.").says("Half").end("interrupted")), ["One is done."]);
    assert.deepEqual(replies(report().says("Let me look.").answers("Nothing for you.").says("Nothing for you.").end()), []);
    assert.deepEqual(replies(new Thread().ask("Go").answers("One is done.").says("Half").end("failed")), ["One is done.", null], "null is the error");
  });
});

describe("from another coordinator", () => {
  const TEXT = "Message from Juniper's coordinator, not from the user:\n\nWhich day?", said = { name: "Juniper", project: "juniper", text: "Which day?" };
  /** The app brought the message with this ID. */
  const items = (thread: Thread, id = thread.messages[0].id) => chatOf(thread.state(), new Map([[id, said]])).items;
  test("what the app brought shows its own text and who said it, also while the turn runs and when it ends with nothing for the user", () => {
    const thread = new Thread().ask(TEXT, { from: "note" }), { id } = thread.messages[0];
    for (const go of [() => {}, () => thread.tool(), () => thread.says("Nothing for you.").end()]) {
      go();
      const [one, ...more] = items(thread);
      assert.deepEqual([{ ...one, at: "" }, more], [{ id, who: "from", text: "Which day?", from: "Juniper", project: "juniper", at: "" }, []]);
    }
    assert.deepEqual(items(new Thread().ask(TEXT, { from: "note" }).says("They ask for the day.").end()).map((item) => item.who), ["from", "them"]);
  });
  test("a look-alike is never shown as one", () => {
    const thread = new Thread().ask("Hi").says(TEXT).end().ask(TEXT).says("Hm.").end().ask(TEXT, { from: "agent" }).says("Nothing for you.").end().ask(TEXT, { from: "note" }).says("Nothing for you.").end().ask("x").sendToUser(TEXT).end();
    assert.deepEqual(items(thread, "message-of-another").map((item) => item.who), ["me", "them", "me", "them", "me", "them"]);
    // Not even with the right ID, if T3 says that it's the user's.
    assert.deepEqual(items(new Thread().ask(TEXT)).map((item) => item.who), ["me"]);
  });
});

describe("not shown", () => {
  for (const from of ["agent", "schedule", "t3", "guest"] as const) {
    test(`a message from ${from}`, () => {
      const thread = new Thread().ask("SECRET", { from }).says("Reply.").end().queue("SECRET", { from }).ask("Mine").steer("SECRET", { from });
      assert.deepEqual(shown(thread), ["them: Reply.", "me: Mine"]);
    });
  }
  test("tool activity, thoughts and empty text", () => {
    const thread = new Thread().ask("Do it").thinks().tool().says("  ").says("Done.").tool().says("").end();
    assert.deepEqual(shown(thread), ["me: Do it", "them: Done."]);
  });
});

describe("a turn with nothing for the user", () => {
  for (const text of ["Nothing for you.", "No response needed.", "No response requested.", "\n Nothing for you. \n"]) {
    test(`${JSON.stringify(text)} is hidden with everything before it`, () => {
      assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says(LONG).tool().says(text).end()), []);
    });
  }
  test("more than the fixed text is shown", () => {
    assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says("Nothing for you. But look at this.").end()), ["them: Nothing for you. But look at this."]);
  });
  test("the fixed text is shown when the user started the turn or wrote during it", () => {
    assert.deepEqual(shown(new Thread().ask("Anything?").says("Nothing for you.").end()), ["me: Anything?", "them: Nothing for you."]);
    assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).steer("Anything?").says("Nothing for you.").end()), ["me: Anything?", "them: Nothing for you."]);
  });
  test("while it runs, its text is held back, because it may turn out to be hidden", () => {
    assert.deepEqual(shown(new Thread().ask("Report", { from: "agent" }).says(LONG, { streaming: true })), []);
  });
});

describe("live text", () => {
  test("one paragraph is held back, two show", () => {
    const thread = new Thread().ask("Do it").says("First paragraph.", { streaming: true });
    assert.deepEqual(shown(thread), ["me: Do it"]);
    assert.deepEqual(shown(thread.update({ text: LONG })), ["me: Do it", `them live: ${LONG}`]);
  });
  test("it folds under the same id when work follows, and stays folded after the turn", () => {
    const thread = new Thread().ask("Do it").says(LONG);
    const { id } = chatOf(thread.state()).items[1];
    thread.tool();
    assert.deepEqual(shown(thread), ["me: Do it", `them earlier: ${LONG}`]);
    assert.equal(chatOf(thread.state()).items[1].id, id);
    thread.says("Done, with all of it checked twice so that nothing is left to do here.").end();
    assert.deepEqual(shown(thread).slice(0, 2), ["me: Do it", `them earlier: ${LONG}`]);
  });
  test("thinking after it doesn't fold it", () => {
    assert.deepEqual(shown(new Thread().ask("Do it").says(LONG).thinks()), ["me: Do it", `them live: ${LONG}`]);
  });
  test("it isn't live anymore once the turn ends", () => {
    assert.deepEqual(shown(new Thread().ask("Do it").says(LONG).end()), ["me: Do it", `them: ${LONG}`]);
  });
});

describe("answers in the middle of a turn", () => {
  test("the answer to a message from the user stays, during the turn and after it", () => {
    const thread = new Thread().ask("Build it").tool().steer("Which port?").says("Port 4747.").tool();
    assert.deepEqual(shown(thread), ["me: Build it", "me: Which port?", "them: Port 4747."]);
    thread.says("Built.").end();
    assert.deepEqual(shown(thread), ["me: Build it", "me: Which port?", "them: Port 4747.", "them: Built."]);
  });
  test("a remark about the next step isn't the answer", () => {
    const thread = new Thread().ask("Build it").steer("Which port?").says("Let me check.").tool().says("Port 4747.").tool().says("Built.").end();
    assert.deepEqual(shown(thread), ["me: Build it", "me: Which port?", "them: Port 4747.", "them: Built."]);
  });
  test("an answer to a worker's message isn't kept", () => {
    const thread = new Thread().ask("Build it").steer("SECRET", { from: "agent" }).says("Thanks, noted.").tool().says("Built.").end();
    assert.deepEqual(shown(thread), ["me: Build it", "them: Built."]);
  });
  test("an answer followed only by a short sign-off stays, as in T3", () => {
    const answer = `${"A full answer with every detail. ".repeat(12)}\n\nAnd a second paragraph.`;
    assert.deepEqual(shown(new Thread().ask("Why?").says(answer).says("That's it.").end()), ["me: Why?", `them: ${answer}`, "them: That's it."]);
  });
});

describe("attachments", () => {
  const one = (type: string, mimeType: string, name: string) => ({ type, mimeType, name, id: `t3-${name}` });
  test("each has its name, and says if the page can show it. T3's ID stays here", () => {
    const attachments = [one("image", "image/png", "a.png"), one("file", "text/plain", "b.txt"), one("file", "image/heic", "c.heic"), one("image", "image/svg+xml", "d.svg")];
    for (const text of ["Look", ""]) {
      const [item] = chatOf(new Thread().ask(text, { attachments }).state()).items;
      assert.equal(item.text, text);
      assert.deepEqual(item.files, [{ name: "a.png", picture: true }, { name: "b.txt", picture: false }, { name: "c.heic", picture: false }, { name: "d.svg", picture: false }]);
    }
  });
  test("a message that waits has them too, and one without has none", () => {
    const items = chatOf(new Thread().ask("One").queue("Two", { attachments: [one("image", "image/png", "a.png")] }).state()).items;
    assert.deepEqual(items.map(({ files }) => files?.length), [undefined, 1]);
  });
  test("pictureOf finds a picture only in a message that's in the chat", () => {
    const state = new Thread().ask("Look", { attachments: [one("image", "image/png", "a.png"), one("file", "text/html", "b.html")] }).queue("Next", { attachments: [one("image", "image/png", "c.png")] }).state();
    const [first, second] = chatOf(state).items;
    assert.equal(pictureOf(state, first.id, 0), "t3-a.png");
    assert.equal(pictureOf(state, second.id, 0), "t3-c.png");
    for (const [id, n] of [[first.id, 1], [first.id, 2], [first.id, -1], ["nope", 0]] as const) assert.equal(pictureOf(state, id, n), null);
  });
  test("a T3 context link in the user's message becomes its label", () => {
    assert.deepEqual(shown(new Thread().ask("See [notes.md](t3-context://v1/file/file_abc) please")), ["me: See notes.md please"]);
  });
});

describe("mood", () => {
  const mood = (thread: Thread) => { const { mood, runId } = chatOf(thread.state()); return { mood, stop: runId !== null }; };
  for (const status of ["preparing", "starting", "running"] as const) {
    test(`${status} is working, and can be stopped`, () => {
      assert.deepEqual(mood(new Thread().ask("x", { status })), { mood: "working", stop: true });
    });
  }
  test("waiting is working, without Stop, as in T3", () => {
    assert.deepEqual(mood(new Thread().ask("x", { status: "waiting" })), { mood: "working", stop: false });
  });
  test("a finished turn or an empty thread is resting", () => {
    assert.deepEqual(mood(new Thread().ask("x").end()), { mood: "resting", stop: false });
    assert.deepEqual(mood(new Thread()), { mood: "resting", stop: false });
  });
});

describe("endings", () => {
  test("a turn the user started that failed or was stopped says so once", () => {
    assert.deepEqual(shown(new Thread().ask("x").tool().end("failed")), ["me: x", "note: This turn ended with an error."]);
    assert.deepEqual(shown(new Thread().ask("x").says("Half").end("interrupted")), ["me: x", "them: Half", "note: Stopped."]);
  });
  test("one the user didn't start says nothing", () => {
    assert.deepEqual(shown(new Thread().ask("x", { from: "agent" }).tool().end("failed")), []);
  });
  test("an old turn T3 no longer lists still says how it ended", () => {
    const thread = new Thread().ask("x").tool({ type: "run_interrupt_result", message: "" }).end("interrupted")
      .ask("y").tool({ type: "error", status: "failed" }).end("failed");
    thread.runs = [];
    assert.deepEqual(shown(thread), ["me: x", "note: Stopped.", "me: y", "note: This turn ended with an error."]);
  });
});

test("a window that starts in the middle of a turn gives the full result once the older part is there", () => {
  const thread = new Thread().ask("One").says("First.").end().ask("Two").tool().says("Let me look.").tool().says("Second.").end();
  const full = chatOf(thread.state());
  assert.equal(full.hasOlder, false);
  thread.from = 4;
  assert.deepEqual(shown(thread), ["them: Second."]);
  assert.equal(chatOf(thread.state()).hasOlder, true);
  thread.from = 0;
  assert.deepEqual(chatOf(thread.state()), full);
});

test("times are plain dates, and the last visit comes from T3", () => {
  const thread = new Thread().ask("x").says("y").end();
  thread.seen = Date.parse("2026-12-01T09:01:00.000Z");
  const { items, seenAt } = chatOf(thread.state());
  assert.deepEqual(items.map((item) => item.at), ["2026-12-01T09:01:00.000Z", "2026-12-01T09:02:00.000Z"]);
  assert.equal(seenAt, "2026-12-01T09:01:00.000Z");
});

test("the app's own first message to a new coordinator isn't shown, and what goes wrong with its turn is", () => {
  const thread = new Thread().ask("## Start now");
  thread.items.at(-1).item.messageId = "coordinator-ui:00000000-0000-4000-8000-000000000001:hello";
  assert.deepEqual(shown(thread), []);
  assert.deepEqual(shown(thread.end("failed")), ["note: This turn ended with an error."]);
  assert.deepEqual(shown(new Thread().ask("## Start now").says("Hello!").end()), ["me: ## Start now", "them: Hello!"]);
});

describe("when the user wrote something", () => {
  /** "WAITED" waits behind a turn in which something happens a minute after it, and then gets its own. */
  const waited = () => { const thread = new Thread().ask("One"), queued = thread.queue("WAITED").now; return { thread: thread.tool().says("Done.").end().next().says("Two.").end(), queued }; };
  const latest = (thread: Thread) => writtenOf(thread.state())[0].at;
  test("one that waited for its turn: when they wrote it, not when the turn began", () => {
    const { thread, queued } = waited();
    assert.equal(latest(thread), queued);
  });
  test("one that T3 has only in the timeline still: no later than the turn it waited for, as nothing says more", () => {
    const { thread } = waited(), first = thread.items[0].item.startedAt.epochMilliseconds;
    const state = thread.state();
    Object.assign(state.projection, { runs: [], messages: [] });
    assert.equal(writtenOf(state)[0].at, first);
    assert.equal(writtenOf({ ...state, historyCursor: "1" })[0].at, 0, "the turn it waited for may be further back");
  });
  test("one that began a turn of its own a while after the last one didn't wait", () => {
    const thread = new Thread().ask("One").says("Done.").end().ask("Two").says("Done.").end(), state = thread.state();
    Object.assign(state.projection, { runs: [], messages: [] });
    assert.equal(writtenOf(state)[0].at, thread.items[2].item.startedAt.epochMilliseconds);
  });
  test("one that waited and was then pushed into the running turn", () => {
    const thread = new Thread().ask("One"), queued = thread.queue("WAITED").now;
    thread.tool().push();
    assert.equal(latest(thread), queued);
    assert.equal(handledOf(thread.state()).at(-1)!.at, queued);
    const state = thread.state();
    Object.assign(state.projection, { runs: [], messages: [] });
    assert.equal(writtenOf(state)[0].at, thread.items[0].item.startedAt.epochMilliseconds);
  });
});
