// Runs a few commands at the same time. Each says all it has to say in one piece, and the end says which of them passed.
import { spawn } from "node:child_process";
import { join } from "node:path";

export async function together(commands: Record<string, string[]>) {
  const running = Object.entries(commands).map(([name, [command, ...args]]) => {
    const child = spawn(command, args, { cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "pipe"] }), said: Buffer[] = [];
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
}
