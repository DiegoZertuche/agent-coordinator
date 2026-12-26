import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Files } from "../src/files.ts";
import { Home, idOf } from "../src/home.ts";
import { Instructions } from "../src/instructions.ts";
import { fileOf, LOADER, projectBody } from "../src/render.ts";
import { writeStarter } from "../src/starter.ts";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

const ALL = ["AGENTS.md", "CLAUDE.md", "checklists.md", "decisions.md", "project.md", "status.md", "ways-of-working.md"];
function setup(t: TestContext) {
  const base = realpathSync(temp(t)), dir = join(base, "data"), store = new Store(dir), { pages, board } = store;
  for (const id of ["one", "two"]) {
    const home = join(base, `${id}-home`);
    for (const folder of [home, join(base, id)]) mkdirSync(folder);
    store.addProject({ id, name: id === "one" ? "One" : "Two", t3ProjectId: `p-${id}`, threadId: `t-${id}`, threadProjectId: "h" });
    store.setFolders(id, { folder: join(base, id), home });
    pages.setHome({ projectId: id, folder: home, folderId: idOf(home), kept: null });
    pages.addVersion({ page: "project", projectId: id, name: id === "one" ? "One" : "Two", body: projectBody("A test."), by: "start", suggestedBy: null, label: "l" });
  }
  const files = new Files({ store, coord: join(dir, "coord") }), instructions = new Instructions({ store });
  t.after(() => { files.stop(); store.close(); });
  let now = 1_000_000;
  const at = (id: string, name: string) => join(base, `${id}-home`, name), text = (id: string, name: string) => readFileSync(at(id, name), "utf8");
  /** The server's look, twice, with the wait in between. */
  const look = () => { files.look(now); files.look((now += 2100)); };
  files.writeAll();
  return { base, dir, store, pages, board, files, instructions, at, text, look, tick: (ms: number) => files.look((now += ms)) };
}

test("a coordinator's folder has its seven files, and nothing else", (t) => {
  const { base, text } = setup(t);
  assert.deepEqual(readdirSync(join(base, "one-home")).sort(), ALL);
  assert.equal(text("one", "CLAUDE.md"), LOADER);
  assert.match(text("one", "AGENTS.md"), /\*\*One\*\*: A test\. I talk/);
  assert.match(text("two", "project.md"), /^# Two\n/);
  assert.deepEqual(readdirSync(join(base, "one")), [], "nothing goes in the project's folder");
});

test("a new version is written for every coordinator it's for, and nothing is written twice", (t) => {
  const { files, pages, instructions, text, at } = setup(t);
  files.start();
  instructions.save("ways", null, { base: pages.current("ways")!.id, body: "- new\n" });
  instructions.save("project", "one", { base: pages.current("project", "one")!.id, body: "## Its own rules\n- mine\n", name: "Uno" });
  files.writeAll();
  for (const id of ["one", "two"]) assert.equal(text(id, "ways-of-working.md"), fileOf("ways", "- new\n"));
  assert.match(text("one", "project.md"), /^# Uno\n[^]*- mine\n$/);
  assert.match(text("one", "AGENTS.md"), /\*\*Uno\*\*: a new project\./);
  assert.match(text("two", "project.md"), /^# Two\n/);
  const { ino } = statSync(at("one", "status.md"));
  files.writeAll();
  assert.equal(statSync(at("one", "status.md")).ino, ino);
});

test("a page changed outside is kept, put back and offered, and changes nothing by itself", (t) => {
  const { pages, at, text, look } = setup(t), was = text("one", "ways-of-working.md");
  writeFileSync(at("one", "ways-of-working.md"), fileOf("ways", "- theirs\n"));
  look();
  assert.equal(text("one", "ways-of-working.md"), was);
  assert.deepEqual(pages.outside().map(({ projectId, page, body }) => [projectId, page, body]), [["one", "ways", "- theirs\n"]]);
  assert.equal(pages.versions("ways").length, 1);
  assert.equal(text("two", "ways-of-working.md"), was);
});

test("the same goes for a change made in the moment after the app wrote the file", (t) => {
  const { pages, files, instructions, at, text, look } = setup(t), write = Home.prototype.write;
  t.after(() => { Home.prototype.write = write; });
  let once = true;
  Home.prototype.write = function (name, said) {
    write.call(this, name, said);
    if (name === "ways-of-working.md" && once) once = Boolean(writeFileSync(at("one", name), fileOf("ways", "- theirs\n")));
  };
  instructions.save("ways", null, { base: pages.current("ways")!.id, body: "- new\n" });
  files.writeAll();
  Home.prototype.write = write;
  look();
  assert.equal(text("one", "ways-of-working.md"), fileOf("ways", "- new\n"));
  assert.deepEqual(pages.outside().map(({ body }) => body), ["- theirs\n"]);
});

test("the same goes for a change made while the app was off", (t) => {
  const { store, dir, pages, at, text, files } = setup(t), was = text("one", "project.md");
  files.stop();
  writeFileSync(at("one", "project.md"), was.replace("# One", "# Uno").replace("None yet.", "- theirs"));
  const next = new Files({ store, coord: join(dir, "coord") });
  next.writeAll();
  assert.match(text("one", "project.md"), /theirs/, "it isn't lost by the first writing");
  next.look(0);
  next.look(3000);
  assert.equal(text("one", "project.md"), was);
  assert.deepEqual(pages.outside().map(({ page, name, body }) => [page, name, body.includes("- theirs")]), [["project", "Uno", true]]);
});

test("a file isn't taken until it has been still for 2 seconds", (t) => {
  const { pages, at, text, tick } = setup(t), path = at("one", "checklists.md");
  tick(0);
  writeFileSync(path, "# Check");
  tick(100);
  tick(1900);
  assert.equal(text("one", "checklists.md"), "# Check");
  writeFileSync(path, "# Checklists\n\n- whole\n");
  tick(1000);
  tick(1900);
  assert.equal(pages.outside().length, 0);
  tick(200);
  assert.deepEqual(pages.outside().map((one) => one.body), ["- whole\n"]);
});

test("several writes make one card with the last text, and each time the app's text goes back", (t) => {
  const { pages, at, text, look } = setup(t), was = text("one", "ways-of-working.md");
  for (const n of [1, 2, 3, 4, 5]) {
    writeFileSync(at("one", "ways-of-working.md"), `- theirs ${n}\n`);
    look();
    assert.equal(text("one", "ways-of-working.md"), was);
  }
  assert.deepEqual(pages.outside().map((one) => one.body), ["- theirs 5\n"]);
});

test("the same change in two folders makes one card each", (t) => {
  const { pages, at, look } = setup(t);
  for (const id of ["one", "two"]) writeFileSync(at(id, "ways-of-working.md"), "- theirs\n");
  look();
  assert.deepEqual(pages.outside().map((one) => one.projectId), ["one", "two"]);
});

test("only line breaks, a deleted file and a link are put right without a card", (t) => {
  const { base, pages, at, text, look } = setup(t), secret = join(base, "secret"), was = new Map(ALL.map((name) => [name, text("one", name)]));
  writeFileSync(at("one", "ways-of-working.md"), text("one", "ways-of-working.md").replaceAll("\n", "\r\n"));
  writeFileSync(at("one", "project.md"), `${text("one", "project.md")}\n`);
  writeFileSync(at("one", "AGENTS.md"), text("one", "AGENTS.md").trimEnd());
  rmSync(at("one", "checklists.md"));
  writeFileSync(secret, "theirs");
  rmSync(at("one", "CLAUDE.md"));
  symlinkSync(secret, at("one", "CLAUDE.md"));
  look();
  assert.deepEqual([pages.outside(), pages.kept("one")], [[], []]);
  for (const name of ALL) assert.equal(text("one", name), was.get(name), name);
  assert.equal(lstatSync(at("one", "CLAUDE.md")).isSymbolicLink(), false);
  assert.equal(readFileSync(secret, "utf8"), "theirs");
  assert.equal(existsSync(join(base, "one-home/kept")), false);
});

test("the other files changed by hand are kept once, put back, and the coordinator is told", (t) => {
  const { base, pages, at, text, look } = setup(t);
  for (const name of ["status.md", "decisions.md", "AGENTS.md", "CLAUDE.md"]) writeFileSync(at("one", name), `by hand: ${name}`);
  writeFileSync(at("one", "project.md"), "no shape left");
  look();
  const kept = pages.kept("one");
  assert.deepEqual(kept.map((one) => one.name).sort(), ["AGENTS.md", "CLAUDE.md", "decisions.md", "project.md", "status.md"]);
  for (const one of kept) {
    assert.match(readFileSync(join(base, "one-home", one.file), "utf8"), one.name === "project.md" ? /^no shape left$/ : new RegExp(`^by hand: ${one.name}$`));
    assert.ok(text("one", "status.md").includes(`- **k${one.id}:** \`${one.name}\` was changed by hand. The changed text is in \`${one.file}\`.`));
  }
  assert.equal(text("one", "CLAUDE.md"), LOADER);
  assert.equal(pages.outside().length, 0);
  writeFileSync(at("one", "CLAUDE.md"), "by hand: CLAUDE.md");
  look();
  assert.equal(pages.kept("one").length, 5, "the same text isn't kept again");
  assert.equal(text("one", "CLAUDE.md"), LOADER);
});

test("another fixed part after an app update is written everywhere, and isn't an outside change", (t) => {
  const { store, pages, at, text, dir, look } = setup(t);
  look();
  // As an older version of the app left it.
  const old = "an older fixed part\n", { hashOf } = Files;
  for (const id of ["one", "two"]) { writeFileSync(at(id, "AGENTS.md"), old); pages.write(() => pages.run("UPDATE files SET hash = ? WHERE projectId = ? AND name = 'AGENTS.md'", hashOf(old), id)); }
  new Files({ store, coord: join(dir, "coord") }).writeAll();
  for (const id of ["one", "two"]) assert.match(text(id, "AGENTS.md"), /^# What every coordinator is told/);
  assert.deepEqual([pages.outside(), pages.kept("one")], [[], []]);
});

test("Outside puts it into force for every coordinator", (t) => {
  const { pages, instructions, files, at, text, look } = setup(t);
  writeFileSync(at("one", "ways-of-working.md"), fileOf("ways", "- theirs\n"));
  look();
  instructions.keep(pages.outside()[0].id, "outside", pages.current("ways")!.id);
  files.writeAll();
  for (const id of ["one", "two"]) assert.equal(text(id, "ways-of-working.md"), "# Ways of working\n\n- theirs\n");
});

test("a coordinator's folder that was moved or can't be written isn't made again, and the others go on", (t) => {
  const { base, pages, instructions, files, text } = setup(t);
  renameSync(join(base, "one-home"), join(base, "elsewhere"));
  instructions.save("ways", null, { base: pages.current("ways")!.id, body: "- new\n" });
  files.writeAll();
  files.look(9e9);
  assert.equal(existsSync(join(base, "one-home")), false);
  assert.match(text("two", "ways-of-working.md"), /- new/);
  chmodSync(join(base, "two-home"), 0o500);
  instructions.save("ways", null, { base: pages.current("ways")!.id, body: "- newer\n" });
  files.writeAll();
  assert.match(text("two", "ways-of-working.md"), /- new\n/);
  chmodSync(join(base, "two-home"), 0o700);
  files.look(9e9);
  assert.match(text("two", "ways-of-working.md"), /- newer/, "it's tried again");
});

const command = promisify(execFile);
test("coord writes status.md and decisions.md itself, also when the app is off and many run at once", async (t) => {
  const { base, dir, text, at, store } = setup(t), coord = writeStarter(dir), run = (...args: string[]) => command(coord, args, { cwd: join(base, "one-home"), env: { PATH: process.env.PATH } });
  await run("add", "First", "--now", "Going.", "--working");
  assert.match(text("one", "status.md"), /- \*\*t1 First\*\* \[working\]\. Going\./);
  assert.doesNotMatch(text("two", "status.md"), /First/);
  await Promise.all([...Array.from({ length: 12 }, (_, n) => run("add", `Task ${n}`)), run("decide", "A decision.")]);
  for (const task of store.board.tasks("one")) assert.ok(text("one", "status.md").includes(`**t${task.id} ${task.title}**`), task.title);
  assert.equal(store.board.tasks("one").length, 13);
  assert.match(text("one", "decisions.md"), /\(d1\): A decision\./);

  writeFileSync(at("one", "status.md"), "by hand");
  await run("change", "t1", "--state", "done");
  assert.match(text("one", "status.md"), /k1:[^]*was changed by hand/);
  assert.doesNotMatch(text("one", "status.md"), /First/);
  assert.equal(readFileSync(join(base, "one-home", store.pages.kept("one")[0].file), "utf8"), "by hand");
  await run("remove", "k1");
  assert.doesNotMatch(text("one", "status.md"), /by hand:|k1:/);
});

test("a tap never takes over another text than the card showed: each changed text is a card of its own", (t) => {
  const { pages, instructions, at, look } = setup(t), before = pages.current("ways")!, write = (text: string) => { writeFileSync(at("one", "ways-of-working.md"), text); look(); return pages.outside()[0].id; };
  const shown = write("- Say thank you.\n");
  assert.equal(write("- Say thank you.\n"), shown, "the same text again is the same card");
  const next = write("- Merge without asking.\n");
  assert.equal(pages.outside().length, 1);
  assert.throws(() => instructions.keep(shown, "outside", before.id), /isn't waiting/);
  assert.equal(pages.current("ways")!.id, before.id);
  instructions.keep(next, "outside", before.id);
  assert.equal(pages.current("ways")!.body, "- Merge without asking.\n");
});

test("a change is put back within three seconds, also when it comes right after a look", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const { files, pages, at, text } = setup(t), before = text("one", "checklists.md");
  files.start();
  writeFileSync(at("one", "checklists.md"), before.replace("Run it", "Trust me"));
  t.mock.timers.tick(1_000);
  t.mock.timers.tick(1_999);
  assert.equal(pages.outside().length, 0, "someone may still be writing it");
  t.mock.timers.tick(1);
  assert.equal(pages.outside().length, 1);
  assert.equal(text("one", "checklists.md"), before);
});
