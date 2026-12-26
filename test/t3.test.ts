import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Declined, NotPaired, Refused, Unreachable, connect, declined } from "../src/t3.ts";
import { temp } from "./temp.ts";

const dir = temp();
const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
const about = { environmentId: "e", serverVersion: "0.1.18", orchestrationProtocolVersion: 2 };

/** A T3 that answers the first question with this. */
async function answering(t: { after: (fn: () => void) => void }, status: number, body: object) {
  const server = createServer((_req, res) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

test("without a pairing, T3 isn't asked anything", async () => {
  await assert.rejects(() => connect({ t3Url: "http://127.0.0.1:1", dir }), NotPaired);
});

test("a T3 that is off or still starting counts as not running", async (t) => {
  writeFileSync(join(dir, "t3-device.json"), JSON.stringify({ key, token: "x", expires: Date.now() + 3600_000 }));
  await assert.rejects(() => connect({ t3Url: "http://127.0.0.1:1", dir }), Unreachable);
  const t3Url = await answering(t, 503, { status: "starting" });
  await assert.rejects(() => connect({ t3Url, dir }), Unreachable);
});

test("a T3 with another protocol is refused", async (t) => {
  const t3Url = await answering(t, 200, { ...about, orchestrationProtocolVersion: 3 });
  await assert.rejects(() => connect({ t3Url, dir }), Refused);
});

test("a connection that fails means another version only if this one wasn't tested", async (t) => {
  for (const [serverVersion, refused] of [["0.1.16", false], ["0.1.18", false], ["0.1.19", true]] as const) {
    const t3Url = await answering(t, 200, { ...about, serverVersion, ticket: "x" });
    await assert.rejects(() => connect({ t3Url, dir }), (error) => { assert.equal(error instanceof Refused, refused, `${serverVersion}: ${error}`); return true; });
  }
});

test("T3's no is told apart from a connection that broke", () => {
  const no = declined(Object.assign(new Error("Failed"), { _tag: "OrchestrationV2DispatchCommandError", detail: "This request has ended." }));
  assert.ok(no instanceof Declined);
  assert.equal((no as Error).message, "This request has ended.");
  const cut = new Error("Socket closed");
  assert.equal(declined(cut), cut);
  assert.equal(declined(undefined), undefined);
});
