import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A text as one word for the shell. */
export const quoted = (text: string) => (/^[\w/.:@%+-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

/** Writes a file in one step, because someone can be using it right now. */
export function replaceFile(path: string, text: string, mode: number) {
  const next = `${path}.${process.pid}`;
  writeFileSync(next, text, { mode });
  chmodSync(next, mode);
  renameSync(next, path);
}

/** A script that starts a file of this app with the data folder it sits in itself, also through a link. `fail` ends it with a line for whoever called. */
const script = ({ note, env = {}, fail, file, node, places = "", noApp, noNode, oldNode, args }: { note: string; env?: Record<string, string>; fail: string; file: string; node: string; /** Where else to look for Node, besides the PATH. */ places?: string; noApp: string; noNode: string; /** What to do when each Node it finds is too old. */ oldNode: string; args: string }) => `#!/bin/sh
# ${note}
self=$0
while [ -h "$self" ]; do
  link=$(readlink "$self")
  case $link in /*) self=$link ;; *) self=$(dirname -- "$self")/$link ;; esac
done
dir=$(CDPATH= cd -- "$(dirname -- "$self")" && pwd -P)
${Object.entries(env).map(([name, value]) => `export ${name}=${quoted(value)}\n`).join("")}fail() { ${fail}; }
app=${quoted(file)}
[ -f "$app" ] || fail "${noApp}"
check=\${app%/*}/node-version.cjs
# Whether this one can run the app. An older version of the app has no check of its own.
good() {
  if [ -f "$check" ]; then "$1" "$check" "${oldNode}"; else "$1" -e 'process.exit(process.features.typescript ? 0 : 1)'; fi 2>/dev/null
}
node=
old=
for one in ${quoted(node)} "$(command -v node)"${places}; do
  [ -x "$one" ] || continue
  if said=$(good "$one"); then node=$one; break; fi
  old=\${old:-$said}
done
[ -n "$node" ] || [ -z "$old" ] || fail "$old"
[ -n "$node" ] || fail "${noNode}"
COORDINATOR_DIR="$dir" exec "$node" --disable-warning=ExperimentalWarning "$app" ${args}
`;

const COORD = join(import.meta.dirname, "coord.ts");
/** The folder of the app that this data belongs to, if that's another one than this: its `coord` says so. Empty if nothing says it, and null if it's this one's or there's no data. */
export function ownerOf(dir: string): string | null {
  if (!existsSync(join(dir, "coordinator.db"))) return null;
  let app = "";
  try { app = /^app=(.*)$/m.exec(readFileSync(join(dir, "coord"), "utf8"))?.[1] ?? ""; } catch {}
  return app === quoted(COORD) ? null : app.replace(/^'|'$/g, "").replaceAll("'\\''", "'").replace(/\/src\/coord\.ts$/, "");
}

/** Writes the script coordinators call into the app's data folder, and gives its path. Written again on each start, so it stays right when the app moves. */
export function writeStarter(dir: string): string {
  const path = join(dir, "coord");
  replaceFile(path, script({
    note: "Starts this app's coord command. The app writes this file again each time it runs.", fail: 'echo "$1" >&2; exit 1', file: COORD, node: process.execPath, args: '"$@"',
    noApp: "coord can't find its app in ${app%/src/*}. If it has moved, ask the user to run npm start there.", noNode: "coord can't find Node. Ask the user to run npm start in ${app%/src/*}, which sets it right.",
    oldNode: "Ask the user to install a newer one from https://nodejs.org, and to run npm start in ${app%/src/*}, which sets it right.",
  }), 0o700);
  return path;
}

/** What to do when the app can't start with the Mac on this Node. */
export const newerNode = (root: string) => `Install a newer one from https://nodejs.org, then run npm run autostart -- on in ${root}.`;

/** The script macOS runs at login. What goes wrong ends it without a failure, because trying again wouldn't help. */
export const appStarter = ({ main, node, env }: { main: string; node: string; env: Record<string, string> }) => script({
  note: "Starts this app with the Mac. Written by npm run autostart -- on, and deleted by off.", env, fail: 'echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1" >> "$dir/app.log"; exit 0', file: main, node, places: " /opt/homebrew/bin/node /usr/local/bin/node", args: "start --background",
  noApp: "The app isn't in ${app%/src/*} any more. Run npm run autostart -- on in its new folder.", noNode: "The app can't find Node. Run npm run autostart -- on in ${app%/src/*}.",
  oldNode: newerNode("${app%/src/*}"),
});
