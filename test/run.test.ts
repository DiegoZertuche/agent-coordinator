// The runner itself: tests that leave a program behind don't pass, and it's gone afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

test("tests that leave a program running fail, and it's stopped", async (t) => {
  const dir = temp(t), says = (stops: boolean) => {
    const file = join(dir, `${stops}.test.mjs`);
    // The program has a path in the run's own folder, as a team's board does.
    writeFileSync(file, `import { test } from "node:test"; import { spawn } from "node:child_process";
      test("starts one", () => { const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", process.env.TMPDIR], { detached: true, stdio: "ignore" }); child.unref(); console.log("pid", child.pid); ${stops ? "child.kill();" : ""} });`);
    const { NODE_TEST_CONTEXT: _, ...env } = process.env, { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "run.ts"), file], { env, encoding: "utf8" });
    return { status, stderr, pid: Number(/pid (\d+)/.exec(stdout)![1]) };
  };
  const left = says(false), fine = says(true);
  assert.deepEqual([left.status, /left programs running/.test(left.stderr)], [1, true]);
  await until("it's gone", () => { try { process.kill(left.pid, 0); return false; } catch { return true; } });
  assert.deepEqual([fine.status, /left programs/.test(fine.stderr)], [0, false]);
});
