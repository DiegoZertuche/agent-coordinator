// A port for a test that has to know it before the app opens it. Fixed ones would collide as soon as two runs go at once.
import { randomInt } from "node:crypto";
import { createServer } from "node:net";

/** Free right now, and below those that macOS gives out by itself, so nothing that opens "any port" can take it meanwhile.
 *  The tests of the teams run at the same time and have those from 20,000, and a team's board has those from 10,000. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = randomInt(30_000, 48_000);
    if (await opens(port, "127.0.0.1") && await opens(port, "0.0.0.0") && await opens(port, "::")) return port;
  }
}
/** One that's taken on all addresses still opens on a single one, so each is asked. */
const opens = (port: number, host: string) => new Promise<boolean>((resolve) => {
  const server = createServer().once("error", (error: NodeJS.ErrnoException) => resolve(error.code === "EAFNOSUPPORT" || error.code === "EADDRNOTAVAIL")).listen(port, host, () => server.close(() => resolve(true)));
});
