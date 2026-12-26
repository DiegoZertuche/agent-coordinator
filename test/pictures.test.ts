import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openPicture } from "../src/pictures.ts";
import { temp } from "./temp.ts";

const base = realpathSync(temp());
const proj = join(base, "proj"), other = join(base, "proj-other"), worktree = join(base, "trees", "proj"), foreign = join(base, "foreign", "proj");
for (const folder of [proj, other, worktree, foreign]) mkdirSync(folder, { recursive: true });
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const put = (folder: string, name: string, body: Buffer | string = PNG) => { const path = join(folder, name); writeFileSync(path, body); return path; };
/** As if exactly this path stood in a message. */
const open = (path: string, folders = [proj, worktree]) => openPicture(path, { shown: new Set([path]), folders });

for (const [name, type, head] of [
  ["a.png", "image/png", PNG], ["a.jpg", "image/jpeg", Buffer.from("ffd8ffe000104a4649460001", "hex")],
  ["a.gif", "image/gif", Buffer.from("GIF89a123456")], ["a b.webp", "image/webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")],
] as const) {
  test(`${name} inside the project opens`, async () => {
    const picture = await open(put(proj, name, head));
    assert.equal(picture?.type, type);
    assert.deepEqual(picture?.body, head);
  });
}

test("a picture in a worktree T3 reports for the project opens, one in another project's isn't", async () => {
  assert.notEqual(await open(put(worktree, "a.png")), null);
  assert.equal(await open(put(foreign, "a.png")), null);
});

test("a path no message mentions is refused, also as another spelling of one that is", async () => {
  const path = put(proj, "b.png");
  assert.equal(await openPicture(path, { shown: new Set(), folders: [proj] }), null);
  assert.equal(await openPicture(`${proj}/../proj/b.png`, { shown: new Set([path]), folders: [proj] }), null);
});

test("a link that leads outside is refused, one that stays inside opens", async () => {
  const outside = put(base, "secret.png"), inside = put(proj, "c.png");
  symlinkSync(outside, join(proj, "out.png"));
  symlinkSync(inside, join(proj, "in.png"));
  symlinkSync(base, join(proj, "up"));
  assert.equal(await open(join(proj, "out.png")), null);
  assert.equal(await open(join(proj, "up", "secret.png")), null);
  assert.notEqual(await open(join(proj, "in.png")), null);
});

test("a path that climbs out is refused", async () => {
  put(base, "climb.png");
  assert.equal(await open(`${proj}/../climb.png`), null);
});

test("a folder that only starts with the same name is refused", async () => {
  assert.equal(await open(put(other, "a.png")), null);
});

test("a project folder that is itself reached through a link still works", async () => {
  const alias = join(base, "alias");
  symlinkSync(proj, alias);
  assert.notEqual(await open(put(proj, "d.png"), [alias]), null);
});

test("anything that isn't a picture is refused", async () => {
  assert.equal(await open(put(proj, "text.png", "API_KEY=secret and more")), null);
  assert.equal(await open(put(proj, "a.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(await open(put(proj, "empty.png", "")), null);
  mkdirSync(join(proj, "folder.png"));
  assert.equal(await open(join(proj, "folder.png")), null);
  assert.equal(await open(join(proj, "missing.png")), null);
  assert.equal(await open("relative.png"), null);
  assert.equal(await open(`${proj}/a.png\0.txt`), null);
});

test("anything over 20 MB is refused", async () => {
  const path = put(proj, "big.png");
  truncateSync(path, 20 * 1024 * 1024 + 1);
  assert.equal(await open(path), null);
});

test("no folders means no pictures", async () => {
  assert.equal(await open(put(proj, "e.png"), []), null);
  assert.equal(await open(put(proj, "e.png"), [join(base, "gone")]), null);
});
