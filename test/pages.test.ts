import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { temp } from "./temp.ts";

function setup(t: TestContext) {
  const dir = join(temp(t), "data"), store = new Store(dir);
  t.after(() => store.close());
  store.addProject({ id: "one", name: "One", t3ProjectId: "p", threadId: "t", threadProjectId: "q" });
  return { dir, store, pages: store.pages };
}

test("the newest version is in force, and a project's page is its own", (t) => {
  const { pages, store } = setup(t), start = pages.current("ways")!;
  pages.addVersion({ page: "ways", projectId: null, name: null, body: "- new\n", by: "user", suggestedBy: null, label: "Changed the text" });
  assert.equal(pages.current("ways")!.body, "- new\n");
  assert.deepEqual(pages.versions("ways").map((version) => version.id), [pages.current("ways")!.id, start.id], "newest first");
  assert.equal(pages.current("project", "one"), null);
  pages.addVersion({ page: "project", projectId: "one", name: "One", body: "x\n", by: "start", suggestedBy: null, label: "l" });
  assert.equal(pages.current("project", "one")!.name, "One");
  assert.equal(pages.current("project", "two"), null);
  store.addProject({ id: "one", name: "Uno", t3ProjectId: "p", threadId: "t", threadProjectId: "q" });
  assert.equal(pages.current("project", "one")!.name, "Uno", "renamed with npm run add");
});

test("another starting text in the app doesn't touch data that has one", (t) => {
  const { dir, pages } = setup(t), db = new DatabaseSync(join(dir, "coordinator.db"));
  db.exec("UPDATE versions SET body = 'as it was' WHERE page = 'ways'");
  db.close();
  const again = new Store(dir);
  assert.deepEqual(again.pages.versions("ways").map((version) => version.body), ["as it was"]);
  assert.equal(pages.current("ways")!.body, "as it was");
  again.close();
});

test("a change that fails halfway leaves nothing, and one inside another belongs to it", (t) => {
  const { pages, store } = setup(t), version = { page: "ways", projectId: null, name: null, body: "x", by: "user", suggestedBy: null, label: "l" } as const;
  let told = 0;
  store.board.on("change", () => told++);
  assert.throws(() => pages.write(() => { pages.addVersion(version); throw new Error("no"); }), /no/);
  assert.equal(pages.versions("ways").length, 1);
  pages.write(() => { pages.addVersion(version); pages.addVersion(version); });
  assert.equal(pages.versions("ways").length, 3);
  assert.equal(told, 1, "the page hears of it once");
});

test("only projects on the list with files from the app have a home", (t) => {
  const { pages, store } = setup(t);
  assert.equal(pages.home("one"), null);
  pages.setHome({ projectId: "one", folder: "/h", folderId: "1:2", kept: null });
  assert.deepEqual(pages.homes().map((home) => home.projectId), ["one"]);
  store.removeProject("One");
  assert.deepEqual(pages.homes(), []);
});
