// Runs the fast tests of the app and of the teams, and the teams' type check, at the same time. Each says all it has to say in one piece.
//   npm test -- --test-shard=1/4    one part of the tests, as on GitHub
import { spawn } from "node:child_process";
import { join } from "node:path";

const given = process.argv.slice(2), more = given.length ? ["--", ...given] : [];
const PARTS = { "the app's tests": ["run", "test:app", ...more], "the teams' type check": ["run", "types", "--workspace", "team"], "the teams' tests": ["test", "--workspace", "team", ...more] };
const running = Object.entries(PARTS).map(([name, args]) => {
  const child = spawn("npm", ["--silent", ...args], { cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "pipe"] }), said: Buffer[] = [];
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => said.push(part));
  const done = new Promise<string>((resolve) => child.once("close", (code) => {
    console.log(`\n---------- ${name}\n${Buffer.concat(said).toString()}`);
    if (code !== 0) process.exitCode = 1;
    resolve(`${code === 0 ? "passed" : "FAILED"}  ${name}`);
  }));
  return { child, done };
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => { for (const { child } of running) child.kill(signal); });
console.log((await Promise.all(running.map(({ done }) => done))).join("\n"));
