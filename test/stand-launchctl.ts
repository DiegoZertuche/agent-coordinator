// Stands in for `launchctl`, so no test can start a real background service. It knows the few commands the app uses, refuses all
// others, and writes down each call. With `runs` it starts the program of the file the way launchd does, with almost no PATH.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LABEL } from "../src/autostart.ts";
import { program } from "../team/test/program.ts";

type State = { loaded: string | null; disabled: boolean; runs: boolean; pid: number | null; /** Fails when something is to change. */ refuse: boolean };
const DOMAIN = `gui/${process.getuid!()}`;

export function standLaunchctl(dir: string, first: Partial<State> = {}) {
  const file = join(dir, "launchctl.json"), log = join(dir, "launchctl.log"), command = join(dir, "launchctl");
  const read = (): State => JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ loaded: null, disabled: false, runs: false, pid: null, refuse: false, ...first }));
  program(command, `#!/bin/sh\nexec '${process.execPath}' --disable-warning=ExperimentalWarning '${import.meta.filename}' '${dir.replaceAll("'", "'\\''")}' "$@"\n`);
  return {
    command, state: read, change: (change: (state: State) => void) => { const state = read(); change(state); writeFileSync(file, JSON.stringify(state)); },
    /** Without the ones that only read. */
    changes: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []).filter((line) => line && !line.startsWith("print")),
    /** Whether the process is there, also while it's still ending. */
    running: () => { const { pid } = read(); return pid !== null && alive(pid); },
    /** Ends what's still running, by its own process ID. */
    end: () => { const { pid } = read(); if (pid !== null) try { process.kill(pid, "SIGTERM"); } catch {} },
  };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [dir, ...args] = process.argv.slice(2), file = join(dir, "launchctl.json"), line = args.join(" ");
  appendFileSync(join(dir, "launchctl.log"), `${line}\n`);
  const state: State = JSON.parse(readFileSync(file, "utf8"));
  const end = (code: number, says = "") => { writeFileSync(file, JSON.stringify(state)); (code ? console.error : console.log)(says); process.exit(code); };
  const kill = () => { if (state.pid !== null && alive(state.pid)) { process.kill(state.pid, "SIGTERM"); while (alive(state.pid)) wait(25); } state.pid = null; };
  const run = () => {
    if (!state.runs || (state.pid !== null && alive(state.pid))) return;
    const { ProgramArguments: [program, ...rest] } = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", state.loaded!], { encoding: "utf8" }));
    const child = spawn(program, rest, { detached: true, stdio: "ignore", cwd: "/", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: dir } });
    state.pid = child.pid!;
    child.unref();
  };
  if (line === `print ${DOMAIN}/${LABEL}`) end(state.loaded ? 0 : 113, state.loaded ? "…" : "Could not find service");
  if (line === `print-disabled ${DOMAIN}`) end(0, `\n\tdisabled services = {\n\t\t"com.example.other" => disabled\n\t\t"${LABEL}" => ${state.disabled ? "disabled" : "enabled"}\n\t}`);
  if (state.refuse) end(5, "Bootstrap failed: 5: Input/output error");
  if (args[0] === "bootstrap" && args[1] === DOMAIN && args.length === 3) {
    if (state.loaded) end(5, "Bootstrap failed: 5: Input/output error");
    state.loaded = args[2];
    run();
    end(0);
  }
  if (line === `bootout ${DOMAIN}/${LABEL}`) { if (!state.loaded) end(3, "Boot-out failed: 3: No such process"); kill(); state.loaded = null; end(0); }
  if (line === `kickstart ${DOMAIN}/${LABEL}` || line === `kickstart -k ${DOMAIN}/${LABEL}`) { if (!state.loaded) end(113, "Could not find service"); if (args[1] === "-k") kill(); run(); end(0); }
  end(64, `The app must never run: launchctl ${line}`);
}
