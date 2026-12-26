import type { IncomingMessage } from "node:http";
import { kindOf } from "./pictures.ts";
import type { NewFile } from "./gate.ts";

const MB = 1024 * 1024;
/** T3's own limits. `page/files.js` says the same before anything is sent. */
export const PICTURE = 10 * MB, FILE = 50 * MB, PICTURES = 80 * MB, MOST = 100;

/** A file this app doesn't take. */
export class NotTaken extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** One line without folders or marks that turn text around, as it stands in what the agent reads. A long one keeps its ending. */
export function nameOf(name: string): string {
  const plain = name.replace(/[/\\]/g, "_").replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim();
  const end = /\.\w{1,10}$/.exec(plain)?.[0] ?? "";
  let start = "";
  for (const sign of plain.slice(0, plain.length - end.length)) {
    if (start.length + sign.length + end.length > 200) break;
    start += sign;
  }
  return `${start}${end}` || "file";
}

/**
 * Passes a file from the page on to T3 as it comes in, so it's never whole in memory or on disk here. `picture` is what the
 * page takes it for, but its first bytes decide.
 */
export async function receive(req: IncomingMessage, given: { picture: boolean; name: string; type: string }, pass: (file: NewFile, body: AsyncIterable<Uint8Array>) => Promise<void>): Promise<void> {
  // Without this header it could go on for ever. With it, Node ends the body there.
  const length = req.headers["content-length"], size = /^\d{1,15}$/.test(length ?? "") ? Number(length) : 0;
  if (size === 0) throw new NotTaken(400, "empty");
  if (size > (given.picture ? PICTURE : FILE)) throw new NotTaken(413, "too large");
  const body = req[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  try {
    let start = Buffer.alloc(0);
    while (start.length < Math.min(16, size)) {
      const { done, value } = await body.next();
      if (done) break;
      start = Buffer.concat([start, value]);
    }
    const kind = kindOf(start);
    if (given.picture && kind === null) throw new NotTaken(415, "not a picture");
    const said = /^[\w.+-]{1,40}\/[\w.+-]{1,59}$/.test(given.type) ? given.type.toLowerCase() : "", odd = said === "" || /^image\/(png|jpeg|gif|webp)$/.test(said);
    await pass({ picture: given.picture, name: nameOf(given.name), type: given.picture ? kind! : odd ? "application/octet-stream" : said, size }, all(start, body));
  } catch (error) {
    void (async () => { while (!(await body.next()).done); })().catch(() => {}); // a browser reads the answer only once it has sent everything
    throw error;
  }
}
async function* all(start: Buffer, rest: AsyncIterator<Buffer>) {
  yield start;
  for (let next = await rest.next(); !next.done; next = await rest.next()) yield next.value;
}
