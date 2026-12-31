// Runs tests apart from what really runs on this Mac (team/test/apart.ts) and with a temp folder of their own, and fails if they leave anything in it or a program that uses it. Whatever they start gets the same folder.
//   node test/run.ts <what `node --test` takes>, also with its options after the files, as npm adds them: npm run test:browser -- --test-shard=1/5
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { apart } from "../team/test/apart.ts";
import { here } from "../team/test/on-a-mac.ts";
import { turn } from "./turn.ts";

await turn(process.argv.slice(2));

// Short, because macOS takes only 103 characters for the path of the app's socket.
const folder = mkdtempSync(join(tmpdir(), "coord-")), remove = () => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const { env, end } = apart(), given = process.argv.slice(2), isOption = (word: string) => word.startsWith("-");
/** Each file of page tests opens four pages at a time. With as many files at once as Node starts, the pages would only take turns, which takes more of the computer and no less time. */
const atOnce = given.some((word) => /browser[^/]*\*/.test(word)) && !given.some((word) => word.startsWith("--test-concurrency")) ? [`--test-concurrency=${Math.max(2, Math.round(availableParallelism() * 0.4))}`] : [];
const child = spawn(process.execPath, [...process.execArgv, "--test", ...here(), ...atOnce, ...given.filter(isOption), ...given.filter((word) => !isOption(word))], { stdio: "inherit", env: { ...env, TMPDIR: folder, TEST_RUN: "1" } });
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => { stopped = true; child.kill(signal); });

const code = await new Promise<number>((resolve) => child.once("exit", (code) => resolve(code ?? 1)));
// Something that a test started and forgot may still be writing.
await new Promise((resolve) => setTimeout(resolve, 250));
/** What still runs with a path in this folder, as `<process ID> <command>`. The folder's name is only this run's. */
const running = () => { try { return execFileSync("pgrep", ["-fl", basename(folder)], { encoding: "utf8" }).trim().split("\n").filter(Boolean); } catch { return []; } };
for (const late = Date.now() + 10_000; running().length > 0 && Date.now() < late; ) await new Promise((resolve) => setTimeout(resolve, 100)); // one that's ending
const on = running();
for (const line of on) try { process.kill(Number.parseInt(line, 10)); } catch { /* it has ended by now */ }
if (on.length > 0 && !stopped) console.error(`\nThe tests left programs running. They're stopped now, but a test has to stop what it starts:\n${on.map((line) => `  ${line}`).join("\n")}`);
const left = readdirSync(folder), wrong = end();
if (wrong.length > 0) console.error(`\nA test isn't apart from what's real:\n${wrong.map((line) => `  ${line}`).join("\n")}`);
if (stopped || left.length === 0) remove();
else if (code === 0) console.error(`\nThe tests passed, but left something behind. A folder made with temp() from test/temp.ts goes by itself.\n${left.map((name) => `  ${join(folder, name)}`).join("\n")}`);
else console.error(`\nWhat the failed tests left is in ${folder}`);
process.exitCode = stopped ? 130 : code || (left.length + on.length + wrong.length > 0 ? 1 : 0);
