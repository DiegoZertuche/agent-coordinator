// Programs that tests put in place of real ones, and git. Both start quickly on a Mac.
import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Puts a small program there: a text for `sh`, or for Node if it begins with `#!` and Node. macOS looks into every new program file before its first start. That takes it from a third of a second up to
 *  several when many wait, because it does only a few at a time. So here all of them are one file that it has seen (`apart.ts` makes it), and that runs the text beside it. */
export function program(path: string, text: string): string {
  const known = process.env.TEST_PROGRAM, node = `#!${process.execPath}\n`; mkdirSync(dirname(path), { recursive: true }); rmSync(path, { force: true });
  if (!known) { writeFileSync(path, text, { mode: 0o755 }); return path; } // the demo, which isn't kept apart
  if (text.startsWith(node)) { writeFileSync(`${path}.cjs`, text); text = `exec '${process.execPath}' "$0.cjs" "$@"\n`; }
  writeFileSync(`${path}.sh`, text); linkSync(known, path); return path;
}

/** What /usr/bin/git starts, and a PATH with that and what macOS itself brings (apart.ts). */
export const GIT = process.env.TEST_GIT ?? "/usr/bin/git", SHORT_PATH = `${dirname(GIT)}:/usr/bin:/bin`;
