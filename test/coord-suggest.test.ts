import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { run, USES } from "../src/coord.ts";
import { projectBody, STARTING } from "../src/render.ts";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

const MODEL = "Claude Opus 5.6 (`claude-opus-5-6`) with `high` effort for every thread you start, unless I name another agent, model or effort.";
function setup(t: TestContext) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir), { pages } = store;
  t.after(() => store.close());
  for (const id of ["juniper", "postcard"]) {
    for (const folder of [id, `${id}-home`]) mkdirSync(join(base, folder));
    const name = id[0].toUpperCase() + id.slice(1);
    store.addProject({ id, name, t3ProjectId: `p-${id}`, threadId: `thread-${id}`, threadProjectId: "h" });
    store.setFolders(id, { folder: join(base, id), home: join(base, `${id}-home`) });
    pages.setHome({ projectId: id, folder: join(base, `${id}-home`), folderId: "1:1", kept: null });
    pages.addVersion({ page: "project", projectId: id, name, body: projectBody("x"), by: "start", suggestedBy: null, label: "l" });
  }
  const call = async (args: string[], { cwd = join(base, "juniper-home"), thread = "thread-juniper" as string | undefined } = {}) => {
    const out: string[] = [];
    const code = await run(args, { cwd, dir, thread, name: "coord", stdin: async () => "from stdin", print: (text) => out.push(text), fail: (text) => out.push(text) });
    return { code, text: out.join("\n") };
  };
  const ok = async (...args: string[]) => { const { code, text } = await call(args); assert.equal(code, 0, text); return text; };
  const no = async (args: string[], more = {}) => { const { code, text } = await call(args, more); assert.equal(code, 1, text); return text; };
  const texts = () => JSON.stringify([pages.all("SELECT * FROM versions ORDER BY id"), store.projects()]);
  return { base, store, pages, call, ok, no, texts };
}
const CHANGE = ["suggest", "ways", "Use less effort for small questions?", "--why", "Most only looked something up.", "--old", MODEL, "--new", MODEL.replace("for every thread you start", "for changes and `medium` for looking things up")];

test("suggest says what it did, and what to say in T3", async (t) => {
  const { ok } = setup(t);
  assert.equal(await ok(...CHANGE), `Suggested s1: change a line in Ways of working, under “Default model”.
The user sees both wordings. Nothing changes until they tap Change.
End your reply with this line:

Use less effort for small questions? Open the app to tap Change or Don't.

Only the tap counts. If the user says yes here in the chat, ask them to tap the card.`);
  assert.match(await ok("suggest", "checklists", "Add a check for phones?", "--why", "w", "--under", "Checking finished work", "--new", "Look at it at phone size too"),
    /^Suggested s2: add a line to Checklists, under “Checking finished work”\.\nThe user sees the new line\. Nothing changes until they tap Add\.[^]*to tap Add or Don't\./);
  assert.match(await ok("suggest", "ways", "Shorter?", "--why", "w", "--old", "Keep it short, in plain words."),
    /^Suggested s3: take a line out of Ways of working, under “Talking to me”\.\nThe user sees that line struck through\. Nothing changes until they tap Remove\.[^]*to tap Remove or Don't\./);
  assert.match(await ok("suggest", "project", "A rule?", "--why", "w", "--under", "Its own rules", "--new", "x"), /^Suggested s4: add a line to Juniper, under “Its own rules”\./);
});

test("in an archived project a suggestion says that the user sees it once it's back", async (t) => {
  const { ok, store } = setup(t), says = "The user has archived this project, so they see this once it's back. Nothing changes until they tap Change.";
  store.archive("juniper");
  assert.equal((await ok(...CHANGE)).split("\n")[1], says);
  assert.equal(store.pages.suggestions("juniper").length, 1, "it's kept for then");
});

test("coord alone and status show what's open and how the last ones ended", async (t) => {
  const { ok, no, pages } = setup(t);
  await ok(...CHANGE);
  assert.match(await ok(), /SUGGESTED CHANGES\ns1  Use less effort for small questions\? \(Ways of working\) Waiting for the user\./);
  for (const [state, says] of [["declined", "The user said no."], ["stale", "Not applied, because the text had changed."], ["applied", "Applied."]] as const) {
    pages.write(() => pages.run("UPDATE suggestions SET state = ?, endedAt = 5", state));
    assert.ok((await ok()).includes(`(Ways of working) ${says}`));
  }
  pages.write(() => pages.run("UPDATE suggestions SET state = 'held', endedAt = NULL"));
  assert.match(await no(["remove", "s1"]), /has just tapped on s1/);
  pages.write(() => pages.run("UPDATE suggestions SET state = 'open'"));
  assert.equal(await ok("remove", "s1"), "Took back s1 “Use less effort for small questions?”. The user no longer sees it.");
  assert.doesNotMatch(await ok(), /SUGGESTED/);
  assert.match(await no(["remove", "s1"]), /no suggestion s1/);
});

test("a kept copy is dealt with, and stays", async (t) => {
  const { ok, no, pages } = setup(t);
  pages.write(() => pages.run("INSERT INTO kept (projectId, name, file, at) VALUES ('juniper', 'status.md', 'kept/x status.md', 1)"));
  assert.match(await ok(), /CHANGED BY HAND\nk1  status\.md\. The changed text is in kept\/x status\.md\. Bring in what's missing, then: coord remove k1/);
  assert.equal(await ok("remove", "k1"), "Noted that k1 is dealt with. The copy stays in kept/x status.md.");
  assert.match(await no(["remove", "k1"]), /no open copy k1/);
});

test("only the project's own coordinator can suggest, and only for its own pages", async (t) => {
  const { base, no, call, pages } = setup(t), args = ["suggest", "project", "A rule?", "--why", "w", "--under", "Its own rules", "--new", "x"];
  assert.match(await no([...args, "--project", "Postcard"]), /has no --project/);
  assert.match(await no(["--project", "Postcard", ...args]), /has no --project/);
  assert.match(await no(args, { thread: "a-worker" }), /Only this project's coordinator can suggest a change/);
  assert.match(await no(args, { cwd: join(base, "postcard-home") }), /Only this project's coordinator/, "in the other one's folder");
  const lost = await no(args, { cwd: base });
  assert.match(lost, /doesn't belong to a project on the list \(Juniper, Postcard\)\. Run it in your own folder\.$/, "there's no --project to point to");
  assert.match(await no(["suggest", "postcard", "Q?", "--why", "w", "--new", "x", "--under", "y"]), /ways, project or checklists/);
  assert.equal((await call(args, { thread: undefined })).code, 0, "without T3's own mark, the folder decides");
  assert.deepEqual([pages.suggestions("juniper").length, pages.suggestions("postcard").length], [1, 0]);
});

test("no command and no option changes a text", async (t) => {
  const { store, call, texts } = setup(t), before = texts();
  const words = ["ways", "project", "checklists", "t1", "q1", "d1", "s1", "k1", "s1-v1", "0", "Add", "x", "thread-x", "-"], more = ["--apply", "--yes", "--force", "--pick", "--tap", "--save", "--restore", "--keep"];
  await call(CHANGE);
  await call(["add", "T"]);
  for (const [command, use] of Object.entries(USES)) {
    const options = Object.entries(use.options).flatMap(([name, kind]) => (kind === "flag" ? [`--${name}`] : [`--${name}`, "x"]));
    for (const word of words) for (const args of [[command, word], [command, word, "x"], [command, word, "x", ...options], [command, word, ...more.flatMap((option) => [option, "s1"])]]) await call(args);
  }
  for (const word of ["apply", "tap", "answer", "accept", "save", "restore", "keep", "yes"]) assert.match((await call([word, "s1"])).text, /There's no command called/);
  assert.equal(texts(), before);
  assert.equal(store.pages.current("ways")!.body, STARTING.ways);
});

test("coord reaches no module that puts a text into force", () => {
  const seen = new Set<string>(), visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    // An "import type" loads nothing.
    for (const [, from] of readFileSync(file, "utf8").replace(/^import type .*$/gm, "").matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) visit(resolve(dirname(file), from));
  };
  visit(resolve(import.meta.dirname, "../src/coord.ts"));
  const names = [...seen].map((file) => file.split("/src/")[1]);
  assert.ok(names.includes("suggest.ts") && names.includes("pages.ts"));
  for (const name of ["instructions.ts", "web.ts", "gate.ts", "t3.ts", "device.ts"]) assert.equal(names.includes(name), false, name);
});
