import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Instructions } from "../src/instructions.ts";
import { projectBody } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { suggest } from "../src/suggest.ts";
import { temp } from "./temp.ts";

const START = new Date(2026, 11, 24, 10).getTime(), BODY = "## A\n- one\n- two\n\n## B\n- three\n";
function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: START });
  const dir = join(temp(t), "data"), store = new Store(dir), { pages } = store;
  for (const id of ["one", "two"]) {
    store.addProject({ id, name: id === "one" ? "One" : "Two", t3ProjectId: "p", threadId: `t-${id}`, threadProjectId: "q" });
    pages.setHome({ projectId: id, folder: `/${id}`, folderId: "1:1", kept: null });
    pages.addVersion({ page: "project", projectId: id, name: id === "one" ? "One" : "Two", body: projectBody("x"), by: "start", suggestedBy: null, label: "l" });
  }
  pages.addVersion({ page: "ways", projectId: null, name: null, body: BODY, by: "user", suggestedBy: null, label: "l" });
  const instructions = new Instructions({ store });
  instructions.start();
  t.after(() => { instructions.stop(); store.close(); });
  const ways = () => pages.current("ways")!, body = () => ways().body;
  const offer = (given: object = {}) => suggest(store, "one", "ways", { question: "Q?", why: "W.", old: "one", new: "1", ...given });
  const card = (id: number) => `s${id}-v${ways().id}`, state = (id: number) => pages.suggestions("one").find((entry) => entry.id === id)!.state;
  const wait = (ms: number) => t.mock.timers.tick(ms);
  return { dir, store, pages, instructions, ways, body, offer, card, state, wait };
}

test("a save makes a version, and an older starting point is told of the newer one and changes nothing", (t) => {
  const { instructions, ways, body, pages } = setup(t), base = ways().id;
  const { version } = instructions.save("ways", null, { base, body: BODY.replace("one", "1") }) as { version: number };
  assert.equal(version, ways().id);
  assert.deepEqual([ways().by, ways().label, body()], ["user", "Changed “A”", BODY.replace("one", "1")]);
  assert.deepEqual(instructions.save("ways", null, { base, body: "- mine\n" }), { newer: version });
  assert.equal(body(), BODY.replace("one", "1"));
  assert.equal(pages.versions("ways").length, 3);
});

test("saving the same text makes no version, and a text ends with one line break", (t) => {
  const { instructions, ways, body, pages } = setup(t), base = ways().id;
  for (const same of [BODY, BODY.trimEnd(), BODY.replaceAll("\n", "\r\n")]) assert.deepEqual(instructions.save("ways", null, { base, body: same }), { version: base });
  assert.equal(pages.versions("ways").length, 2);
  instructions.save("ways", null, { base, body: "- x\r\n- y" });
  assert.equal(body(), "- x\n- y\n");
  assert.throws(() => instructions.save("ways", null, { base: ways().id, body: " \n" }), /can't be empty/);
  assert.throws(() => instructions.save("ways", null, { base: ways().id, body: "x".repeat(60_001) }), /60,000 characters/);
});

test("a project's page also renames the project, but not to a name in use", (t) => {
  const { instructions, pages, store } = setup(t), one = () => pages.current("project", "one")!;
  assert.throws(() => instructions.save("project", "one", { base: one().id, body: one().body, name: "two" }), /There is already a project called Two\./);
  assert.throws(() => instructions.save("project", "one", { base: one().id, body: one().body, name: " " }), /name can't be empty/);
  instructions.save("project", "one", { base: one().id, body: one().body, name: "ONE" });
  assert.deepEqual([store.projects()[0].name, one().name, one().label], ["ONE", "ONE", "Changed the name"]);
  assert.deepEqual(instructions.takeBack("project", "one", { version: one().id }), true);
  assert.deepEqual([store.projects()[0].name, one().name], ["One", "One"]);
});

test("a save can be taken back for a minute, and not after it", (t) => {
  const { instructions, ways, body, wait } = setup(t), first = ways().id;
  const save = () => (instructions.save("ways", null, { base: ways().id, body: "- x\n" }) as { version: number }).version;
  let version = save();
  wait(60_000);
  assert.equal(instructions.takeBack("ways", null, { version }), true);
  assert.deepEqual([ways().id, body()], [first, BODY]);
  version = save();
  wait(60_001);
  assert.equal(instructions.takeBack("ways", null, { version }), false);
  assert.equal(body(), "- x\n");
});

test("going back to an earlier version makes a new one", (t) => {
  const { instructions, ways, body, pages } = setup(t), first = pages.versions("ways").at(-1)!;
  instructions.restore("ways", null, { base: ways().id, version: first.id });
  assert.deepEqual([body(), ways().label, ways().by], [first.body, "Went back to 24 December", "user"]);
  assert.deepEqual(instructions.restore("ways", null, { base: first.id, version: first.id }), { newer: ways().id });
  assert.throws(() => instructions.restore("ways", null, { base: ways().id, version: pages.current("project", "one")!.id }), /isn't a version/);
  assert.equal(instructions.takeBack("ways", null, { version: ways().id }), true);
  assert.equal(body(), BODY);
  assert.equal(instructions.takeBack("ways", null, { version: first.id }), false, "only what was just saved can be taken back");
});

test("a tap applies after 5 seconds and not before, once, whatever is tapped in between", (t) => {
  const { instructions, offer, card, body, pages, wait, state, ways } = setup(t), { id } = offer(), on = card(id);
  assert.equal(instructions.tap("one", on, 0), "held");
  assert.equal(instructions.tap("one", on, 0), "same");
  assert.equal(instructions.tap("one", on, 1), "other");
  wait(4900);
  assert.equal(body(), BODY);
  wait(300);
  assert.equal(body(), BODY.replace("one", "1"));
  assert.deepEqual([ways().by, ways().suggestedBy, state(id)], ["suggestion", "one", "applied"]);
  wait(10_000);
  assert.equal(pages.versions("ways").length, 3);
  assert.equal(instructions.tap("one", on, 0), "same");
  assert.equal(instructions.tap("one", on, 1), "other");
  assert.equal(instructions.undo("one", `s${id}`), false);
});

test("Undo and Don't apply nothing", (t) => {
  const { instructions, offer, card, body, wait, state } = setup(t), { id } = offer();
  instructions.tap("one", card(id), 0);
  assert.equal(instructions.undo("one", `s${id}`), true);
  wait(6000);
  assert.deepEqual([body(), state(id)], [BODY, "open"]);
  instructions.tap("one", card(id), 1);
  wait(6000);
  assert.deepEqual([body(), state(id)], [BODY, "declined"]);
});

test("a tap that was waiting when the app stopped is applied once at the next start", (t) => {
  const { instructions, offer, card, body, wait, store, pages } = setup(t), { id } = offer();
  instructions.tap("one", card(id), 0);
  instructions.stop();
  wait(60_000);
  assert.equal(body(), BODY);
  const again = [new Instructions({ store }), new Instructions({ store })];
  for (const one of again) one.start();
  wait(1000);
  for (const one of again) one.stop();
  assert.equal(body(), BODY.replace("one", "1"));
  assert.equal(pages.versions("ways").length, 3);
});

test("a card of an older text takes no tap, and a line changed since then is never replaced", (t) => {
  const { instructions, offer, card, body, wait, state, ways } = setup(t), { id } = offer(), old = card(id);
  instructions.save("ways", null, { base: ways().id, body: BODY.replace("three", "3") });
  assert.equal(instructions.tap("one", old, 0), "changed");
  assert.equal(instructions.tap("one", card(id), 0), "held", "it still fits, and the new card says the same");
  const changed = body().replace("one", "ONE");
  instructions.save("ways", null, { base: ways().id, body: changed });
  wait(6000);
  assert.deepEqual([body(), state(id)], [changed, "stale"]);
});

test("a suggestion that no longer fits can only be put away", (t) => {
  const { instructions, offer, card, body, state, ways, wait } = setup(t), { id } = offer();
  instructions.save("ways", null, { base: ways().id, body: BODY.replace("one", "ONE") });
  assert.equal(instructions.fits(offer({ old: "two" })), true);
  assert.equal(instructions.tap("one", card(id), 0), "held");
  assert.equal(state(id), "stale");
  wait(6000);
  assert.equal(body(), BODY.replace("one", "ONE"));
});

test("a card of another project, a made-up one and an odd pick do nothing", (t) => {
  const { instructions, offer, card, state } = setup(t), { id } = offer();
  assert.equal(instructions.tap("two", card(id), 0), "changed");
  for (const odd of ["s99-v1", "s1", "q1", "s1-v1x", `${card(id)} `]) assert.equal(instructions.tap("one", odd, 0), "changed", odd);
  assert.equal(instructions.tap("one", card(id), 2 as 0), "changed");
  assert.equal(instructions.undo("two", `s${id}`), false);
  assert.equal(state(id), "open");
});

test("a name from an earlier stage that couldn't be given today doesn't stop a save", (t) => {
  const { store, instructions, pages } = setup(t), long = "A name that is a good deal longer than forty characters";
  store.addProject({ id: "three", name: long, t3ProjectId: "p", threadId: "t-three", threadProjectId: "q" });
  store.addProject({ id: "four", name: "ONE", t3ProjectId: "p", threadId: "t-four", threadProjectId: "q" });
  for (const [id, name] of [["three", long], ["four", "ONE"]]) {
    const { id: base } = pages.addVersion({ page: "project", projectId: id, name, body: projectBody("x"), by: "start", suggestedBy: null, label: "l" });
    assert.ok("version" in instructions.save("project", id, { base, body: `${projectBody("x")}\nMore.\n`, name }));
    assert.deepEqual([pages.current("project", id)!.name, pages.current("project", id)!.body.includes("More.")], [name, true]);
  }
});

test("the outside text counts only once it's chosen, and choosing can be taken back", (t) => {
  const { instructions, pages, body, ways } = setup(t), outside = (text: string) => pages.write(() => pages.get(
    "INSERT INTO outside (projectId, page, body, seenAt, state) VALUES ('one', 'ways', ?, 1, 'open') RETURNING id", text)).id as number;
  const first = outside("## A\n- theirs\n");
  assert.equal(body(), BODY);
  assert.deepEqual(instructions.keep(first, "outside", ways().id - 1), { newer: ways().id });
  const { version } = instructions.keep(first, "outside", ways().id) as { version: number };
  assert.deepEqual([body(), ways().by, ways().label, pages.outside().length], ["## A\n- theirs\n", "outside", "Changed outside the app", 0]);
  assert.equal(instructions.takeBack("ways", null, { version, outside: first }), true);
  assert.deepEqual([body(), pages.outside().length], [BODY, 1]);
  assert.deepEqual(instructions.keep(first, "app", ways().id), { version: ways().id });
  assert.deepEqual([body(), pages.outside().length], [BODY, 0]);
  assert.throws(() => instructions.keep(first, "outside", ways().id), /isn't waiting/);
});

test("what can't be suggested is refused with a reason", (t) => {
  const { store, offer } = setup(t), no = (given: object, why: RegExp) => assert.throws(() => offer(given), why);
  no({ old: "gone" }, /^Error: That line isn't in Ways of working\. Give it exactly as it is in ways-of-working\.md, without the "- "\.$/);
  no({ old: null }, /--under/);
  no({ old: null, new: null }, /--old, --new or both/);
  no({ new: "one" }, /says the same/);
  no({ new: "a\nb" }, /one line/);
  no({ new: "x".repeat(1001) }, /1,000 characters/);
  no({ new: "## Head" }, /can't start with/);
  no({ old: null, new: "x", under: "C" }, /no heading “C”.*Its headings: A, B\./s);
  no({ old: null, new: "x", under: "A", after: "three" }, /isn't under “A”/);
  assert.deepEqual((({ old, new: is, heading }) => [old, is, heading])(offer({ old: "- two", new: "- 2" })), ["two", "2", "A"], "a list mark is taken off");
  no({ old: "two", new: "2" }, /s1 already suggests that/);
  store.pages.write(() => store.pages.run("DELETE FROM homes WHERE projectId = 'one'"));
  no({}, /doesn't have its files from the app yet/);
});

test("a tap that can't be applied right now holds no other up, and comes at the next look", (t) => {
  const { instructions, offer, card, state, wait, store, pages } = setup(t), one = offer().id, two = suggest(store, "two", "ways", { question: "Q?", why: "W.", old: "two", new: "2" }).id, { addVersion } = pages;
  instructions.tap("one", card(one), 0);
  instructions.tap("two", card(two), 0);
  const mock = t.mock.method(pages, "addVersion", (version: Parameters<typeof addVersion>[0]) => { if (version.suggestedBy === "one") throw new Error("database is locked"); return addVersion.call(pages, version); });
  wait(6_000);
  assert.deepEqual([state(one), pages.suggestions("two").find((entry) => entry.id === two)!.state], ["held", "applied"]);
  mock.mock.restore();
  wait(1_000);
  assert.equal(state(one), "applied");
});
