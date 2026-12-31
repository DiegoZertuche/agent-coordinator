import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { heard } from "./heard.ts";
import { ownPort, PORTS } from "./port.ts";

test("a port that a test has for itself is given to no other, however long it takes until something opens it", async (t) => {
  // Several programs at once, as the files of a run are. They stay until all have theirs.
  const code = `const { ownPort } = await import(${JSON.stringify(import.meta.resolve("./port.ts"))}); for (let i = 0; i < 60; i++) console.log(await ownPort()); console.log("done"); process.stdin.resume();`;
  const all = Array.from({ length: 6 }, () => { const p = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code]); t.after(() => { p.kill("SIGKILL"); }); return heard(p); });
  await Promise.all(all.map((p) => p.says("done"))); const ports = all.flatMap((p) => p.said().match(/\d+/g)!.map(Number)), one = await ownPort();
  assert.equal(new Set([one, ...ports]).size, 361); assert.ok([one, ...ports].every((port) => port >= PORTS.from && port < PORTS.to));
});

test("the system gives none of these to a program that asks for any port", () => {
  const file = "/proc/sys/net/ipv4/ip_local_port_range"; // on Linux. macOS has those from 49,152
  assert.ok(PORTS.to <= (existsSync(file) ? Number(readFileSync(file, "utf8").split(/\s/)[0]) : 49_152), "tests would take each other's ports");
});
