/** Long enough for the slowest computer. It only ends a test that would never end, so it is no measure of how fast something has to be. */
export const LIMIT = 60_000;
export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Waits until something is so, and gives what it is. A test never waits for a time in which it should have come. */
export async function until<T>(what: string, f: () => T | Promise<T>): Promise<Exclude<T, undefined | null | false>> {
  for (const end = performance.now() + LIMIT; ; await pause(25)) { const now = await f(); if (now) return now as Exclude<T, undefined | null | false>; if (performance.now() > end) throw new Error(`still not so after ${LIMIT / 1000} s: ${what}`); }
}
