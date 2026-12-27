import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomInt, X509Certificate } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { createServer } from "node:net";
import { join } from "node:path";
import { connect } from "node:tls";
import type { Messages, Post } from "../../core/types.ts";
import type { Context } from "../index.ts";

const LONGEST = 10_000; // characters that the board takes in one message
const MORE = "\n\n_(more in this thread)_";
const DAY = 86_400_000;
type Login = { cookie: string; csrf: string };

/** Messages on a private Openboard that belongs to this project and runs while the team runs.
 *  Every agent has its own login, so the board itself records who said what. */
export default function openboard(ctx: Context): Messages {
  const bin = ctx.options.bin ?? "openboard", channel = `team/${ctx.project}`, data = join(ctx.dir, "board");
  const person: string = ctx.options.person ?? `you@${ctx.project}.local`;
  const pidFile = join(ctx.dir, "board.pid");
  let server: ChildProcess | undefined;

  const run = (args: string[], as?: string, input?: string) => new Promise<string>((ok, bad) => {
    const child = execFile(bin, args, { maxBuffer: 32 << 20, env: { ...process.env, ...(as && { OPENBOARD_CONFIG_DIR: join(ctx.dir, "logins", as) }) } }, (e, out, err) => {
      if (!e) return ok(out);
      const quiet = safeJson(out);
      if (quiet?.error?.code === "timeout") return ok(out); // `wait` with nothing new
      bad(new Error(`openboard ${args[0]}: ${quiet?.error?.message ?? (err.trim().split("\n")[0] || e.message)}`));
    });
    child.stdin?.on("error", () => {}); // it may exit before reading
    child.stdin?.end(input ?? "");
  });
  // On the board the person's handle is an address. Everywhere else they are simply "you".
  const outgoing = (s: string) => s.replace(/(^|[^\w@.])@you\b(?![@.\w-])/g, `$1@${person}`);
  const inParts = (s: string) => split(outgoing(s), LONGEST, MORE);
  const incoming = (s: string) => s.replaceAll(`@${person}`, "@you");
  const name = (by: any) => (by.kind === "person" ? "you" : by.handle);
  // The board notes with each post which login it came from. Those that this program made for the person are written down before they post anything, so it can always tell its own posts from the ones on the board's page.
  const loginFile = join(ctx.dir, "logins-here.json"); let logins: string[] | undefined;
  const isHere = (m: any) => m.by.kind === "person" && logins!.length > 0 && (!m.credential_id || logins!.includes(m.credential_id)); // only after `know`
  const note = (all: string[]) => { writeFileSync(`${loginFile}.new`, JSON.stringify(all), { mode: 0o600 }); renameSync(`${loginFile}.new`, loginFile); logins = all; };
  /** Before anything is read or signed in. A file that is damaged or gone never counts as one without logins, because then an "approve" from another program would pass for one from the board's page.
   *  The board has a list of all logins, so they are found again there: those for this program last a day at most, and the ones for the board's page 30. */
  let finding: Promise<void> | undefined;
  const know = async () => {
    if (logins) return;
    let kept: unknown; try { kept = safeJson(readFileSync(loginFile, "utf8")); } catch { /* there is none */ }
    if (Array.isArray(kept) && kept.every((id) => typeof id === "string")) { logins = kept; return; }
    await (finding ??= (async () => {
      const list = JSON.parse(await run(["admin", "credentials", "--data-dir", data, "--json"])).credentials as any[];
      note(list.filter((c) => c.type === "session" && !(Date.parse(c.expires_at) - Date.parse(c.created_at) > DAY)).map((c) => String(c.id)));
    })().catch((e) => { throw new Error(`The team can't tell which of your posts came from the app, so it reads and posts nothing on its board. Its note of that is damaged or gone, and the board didn't help: ${(e as Error).message}. It keeps trying. If this stays, stop the team and start it again.`); })
      .finally(() => { finding = undefined; }));
  };
  const toPost = (m: any): Post => ({ id: m.id, thread: m.thread_id, author: name(m.by), person: m.by.kind === "person", here: isHere(m),
    text: incoming(m.text ?? ""), mentions: (m.mentions ?? []).map(name) });

  async function start() {
    if (server) return;
    mkdirSync(data, { recursive: true, mode: 0o700 });
    await stopLeftover();
    const file = join(ctx.dir, "board-port");
    if (existsSync(join(ctx.dir, "logins")) && existsSync(file)) { // logins remember the address, so the port must not change
      const port = Number(readFileSync(file, "utf8"));
      try { return await serve(port); }
      catch (e) {
        if (await opens(port, "127.0.0.1")) throw e;
        throw new Error(`another program uses port ${port}, and this team's board can't move, because its agents' logins remember that port. Stop the other program and start the team again. This shows which one it is: lsof -nP -iTCP:${port} -sTCP:LISTEN`);
      }
    }
    for (let left = 5; ; left--) { // another program can get the port just before the board does
      const port = await freePort();
      try { await serve(port); return writeFileSync(file, String(port)); } catch (e) { if (left <= 1) throw e; }
    }
  }

  /** Start the board at this port, and wait until it is the one that answers there. */
  async function serve(port: number) {
    const log = join(ctx.dir, "board.log"), out = openSync(log, "a", 0o600);
    const s = server = spawn(bin, ["serve", "--network", "--data-dir", data, "--port", String(port)], { stdio: ["ignore", out, out] }); closeSync(out);
    writeFileSync(pidFile, String(s.pid ?? ""));
    let gone = ""; const ended = new Promise<void>((r) => { const end = (why: string) => { gone ||= why; if (server === s) server = undefined; r(); };
      s.once("error", (e) => end(e.message)); s.once("exit", (c) => end(`it stopped with code ${c}`)); });
    for (const late = Date.now() + 10_000; Date.now() < late; await new Promise((r) => setTimeout(r, 100))) {
      if (await Promise.race([isOurs(port), ended]) && !gone) return;
      if (gone) throw new Error(`the board did not start: ${gone}. See ${log}`);
    }
    s.kill(); await ended; throw new Error(`the board did not start within 10 seconds. See ${log}`);
  }

  /** Whether this very board answers there. Only it has the key to its certificate, so no other program can pass for it. */
  async function isOurs(port: number) {
    let own: Buffer; try { own = new X509Certificate(readFileSync(join(data, "tls-cert.pem"))).raw; } catch { return false; } // a new board makes it when it starts
    return new Promise<boolean>((ok) => {
      const c = connect({ port, host: "127.0.0.1", rejectUnauthorized: false }), say = (yes: boolean) => { c.destroy(); ok(yes); };
      c.once("secureConnect", () => say(own.equals(c.getPeerCertificate().raw ?? Buffer.alloc(0)))); c.once("error", () => say(false)); c.once("close", () => ok(false));
      c.setTimeout(2000, () => say(false)); // a program that says nothing
    });
  }

  /** If the runner was killed, its board is still running and nobody would ever stop it. */
  async function stopLeftover() {
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0; if (!pid) return;
    const runs = () => { try { return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes(data); } catch { return false; } };
    if (!runs()) return; // that number belongs to some other program by now
    process.kill(pid); for (let i = 0; i < 50 && runs(); i++) await new Promise((r) => setTimeout(r, 100));
  }

  /** `ttl`: how long the link works. `stays`: how long whoever used it is signed in, when that is not as long as usual. */
  async function invitePerson(ttl: string, stays?: string) {
    const out = await run(["invite", person, "--ttl", ttl, ...(stays ? ["--token-ttl", stays] : []), "--data-dir", data]);
    await run(["admin", "grant", "team/", person, "read,post,create", "--data-dir", data]);
    return out;
  }

  /** What the board's own page does, for the person. The board shows the certificate that it made for itself, and no other one counts. */
  const web = (path: string, body: object, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any; cookie: string }>((ok, bad) => {
    const port = Number(readFileSync(join(ctx.dir, "board-port"), "utf8")), late = "the board did not answer in time";
    const r = request({ host: "127.0.0.1", port, path, method: "POST", ca: readFileSync(join(data, "tls-cert.pem")), agent: false, timeout: 20_000,
      headers: { "content-type": "application/json", origin: `https://127.0.0.1:${port}`, ...headers } }, (res) => {
      let s = ""; res.setEncoding("utf8"); res.on("data", (d) => { s += d; }); res.on("error", bad);
      res.on("end", () => ok({ status: res.statusCode!, json: safeJson(s), cookie: (res.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ") }));
    });
    r.once("timeout", () => r.destroy(new Error(late))); r.once("error", bad); r.end(JSON.stringify(body));
  });
  /** The person's login for what they write from another program. It's only in memory, and a new one is made when it's needed. */
  let login: Promise<Login> | undefined;
  const as = ({ cookie, csrf }: Login) => ({ cookie, "x-openboard-csrf": csrf });
  async function signInHere(): Promise<Login> {
    await know(); const code = (await invitePerson("1m", "1d")).match(/https:\S+#(\S+)/)?.[1]; if (!code) throw new Error("the board gave no sign-in link");
    const r = await web("/v1/web/login", { code }); if (r.status !== 200 || !r.json?.csrf_token) throw new Error(`the board did not let your person in (${r.status})`);
    const id = r.json.credential?.id; if (typeof id !== "string") throw new Error("this version of the board does not say which login it is, so nobody could tell later where a post came from");
    note([...logins!, id]);
    return { cookie: r.cookie, csrf: r.json.csrf_token };
  }
  async function asPerson(body: object) {
    for (let again = false; ; again = true) {
      const mine = (login ??= signInHere()); let l: Login; try { l = await mine; } catch (e) { if (login === mine) login = undefined; throw e; }
      const r = await web("/v1/boards/general/messages", body, as(l));
      if (r.status < 300 && r.json?.message) return r.json.message;
      if (r.status !== 401 || again) throw new Error(`the board did not take it: ${r.json?.error?.message ?? r.status}`);
      login = undefined; // it ran out, or the person took it away
    }
  }

  return {
    async setup(agents) {
      await start();
      for (const a of agents) {
        const dir = join(ctx.dir, "logins", a);
        if (existsSync(join(dir, "logins.json"))) continue;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const invite = (await run(["invite", a, "--data-dir", data])).match(/obi1_[\w-]+/)?.[0];
        if (!invite) throw new Error(`the board gave no invite for ${a}`);
        await run(["join", invite], a);
        await run(["admin", "grant", "team/", a, "read,post,create", "--data-dir", data]);
      }
      // The board only recognises `@you` once it knows the person, so introduce them before anyone posts.
      const known = JSON.parse(await run(["admin", "people", "--data-dir", data, "--json"])).people;
      if (!known.some((p: any) => p.handle === person)) await invitePerson("1s");
    },
    async post(agent, text, thread) {
      const say = async (s: string, to?: string) => JSON.parse(await run([...(to ? ["reply", to] : ["post", channel]), "-", "--json"], agent, s)).message;
      const [head, ...rest] = inParts(text), m = await say(head, thread);
      for (const s of rest) await say(s, m.thread_id);
      return { id: m.id, thread: m.thread_id };
    },
    async read(thread) {
      await know();
      const r = JSON.parse(await run(thread ? ["read", "--thread", thread, "--json"] : ["read", channel, "--json"], "runner"));
      return thread ? [r.root, ...r.replies].map(toPost) : r.threads.map((t: any) => toPost(t.root));
    },
    async since(bookmark) {
      if (bookmark === null) return { posts: [], bookmark: JSON.parse(await run(["read", channel, "--json"], "runner")).cursor };
      await know(); const posts: Post[] = [];
      for (;;) {
        const r = JSON.parse(await run(["wait", channel, "--after", bookmark, "--include-self", "--timeout", "0s", "--json"], "runner"));
        bookmark = r.cursor as string;
        if (r.error) return { posts, bookmark };
        if (r.message) posts.push(toPost(r.message));
      }
    },
    asRead: (text) => inParts(text).map(incoming),
    async say(text, key, thread) {
      const posts: Post[] = [];
      for (const [i, part] of inParts(text).entries()) {
        const to = thread ?? posts[0]?.thread;
        posts.push(toPost(await asPerson({ ...(to ? { thread_id: to } : { channel }), text: part, idempotency_key: i ? `${key}-${i}` : key })));
      }
      return posts;
    },
    async signIn() {
      const out = await invitePerson("1h");
      return `${out.match(/https:\S+#\S+/)?.[0]}\n\nThis link works once, for an hour. Your browser will warn about the certificate, because the board runs on this computer and signs its own.\nThe conversation is in the channel ${channel}.`;
    },
    async close() {
      const s = server, l = await login?.catch(() => undefined); login = undefined; if (!s) return;
      if (l) await web("/v1/logout", {}, as(l)).catch(() => {});
      await new Promise<void>((r) => { s.once("exit", () => r()); s.kill(); });
    },
  };
}
function safeJson(s: string): any { try { return JSON.parse(s); } catch { return undefined; } }
/** Free right now, below the ports that a Mac or Linux hands out by itself, and not one that the tests of this repo use. */
async function freePort() {
  for (;;) {
    const port = randomInt(10_000, 20_000);
    if (await opens(port, "127.0.0.1") && await opens(port, "0.0.0.0") && await opens(port, "::")) return port;
  }
}
/** One that is taken on all addresses still opens on a single one, so a new board asks for each. */
const opens = (port: number, host: string) => new Promise<boolean>((ok) => {
  const s = createServer().once("error", (e: NodeJS.ErrnoException) => ok(e.code === "EAFNOSUPPORT" || e.code === "EADDRNOTAVAIL")).listen(port, host, () => s.close(() => ok(true)));
});
/** A long text in parts of at most `max`, cut between paragraphs, else lines, else words. A break near the start does not count,
 *  because it would leave the first part almost empty. `more` ends every part but the last. */
export function split(s: string, max: number, more: string): string[] {
  if (s.length <= max) return [s];
  const parts: string[] = [], room = max - more.length;
  for (s = s.trimEnd(); s.length > max; ) {
    let at = ["\n\n", "\n", " "].map((b) => s.lastIndexOf(b, room)).find((i) => i > room / 2) ?? room;
    if (!s.slice(0, at).isWellFormed()) at--; // not in the middle of an emoji
    parts.push(s.slice(0, at) + more); s = s.slice(at).replace(/^(\n+| )/, "");
  }
  return [...parts, s];
}
