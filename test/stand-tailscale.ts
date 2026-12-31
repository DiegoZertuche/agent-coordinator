// Stands in for the `tailscale` command, so no test can touch the real one. It keeps its entries in a file, does what
// cmd/tailscale/cli/serve_v2.go of 1.102.3 does for the few commands the app uses, refuses all others, and writes down each call.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { program } from "../team/test/program.ts";

type State = { name: string; backend: string; certs: boolean; config: any; /** Doesn't answer. */ hang?: boolean; /** Prints this instead of JSON. */ says?: string; /** Fails when something is to change. */ refuse?: boolean; /** Does it, but fails to say so. */ late?: boolean;
  /** Another program's change, made at the same moment as the app's. */ meanwhile?: any };
const NAME = "my-mac.example.ts.net";

/** The user's other programs. They have to stay as they are. */
export const OTHERS = {
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
  Web: { [`${NAME}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4300" } } }, [`${NAME}:8443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } },
};

export function standTailscale(dir: string, first: Partial<State> = {}) {
  const file = join(dir, "tailscale.json"), log = join(dir, "tailscale.log"), command = join(dir, "tailscale");
  const read = (): State => JSON.parse(readFileSync(file, "utf8")), write = (state: State) => keep(file, state);
  write({ name: NAME, backend: "Running", certs: true, config: structuredClone(OTHERS), ...first });
  program(command, `#!/bin/sh\nexec '${process.execPath}' --disable-warning=ExperimentalWarning '${import.meta.filename}' '${dir}' "$@"\n`);
  return {
    command, name: NAME,
    /** The same without a process of its own, which is many times faster. */
    run: async (args: string[]) => { const done = act(dir, args); if (done === null || "problem" in done) throw new Error("failed"); return done.out; }, config: () => read().config, change: (change: (state: State) => void) => { const state = read(); change(state); write(state); },
    calls: (): string[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
    /** Without the ones that only read. */
    changes(): string[] { return this.calls().filter((call) => !/^(serve )?status /.test(call)); },
  };
}

/** In one step, because the command reads it in a program of its own while a test changes it. */
function keep(file: string, state: State) {
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(state));
  renameSync(next, file);
}

/** One call: what it prints, or an error. Null is a command that doesn't answer. */
function act(dir: string, args: string[]): { out: string } | { problem: string } | null {
  const file = join(dir, "tailscale.json"), line = args.join(" ");
  appendFileSync(join(dir, "tailscale.log"), `${line}\n`);
  const state: State = JSON.parse(readFileSync(file, "utf8")), { name } = state, config = (state.config ??= {});
  if (state.hang) return null;
  if (state.says !== undefined) return { out: state.says };
  if (line === "status --json --peers=false") return { out: JSON.stringify({ BackendState: state.backend, Self: { DNSName: state.backend === "Running" ? `${name}.` : "" }, CertDomains: state.certs ? [name] : null }) };
  if (line === "serve status --json") return { out: Object.keys(config).length === 0 ? "null" : JSON.stringify(config, null, 2) };
  if (state.refuse) return { problem: `error: refused for ${name}` };
  const [, on, target] = /^serve --bg --yes --https=(\d+) (http:\/\/127\.0\.0\.1:\d+)$/.exec(line) ?? [], [, off] = /^serve --yes --https=(\d+) --set-path=\/ off$/.exec(line) ?? [];
  if (on) {
    (config.TCP ??= {})[on] = { HTTPS: true };
    ((config.Web ??= {})[`${name}:${on}`] ??= { Handlers: {} }).Handlers["/"] = { Proxy: target };
    if (config.AllowFunnel) delete config.AllowFunnel[`${name}:${on}`];
  } else if (off) {
    const handlers = config.Web?.[`${name}:${off}`]?.Handlers;
    if (!handlers?.["/"]) return { problem: "error: failed to remove web serve: handler does not exist" };
    delete handlers["/"];
    if (Object.keys(handlers).length === 0) { delete config.Web[`${name}:${off}`]; delete config.TCP[off]; if (config.AllowFunnel) delete config.AllowFunnel[`${name}:${off}`]; }
  } else return { problem: `The app must never run: tailscale ${line}` };
  if (state.meanwhile) Object.assign(config.Web, state.meanwhile);
  keep(file, state);
  return state.late ? { problem: "error: timed out" } : { out: "" };
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [dir, ...args] = process.argv.slice(2), done = act(dir, args);
  if (done === null) setInterval(() => {}, 1000);
  else if ("out" in done) console.log(done.out);
  else { console.error(done.problem); process.exitCode = 1; }
}
