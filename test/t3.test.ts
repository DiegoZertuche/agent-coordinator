import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { COPY } from "../src/copy.ts";
import { Declined, NotPaired, Refused, Unreachable, connect, declined } from "../src/t3.ts";
import { program } from "../team/test/program.ts";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";

// The app gives T3 a few seconds for an answer. A busy computer can take longer, and here every answer comes.
const { timeout } = AbortSignal;
AbortSignal.timeout = () => timeout.call(AbortSignal, LIMIT);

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

/** A connection whose T3 command writes down which T3 it was called for. This runs inside another T3, as an agent does. */
async function noting(t: TestContext, t3Home?: string) {
  const at = temp(t), t3Command = join(at, "t3"), called = join(at, "called"), was = process.env.T3CODE_HOME;
  program(t3Command, `#!/bin/sh\necho "$T3CODE_HOME" >> '${called}'\necho '{"messageId":"m1"}'\n`);
  writeFileSync(join(at, "t3-device.json"), JSON.stringify({ key, token: "x", expires: Date.now() + 3600_000 }));
  process.env.T3CODE_HOME = "/the/real/one";
  t.after(() => { if (was === undefined) delete process.env.T3CODE_HOME; else process.env.T3CODE_HOME = was; });
  const { t3, close } = await connect({ t3Url: await answering(t, 200, { ...about, ticket: "x" }), dir: at, t3Command, t3Home }, async () => ({ call: async () => ({}), stream: async () => {}, close: async () => {} }));
  t.after(close);
  return { t3, called: () => (existsSync(called) ? readFileSync(called, "utf8") : "") };
}

test("a note goes to the T3 that was named, also from inside another one", async (t) => {
  const { t3, called } = await noting(t, "/named/t3");
  assert.equal(await t3.note("thread-1", "hi"), "m1");
  assert.equal(called(), "/named/t3\n");
});

test("in a copy, a note without a named T3 goes nowhere", { skip: COPY === "" && "this is the real one" }, async (t) => {
  const { t3, called } = await noting(t);
  await assert.rejects(t3.note("thread-1", "hi"), /COORDINATOR_T3_HOME=/);
  assert.equal(called(), "");
});

test("T3's no is told apart from a connection that broke", () => {
  const no = declined(Object.assign(new Error("Failed"), { _tag: "OrchestrationV2DispatchCommandError", detail: "This request has ended." }));
  assert.ok(no instanceof Declined);
  assert.equal((no as Error).message, "This request has ended.");
  const cut = new Error("Socket closed");
  assert.equal(declined(cut), cut);
  assert.equal(declined(undefined), undefined);
});
