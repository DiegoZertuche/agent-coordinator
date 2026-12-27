// Brings a phone's requests to the app the way Tailscale Serve does: it passes the sender's address on as it is and adds its own marks.
// Chrome takes *.localhost for this computer and treats it like https, so everything a phone's page needs works there.
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Address } from "../src/web.ts";

/** With `as`, the app has another address, and only what comes to this one gets it. A website that points its own name here is passed on as it is. */
export async function proxy(port: () => number | null, as: () => Address | null = () => null) {
  const state = {
    /** `off`: nothing answers, as without Tailscale. `asleep`: it takes the connection and says nothing more. `down`: the app isn't running. */
    is: "on" as "on" | "off" | "asleep" | "down",
    /** Passes requests to this path on, and loses the answer. */
    lose: null as string | null,
    /** Passes requests to this path on, and keeps the answer for longer than any page waits. */
    late: null as string | null,
    /** Answers requests to this path with an error. */
    fail: null as string | null,
  };
  const open = new Set<ServerResponse>(), asked: string[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    asked.push(`${req.method} ${req.url}`);
    if (state.is === "off") return void req.socket.destroy();
    if (state.is === "asleep") return;
    if (state.is === "down" || port() === null) return void res.writeHead(502).end();
    if (state.fail !== null && req.url!.includes(state.fail)) return void res.writeHead(502).end();
    open.add(res);
    res.on("close", () => { open.delete(res); on.destroy(); });
    const lost = state.lose !== null && req.url!.includes(state.lose);
    const late = state.late !== null && req.url!.includes(state.late);
    const on = request({ host: "127.0.0.1", port: port()!, method: req.method, path: req.url, headers: { ...req.headers, ...named(req.headers), "x-forwarded-host": req.headers.host, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.2" } }, (answer) => {
      if (late) return void answer.resume();
      if (lost) return void answer.resume().on("end", () => req.socket.destroy());
      res.writeHead(answer.statusCode!, answer.headers);
      answer.on("data", (chunk) => { if (state.is === "on") res.write(chunk); }).on("end", () => res.end()).on("error", () => res.destroy());
    });
    on.on("error", () => res.destroy());
    req.pipe(on);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `phone.localhost:${(server.address() as AddressInfo).port}`;
  const address: Address = { host, origin: `http://${host}` };
  function named({ host, origin }: IncomingMessage["headers"]) {
    const other = as();
    return other === null ? {} : { ...(host === address.host && { host: other.host }), ...(origin === address.origin && { origin: other.origin }) };
  }
  return {
    state, asked, address,
    /** What is open now ends, or just goes silent when the Mac falls asleep. */
    set(is: typeof state.is) { state.is = is; if (is === "off" || is === "down") for (const res of open) res.destroy(); },
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
