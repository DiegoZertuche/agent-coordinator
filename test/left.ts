// Ends what a real team in a test may have left running. A program that was killed can't take its board along, and one that's stopping may still need a moment.
import { execFileSync } from "node:child_process";
import { until } from "./until.ts";

const pids = (what: string) => { try { return execFileSync("pgrep", ["-f", what], { encoding: "utf8" }).trim().split("\n").map(Number); } catch { return []; } };
const end = (all: number[], signal: NodeJS.Signals) => { for (const pid of all) try { process.kill(pid, signal); } catch {} };

/** `home` is the test's own temp folder, which each of its programs has in its command. So nothing else is ever stopped here. */
export async function endAll(home: string) {
  const own = home.replace(/[^\w/-]/g, "\\$&"), programs = () => pids(`daemon\\.ts ${own}/`), boards = () => pids(`openboard serve .*${own}/`);
  await until("the team's program has ended", () => programs().length === 0, 15_000).catch(() => end(programs(), "SIGKILL"));
  await until("its board has ended", () => boards().length === 0, 1_000).catch(() => end(boards(), "SIGTERM"));
  await until("nothing of the test runs any more", () => boards().length + programs().length === 0, 10_000);
}
