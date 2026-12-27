// Everything in this repo is public as soon as it's pushed. This looks at each file that is tracked or could be committed next.
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { hidden, privateIn, type Known } from "./private.ts";

const root = join(import.meta.dirname, "..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, maxBuffer: 1 << 28 });
const names = (...args: string[]) => git(...args, "-z").toString().split("\0").filter(Boolean);
/** What git would commit: for a link, the place it leads to. Nothing if it's gone. */
const content = (file: string) => {
  const path = join(root, file), about = lstatSync(path, { throwIfNoEntry: false });
  return !about ? Buffer.alloc(0) : about.isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path);
};
/** The user's own, because the tests have a made-up home folder. */
const { username, homedir: home } = userInfo();
/** Nothing if it isn't set. */
const setting = (...args: string[]) => { try { return execFileSync("git", ["config", ...args], { cwd: root, env: { ...process.env, HOME: home } }).toString().trim().split("\n").filter(Boolean); } catch { return []; } };

const owner = /^Copyright \(c\) \d{4} (.+)$/m.exec(readFileSync(join(root, "LICENSE"), "utf8"))![1];
// On GitHub's computers the user is just "runner".
const own = process.env.CI ? [] : [...setting("user.name"), ...setting("user.email"), username, home].filter((one) => one !== owner);

test("no file has anything private: no names, addresses, folders, IDs, keys or hidden data in pictures", () => {
  const known: Known = { owner, own, words: setting("--get-all", "private.word") };
  const files = names("ls-files", "--cached", "--others", "--exclude-standard"), changed = new Set(names("diff", "--name-only"));
  assert.ok(files.includes("README.md") && files.includes("test/private.ts") && files.includes("page/icon-512.png"));
  const found = [...new Set(files)].flatMap((file) => [
    ...privateIn(file, content(file), known),
    // What was added for the next commit can differ from what's in the folder.
    ...(changed.has(file) ? privateIn(file, git("show", `:${file}`), known).map((line) => `${line}, as it's staged`) : []),
  ]);
  assert.deepEqual(found, []);
});

// In pieces, so that the test above doesn't find them here.
const known: Known = { owner: "Robin Sample", own: ["kim.example", "/Us" + "ers/kim.example"], words: ["Bluebird"] };
const look = (text: string, path = "docs/a.md") => privateIn(path, Buffer.from(text), known);
for (const [what, text] of Object.entries({
  "a home folder": "in /Us" + "ers/kim/work",
  "a folder of a real project": "in ~/Devel" + "oper/shop",
  "an ID": "thread 3f2b8c1d-" + "9a4e-4c57-b1d2-6e8f7a9b0c1d",
  "an email address": "write to kim" + "@mail.test-place.com",
  "a computer's name": "on Kims-Mac" + "Book-Pro",
  "a name in Tailscale": "https://my-mac.tail1a2b3c" + ".ts.net:8444",
  "an address in Tailscale or at home": "at 192.168" + ".1.20",
  "a key": "sk-an" + "t-REDACTED",
  "a sign-in link": "http://127.0.0.1:4747/" + "#AbCdEfGhIjKlMnOpQrStUvWxYz012345",
  "the owner's name": "as Robin wanted",
  "something of yours (name, address or folder)": "made by kim.example",
  "one of your private words": "like in bluebird, too",
})) test(`finds ${what}, and says where`, () => {
  assert.deepEqual(look(`One\n${text}\n`), [`docs/a.md:2 has ${what}`]);
});

for (const [what, texts] of Object.entries({
  "a folder of a real project": ["~/.t3/work" + "trees/shop/a", "/Vol" + "umes/Backup", "/private/var/fol" + "ders/x_/abc/T"],
  "an ID": ["mcp:launch:" + "3f2b8c1d9a4e4c57b1d26e8f7a9b0c1d"],
  "a computer's name": ["ssh kims-mini.lo" + "cal"],
  "an address in Tailscale or at home": ["10.0" + ".1.20", "172.20" + ".1.2", "fd7" + "a:115c:a1e0::1"],
  "a key": ["sk-pr" + "oj-REDACTED", "AIz" + "aSyA1b2C3d4E5f6G7h8I9", "npm" + "_a1B2c3D4e5F6g7H8", "sk_li" + "ve_a1B2c3D4e5F6", "Bea" + "rer a1B2c3D4e5F6g7H8i9J0"],
  "the owner's name": ["by RobinSample", "https://github.com/RobinSample/other"],
})) test(`finds ${what} in its other forms`, () => {
  for (const text of texts) assert.deepEqual(look(text), [`docs/a.md:1 has ${what}`], text);
});

test("made-up names, links to the repo and the line in LICENSE are fine", () => {
  assert.deepEqual(look("/Users/someone/work, sam@example.com, https://me:pw@place.test-site.com, @project.md, my-mac.example.ts.net, 00000000-0000-4000-8000-000000000001, https://github.com/RobinSample/agent-coordinator, https://github.com/RobinSample/agent-team/blob/main/README.md, .env.local, settings.local.json, ~/Developer/<project>, version 10.0.1, robins, bluebirds"), []);
  assert.deepEqual(look("MIT License\n\nCopyright (c) 2026 Robin Sample\n", "LICENSE"), []);
  assert.equal(look("Copyright (c) 2026 Robin Sample\n").length, 1);
});

test("finds files that are never for others, and kinds it can't look into", () => {
  for (const path of [".env.local", "data/coordinator.db", "app.log", "t3-device.json"]) assert.match(look("x", path)[0], /never for others/, path);
  assert.match(look("x", "docs/film.mp4")[0], /nobody has looked at/);
  assert.match(look("x", "docs/bluebird.md")[0], /private words/);
});

test("finds hidden data in pictures", () => {
  const png = readFileSync(join(root, "page/icon-180.png")), note = Buffer.from("\0\0\0\x03tEXta\0b\0\0\0\0", "latin1");
  assert.deepEqual(hidden(png), []);
  assert.deepEqual(hidden(Buffer.concat([png.subarray(0, 33), note, png.subarray(33)])), ["tEXt"]);
  assert.deepEqual(hidden(Buffer.concat([png, Buffer.from("more")])), ["something after its end"]);
  const profile = Buffer.from("\0\0\0\x03iCCPa\0b\0\0\0\0", "latin1");
  assert.deepEqual(hidden(Buffer.concat([png.subarray(0, 33), profile, png.subarray(33)])), ["iCCP"]);
  const webp = (kind: string) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBP"), Buffer.from(kind), Buffer.from([1, 0, 0, 0, 7, 0])]);
  assert.deepEqual([hidden(webp("VP8L")), hidden(webp("EXIF"))], [[], ["EXIF"]]);
});
