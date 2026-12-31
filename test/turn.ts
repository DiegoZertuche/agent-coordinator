// Whole runs of the tests take turns on one Mac. Two threads that test in folders of their own would only make each other slow. Runs of the same folder go together, because `npm test` and
// `npm run test:browser` belong together. Runs of single files never wait. With TEST_TURN=1 a whole run doesn't either.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Nobody waits longer than this for one run, because it must be hanging. */
const LONGEST = 15 * 60_000;

/** Whether this is still a run of the tests. After it ended, another program can get its process ID, and so can this run. */
export const runs = (pid: string) => {
  if (pid === String(process.pid)) return false;
  try { process.kill(Number(pid), 0); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EPERM") return false; } // that one is there, and somebody else's
  // Where `ps` isn't allowed, whatever has that ID counts as the run.
  try { return /test\/(run|all|slow)\.ts\b/.test(execFileSync("ps", ["-o", "command=", "-p", pid], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch { return true; }
};

/** Waits for this run's turn, if it takes one. Each run has a file here, `<when it came>-<process ID>`, with its folder in it. Gives what a run that takes longer than that says now and then: it isn't hanging. */
export async function turn(given: string[], { root = join(import.meta.dirname, ".."), dir = join(tmpdir(), "coordinator-test-turns") } = {}) {
  const inside = process.env.TEST_TURN;
  process.env.TEST_TURN = "1"; // whatever this run starts is part of it
  if (process.env.CI || inside || !given.some((word) => !word.startsWith("-") && word.includes("*"))) return () => {};
  mkdirSync(dir, { recursive: true });
  const mine = `${String(Date.now()).padStart(13, "0")}-${process.pid}`, file = join(dir, mine);
  writeFileSync(file, root);
  process.on("exit", () => rmSync(file, { force: true }));
  const still = () => utimesSync(file, new Date(), new Date());
  /** The first one that came before this one, from another folder. */
  const before = () => readdirSync(dir).sort().filter((name) => name < mine).find((name) => {
    try {
      if (readFileSync(join(dir, name), "utf8") === root || Date.now() - statSync(join(dir, name)).mtimeMs > LONGEST) return false;
    } catch { return false; } // it has just ended
    if (runs(name.split("-")[1])) return true;
    rmSync(join(dir, name), { force: true });
    return false;
  });
  for (let said = false, other = before(); other; other = before()) {
    if (!said) console.error(`Tests of another folder run on this Mac (process ${other.split("-")[1]}). This run waits until they're done.`);
    said = true;
    still();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return still;
}
