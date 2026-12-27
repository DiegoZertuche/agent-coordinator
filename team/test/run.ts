// Runs the tests of the teams, apart from what really runs on this computer.
//   node test/run.ts <what `node --test` takes>
import { spawn } from "node:child_process";
import { apart } from "./apart.ts";

const { env, end } = apart(), child = spawn(process.execPath, ["--no-warnings", "--test", ...process.argv.slice(2)], { stdio: "inherit", env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
const code = await new Promise<number>((ok) => child.once("exit", (code) => ok(code ?? 1))), wrong = end();
if (wrong.length) console.error(`\nA test isn't apart from what is real:\n${wrong.map((line) => `  ${line}`).join("\n")}`);
process.exitCode = code || (wrong.length ? 1 : 0);
