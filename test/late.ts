// Makes whatever a server says in the tests come late, as on a slow computer: the app to its page, a stand-in to the app. Then a test that looks only once, or that's sure
// something is quick, fails here, and not once in a while on GitHub. Nothing is lost or in another order. `npm run test:slow` loads it with TEST_LATE, in milliseconds. One part in 25 takes ten times that,
// and so do all parts on one connection in eight: then the answer to a tap comes after the news of what it did.
// It also stops each program for a moment now and then, as a computer does that has too much to do. So a fixed pause doesn't give whatever runs beside it the time it seems to.
import { Server, Socket } from "node:net";

const LATE = Number(process.env.TEST_LATE), { emit } = Server.prototype, later = setTimeout, nothing = new Int32Array(new SharedArrayBuffer(4));
const stand = () => { later(() => { Atomics.wait(nothing, 0, 0, LATE); stand(); }, Math.random() * 4 * LATE).unref(); };
if (LATE > 0) stand();
/** After this much of it in one file, only one part in ten is late. Some ask a stand-in thousands of times, and would take an hour. */
const MUCH = 120_000;
let spent = 0;
// Only the servers of the tests themselves. What another program says right before it ends gets through on the slowest computer, and here it wouldn't.
if (LATE > 0 && /\/test\/[^/]+$/.test(process.argv[1] ?? "")) Server.prototype.emit = function (this: Server, name: string, ...given: any[]) {
  if (name === "connection" && given[0] instanceof Socket) {
    // The stream itself waits with the next part until this one is through.
    const socket = given[0] as any, slow = Math.random() < 1 / 8;
    for (const way of ["_write", "_writev"]) {
      const write = socket[way];
      socket[way] = function (...args: unknown[]) {
        const late = spent > MUCH && Math.random() < 0.9 ? 0 : slow || Math.random() < 0.04 ? LATE * 10 : LATE;
        spent += late;
        later(() => (this.destroyed ? (args.at(-1) as () => void)() : write.apply(this, args)), late);
      };
    }
  }
  return emit.call(this, name, ...given);
} as typeof emit;
