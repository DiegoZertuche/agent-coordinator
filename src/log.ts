// What the app says while it runs in the background, where nobody sees it.
import { appendFileSync, renameSync, statSync } from "node:fs";

/** Two files at most: this one, and the one before it. */
export class Log {
  #file: string;
  #limit: number;

  constructor(file: string, limit = 1_000_000) {
    this.#file = file;
    this.#limit = limit;
  }

  line(text: string) {
    const line = `${new Date().toISOString().slice(0, 19)}Z ${text.replace(/\s*\n\s*/g, " ")}\n`;
    try {
      const size = statSync(this.#file, { throwIfNoEntry: false })?.size ?? 0;
      if (size > 0 && size + Buffer.byteLength(line) > this.#limit) renameSync(this.#file, `${this.#file}.1`);
      appendFileSync(this.#file, line, { mode: 0o600 });
    } catch {} // a full disk is no reason to stop the app
  }

  crash(error: unknown) {
    this.line(`The app stopped unexpectedly: ${traceOf(error)}`);
  }
}

/** What went wrong, for a log. An error's message can hold a key or what someone wrote, so only its kind and the place are told. */
export function traceOf(error: unknown): string {
  const { name, message, stack, code } = error instanceof Error ? (error as NodeJS.ErrnoException) : { name: "unknown", message: "", stack: "", code: undefined };
  // The message stands before the calls, and could look like one.
  const calls = (stack ?? "").slice(Math.max(0, (stack ?? "").indexOf(message)) + message.length), place = /^ {4}at .*\/((?:src|vendor)\/[\w./-]+:\d+:\d+)\)?$/m.exec(calls)?.[1];
  const words = [/^\w{1,40}$/.test(name) ? name : "Error", ...(typeof code === "string" && /^[A-Z][A-Z\d_]{1,40}$/.test(code) ? [code] : []), ...(place ? [`at ${place}`] : [])];
  return words.join(" ");
}
