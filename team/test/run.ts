// Runs the tests of the teams, apart from what really runs on this computer.
//   node test/run.ts <what `node --test` takes>, also with its options after the files, as npm adds them
import { spawn } from "node:child_process";
import { apart } from "./apart.ts";
import { here } from "./on-a-mac.ts";

const { env, end } = apart(), given = process.argv.slice(2), isOption = (word: string) => word.startsWith("-");
const child = spawn(process.execPath, ["--no-warnings", "--test", ...here(), ...given.filter(isOption), ...given.filter((word) => !isOption(word))], { stdio: "inherit", env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
const code = await new Promise<number>((ok) => child.once("exit", (code) => ok(code ?? 1))), wrong = end();
if (wrong.length) console.error(`\nA test isn't apart from what is real:\n${wrong.map((line) => `  ${line}`).join("\n")}`);
process.exitCode = code || (wrong.length ? 1 : 0);
