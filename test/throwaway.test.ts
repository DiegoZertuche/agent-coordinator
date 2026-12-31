// What the live checks do when T3 asks them to try again, doesn't answer, or can't have its port. No T3 is started here.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { names } from "../src/copy.ts";
import { ownPort } from "../team/test/port.ts";
import { program } from "../team/test/program.ts";
import { SAVING, onceSaved, portOf, throwaway } from "./live/throwaway.ts";
import { temp } from "./temp.ts";
import { LIMIT, until } from "./until.ts";

delete process.env.PORTS_UP;

const refused = (reason: string) => ({ _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "ThreadWorkspaceError", reason } }] });
/** T3's side: it gives these answers in turn, and the last one from then on. */
const t3 = (...answers: { _tag: string }[]) => { let asked = 0; return { ask: async () => answers[Math.min(asked++, answers.length - 1)], asked: () => asked }; };

test("a live check never uses a port of the real T3, the real app or this copy", (t) => {
  t.after(() => { delete process.env.PORTS_UP; });
  for (const { port, phonePort } of [names(""), names()]) for (const taken of [3773, port, phonePort]) {
    delete process.env.PORTS_UP;
    assert.throws(() => portOf(taken), /Refusing/, String(taken));
    process.env.PORTS_UP = String(taken - 3000);
    assert.throws(() => portOf(3000), /Refusing/, `${taken}, after moving`);
  }
  delete process.env.PORTS_UP;
  assert.equal(portOf(3799), 3799);
});

test("no two live checks use the same port, so they can run side by side", () => {
  const folder = join(import.meta.dirname, "live"), used = readdirSync(folder).filter((name) => name.endsWith(".ts") && name !== "throwaway.ts").flatMap((name) => [...readFileSync(join(folder, name), "utf8").matchAll(/\b[345]7\d\d\b/g)].map(([port]) => [port, name]));
  assert.ok(used.length > 25);
  assert.deepEqual(used.filter(([port], i) => used.findIndex(([other]) => other === port) !== i), []);
});

test("a move is tried again while T3 still saves a checkpoint", async () => {
  const { ask, asked } = t3(refused(SAVING), refused(SAVING), { _tag: "Success" });
  await onceSaved(ask, LIMIT);
  assert.equal(asked(), 3);
});

test("a move that T3 refuses for another reason fails at once", async () => {
  for (const reason of ["Finish or stop the thread's current work before moving it.", `"Other" is still saving a checkpoint. Try again after it finishes.`]) {
    const { ask, asked } = t3(refused(reason), { _tag: "Success" });
    await assert.rejects(onceSaved(ask, LIMIT), (error: Error) => error.message.startsWith("T3 didn't move the thread: ") && error.message.includes(JSON.stringify(reason)));
    assert.equal(asked(), 1);
  }
});

test("a checkpoint that never ends fails the move after the limit, with T3's answer", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { ask, asked } = t3(refused(SAVING));
  // Each question takes 100 ms, by the clock that the limit goes by.
  await assert.rejects(onceSaved(async () => { t.mock.timers.tick(100); return ask(); }, 300), (error: Error) => error.message.includes(SAVING));
  assert.equal(asked(), 4, "up to the limit, and once after it");
});

/** A command that stands in for T3. It takes connections on the port it's given and never answers one. */
function silent(t: TestContext) {
  const base = temp(t), command = join(base, "silent"), started = join(base, "pid");
  program(command, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(started)}, String(process.pid));\nrequire("node:net").createServer(() => {}).listen(Number(process.argv[4]), "127.0.0.1");\n`);
  return { base, command, started };
}
const alive = (pid: number) => { try { return process.kill(pid, 0); } catch { return false; } };
async function listening(host: string) {
  const server = createServer((socket) => socket.on("error", () => {}).end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n")).listen(0, host);
  await once(server, "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

test("a T3 that never answers is stopped before the check gives up, and nothing else is", { timeout: 2 * LIMIT }, async (t) => {
  const { base, command, started } = silent(t), port = await ownPort();
  const other = spawn(command, ["serve", "--port", "0"], { stdio: "ignore" });
  t.after(() => other.kill("SIGKILL"));
  const running = () => (existsSync(started) ? Number(readFileSync(started, "utf8")) : 0);
  await until("the other one runs", () => running() === other.pid);
  // Its time only begins to go by once it runs. A slow computer may need longer than that to start it.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const t3 = await throwaway(join(base, "server"), port, undefined, 1_500);
  t.after(() => t3.stop());
  const refused = assert.rejects(t3.start(command), /T3 didn't answer in 1\.5 seconds/);
  await until("it runs", () => running() !== other.pid && running() > 0);
  const pid = running();
  assert.equal(alive(pid), true);
  t.mock.timers.tick(1_501);
  await refused;
  assert.notEqual(pid, other.pid);
  assert.deepEqual([alive(pid), alive(other.pid!)], [false, true]);
});

test("a T3 that crashes while it starts is noticed at once", { timeout: 2 * LIMIT }, async (t) => {
  const { base, command } = silent(t), port = await ownPort();
  program(command, "#!/bin/sh\nkill -9 $$\n");
  const t3 = await throwaway(join(base, "server"), port, undefined, LIMIT);
  await assert.rejects(t3.start(command), /T3 ended at once/);
  await t3.stop();
});

for (const host of ["127.0.0.1", "0.0.0.0", "::"]) {
  test(`a port that something else has on ${host} is named at once, and no T3 is started`, { timeout: 2 * LIMIT }, async (t) => {
    const { base, command, started } = silent(t), { server, port } = await listening(host);
    t.after(() => server.close());
    const t3 = await throwaway(join(base, "server"), port, undefined, 2 * LIMIT), from = Date.now();
    t.after(() => t3.stop());
    await assert.rejects(t3.start(command), new RegExp(`Port ${port} is in use`));
    assert.ok(Date.now() - from < LIMIT, "it didn't wait for an answer");
    assert.equal(existsSync(started), false);
    assert.equal(server.listening, true);
  });
}
