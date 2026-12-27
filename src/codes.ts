// One-time codes that sign a device in: the long one in a link or QR code, and for a phone also 8 digits to type.
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Door } from "./devices.ts";

const CODE_FOR = 10 * 60_000;
/** Wrong digits, until the code they belong to ends. */
const TRIES = 5;

export const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

type Open = { door: Door; code: string; digits: string | null; ends: number; wrong: number };

/** Only hashes are kept, and only in memory. */
export class Codes {
  #open: Open[] = [];
  /** How many phones have come in with one. */
  came = 0;

  /** There's one code at a time for a phone. The Mac can have several, one per `npm start`. */
  make(door: Door, now: number): { code: string; digits: string | null; ends: number } {
    this.#open = this.#open.filter((entry) => entry.ends > now && !(door === "phone" && entry.door === door));
    const code = randomBytes(32).toString("base64url"), digits = door === "phone" ? String(randomInt(1e8)).padStart(8, "0") : null, ends = now + CODE_FOR;
    this.#open.push({ door, code: hash(code), digits: digits && hash(digits), ends, wrong: 0 });
    return { code, digits, ends };
  }

  /** True once per code, whichever of its two forms is used. Wrong digits count unless they're no `guess`: a page that's in already asks again because its answer got lost. */
  take(door: Door, { code, digits }: { code?: unknown; digits?: unknown }, now: number, guess = true): boolean {
    this.#open = this.#open.filter((entry) => entry.ends > now);
    const mine = this.#open.filter((entry) => entry.door === door);
    const typed = typeof digits === "string" ? digits.replace(/\s/g, "") : "";
    const found = typeof code === "string" && code !== "" ? mine.find((entry) => entry.code === hash(code)) : typed === "" ? undefined : mine.find((entry) => entry.digits === hash(typed));
    if (found) {
      this.#open = this.#open.filter((entry) => entry !== found);
      if (door === "phone") this.came++;
    }
    else if (typed !== "" && guess) for (const entry of mine) if (++entry.wrong >= TRIES) this.#open = this.#open.filter((other) => other !== entry);
    return found !== undefined;
  }

  /** Whether a phone could still come in with a code. */
  open(now: number): boolean {
    return this.#open.some((entry) => entry.door === "phone" && entry.ends > now);
  }
}
