// A slow connection for measuring: what lies between a phone on the road and this Mac. In front of it stands what Tailscale Serve is there: https, with one connection for all requests.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createSecureServer } from "node:http2";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import type { Address } from "../../src/web.ts";

/** A round trip in ms, and how many bytes come per ms at best. A new connection starts slowly and doubles with each round trip, as TCP does. */
export type Line = { trip: number; speed: number };
const FIRST = 14_000, PART = 1400;

/** Passes on what comes from `from` to `to`, late and no faster than the line. */
function carry(from: Socket, to: Socket, { trip, speed }: Line, dead: () => boolean, ready = 0) {
  let free = ready, window = FIRST, busy = false;
  // In a queue, because timers for the same moment don't go off in the order they were made.
  const queue: { part: Buffer; at: number }[] = [];
  const next = () => {
    for (; queue.length > 0 && queue[0].at <= performance.now(); ) { const { part } = queue.shift()!; if (!dead() && !to.destroyed) to.write(part); }
    busy = queue.length > 0;
    if (busy) setTimeout(next, Math.max(1, queue[0].at - performance.now()));
  };
  from.on("data", (all: Buffer) => {
    for (let at = 0; at < all.length; at += PART) {
      const part = all.subarray(at, at + PART), now = performance.now();
      free = Math.max(free, now) + part.length / Math.min(speed, window / trip);
      window += part.length;
      queue.push({ part, at: free + trip / 2 });
    }
    if (!busy) next();
  });
}

/** Brings a phone to the app at `to` over a line like this. `folder` is where it may put its certificate. */
export async function slowLine(to: Address, folder: string, line: Line) {
  const key = join(folder, "line.key"), cert = join(folder, "line.crt");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=phone.localhost", "-addext", "subjectAltName=DNS:phone.localhost"], { stdio: "ignore" });
  const serve = createSecureServer({ key: readFileSync(key), cert: readFileSync(cert), allowHTTP1: true }, (req, res) => {
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(":")));
    if (headers.origin === origin) headers.origin = to.origin;
    const on = request({ host: "127.0.0.1", port: new URL(to.origin).port, method: req.method, path: req.url, headers: { ...headers, host: to.host } }, (answer) => {
      const { connection, "keep-alive": _, "transfer-encoding": __, ...rest } = answer.headers;
      res.writeHead(answer.statusCode!, rest as object);
      answer.on("data", (part) => res.write(part)).on("end", () => res.end()).on("error", () => res.destroy());
    });
    on.on("error", () => res.destroy());
    res.on("close", () => on.destroy());
    req.pipe(on);
  });
  serve.on("sessionError", () => {});
  serve.on("upgrade", (req, phone, head) => {
    const mac = connect(Number(new URL(to.origin).port), "127.0.0.1"), end = () => { mac.destroy(); phone.destroy(); };
    mac.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries({ ...req.headers, host: to.host, ...(req.headers.origin === origin && { origin: to.origin }) }).map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`);
    mac.write(head);
    for (const one of [mac, phone]) one.on("error", end).on("close", end);
    mac.pipe(phone).pipe(mac);
  });
  const listen = (server: { listen: Function; address(): unknown }) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const inner = await listen(serve), open = new Set<{ dead: boolean; end(): void }>();
  /** How many bytes came to the phone, and how many connections it made. */
  const count = { bytes: 0, made: 0 };
  const outer = createServer((phone) => {
    const mac = connect(inner, "127.0.0.1"), one = { dead: false, end() { phone.destroy(); mac.destroy(); } }, dead = () => one.dead;
    phone.setNoDelay(true), mac.setNoDelay(true);
    open.add(one);
    count.made++;
    mac.on("data", (part) => { count.bytes += part.length; });
    // The first round trip only opens it.
    carry(phone, mac, line, dead, performance.now() + line.trip);
    carry(mac, phone, line, dead);
    for (const socket of [phone, mac]) socket.on("error", () => {}).on("close", () => { if (!one.dead) { one.end(); open.delete(one); } }); // the other end of a dead one hears nothing
  });
  const port = await listen(outer), origin = `https://phone.localhost:${port}`;
  return {
    origin, count,
    /** What is open says nothing more and doesn't end, as after a sleep. New connections work. */
    freeze() { for (const one of open) one.dead = true; },
    /** What is open ends, so whoever comes next starts from nothing. */
    cut() { for (const one of open) one.end(); },
    async close() { for (const one of open) one.end(); outer.close(); serve.close(); },
  };
}
