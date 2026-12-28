// Waiting in tests. A test waits for what has to come, never for a time in which it should have come: on a slow or busy computer everything
// takes longer. Time that matters to the app itself passes only when the test says so.

/** Long enough for the slowest computer. It only ends a test that would never end, so it's no measure of how fast something has to be. While you write a test, TEST_LIMIT=5000 says sooner that it waits for nothing. */
export const LIMIT = Number(process.env.TEST_LIMIT) || 60_000;

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits until something has happened. By a clock that a test can't stop. */
export async function until(what: string, check: () => unknown, limit = LIMIT): Promise<void> {
  for (const end = performance.now() + limit; !(await check()); await pause(2)) {
    if (performance.now() > end) throw new Error(`Still not true after ${limit / 1000} s: ${what}`);
  }
}

/** Waits for something that many steps lead to, such as a team that meets its goal. However long all of them take, it goes on while `steps` changes, and gives up once that has stood still for the limit. */
export async function untilSteps(what: string, check: () => unknown, steps: () => unknown, limit = LIMIT): Promise<void> {
  for (let last: unknown, since = performance.now(); !(await check()); await pause(2)) {
    const now = await steps();
    if (now !== last) [last, since] = [now, performance.now()];
    if (performance.now() - since > limit) throw new Error(`Nothing has moved for ${limit / 1000} s: ${what}`);
  }
}
