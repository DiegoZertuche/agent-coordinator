import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { WEBSOCKET } from "./private.ts";

const root = join(import.meta.dirname, "..");
// Also files that aren't committed yet.
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src", "team/src", "page", "vendor", "texts", "package.json", "README.md"], { cwd: root, encoding: "utf8" }).trim().split("\n");

test("the shipped files hold nothing from anyone's own setup: no home folder, user name or fixed ID", () => {
  assert.ok(files.includes("src/store.ts") && files.includes("page/app.js") && files.includes("texts/coordinator.md") && files.includes("vendor/t3-client/client.js"));
  const id = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, home = /\/(Users|home)\/\w[^\s"'`]*/g;
  for (const file of files) {
    const text = readFileSync(join(root, file), "latin1");
    // Only zeros is no one's ID. T3's client uses it as a blank. And one is everyone's.
    assert.deepEqual((text.match(id) ?? []).filter((found) => /[^0-]/.test(found) && found !== WEBSOCKET), [], file);
    assert.deepEqual(text.match(home) ?? [], [], file);
    // On GitHub's computers the user is just "runner", which is also a word.
    for (const word of [userInfo().homedir, ...(process.env.CI ? [] : [userInfo().username])]) assert.equal(text.includes(word), false, `${file} has ${word}`);
  }
});
