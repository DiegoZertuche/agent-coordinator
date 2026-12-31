import { createHash } from "node:crypto";
import { request, type ClientRequest, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/**
 * A second road to the app, for a phone. When its connection has died in its sleep, a browser still sends all its requests there, until it finds
 * out by itself, which takes up to half a minute. Only a WebSocket gets a new connection. So this is one that carries the page's requests, and
 * nothing else: each goes to the app's own port like any other, and through the same checks.
 *
 * First comes `{ token, page }`, and until `enter` has let that in, nothing is answered. Then `{ n, path, body, packs }` for each request, or
 * `{ n, stop }` to end one. Back go `{ n, status, type, packs }`, then its bytes, each part with `n` in front, and `{ n, end }`, or `{ n, broken }` if it
 * ended early. Anything else ends the road.
 */
export function road(socket: Duplex, head: Buffer, { key, port, headers, enter, patience }: { key: string; port: number; headers: Record<string, string | undefined>;
  /** Whether a page with this key is signed in. */
  enter: (token: string) => boolean;
  /** How long it stays open without a sign-in, and later with nothing going on. */
  patience: number }) {
  const running = new Map<number, { req: ClientRequest; answer?: IncomingMessage }>();
  /** What each request says about the page. Until that's there, whoever is on the other end may be anyone. */
  let page: Record<string, string> | null = null, rest = head, parts: Buffer[] = [], size = 0, left = false, idle: NodeJS.Timeout | undefined;
  const over = () => socket.destroy();
  const rests = () => { if (left) return; clearTimeout(idle); if (running.size === 0 && !socket.destroyed) idle = setTimeout(over, patience).unref(); };
  const send = (kind: number, body: Buffer) => {
    const length = body.length, front = Buffer.alloc(length < 126 ? 2 : length < 65_536 ? 4 : 10);
    front[0] = 0x80 | kind;
    if (length < 126) front[1] = length;
    else if (length < 65_536) { front[1] = 126; front.writeUInt16BE(length, 2); }
    else { front[1] = 127; front.writeBigUInt64BE(BigInt(length), 2); }
    if (socket.destroyed || left) return;
    // A phone that doesn't keep up holds up the app's answers too, so the app sees that nobody reads.
    if (!socket.write(Buffer.concat([front, body]))) for (const { answer } of running.values()) answer?.pause();
    if (socket.writableLength > UNREAD) over(); // one that asks and never reads
  };
  const say = (what: object) => send(TEXT, Buffer.from(JSON.stringify(what)));

  function take(text: string) {
    const said = JSON.parse(text);
    if (page === null) {
      if (typeof said.token !== "string" || typeof said.page !== "string" || !/^[\w-]{1,100}$/.test(said.page) ) throw new Error("not signed in");
      if (!enter(said.token)) return bye(NO); // as the usual way says 401, so that a phone that was signed out knows
      page = { "x-page-token": said.token, "x-page": said.page };
      return rests();
    }
    const { n, stop, path, body, packs } = said;
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error("no number");
    if (stop === true) { const one = running.get(n); running.delete(n); one?.req.destroy(); return rests(); }
    if (running.has(n) || running.size >= MOST) throw new Error("too many");
    if (typeof path !== "string" || !/^\/api\/[!-~]*$/.test(path) || (body !== undefined && typeof body !== "string")) throw new Error("not a request");
    const req = request({ host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", agent: false, headers: { ...headers, ...page, ...(packs === true && { "accept-encoding": "gzip" }) } });
    const one: { req: ClientRequest; answer?: IncomingMessage } = { req };
    const done = (how: object) => {
      if (running.get(n) !== one) return;
      running.delete(n);
      say({ n, ...how });
      rests();
    };
    running.set(n, one);
    clearTimeout(idle);
    const front = Buffer.alloc(4);
    front.writeUInt32BE(n);
    req.on("response", (answer) => {
      if (running.get(n) !== one) return void answer.destroy();
      one.answer = answer;
      say({ n, status: answer.statusCode, type: answer.headers["content-type"] ?? "", packs: answer.headers["content-encoding"] === "gzip" });
      answer.on("data", (part: Buffer) => { if (running.get(n) === one) send(BYTES, Buffer.concat([front, part])); }).on("error", () => {}).on("close", () => {
        done(answer.complete ? { end: true } : { broken: true });
      });
    }).on("error", () => done({ broken: true })).end(body);
  }
  /** Nothing that still comes counts. Whoever keeps their end open has as long as one with nothing going on. */
  function bye(why?: number) {
    const body = Buffer.alloc(why === undefined ? 0 : 2);
    if (why !== undefined) {
      body.writeUInt16BE(why);
      for (const { req } of running.values()) req.destroy(); // nothing more gets there
      running.clear();
    }
    send(CLOSE, body);
    left = true;
    socket.end();
    if (page === null) return; // its time for the sign-in still counts
    clearTimeout(idle);
    idle = setTimeout(over, patience).unref();
  }

  /** Takes the next frame from what has come, or nothing if there's more to come. */
  function frame() {
    if (rest.length < 2) return false;
    const [first, second] = rest, kind = first & 15, last = (first & 128) !== 0, short = second & 127, at = short < 126 ? 2 : short === 126 ? 4 : 10;
    if ((first & 0x70) !== 0 || (second & 128) === 0 || (kind >= CLOSE && (!last || short > 125))) throw new Error("not from a browser");
    if (rest.length < at + 4) return false;
    const length = short < 126 ? short : short === 126 ? rest.readUInt16BE(2) : Number(rest.readBigUInt64BE(2));
    if (size + length > (page === null ? SHORT : LONGEST) || parts.length >= PIECES) throw new Error("too long");
    // The sign-in is one short text. Anything else would have a stranger keep the app busy.
    if (page === null && (kind !== TEXT || !last)) throw new Error("not signed in");
    if (!last && length === 0) throw new Error("an empty piece");
    if (rest.length < at + 4 + length) return false;
    const mask = rest.subarray(at, at + 4), body = Buffer.from(rest.subarray(at + 4, at + 4 + length));
    for (let i = 0; i < length; i++) body[i] ^= mask[i & 3];
    rest = rest.subarray(at + 4 + length);
    if (kind === CLOSE) bye();
    else if (kind === PING) send(PONG, body);
    else if (kind === TEXT || kind === MORE) {
      if ((kind === MORE) !== parts.length > 0) throw new Error("out of order");
      parts.push(body);
      size += length;
      if (last) { const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)); parts = []; size = 0; take(text); }
    } else if (kind !== PONG) throw new Error("not a request");
    return true;
  }
  const read = () => { try { while (!socket.destroyed && !left && frame()); } catch { over(); } };

  socket.on("data", (part: Buffer) => { if (left) return; rest = rest.length ? Buffer.concat([rest, part]) : part; read(); });
  socket.on("drain", () => { for (const { answer } of running.values()) answer?.resume(); });
  socket.on("end", over).on("error", over).on("close", () => {
    clearTimeout(idle);
    for (const { req } of running.values()) req.destroy();
    running.clear();
  });
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
  idle = setTimeout(over, patience).unref();
  read();
  /** Ends it because the page isn't signed in any more, and says so. */
  return { refuse: () => bye(NO) };
}
/** Why it ends for one whose key is no good, or no longer. page/road.js knows it too. */
const NO = 4401;
const MORE = 0, TEXT = 1, BYTES = 2, CLOSE = 8, PING = 9, PONG = 10;
/** How many requests go on at once. */
const MOST = 50;
/** The longest message: what the app takes at most, written as text in text. Before the sign-in, only that. */
const LONGEST = 4 * 1024 * 1024, SHORT = 1000;
/** In how many pieces a message may come, and how much may wait for a page that doesn't read. */
const PIECES = 1000, UNREAD = 8 * 1024 * 1024;
