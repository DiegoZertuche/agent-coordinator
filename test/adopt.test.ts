import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { COPY } from "../src/copy.ts";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { instructions } from "../src/adopt.ts";
import { Files } from "../src/files.ts";
import { Store } from "../src/store.ts";
import type { Connection } from "../src/t3.ts";
import { temp } from "./temp.ts";

const ALL = ["AGENTS.md", "CLAUDE.md", "checklists.md", "decisions.md", "project.md", "status.md", "ways-of-working.md"];

/** A coordinator that was there before the app, with files of its own. */
function setup(t: TestContext, { home = "coordinator", folder = "work", worktree = null as string | null } = {}) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), at = (...path: string[]) => join(base, ...path);
  for (const path of [home, folder, worktree]) if (path) mkdirSync(at(path), { recursive: true });
  const store = new Store(dir);
  store.addProject({ id: "one", name: "Juniper", t3ProjectId: "p", threadId: "t", threadProjectId: "h" });
  t.after(() => store.close());
  writeFileSync(at(home, "AGENTS.md"), "my own rules\r\n");
  symlinkSync("AGENTS.md", at(home, "CLAUDE.md"));
  writeFileSync(at(home, "status.md"), "still open: a lot");
  writeFileSync(at(home, "notes.txt"), "other");
  const printed: string[] = [], asked: string[] = [];
  let answer = "yes", closed = 0;
  const io = { print: (text: string) => { printed.push(text); }, open: () => {}, ask: async (question: string) => { asked.push(question); return answer; } };
  const connection = {
    environmentId: "e", version: "1", close: async () => { closed++; },
    t3: { projects: async () => [{ id: "p", workspaceRoot: at(folder) }, { id: "h", workspaceRoot: at(home) }], threads: async () => [{ id: "t", projectId: "h", worktreePath: worktree && at(worktree) }] },
  } as unknown as Connection;
  const run = (...args: string[]) => instructions({ dir, user: at("user") }, args, io, async () => connection);
  /** Every file, link and folder, with what it says. */
  const all = (path = at(home)): string[] => readdirSync(path).sort().flatMap((name) => {
    const is = lstatSync(join(path, name));
    return is.isSymbolicLink() ? [`${name} -> ${readlinkSync(join(path, name))}`] : is.isDirectory() ? [`${name}/`, ...all(join(path, name)).map((line) => `${name}/${line}`)] : [`${name}: ${readFileSync(join(path, name), "utf8")}`];
  });
  return { base, dir, store, at, run, printed, asked, all, say: (text: string) => { answer = text; }, closed: () => closed, home: at(home) };
}
const FOR = ["--name", "juniper", "--for", "A booking site."];

test("a coordinator that's there gets its files, and its own are kept and said", async (t) => {
  const { run, printed, asked, home, store, at, closed } = setup(t);
  assert.equal(await run(...FOR), true, printed.join("\n"));
  assert.deepEqual(readdirSync(home).sort(), [...ALL, "kept", "notes.txt"].sort());
  assert.match(readFileSync(join(home, "project.md"), "utf8"), /^# Juniper\n[^]*A booking site\./);
  assert.ok(asked[0].includes(home) || printed.join("\n").includes(home));
  const [kept] = readdirSync(join(home, "kept"));
  assert.match(kept, /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d before the app$/);
  assert.deepEqual(readdirSync(join(home, "kept", kept)).sort(), ["AGENTS.md", "CLAUDE.md", "status.md"]);
  assert.equal(readlinkSync(join(home, "kept", kept, "CLAUDE.md")), "AGENTS.md");
  const said = printed.join("\n");
  assert.ok(said.includes(`${join(home, "kept", kept)}:\n  AGENTS.md, CLAUDE.md, status.md`), said);
  assert.ok(said.includes('npm run instructions -- --name Juniper --undo'), said);
  assert.deepEqual(store.folders("one"), { folder: at("work"), home });
  assert.deepEqual(readdirSync(at("work")), []);
  assert.deepEqual(store.pages.all("SELECT * FROM told"), [], "so that it gets a note");
  assert.equal(closed(), 1);
});

test("--undo gives the folder back as it was, and keeps the app's files", async (t) => {
  const { run, all, printed, store } = setup(t), before = all();
  await run(...FOR);
  assert.equal(await run("--name", "Juniper", "--undo"), true, printed.join("\n"));
  assert.deepEqual(all().filter((line) => !line.startsWith("kept/")), before);
  const kept = all().filter((line) => /^kept\/[^/]+\/$/.test(line));
  assert.deepEqual([kept.length, all().filter((line) => /from the app\/\w[^/]*:/.test(line)).length], [2, 7]);
  assert.deepEqual(store.pages.homes(), []);
  new Files({ store, coord: "coord" }).writeAll();
  assert.deepEqual(all().filter((line) => !line.startsWith("kept/")), before);
  assert.equal(await run("--name", "Juniper", "--undo"), false);
  assert.equal(await run("--name", "Juniper"), true, "its page is still there");
  assert.equal(await run("--name", "Juniper", "--undo"), true);
  assert.deepEqual(all().filter((line) => !line.startsWith("kept/")), before);
});

test("run twice it changes nothing", async (t) => {
  const { run, all, printed } = setup(t);
  await run(...FOR);
  const before = all();
  assert.equal(await run(...FOR), true);
  assert.deepEqual(all(), before);
  assert.match(printed.at(-1)!, /already has its files/);
});

test("stopped halfway, running it again finishes, both ways", async (t) => {
  for (const [way, points] of [["there", 5], ["back", 11]] as const) for (let stop = 1; stop <= points; stop++) {
    const { run, all, home, store, dir, base } = setup(t), before = all();
    if (way === "back") await run(...FOR);
    let n = 0;
    const io = { print: () => {}, open: () => {}, ask: async () => "yes" }, args = way === "there" ? FOR : ["--name", "Juniper", "--undo"];
    const connection = { close: async () => {}, t3: { projects: async () => [{ id: "p", workspaceRoot: join(base, "work") }, { id: "h", workspaceRoot: home }], threads: async () => [{ id: "t", projectId: "h", worktreePath: null }] } } as unknown as Connection;
    await assert.rejects(() => instructions({ dir, user: join(base, "user") }, args, io, async () => connection, () => { if (++n === stop) throw new Error("killed"); }), /killed/, `${way} ${stop}`);
    // Meanwhile the app runs.
    const files = new Files({ store, coord: "coord" });
    files.writeAll(); files.look(1); files.look(9_999);
    assert.equal(await run(...args), true, `${way} ${stop}`);
    const rest = all().filter((line) => !line.startsWith("kept/"));
    if (way === "back") assert.deepEqual(rest, before, `${way} ${stop}`);
    else {
      assert.deepEqual(readdirSync(home).sort(), [...ALL, "kept", "notes.txt"].sort());
      assert.deepEqual(all().filter((line) => /before the app\/./.test(line)).map((line) => line.replace(/^kept\/[^/]+\//, "")), before.filter((line) => !line.startsWith("notes")), `${way} ${stop}`);
    }
  }
});

test("without a yes nothing changes", async (t) => {
  const { run, all, say, store } = setup(t), before = all();
  say("no");
  assert.equal(await run(...FOR), false);
  assert.deepEqual(all(), before);
  assert.deepEqual([store.pages.homes(), store.pages.versions("project", "one")], [[], []]);
});

test("a folder whose files workers would read is refused", async (t) => {
  for (const [folders, why] of [
    [{ home: "same", folder: "same" }, /project's own folder/], [{ home: "work/in", folder: "work" }, /project's own folder/], [{ home: "around", folder: "around/work" }, /project's own folder/],
    [{ home: "user", folder: "work" }, /home folder/], [{ worktree: "work/tree" }, /project's own folder/],
  ] as const) {
    const { run, all, printed } = setup(t, folders), before = all();
    assert.equal(await run(...FOR), false, JSON.stringify(folders));
    assert.match(printed.at(-1)!, why);
    assert.deepEqual(all(), before);
  }
});

test("another coordinator's folder, an unknown project and missing words are refused", async (t) => {
  const { run, printed, store, home, base } = setup(t);
  assert.equal(await run("--name", "Other", "--for", "x"), false);
  assert.match(printed.at(-1)!, /no project called Other/);
  assert.equal(await run("--name", "Juniper"), false);
  assert.match(printed.at(-1)!, /--for/);
  assert.equal(await run("--nope"), false);
  assert.match(printed.at(-1)!, /npm run instructions/);
  await run(...FOR);
  store.addProject({ id: "two", name: "Two", t3ProjectId: "p2", threadId: "t2", threadProjectId: "h" });
  const connection = { close: async () => {}, t3: { projects: async () => [{ id: "p2", workspaceRoot: base + "/x" }, { id: "h", workspaceRoot: home }], threads: async () => [{ id: "t2", projectId: "h", worktreePath: null }] } } as unknown as Connection;
  const said: string[] = [];
  assert.equal(await instructions({ dir: join(base, "data"), user: join(base, "user") }, ["--name", "Two", "--for", "x"], { print: (text) => { said.push(text); }, open: () => {}, ask: async () => "yes" }, async () => connection), false);
  assert.match(said.at(-1)!, /Juniper's coordinator/);
  assert.ok(existsSync(join(home, "AGENTS.md")));
});

test("a copy of the app leaves the folders of the real one's coordinators alone", { skip: COPY === "" && "this is the real one" }, async (t) => {
  const { run, all, printed } = setup(t, { home: "user/Coordinators/juniper" }), before = all();
  assert.equal(await run(...FOR), false);
  assert.match(printed.join("\n"), /belongs to the real app/);
  assert.deepEqual(all(), before);
});

test("a copy also knows them by the real app's coord, wherever they are", { skip: COPY === "" && "this is the real one" }, async (t) => {
  const { run, all, printed, home } = setup(t);
  writeFileSync(join(home, "status.md"), "# Status\n\n- **Your command:** `/somewhere/.coordinator/coord`. Run it alone and it explains itself.\n");
  const before = all();
  assert.equal(await run(...FOR), false);
  assert.match(printed.join("\n"), /belongs to the real app/);
  assert.deepEqual(all(), before);
});
