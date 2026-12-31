// Waiting in tests. A test waits for what has to come, never for a time in which it should have come: on a slow or busy computer everything
// takes longer. Time that matters to the app itself passes only when the test says so.

/** Long enough for the slowest computer. It only ends a test that would never end, so it's no measure of how fast something has to be. While you write a test, TEST_LIMIT=5000 says sooner that it waits for nothing. */
export const LIMIT = Number(process.env.TEST_LIMIT) || 60_000;

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Does something once this program had so much time. While a busy computer doesn't let it go on, only one of these small parts passes. For what has to come within a time that the user notices. Gives a way to stop. */
export function after(ms: number, then: () => void): () => void {
  let left = Math.ceil(ms / 50), timer: NodeJS.Timeout;
  const next = () => { timer = setTimeout(() => (--left > 0 ? next() : then()), 50); };
  next();
  return () => clearTimeout(timer);
}

/** Waits until something has happened. By a clock that a test can't stop. */
export async function until(what: string, check: () => unknown, limit = LIMIT): Promise<void> {
  const from = performance.now(), end = from + limit;
  for (; !(await check()); await pause(Math.min(2 + (performance.now() - from) / 20, 25))) {
    if (performance.now() > end) throw new Error(`Still not true after ${limit / 1000} s: ${what}`);
  }
}

/** Waits for something that many steps lead to, such as a team that meets its goal. However long all of them take, it goes on while `steps` changes, and gives up once that has stood still for the limit. Looking often starts a program each time, so there's a moment in between. */
export async function untilSteps(what: string, check: () => unknown, steps: () => unknown, limit = LIMIT): Promise<void> {
  for (let last: unknown, since = performance.now(); !(await check()); await pause(100)) {
    const now = await steps();
    if (now !== last) [last, since] = [now, performance.now()];
    if (performance.now() - since > limit) throw new Error(`Nothing has moved for ${limit / 1000} s: ${what}`);
  }
}
