// The folders of tests and checks. Each one goes when the process that made it ends, if what it was for has passed.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: { path: string; test?: { readonly passed: boolean } }[] = [];

/**
 * A new, empty folder. With the test it's for, only that test decides if it goes. Without one, everything in this process has to pass.
 * Nothing but this very path is ever removed.
 */
export function temp(test?: { readonly passed: boolean } | null, { name = process.env.TEST_RUN ? "t" : "coordinator-", within = tmpdir() } = {}): string {
  const path = mkdtempSync(join(within, name));
  made.push({ path, test: test ?? undefined });
  return path;
}

// Only now it's known how each test ended, also in its own last steps.
process.on("exit", (code) => {
  for (const { path, test } of made) {
    if (!(test ? test.passed : code === 0)) { if (existsSync(path)) console.error(`Kept after a failure: ${path}`); continue; }
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      console.error(`Couldn't remove ${path}: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
});
