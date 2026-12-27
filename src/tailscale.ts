// The app's one entry in Tailscale Serve, which brings phones in the user's own tailnet to a port on this Mac. It only ever adds
// or removes that entry. Checked against cmd/tailscale/cli/serve_v2.go of Tailscale 1.102.3.
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { connect } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { names } from "./copy.ts";
import type { Store } from "./store.ts";
import type { Address } from "./web.ts";

/** Why phones can't get here. "gone" and "taken" are about the app's entry, "port" about its port on this Mac. */
export type Trouble = "missing" | "stopped" | "no-https" | "failed" | "gone" | "taken" | "public" | "others-changed" | "port";
export type Reach = { state: "off" | "on" } | { state: "trouble"; why: Trouble };


class Stuck extends Error {
  why: Trouble;
  constructor(why: Trouble) {
    super(why);
    this.why = why;
  }
}
type Config = { TCP?: Record<string, any>; Web?: Record<string, any>; AllowFunnel?: Record<string, boolean>; Foreground?: Record<string, Config> };
type Now = { name: string; config: Config };

type Options = {
  /** Null if this Mac has none. */
  command: string | null; store: Store; port: number;
  /** Whether a phone is signed in, or could still come in with a code. */
  needed: () => boolean;
  /** The app's port for phones. It's only open while there's an address. False if another program has it. */
  door: { open(): Promise<boolean>; close(): Promise<void> };
  /** The first of the 17 ports it can have in Tailscale. Funnel can only make 443, 8443 and 10000 public, so none of these. */
  from?: number;
  every?: number; patience?: number; listens?: (port: number) => Promise<boolean>; run?: (args: string[]) => Promise<string>;
};

/** Emits "change" when phones can or can't get here any more. */
export class Tailscale extends EventEmitter {
  #o: Required<Omit<Options, "run">> & Pick<Options, "run">;
  #ports: number[];
  #reach: Reach = { state: "off" };
  #address: Address | null = null;
  #missed = 0;
  #timer: NodeJS.Timeout | undefined;
  /** One thing at a time. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: Options) {
    super();
    this.#o = { from: names().httpsPort, every: 60_000, patience: 10_000, listens, ...options };
    this.#ports = Array.from({ length: 17 }, (_, i) => this.#o.from + i);
  }

  reach(): Reach { return this.#reach; }
  /** What a phone has to call this app, or null while it must not get in. */
  address(): Address | null { return this.#address; }

  start() {
    void this.look();
    this.#timer = setInterval(() => void this.look(), this.#o.every).unref();
  }
  async stop() {
    clearInterval(this.#timer);
    await this.#last;
  }

  /** Checks that the entry is still there and still the app's. It never puts one back. */
  look(): Promise<Reach> {
    return this.#turn(async () => {
      if (this.#port() === null) {
        // Another run of the app may have taken it away.
        if (this.#address !== null) { this.#address = null; await this.#o.door.close(); }
        return this.#say({ state: "off" });
      }
      if (!this.#o.needed()) return this.#withdraw();
      if (!(await this.#o.door.open())) {
        // Whoever has the port now must not be reached through the app's entry.
        await this.#remove();
        throw new Stuck("port");
      }
      const now = await this.#read(), port = this.#port()!, is = this.#entry(now, port);
      if (is !== "mine") throw new Stuck(is);
      return this.#open(now, port);
    });
  }

  /** Makes the entry, unless it's there. Only a tap on "Add a phone" gets here. */
  publish(): Promise<Reach> {
    return this.#turn(async () => {
      const before = await this.#read(), saved = this.#port();
      if (!(await this.#o.door.open())) throw new Stuck("port");
      const is = saved === null ? "gone" : this.#entry(before, saved);
      // One that isn't remembered would be left behind for good.
      const there = is === "mine" ? saved : saved === null ? this.#ports.find((port) => this.#entry(before, port) === "mine") : undefined;
      if (there) { this.#o.store.set("httpsPort", String(there)); return this.#open(before, there); }
      if (is === "public") throw new Stuck("public");
      const port = await this.#free(before, saved);
      // Remembered first, so that an entry made just before a crash is still known as the app's.
      this.#o.store.set("httpsPort", String(port));
      try {
        await this.#run("serve", "--bg", "--yes", `--https=${port}`, `http://127.0.0.1:${this.#o.port}`);
      } catch (error) {
        // It may have worked all the same. While Tailscale can't say, the port stays known, so the entry can still be taken away.
        if (this.#entry(await this.#read(), port) !== "mine") {
          if (saved === null) await this.#forget();
          throw error;
        }
      }
      const after = await this.#read(), made = this.#entry(after, port);
      if (made !== "mine") throw new Stuck(made);
      this.#open(after, port);
      if (!isDeepStrictEqual(others(before.config, port), others(after.config, port))) return { state: "trouble", why: "others-changed" };
      return this.#reach;
    });
  }

  /** Takes the entry away, if it's the app's. */
  withdraw(): Promise<Reach> {
    return this.#turn(() => this.#withdraw());
  }

  async #withdraw(): Promise<Reach> {
    this.#address = null;
    if (this.#port() !== null) await this.#remove();
    await this.#forget();
    return this.#say({ state: "off" });
  }

  async #remove() {
    this.#address = null;
    const port = this.#port()!;
    if (this.#entry(await this.#read(), port) !== "mine") return;
    await this.#run("serve", "--yes", `--https=${port}`, "--set-path=/", "off");
    if (this.#entry(await this.#read(), port) === "mine") throw new Stuck("failed");
  }

  async #forget() {
    this.#o.store.set("httpsPort", null);
    await this.#o.door.close();
  }

  #port(): number | null {
    const port = Number(this.#o.store.setting("httpsPort"));
    return port > 0 ? port : null;
  }

  #open({ name }: Now, port: number): Reach {
    this.#missed = 0;
    const host = `${name}:${port}`;
    this.#address = { host, origin: `https://${host}` };
    return this.#say({ state: "on" });
  }

  #say(reach: Reach): Reach {
    const same = isDeepStrictEqual(reach, this.#reach);
    this.#reach = reach;
    if (!same) this.emit("change");
    return reach;
  }

  /** Runs after whatever is still going on. What goes wrong closes the door, but one missed answer may be a busy Mac. */
  #turn(act: () => Promise<Reach>): Promise<Reach> {
    const mine = this.#last.then(act).catch((error): Reach => {
      const why = error instanceof Stuck ? error.why : "failed";
      if (why === "failed" && this.#address !== null && this.#missed++ === 0) return this.#reach;
      this.#address = null;
      // Until a phone is added, there's nothing that could be in trouble.
      if (this.#port() === null) {
        void this.#o.door.close();
        return { state: "trouble", why };
      }
      return this.#say({ state: "trouble", why });
    });
    this.#last = mine;
    return mine;
  }

  #run(...args: string[]): Promise<string> {
    const { command, patience, run } = this.#o;
    if (run) return run(args).catch(() => { throw new Stuck("failed"); });
    if (command === null) throw new Stuck("missing");
    // Nothing it prints is passed on, because it holds the Mac's name.
    return new Promise((resolve, reject) => execFile(command, args, { timeout: patience, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024 }, (error, out) =>
      (error ? reject(new Stuck((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "failed")) : resolve(out))));
  }

  async #read(): Promise<Now> {
    const json = async (...args: string[]) => {
      try {
        return JSON.parse(await this.#run(...args));
      } catch (error) {
        throw error instanceof Stuck ? error : new Stuck("failed");
      }
    };
    const status = await json("status", "--json", "--peers=false");
    if (typeof status?.BackendState !== "string") throw new Stuck("failed");
    const name = String(status.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase();
    if (status.BackendState !== "Running" || name === "") throw new Stuck("stopped");
    if (!status.CertDomains?.length) throw new Stuck("no-https");
    return { name, config: (await json("serve", "status", "--json")) ?? {} };
  }

  /** What the port is used for. Anything that isn't exactly the app's own entry isn't the app's. */
  #entry({ name, config }: Now, port: number): "mine" | "gone" | "taken" | "public" {
    const all = [config, ...Object.values(config.Foreground ?? {})], host = `${name}:${port}`;
    if (all.some(({ AllowFunnel }) => AllowFunnel?.[host])) return "public";
    const used = all.some((entry) => entry.TCP?.[port] !== undefined);
    const webs = all.flatMap((entry) => Object.entries(entry.Web ?? {})).filter(([at]) => at.endsWith(`:${port}`));
    const own = { Handlers: { "/": { Proxy: `http://127.0.0.1:${this.#o.port}` } } };
    // One under the Mac's earlier name leads nowhere any more.
    if (webs.some(([, web]) => !isDeepStrictEqual(web, own)) || (used && webs.length === 0)) return "taken";
    const here = webs.some(([at]) => at === host);
    if (!here) return "gone";
    return isDeepStrictEqual(config.TCP?.[port], { HTTPS: true }) && config.Web?.[host] !== undefined ? "mine" : "taken";
  }

  async #free(now: Now, saved: number | null): Promise<number> {
    for (const port of new Set([...(saved === null ? [] : [saved]), ...this.#ports])) {
      if (this.#entry(now, port) === "gone" && !(await this.#o.listens(port))) return port;
    }
    throw new Stuck("taken");
  }
}

/** Everything but one port. */
function others(config: Config, port: number) {
  const { TCP = {}, Web = {}, AllowFunnel = {}, ...rest } = structuredClone(config);
  delete TCP[port];
  for (const at of Object.keys(Web)) if (at.endsWith(`:${port}`)) delete Web[at];
  return { TCP, Web, AllowFunnel, ...rest };
}

/** Whether something on this Mac answers there. Only asks, because trying to take the port could bring up a question from the firewall. */
export function listens(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1", timeout: 1000 });
    const end = (busy: boolean) => { socket.destroy(); resolve(busy); };
    socket.once("connect", () => end(true)).once("error", () => end(false)).once("timeout", () => end(true));
  });
}
