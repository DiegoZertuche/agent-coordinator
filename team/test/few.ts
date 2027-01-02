/** How many programs a test has at work at once. Each Node takes about 80 MB, and a place in the slow run (test/slow.ts) has 2300 for all that runs in it. */
export const AT_ONCE = 4;
/** Does the same with each of them, for a test that starts a program for every one. The answers come in their order, and if one fails, all of it does. */
export async function few<T, R>(all: readonly T[], does: (one: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = [], left = all.entries();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (const [n, one] of left) answers[n] = await does(one); }));
  return answers;
}
