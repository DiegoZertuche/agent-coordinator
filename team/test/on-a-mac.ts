// Which tests need a Mac, and what a test needs besides that a computer may not have.

/** The name of a test, or of a group, begins with this if it needs a Mac: for a command that only macOS has or that says something else there, for its disk, which doesn't tell upper and lower case apart,
 *  or for what the person's Mac does with a script or a key. That also goes for one that would pass elsewhere without trying what it's for. On a Mac all tests run. Elsewhere the runners leave these out,
 *  and GitHub has a job on a Mac that runs just these (test/mac.ts in the app). */
export const MARK = "On a Mac: ";
/** What `node --test` gets for that. In the tests of the runners, TEST_SYSTEM takes the place of the computer's own system. */
export const here = () => ((process.env.TEST_SYSTEM ?? process.platform) === "darwin" ? [] : [`--test-skip-pattern=${MARK}`]);

/** For `skip`: nothing if it's there, and otherwise why the test is skipped. On GitHub that's an error, because nobody would see there that a test didn't run. */
export function needs(it: unknown, name: string): string | false {
  if (it) return false;
  if (process.env.CI) throw new Error(`${name} is not installed, and all tests have to run here`);
  return `${name} is not installed`;
}
