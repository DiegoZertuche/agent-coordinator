// Finds what must not become public: something of one person's, a key, or a picture that says more than it shows.
import { extname } from "node:path";

export type Known = {
  /** The name in LICENSE. It may stand there and in links to GitHub, and nowhere else. */
  owner: string;
  /** Whoever runs this: their name and address in git, their user name and home folder. */
  own: string[];
  /** Words this copy of the repo must keep to itself: `git config --add private.word "<word>"`. */
  words: string[];
};

/** Names that tests and examples may use for a person's folder. */
const MADE_UP = ["someone", "sam", "a", "you"];
/** The owner's repos that may be linked. */
const REPOS = ["agent-coordinator", "agent-team"];
/** Whole texts by others, with the names and addresses of their authors. */
const LICENSES = /^(vendor\/t3-client\/LICENSE|page\/fonts\/OFL-[a-z]+\.txt)$/;
const PLAIN = new Set([".ts", ".js", ".mjs", ".cjs", ".md", ".json", ".html", ".css", ".svg", ".sh", ".yml", ".Dockerfile", ".txt", ".webmanifest", ""]);
const NEVER = /(^|\/)(\.env[^/]*|\.DS_Store|\.npmrc|t3-device\.json|[^/]*\.(db|db-\w+|log|pem|key|p12|sqlite\w*))$/;

/** Everyone's: each WebSocket in the world is opened with it (RFC 6455, 1.3). */
export const WEBSOCKET = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const KINDS: [what: string, form: RegExp, fine?: (found: RegExpExecArray) => boolean][] = [
  ["a home folder", /\/(?:Users|home)\/([\w.-]+)/g, ([, name]) => MADE_UP.includes(name)],
  ["a folder of a real project", /~\/(?:Developer|\.t3\/worktrees)\/([\w.-]+)|\/Volumes\/([\w.-]+)|\/var\/folders\/(\w+)/g],
  ["an ID", /\bmcp:launch:[0-9a-f]{8,}/g],
  // Made-up ones are nearly all zeros.
  ["an ID", /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, ([id]) => /^0{8}-0{4}-[04]0{3}-[08]0{3}-0{11}\d$/.test(id) || id === WEBSOCKET],
  // Not `https://name@place`, and not a line that loads a page, like `@project.md`.
  ["an email address", /(?<!:\/\/[^\s/]*)[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, ([address]) => /@(example\.(com|org)|users\.noreply\.github\.com)$|\.md$|^(git@github\.com|noreply@anthropic\.com)$/i.test(address)],
  ["a computer's name", /(?<![\w.-])[\w-]+\.local\b(?![.\w-])|\b\w+-(?:MacBook|iMac|Mac-(?:mini|Studio|Pro))\b/gi],
  ["a name in Tailscale", /[a-z0-9-]+\.([a-z0-9-]+)\.ts\.net\b/gi, ([, tailnet]) => tailnet === "example"],
  ["an address in Tailscale or at home", /(?<![\d.])(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|192\.168)\.\d{1,3}\.\d{1,3}(?![\d.])|(?<![\d.])(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d.])|\bfd7a:[\da-f:]+/gi, ([address]) => address.startsWith("100.64.0.")],
  ["a key", /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-ant-|sk-proj-|[sr]k_live_|gh[pousr]_|github_pat_|npm_|xox[abpr]-|AKIA|AIza|tskey-)[\w-]{8,}|\bBearer (?=[\w-]*\d)[\w-]{16,}|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}/g],
  ["a sign-in link", /https?:\/\/[^\s/"'`<>]+\/#[\w-]{24,}/g, ([link]) => link.includes("made-up")],
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** As a word of its own, so a short name isn't found inside other words. */
const word = (text: string) => new RegExp(`(?<![\\p{L}\\d])${escape(text)}(?![\\p{L}\\d])`, "giu");

/** The parts of a picture that aren't the picture: its maker, place, date or notes. */
export function hidden(bytes: Buffer): string[] {
  const found: string[] = [];
  if (bytes.subarray(1, 4).toString("latin1") === "PNG") {
    for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
      const kind = bytes.toString("latin1", at + 4, at + 8);
      if (["tEXt", "zTXt", "iTXt", "eXIf", "tIME", "iCCP"].includes(kind)) found.push(kind);
      if (kind === "IEND" && at + 12 < bytes.length) { found.push("something after its end"); break; }
    }
  } else if (bytes.toString("latin1", 8, 12) === "WEBP") {
    for (let at = 12; at + 8 <= bytes.length; ) {
      const kind = bytes.toString("latin1", at, at + 4), size = bytes.readUInt32LE(at + 4);
      if (["EXIF", "XMP "].includes(kind)) found.push(kind.trim());
      at += 8 + size + (size % 2);
    }
  } else found.push("a kind of picture this can't read");
  return found;
}

/** What in this file is private, each as one line without the private part itself. */
export function privateIn(path: string, bytes: Buffer, { owner, own, words }: Known): string[] {
  const found: string[] = [], add = (what: string, line?: number) => found.push(`${path}${line ? `:${line}` : ""} has ${what}`);
  if (NEVER.test(path)) add("a name that's never for others");
  const kind = extname(path), text = PLAIN.has(kind) ? bytes.toString("utf8") : bytes.toString("latin1");
  if ([".png", ".webp"].includes(kind)) for (const what of hidden(bytes)) add(`hidden data (${what})`);
  else if (kind !== ".woff2" && !PLAIN.has(kind)) add("a kind of content that nobody has looked at. If it's fine, add it to test/private.ts");
  const at = (index: number) => (PLAIN.has(kind) ? text.slice(0, index).split("\n").length : undefined);

  if (PLAIN.has(kind)) for (const [what, form, fine] of KINDS) {
    if (what === "an email address" && LICENSES.test(path)) continue;
    for (const match of text.matchAll(form)) if (!fine?.(match as RegExpExecArray)) add(what, at(match.index));
  }
  const joined = owner.replace(/\s+/g, "");
  const names: [string, RegExp][] = [
    ...[...owner.split(/\s+/), joined].map((part): [string, RegExp] => ["the owner's name", word(part)]),
    ...own.filter((one) => one.length > 3).map((one): [string, RegExp] => ["something of yours (name, address or folder)", word(one)]),
    ...words.filter(Boolean).map((one): [string, RegExp] => ["one of your private words", word(one)]),
  ];
  // The two places where the owner's name belongs.
  const rest = text.replaceAll(new RegExp(`github\\.com/${joined}/(?:${REPOS.join("|")})(?![\\w-])`, "g"), (link) => " ".repeat(link.length))
    .replace(path === "LICENSE" ? `Copyright (c) 2026 ${owner}` : "\0", "");
  for (const [what, form] of names) for (const match of `${rest}\n${path}`.matchAll(form)) add(what, at(match.index));
  return [...new Set(found)];
}
