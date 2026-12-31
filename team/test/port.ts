import { randomInt } from "node:crypto";
import { createServer, type Server } from "node:net";
import { until } from "./until.ts";

/** Where tests get their ports. A team's board has those from 10,000, and what the system gives to a program that asks for any port begins at 32,768 on Linux and at 49,152 on macOS. That also goes for each connection a program makes. */
export const PORTS = { from: 20_000, to: 32_768 };

/** A port for a test that has to know it before something opens it, or that opens it again. Until this program ends no other test gets it, because the port below it stays taken for that long. */
export async function ownPort(): Promise<number> {
  for (;;) {
    const below = 2 * randomInt(PORTS.from / 2, PORTS.to / 2), guard = await open(below, "127.0.0.1");
    if (!guard) continue;
    if (await free(below + 1)) { guard.unref(); return below + 1; }
    guard.close();
  }
}
/** Undefined if something else has it, and null if this computer has no such address. */
const open = (port: number, host: string) => new Promise<Server | null | undefined>((ok) => { const s = createServer(); s.once("error", (e: NodeJS.ErrnoException) => ok(e.code === "EAFNOSUPPORT" || e.code === "EADDRNOTAVAIL" ? null : undefined)).listen(port, host, () => ok(s)); });
/** One that is taken on all addresses still opens on a single one, so each is asked. */
async function free(port: number): Promise<boolean> {
  for (const host of ["127.0.0.1", "0.0.0.0", "::"]) { const s = await open(port, host); if (s === undefined) return false; if (s) await new Promise((ok) => s.close(ok)); }
  return true;
}

/** Wait until nobody listens at a port any more. A request that is cut off is not enough: a program that stops ends its connections a moment before it lets go of the port. */
export async function letGo(port: number) {
  await until(`nobody listens at port ${port}`, () => fetch(`http://127.0.0.1:${port}/`).then(() => false, (e) => e.cause?.code === "ECONNREFUSED"));
}
