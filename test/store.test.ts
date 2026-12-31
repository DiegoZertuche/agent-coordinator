import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { heard } from "../team/test/heard.ts";
import { temp } from "./temp.ts";

const folder = () => join(temp(), "data");
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);

test("a new install has no projects", () => {
  const store = new Store(folder());
  assert.deepEqual(store.projects(), []);
  store.close();
});

test("a later start keeps the list as it is", () => {
  const dir = folder();
  const first = new Store(dir);
  first.addProject({ id: "other", name: "Other", t3ProjectId: "p", threadId: "t", threadProjectId: "q" });
  first.close();
  const again = new Store(dir);
  assert.deepEqual(again.projects().map((project) => project.id), ["other"]);
  again.close();
});

test("the folder is 0700 and its files 0600", () => {
  const dir = folder();
  mkdirSync(dir, { mode: 0o755 });
  const store = new Store(dir);
  store.addSignIn("hash", Date.now() + 1000);
  assert.equal(mode(dir), "700");
  const files = readdirSync(dir);
  assert.ok(files.includes("coordinator.db"));
  for (const file of files) assert.equal(mode(join(dir, file)), "600", file);
  store.close();
});

test("a page sign-in is known until it runs out", () => {
  const store = new Store(folder());
  store.addSignIn("hash", 2000);
  assert.equal(store.isSignedIn("hash", 1999), true);
  assert.equal(store.isSignedIn("hash", 2000), false);
  assert.equal(store.isSignedIn("other", 1000), false);
  store.close();
});

test("reading waits while another command writes", async () => {
  const dir = folder(), store = new Store(dir);
  const writer = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "-e", `
    const db = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(join(dir, "coordinator.db"))});
    db.exec("BEGIN EXCLUSIVE"); console.log("locked"); setTimeout(() => db.exec("COMMIT"), 300);`]), ended = once(writer, "exit"); // it can end before the next line goes on
  await heard(writer).says("locked");
  assert.deepEqual(store.projects(), []);
  store.close();
  await ended;
});

test("a removed project is gone from the list", () => {
  const store = new Store(folder());
  store.addProject({ id: "1", name: "One", t3ProjectId: "p", threadId: "t", threadProjectId: "p" });
  assert.equal(store.removeProject("Two"), false);
  assert.equal(store.removeProject("One"), true);
  assert.deepEqual(store.projects(), []);
  store.close();
});
