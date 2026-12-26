// Runs tests with a temp folder of their own, and fails if they leave anything in it. Whatever they start gets the same folder.
//   node test/run.ts <what `node --test` takes>
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Short, because macOS takes only 103 characters for the path of the app's socket.
const folder = mkdtempSync(join(tmpdir(), "coord-")), remove = () => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const child = spawn(process.execPath, [...process.execArgv, "--test", ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, TMPDIR: folder, TEST_RUN: "1" } });
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => { stopped = true; child.kill(signal); });

const code = await new Promise<number>((resolve) => child.once("exit", (code) => resolve(code ?? 1)));
// Something that a test started and forgot may still be writing.
await new Promise((resolve) => setTimeout(resolve, 250));
const left = readdirSync(folder);
if (stopped || left.length === 0) remove();
else if (code === 0) console.error(`\nThe tests passed, but left something behind. A folder made with temp() from test/temp.ts goes by itself.\n${left.map((name) => `  ${join(folder, name)}`).join("\n")}`);
else console.error(`\nWhat the failed tests left is in ${folder}`);
process.exitCode = stopped ? 130 : code || (left.length > 0 ? 1 : 0);
