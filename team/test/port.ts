import { createServer } from "node:net";
import { until } from "./until.ts";

/** A port that is still free after a test has let it go. The system hands out higher ones for `listen(0)`, so another test can have those a moment later.
 *  The app's tests run at the same time and have those from 30,000. */
export async function ownPort(): Promise<number> {
  for (let port = 20_000 + (process.pid % 10_000); ; port++) {
    const free = await new Promise<boolean>((ok) => { const s = createServer(); s.once("error", () => ok(false)); s.listen(port, "127.0.0.1", () => s.close(() => ok(true))); });
    if (free) return port;
  }
}

/** Wait until nobody listens at a port any more. A request that is cut off is not enough: a program that stops ends its connections a moment before it lets go of the port. */
export async function letGo(port: number) {
  await until(`nobody listens at port ${port}`, () => fetch(`http://127.0.0.1:${port}/`).then(() => false, (e) => e.cause?.code === "ECONNREFUSED"));
}
