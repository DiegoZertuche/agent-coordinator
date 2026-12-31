// What keeps the tests apart from the person's own T3, app and teams, which may run on the same computer. The app's tests use this too.
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/** Where a Mac keeps the git that /usr/bin/git starts. That one looks for it anew each time, which takes five times as long as what git does then. */
const behind = (() => { try { return execFileSync("xcrun", ["-f", "git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return "/usr/bin/git"; } })();
/** The same PATH, with that one where a call of `git` would get to /usr/bin/git. Without another one behind it, nothing changes. */
const quick = (env: NodeJS.ProcessEnv) => (behind !== "/usr/bin/git" && execFileSync("sh", ["-c", "command -v git"], { env, encoding: "utf8" }).trim() === "/usr/bin/git" ? `${dirname(behind)}:${env.PATH}` : env.PATH);

/** What the browser and npm put into a home folder by themselves, on a Mac and on Linux. */
const OWN = [".gitconfig", ".npm", ...(process.platform === "darwin" ? ["Library"] : [".cache/google-chrome", ".cache/google-chrome-headless", ".cache/fontconfig", ".cache/dconf", ".fontconfig", ".config/google-chrome", ".config/google-chrome-headless", ".local/share/applications", ".local/share/pki"])];

/** What tests are started with: a home folder of their own, nothing that says where the real ones are, and stand-ins for the commands that would reach them. */
export function apart(from: NodeJS.ProcessEnv = process.env) {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "apart-"))), home = join(at, "home"), bin = join(at, "bin"), js = join(at, "js"), reached = join(at, "reached"), silent = join(at, "silent"); for (const dir of [home, bin, js, silent]) mkdirSync(dir);
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
  // What every program of a test is (program.ts): it runs the text beside it. Nobody may write into it, because all of them would change.
  const known = join(at, "known"); writeFileSync(known, '#!/bin/sh\n. "$0.sh"\n', { mode: 0o555 });
  for (const name of ["t3", "open", "osascript", "tailscale"]) { linkSync(known, join(bin, name)); writeFileSync(join(bin, `${name}.sh`), `[ "$*" = --version ] || echo "${name} $*" >> '${reached}'\nexit 1\n`); }
  const kept = Object.entries(from).filter(([name]) => !/^(COORDINATOR|AGENT_TEAM|TEAM|T3|T3CODE|CLAUDECODE|GIT)(_|$)/.test(name));
  const env: NodeJS.ProcessEnv = { ...Object.fromEntries(kept), HOME: home, PATH: `${bin}:${quick(from)}`, TEST_REACHED: reached, TEST_SILENT: silent, TEST_PROGRAM: known, TEST_GIT: behind, TEST_JS: js,
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsync", GIT_CONFIG_VALUE_0: "none", // as in apart.mjs
    NODE_OPTIONS: [from.NODE_OPTIONS, `--import=${pathToFileURL(join(import.meta.dirname, "apart.mjs"))}`].filter(Boolean).join(" "),
    COORDINATOR_LAUNCHCTL: "/usr/bin/false", COORDINATOR_LAUNCH_AGENTS: join(at, "LaunchAgents"), COORDINATOR_TAILSCALE: "/nowhere/tailscale", TEAM_TAILSCALE: "/nowhere/tailscale" };
  /** Says what tried to reach the real ones, or put something where a person's own things are, and takes the folder away. */
  const end = (): string[] => {
    let tried: string[] = []; try { tried = [...new Set(readFileSync(reached, "utf8").trim().split("\n"))]; } catch {}
    const put = (at = ""): string[] => readdirSync(join(home, at)).map((name) => join(at, name)).flatMap((path) => (OWN.includes(path) ? [] : OWN.some((own) => own.startsWith(`${path}/`)) ? put(path) : [path]));
    const left = put(); rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); return [...tried.map((what) => `it tried to reach ${what}`), ...left.map((what) => `it put something at ~/${what}`)];
  };
  return { env, end };
}
