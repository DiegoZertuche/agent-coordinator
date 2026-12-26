// What the live checks do when T3 asks them to try again, doesn't answer, or can't have its port. No T3 is started here.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { SAVING, onceSaved, throwaway } from "./live/throwaway.ts";
import { temp } from "./temp.ts";

delete process.env.PORTS_UP;

const refused = (reason: string) => ({ _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "ThreadWorkspaceError", reason } }] });
/** T3's side: it gives these answers in turn, and the last one from then on. */
const t3 = (...answers: { _tag: string }[]) => { let asked = 0; return { ask: async () => answers[Math.min(asked++, answers.length - 1)], asked: () => asked }; };

test("a move is tried again while T3 still saves a checkpoint", async () => {
  const { ask, asked } = t3(refused(SAVING), refused(SAVING), { _tag: "Success" });
  await onceSaved(ask, 5_000);
  assert.equal(asked(), 3);
});

test("a move that T3 refuses for another reason fails at once", async () => {
  for (const reason of ["Finish or stop the thread's current work before moving it.", `"Other" is still saving a checkpoint. Try again after it finishes.`]) {
    const { ask, asked } = t3(refused(reason), { _tag: "Success" });
    await assert.rejects(onceSaved(ask, 5_000), (error: Error) => error.message.startsWith("T3 didn't move the thread: ") && error.message.includes(JSON.stringify(reason)));
    assert.equal(asked(), 1);
  }
});

test("a checkpoint that never ends fails the move after the limit, with T3's answer", async () => {
  const { ask, asked } = t3(refused(SAVING)), from = Date.now();
  await assert.rejects(onceSaved(ask, 300), (error: Error) => error.message.includes(SAVING));
  assert.ok(asked() > 1 && Date.now() - from >= 300);
});

/** A command that stands in for T3. It takes connections on the port it's given and never answers one. */
function silent(t: TestContext) {
  const base = temp(t), command = join(base, "silent"), started = join(base, "pid");
  writeFileSync(command, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(started)}, String(process.pid));\nrequire("node:net").createServer(() => {}).listen(Number(process.argv[4]), "127.0.0.1");\n`, { mode: 0o755 });
  return { base, command, started };
}
const alive = (pid: number) => { try { return process.kill(pid, 0); } catch { return false; } };
async function listening(host: string) {
  const server = createServer((socket) => socket.on("error", () => {}).end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n")).listen(0, host);
  await once(server, "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

test("a T3 that never answers is stopped before the check gives up, and nothing else is", { timeout: 20_000 }, async (t) => {
  const { base, command, started } = silent(t), { server, port } = await listening("127.0.0.1");
  await new Promise((resolve) => server.close(resolve));
  const other = spawn(command, ["serve", "--port", "0"], { stdio: "ignore" });
  t.after(() => other.kill("SIGKILL"));
  while (!existsSync(started) || readFileSync(started, "utf8") !== String(other.pid)) await new Promise((resolve) => setTimeout(resolve, 20));
  const t3 = await throwaway(join(base, "server"), port, undefined, 1_500);
  t.after(() => t3.stop());
  await assert.rejects(t3.start(command), /T3 didn't answer in 1\.5 seconds/);
  const pid = Number(readFileSync(started, "utf8"));
  assert.notEqual(pid, other.pid);
  assert.deepEqual([alive(pid), alive(other.pid!)], [false, true]);
});

test("a T3 that crashes while it starts is noticed at once", { timeout: 20_000 }, async (t) => {
  const { base, command } = silent(t), { server, port } = await listening("127.0.0.1");
  await new Promise((resolve) => server.close(resolve));
  writeFileSync(command, "#!/bin/sh\nkill -9 $$\n");
  const t3 = await throwaway(join(base, "server"), port, undefined, 15_000);
  await assert.rejects(t3.start(command), /T3 ended at once/);
  await t3.stop();
});

for (const host of ["127.0.0.1", "0.0.0.0", "::"]) {
  test(`a port that something else has on ${host} is named at once, and no T3 is started`, { timeout: 20_000 }, async (t) => {
    const { base, command, started } = silent(t), { server, port } = await listening(host);
    t.after(() => server.close());
    const t3 = await throwaway(join(base, "server"), port, undefined, 3_000), from = Date.now();
    t.after(() => t3.stop());
    await assert.rejects(t3.start(command), new RegExp(`Port ${port} is in use`));
    assert.ok(Date.now() - from < 2_000);
    assert.equal(existsSync(started), false);
    assert.equal(server.listening, true);
  });
}
