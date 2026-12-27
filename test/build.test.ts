import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "../src/build.ts";
import { temp } from "./temp.ts";

test("the version changes with any file of the app, and with nothing else", (t) => {
  const one = temp(t), two = temp(t, { name: "coordinator-longer-" });
  for (const folder of ["page/fonts", "src", "team/src", "texts", "vendor/x", "docs"]) mkdirSync(join(one, folder), { recursive: true });
  for (const file of ["page/a.js", "page/fonts/b", "src/c.ts", "team/src/show.ts", "texts/d.md", "vendor/x/e.js", "docs/f.md"]) writeFileSync(join(one, file), file);
  cpSync(one, two, { recursive: true });
  const first = build(one);
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(build(two), first, "in another folder");
  assert.equal(build(`${one}/`), first, "with a slash at its end");
  writeFileSync(join(two, "docs/f.md"), "other");
  assert.equal(build(two), first, "a document isn't the app");
  const seen = new Set([first]);
  for (const file of ["page/a.js", "page/fonts/b", "src/c.ts", "team/src/show.ts", "texts/d.md", "vendor/x/e.js", "src/new.ts"]) { writeFileSync(join(two, file), "other"); seen.add(build(two)); }
  assert.equal(seen.size, 8);
  assert.equal(build(), build());
});
