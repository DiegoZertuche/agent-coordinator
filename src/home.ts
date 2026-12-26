// The only code that writes outside the app's own folder. It writes a few fixed names in a coordinator's folder, and never through a link.
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { day, type FileName } from "./render.ts";

const NAMES = new Set<string>(["AGENTS.md", "CLAUDE.md", "ways-of-working.md", "project.md", "status.md", "decisions.md", "checklists.md"]);
export const FILES = [...NAMES] as FileName[];
const LARGEST = 1_000_000;
const { O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = constants;

/** Tells a folder from another one that has or had the same path. */
export function idOf(folder: string): string {
  const { dev, ino } = statSync(folder, { bigint: true });
  return `${dev}:${ino}`;
}
const about = (path: string) => { try { return lstatSync(path); } catch { return null; } };

export class Home {
  #folder: string;
  #folderId: string;

  private constructor(folder: string, folderId: string) {
    this.#folder = folder;
    this.#folderId = folderId;
  }

  /** Null if the folder isn't there any more, or isn't the one it was. */
  static open({ folder, folderId }: { folder: string; folderId: string }): Home | null {
    const home = new Home(folder, folderId);
    return home.#isSame() ? home : null;
  }

  #isSame(): boolean {
    try {
      return realpathSync(this.#folder) === this.#folder && idOf(this.#folder) === this.#folderId;
    } catch {
      return false;
    }
  }

  /** Looked at again before each use, because the folder can be moved while the app runs. */
  #path(name: string): string {
    if (!NAMES.has(name)) throw new Error(`${name} isn't one of the app's files.`);
    if (!this.#isSame()) throw new Error(`${this.#folder} isn't the one the app knows any more.`);
    return join(this.#folder, name);
  }

  /** Changes whenever the file may have changed. */
  mark(name: FileName): string {
    const is = about(this.#path(name));
    return is === null ? "missing" : `${is.ino} ${is.mtimeMs} ${is.ctimeMs} ${is.size}`;
  }

  read(name: FileName): { text: string } | "missing" | "link" | "other" {
    const path = this.#path(name), is = about(path);
    if (is === null) return "missing";
    if (is.isSymbolicLink()) return "link";
    if (!is.isFile() || is.size > LARGEST) return "other";
    const file = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      return fstatSync(file).isFile() ? { text: readFileSync(file, "utf8") } : "other";
    } finally {
      closeSync(file);
    }
  }

  /** Puts a new file in the old one's place in one step, so nobody reads half of it. */
  write(name: FileName, text: string) {
    const path = this.#path(name), next = join(this.#folder, `.${name}.${randomBytes(6).toString("hex")}`);
    create(next, text);
    try {
      renameSync(next, path);
    } catch (error) {
      rmSync(next, { force: true });
      throw error;
    }
  }

  /** Keeps a text someone else wrote, and says where. Without a text, what stands in the file's place is moved there itself. */
  keep(name: FileName, text: string | null, at: Date): string {
    const path = this.#path(name), into = this.#kept(), two = (n: number) => String(n).padStart(2, "0");
    const time = `${day(at.getTime())} ${[at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(".")}`;
    for (let n = 1; ; n++) {
      const file = `${time}${n > 1 ? ` (${n})` : ""} ${name}`;
      if (about(join(into, file)) !== null) continue;
      if (text === null) renameSync(path, join(into, file));
      else create(join(into, file), text);
      return `kept/${file}`;
    }
  }

  /** The text of a copy that `keep` made, or null if it's gone. */
  kept(file: string): string | null {
    const [, name] = /^kept\/([^/]+)$/.exec(file) ?? [];
    try {
      return name === undefined ? null : readFileSync(join(this.#kept(), name), { encoding: "utf8", flag: O_RDONLY | O_NOFOLLOW });
    } catch {
      return null;
    }
  }

  /** Moves a file into a folder inside `kept/`, for a coordinator that had files of its own. A link moves as a link. */
  move(name: FileName, into: string): boolean {
    const path = this.#path(name);
    if (about(path) === null) return false;
    renameSync(path, join(this.#inKept(into), name));
    return true;
  }
  moveBack(name: FileName, from: string): boolean {
    const path = this.#path(name), at = join(this.#inKept(from), name);
    if (about(at) === null) return false;
    renameSync(at, path);
    return true;
  }

  hasKept(folder: string): boolean {
    return about(join(this.#kept(), folder)) !== null;
  }
  /** Which of the app's files are in a folder inside `kept/`. */
  names(folder: string): FileName[] {
    return FILES.filter((name) => about(join(this.#inKept(folder), name)) !== null);
  }

  #inKept(folder: string): string {
    if (!/^[\w][\w .-]*$/.test(folder)) throw new Error(`${folder} isn't a folder's name.`);
    return ownFolder(join(this.#kept(), folder));
  }
  #kept = () => ownFolder(join(this.#folder, "kept"));
}

function create(path: string, text: string) {
  const file = openSync(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
  try {
    writeFileSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** Makes the folder. A link or file in its place is moved aside, so nothing is written through it. */
function ownFolder(path: string): string {
  const is = about(path);
  if (is?.isDirectory()) return path;
  if (is !== null) renameSync(path, `${path}-${randomBytes(4).toString("hex")}`);
  mkdirSync(path, { mode: 0o700 });
  return path;
}
