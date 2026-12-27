// Which version of the app this is, so an open page and a running app can tell that the files have changed.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The same for the same files, wherever they are and whenever they were written. */
export function build(root = ROOT): string {
  const all = createHash("sha256");
  for (const folder of ["page", "src", "team/src", "texts", "vendor"]) {
    const files = readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(root, join(entry.parentPath, entry.name))).sort();
    for (const file of files) all.update(`${file}\0${createHash("sha256").update(readFileSync(join(root, file))).digest("hex")}\n`);
  }
  return all.digest("hex").slice(0, 16);
}
