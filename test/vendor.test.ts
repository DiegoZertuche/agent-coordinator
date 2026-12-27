import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";

const folder = new URL("../vendor/t3-client/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder), "utf8");

test("client.js matches the SHA-256 in its README", () => {
  const recorded = read("README.md").match(/SHA-256: `([0-9a-f]{64})`/)?.[1];
  assert.equal(createHash("sha256").update(read("client.js")).digest("hex"), recorded);
});

test("client.js has no paths or names from this Mac", () => {
  const code = read("client.js");
  // On GitHub's computers the user is just "runner", which is also a word in there.
  for (const word of ["/Users/", "/private/", userInfo().homedir, ...(process.env.CI ? [] : [userInfo().username])]) {
    assert.equal(code.includes(word), false, word);
  }
});

test("client.js loads and exports everything the app uses", async () => {
  const client = await import("../vendor/t3-client/client.js");
  for (const name of [
    "openSession", "initialThreadStreamState", "applyThreadStreamItem", "applyThreadHistoryPage", "decodeHistoryPage",
    "sentMessageFromToolItem", "resolveUserMessagePresentation", "turnItemFoldReplyEntry",
    "findTerminalTurnFoldAssistantIndex", "selectRetainedTurnFoldAssistantIds",
    "looksLikeInterimNarration", "replaceComposerContextReferences",
  ]) assert.notEqual(client[name], undefined, name);
});
