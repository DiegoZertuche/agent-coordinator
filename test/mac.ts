// Runs only the tests that need a Mac, of the app and of the teams: those whose names begin with `MARK` (team/test/on-a-mac.ts). All others run on Linux, on GitHub and with `npm run test:slow`.
//   npm run test:mac
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MARK } from "../team/test/on-a-mac.ts";
import { temp } from "./temp.ts";
import { together } from "./together.ts";

const ROOT = join(import.meta.dirname, "..");
/** Where tests are, what runs them there, and which files have some. */
export const SIDES = [["test", "test/run.ts", /^browser.*\.ts$|\.test\.ts$/], ["team/test", "team/test/run.ts", /\.test\.ts$/]] as const;
/** The files with such tests, and the names of these. */
export const marked = () => SIDES.map(([folder, runner, tests]) => {
  const all = readdirSync(join(ROOT, folder)).filter((name) => tests.test(name)).map((name) => ({ file: `${folder}/${name}`, names: namesIn(readFileSync(join(ROOT, folder, name), "utf8")) })).filter(({ names }) => names.length > 0);
  return { runner, files: all.map(({ file }) => file), names: all.flatMap(({ names }) => names) };
});
const namesIn = (text: string) => [...text.matchAll(new RegExp(`"(${MARK}[^"]+)"`, "g"))].map(([, name]) => name);
/** Which of these names a report in TAP doesn't have as a test that ran. A test within one that was left out never runs, whatever its name says. */
export const notRun = (names: string[], tap: string) => { const ran = [...tap.matchAll(/^ *(?:not )?ok \d+ - (.+)$/gm)].map(([, name]) => name.replace(/\\(.)/g, "$1")); return names.filter((name) => !ran.includes(name)); };

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  if (process.platform !== "darwin") throw new Error("These tests need a Mac");
  const all = marked(), dir = temp(), report = (i: number) => join(dir, `${i}.tap`);
  const [app, teams] = all.map(({ runner, files }, i) => [process.execPath, ...process.execArgv, runner, `--test-name-pattern=${MARK}`, "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=tap", `--test-reporter-destination=${report(i)}`, ...files]);
  await together({ "the app's tests that need a Mac": app, "the teams' tests that need a Mac": teams });
  const missed = all.flatMap(({ names }, i) => notRun(names, readFileSync(report(i), "utf8")));
  if (missed.length > 0) { console.error(`\nThese didn't run:\n${missed.map((name) => `  ${name}`).join("\n")}`); process.exitCode = 1; }
}
