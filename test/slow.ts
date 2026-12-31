// Runs the tests as on a computer that's slower than GitHub's: on Linux in Docker, each part with 2 cores instead of 4, with other work beside it, and with all that a server says coming late (test/late.ts).
//   npm run test:slow                             all of them, and on a Mac also those that need one (npm run test:mac)
//   npm run test:slow -- test/browser-write.ts    only these files, of the app or of the teams
//   --runs=5     so many times. A failure ends none of them, and at the end it says what failed in which run
//   --calm       without the other work
//   --late=500   how late each answer is, in milliseconds
//   --node=24    with the other version of Node
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { MARK } from "../team/test/on-a-mac.ts";
import { places } from "./places.ts";
import { runs as isRun, turn } from "./turn.ts";

const ROOT = join(import.meta.dirname, ".."), IMAGE = "coordinator-slow-tests", CORES = 2, MEMORY = 2300, PARTS = 8;
/** No part takes this long, unless it hangs. */
const LONGEST = 30 * 60;
const given = process.argv.slice(2), option = (name: string) => given.find((word) => word.startsWith(`--${name}=`))?.split("=")[1];
const files = given.filter((word) => !word.startsWith("-")), calm = given.includes("--calm"), node = option("node") ?? "22", runs = Number(option("runs") ?? 1);
const wrong = given.find((word) => (word.startsWith("-") ? !/^--(calm|runs=[1-9]\d*|late=\d+|node=(22|24))$/.test(word) : !existsSync(join(ROOT, word))));
if (wrong) {
  console.error(`${wrong} is ${wrong.startsWith("-") ? "nothing this knows. The first lines of test/slow.ts say what it takes" : "no file here"}.`);
  process.exit(1);
}
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const still = files.length === 0 ? await turn(["*"]) : () => {};
const said = mkdtempSync(join(tmpdir(), "coordinator-slow-")), made: string[] = [];
const end = () => { for (const name of made.splice(0)) try { docker("rm", "-f", name); } catch { /* it's gone */ } };
process.on("exit", end);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(130));

console.log("Getting Linux ready. The first time this takes a few minutes.");
execFileSync("docker", ["build", "-q", "-t", IMAGE, "-"], { input: execFileSync("cat", [join(ROOT, "test/slow.Dockerfile")]), stdio: ["pipe", "ignore", "inherit"] });
/** Runs something in a container, and gives how it ended and all it said. */
const inside = (name: string, command: string, input?: Buffer) => new Promise<{ code: number; text: string }>((resolve) => {
  const late = `cd w; export CI=1 TEST_LATE=${option("late") ?? 100} NODE_OPTIONS="--import=$PWD/test/late.ts --disable-warning=ExperimentalWarning"; `;
  const child = spawn("docker", ["exec", "-i", name, "timeout", String(LONGEST), "bash", "-c", `export PATH="/opt/node${node}/bin:$HOME/.local/bin:$PATH"; ${input ? "" : late}${command}`]), parts: Buffer[] = [];
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => parts.push(part));
  child.once("close", (code) => resolve({ code: code ?? 1, text: Buffer.concat(parts).toString() }));
  child.stdin.end(input);
});
// What's in this folder now, also what isn't committed, and nothing that git leaves out.
const names = execFileSync("git", ["ls-files", "-z", "-co", "--exclude-standard", "--deduplicate"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean), gone = new Set(execFileSync("git", ["ls-files", "-z", "-d"], { cwd: ROOT, encoding: "utf8" }).split("\0"));
const code = execFileSync("tar", [...(process.platform === "darwin" ? ["--no-xattrs"] : []), "-cf", "-", "--null", "-T", "-"], { cwd: ROOT, input: names.filter((name) => !gone.has(name)).join("\0"), maxBuffer: 2 ** 30, env: { ...process.env, COPYFILE_DISABLE: "1" } });

const jobs = files.length > 0
  ? [["test", files.filter((file) => !file.startsWith("team/"))], ["team/test", files.filter((file) => file.startsWith("team/"))]].filter(([, some]) => some.length > 0).map(([side, some]) => ({ what: `the files in ${side}`, command: `node ${side}/run.ts --test-reporter=spec ${(some as string[]).map((file) => `'${file}'`).join(" ")}` }))
  : Array.from({ length: PARTS }, (_, i) => [`npm test -- --test-shard=${i + 1}/${PARTS} --test-reporter=spec`, `npm run test:browser -- --test-shard=${i + 1}/${PARTS} --test-reporter=spec`]).flat().map((command) => ({ what: command, command }));
// Each container has cores of its own, and half of this computer's stay free. The slow runs of other folders share all this, so each gets what the others have left.
const [cores, memory] = docker("info", "--format", "{{.NCPU}} {{.MemTotal}}").split(" ").map(Number);
await places({
  docker, name: IMAGE, wanted: jobs.length, runs: isRun, got: (name) => made.push(name),
  all: Math.max(1, Math.min(Math.floor(Math.min(cores, availableParallelism() / 2) / CORES), Math.floor(memory / 2 ** 20 / MEMORY))),
  more: (place) => [`--cpuset-cpus=${place * CORES}-${(place + 1) * CORES - 1}`, `--memory=${MEMORY}m`, "--shm-size=512m", "--security-opt=seccomp=unconfined", IMAGE], // Chrome's own sandbox needs the last one
});
await Promise.all(made.map(async (name) => {
  const { code: failed, text } = await inside(name, "mkdir w && tar -xf - -C w && cd w && git init -q && git add -A && git commit -qm x && npm ci --silent", code);
  if (failed) throw new Error(`Not ready: ${text}`);
  if (!calm) docker("exec", "-d", name, "bash", "-c", "for i in $(seq $(nproc)); do while :; do :; done & done; wait");
}));

/** Each test that failed, and the runs in which it did. */
const red = new Map<string, number[]>(), fails = (what: string, run: number) => { const all = red.get(what) ?? []; if (!all.includes(run)) red.set(what, [...all, run]); };
for (let run = 1; run <= runs; run++) {
  let bad = false;
  const from = Date.now(), left = [...jobs], took = (since: number) => `${Math.round((Date.now() - since) / 1000)} s`;
  await Promise.all(made.map(async (name) => {
    for (let job = left.shift(); job; job = left.shift()) {
      const began = Date.now(), { code, text } = await inside(name, job.command), ran = [...text.matchAll(/^ℹ (?:pass|fail) (\d+)$/gm)].reduce((sum, [, n]) => sum + Number(n), 0), failed = code !== 0 || ran === 0; // Node also calls it a success if there was nothing to run
      still();
      if (failed) {
        bad = true;
        process.exitCode = 1;
        const tests = [...text.matchAll(/^test at (\S+)\n✖ (.*?)(?: \([\d.]+ms\))?$/gm)].map(([, at, name]) => `${at}  ${name}`);
        for (const one of tests.length > 0 ? tests : [`${job.what}, which names no test`]) fails(one, run);
        const file = join(said, `${run}-${job.what.replace(/\W+/g, "-")}.txt`); writeFileSync(file, text);
        console.log(`${text.includes("failing tests:") ? text.slice(text.indexOf("failing tests:")) : text.slice(-3000)}\nAll it said is in ${file}`);
      }
      console.log(`${failed ? "FAILED" : "passed"}  ${job.what}, ${ran} tests, ${took(began)}`);
    }
  }));
  console.log(`Run ${run} of ${runs} ${bad ? "FAILED" : "passed"}, ${took(from)}`);
}
end();
if (red.size > 0) console.log(`\nWhat failed in ${runs === 1 ? "this run" : `these ${runs} runs`}:\n${[...red].map(([what, all]) => `  ${what}${runs > 1 ? `, in run ${all.join(", ")}` : ""}`).join("\n")}`);
for (const file of files) if (readFileSync(join(ROOT, file), "utf8").includes(MARK)) console.log(`${file} also has tests that need a Mac. They didn't run here: npm run test:mac`);
if (!process.exitCode) rmSync(said, { recursive: true });
if (files.length === 0 && process.platform === "darwin") {
  console.log("\nNow the tests that need a Mac.");
  const code = await new Promise<number>((resolve) => spawn("npm", ["--silent", "run", "test:mac"], { cwd: ROOT, stdio: "inherit" }).once("exit", (code) => resolve(code ?? 1)));
  process.exitCode ||= code;
}
