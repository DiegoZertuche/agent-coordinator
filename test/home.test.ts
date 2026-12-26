import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Home, idOf } from "../src/home.ts";
import { temp } from "./temp.ts";

function setup() {
  const base = realpathSync(temp()), folder = join(base, "home"), other = join(base, "other");
  mkdirSync(folder);
  mkdirSync(other);
  const known = { folder, folderId: idOf(folder) };
  return { base, folder, other, known, home: Home.open(known)! };
}

test("a folder that is a link, was replaced or is gone isn't opened", () => {
  const { base, folder, other, known } = setup();
  assert.notEqual(Home.open(known), null);
  renameSync(folder, join(base, "moved"));
  assert.equal(Home.open(known), null);
  assert.equal(existsSync(folder), false, "and isn't made again");
  symlinkSync(join(base, "moved"), folder);
  assert.equal(Home.open(known), null, "also when the link leads to the right one");
  assert.equal(Home.open({ folder: other, folderId: known.folderId }), null);
});

test("a file is written whole, for this user only, and leaves nothing beside it", () => {
  const { folder, home } = setup();
  assert.equal(home.read("status.md"), "missing");
  home.write("status.md", "one\n");
  home.write("status.md", "two é\n");
  const read = home.read("status.md");
  assert.equal(typeof read === "object" && read.text, "two é\n");
  assert.deepEqual(readdirSync(folder), ["status.md"]);
  assert.equal((statSync(join(folder, "status.md")).mode & 0o777).toString(8), "600");
});

test("a link in a file's place is replaced, and what it points to keeps its text and time", () => {
  const { folder, other, home } = setup(), target = join(other, "secret");
  writeFileSync(target, "theirs");
  const before = statSync(target).mtimeMs;
  symlinkSync(target, join(folder, "AGENTS.md"));
  assert.equal(home.read("AGENTS.md"), "link");
  home.write("AGENTS.md", "ours\n");
  assert.equal(lstatSync(join(folder, "AGENTS.md")).isSymbolicLink(), false);
  assert.deepEqual([readFileSync(target, "utf8"), statSync(target).mtimeMs], ["theirs", before]);
});

test("no other name can be written, read or moved", () => {
  const { home, base } = setup();
  for (const name of ["../x", "agents.md", "kept/../x", "notes.md", "", "/etc/hosts", "constructor"]) {
    assert.throws(() => home.write(name as "AGENTS.md", "x"), /isn't one of the app's files/, name);
    assert.throws(() => home.read(name as "AGENTS.md"), /isn't one of the app's files/, name);
    assert.throws(() => home.move(name as "AGENTS.md", "kept"), /isn't one of the app's files/, name);
  }
  assert.equal(existsSync(join(base, "x")), false);
});

test("a kept copy gets a name of its own, also in the same second", () => {
  const { folder, home } = setup(), at = new Date(2026, 11, 24, 21, 40, 5);
  assert.equal(home.keep("status.md", "a", at), "kept/2026-12-24 21.40.05 status.md");
  assert.equal(home.keep("status.md", "b", at), "kept/2026-12-24 21.40.05 (2) status.md");
  assert.equal(readFileSync(join(folder, "kept/2026-12-24 21.40.05 status.md"), "utf8"), "a");
});

test("nothing is kept through a link", () => {
  const { folder, other, home } = setup();
  symlinkSync(other, join(folder, "kept"));
  const file = home.keep("status.md", "a", new Date());
  assert.equal(readFileSync(join(folder, file), "utf8"), "a");
  assert.deepEqual(readdirSync(other), []);
});

test("a folder in a file's place is moved aside with all that's in it", () => {
  const { folder, home } = setup();
  mkdirSync(join(folder, "status.md"));
  writeFileSync(join(folder, "status.md", "in"), "x");
  assert.equal(home.read("status.md"), "other");
  const file = home.keep("status.md", null, new Date());
  assert.equal(readFileSync(join(folder, file, "in"), "utf8"), "x");
  assert.equal(home.read("status.md"), "missing");
});

test("a folder replaced after it was opened isn't written to", () => {
  const { base, folder, other, home } = setup();
  renameSync(folder, join(base, "moved"));
  symlinkSync(other, folder);
  assert.throws(() => home.write("status.md", "x"), /isn't the one/);
  assert.deepEqual(readdirSync(other), []);
});
