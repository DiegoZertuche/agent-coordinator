import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, sep } from "node:path";

export const LIMIT = 20 * 1024 * 1024;

/** What a file is by its first bytes: one of the four kinds of picture that every browser and T3 can show, or null. */
export function kindOf(body: Buffer): string | null {
  if (body.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (body.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (/^GIF8[79]a/.test(body.toString("latin1", 0, 6))) return "image/gif";
  if (body.toString("latin1", 0, 4) === "RIFF" && body.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Opens a local picture for the page, or gives null. `shown` holds the exact paths in the messages on the
 * page, `folders` those of the allowed project.
 */
export async function openPicture(
  path: string,
  { shown, folders }: { shown: Set<string>; folders: string[] },
): Promise<{ type: string; body: Buffer } | null> {
  if (!shown.has(path) || !isAbsolute(path)) return null;
  try {
    const real = await realpath(path);
    const roots = await Promise.all(folders.map((folder) => realpath(folder).catch(() => null)));
    if (!roots.some((root) => root !== null && real.startsWith(root + sep))) return null;
    // Opened by its real location, and only if that isn't a link by now.
    const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > LIMIT) return null;
      const body = await file.readFile();
      const type = kindOf(body);
      return type === null ? null : { type, body };
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}
