// The demo on a real phone, `npm run demo -- --phone`. It runs as the user would start it, only with a stand-in for Tailscale.
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { names } from "../src/copy.ts";
import { squares } from "../src/qr.ts";
import { DEMO, inTerminal } from "./demo-phone.ts";
import { freePort } from "./port.ts";
import { OTHERS, standTailscale } from "./stand-tailscale.ts";
import { temp } from "./temp.ts";
import { until } from "./until.ts";

const HERE = import.meta.dirname, HOST = "my-mac.example.ts.net", STOPS = "Ctrl+C stops it.";
const on = (port: number, at: number) => `serve --bg --yes --https=${at} http://127.0.0.1:${port}`, off = (at: number) => `serve --yes --https=${at} --set-path=/ off`;

async function setup(t: TestContext, first: Parameters<typeof standTailscale>[1] = {}) {
  const dir = temp(t), base = temp(t), stand = standTailscale(dir, first), port = await freePort();
  // These run as the user. Whatever says that an agent is at work here is left out, and with it the way to the real Tailscale.
  const { CLAUDECODE: _, TEAM_KEY: _k, T3CODE_THREAD_ID: _t, ...env } = process.env;
  const demo = (args: string[], more: NodeJS.ProcessEnv = {}) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(HERE, "demo.ts"), ...args], { env: { ...env, TMPDIR: base, COORDINATOR_TAILSCALE: stand.command, DEMO_PHONE_PORT: String(port), ...more }, stdio: ["pipe", "pipe", "pipe"] });
    t.after(() => { child.kill("SIGKILL"); });
    let said = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { said += part; });
    let over = false; // and all it said has come
    child.once("close", () => { over = true; });
    const ended = () => over;
    return { child, said: () => said, says: (what: string | RegExp) => until(`it says ${what}`, () => (typeof what === "string" ? said.includes(what) : what.test(said))), end: () => until("it has ended", ended),
      stop: async (signal: NodeJS.Signals = "SIGINT") => { child.kill(signal); await until("it has ended", ended); return child.exitCode; } };
  };
  /** Asks at the port that Tailscale leads to, as it does for a phone. */
  const ask = (path: string, { host = `${HOST}:${DEMO.httpsPort}`, body, token }: { host?: string; body?: object; token?: string } = {}) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const asking = request({ host: "127.0.0.1", port, path, method: body ? "POST" : "GET", headers: { host, "content-type": "application/json", "x-forwarded-host": host, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.2", ...(token && { "x-page-token": token }) } }, (res) => {
      let text = "";
      res.on("data", (part) => { text += part; }).on("end", () => resolve({ status: res.statusCode!, text }));
    });
    asking.on("error", reject).end(body && JSON.stringify(body));
  });
  return { base, stand, port, demo, ask };
}
const linksIn = (said: string) => [...said.matchAll(new RegExp(`https://${HOST}:\\d+/#[\\w-]+`, "g"))].map(([link]) => link);
const digitsIn = (said: string) => [...said.matchAll(/\b(\d{4}) (\d{4})\b/g)].map(([, a, b]) => a + b);
/** What the terminal shows, back as squares: each letter is two of them, one above the other. */
function read(said: string): string[] {
  const rows = said.split("\n").filter((line) => line.includes("▀")).flatMap((line) => {
    const cells = [...line.matchAll(/\x1b\[38;5;(\d+);48;5;(\d+)m(▀+)/g)].flatMap(([, top, bottom, run]) => [...run].map(() => [top, bottom].map((color) => (color === "16" ? "1" : "0"))));
    return [cells.map(([top]) => top).join(""), cells.map(([, bottom]) => bottom).join("")];
  });
  const dark = rows.flatMap((row, y) => (row.includes("1") ? [y] : [])), left = Math.min(...dark.map((y) => rows[y].indexOf("1"))), size = dark.at(-1)! - dark[0] + 1;
  return rows.slice(dark[0], dark[0] + size).map((row) => row.slice(left, left + size));
}

describe("the demo on a phone", { concurrency: 4 }, () => {
test("the code in the terminal has light space all around, so a camera finds it", () => {
  for (const text of ["a", "a".repeat(90)]) {
    const code = squares(text), shown = inTerminal(code), rows = shown.split("\n");
    assert.deepEqual(read(shown), code);
    assert.equal(rows.length, Math.ceil((code.length + 8) / 2));
    for (const row of rows) assert.ok(row.endsWith("\x1b[0m"), "the terminal has its own colors again after each line");
  }
});

test("its ports are neither those of the real app or this copy nor of an office", () => {
  const all = (first: number) => Array.from({ length: 17 }, (_, i) => first + i), mine = new Set(all(DEMO.httpsPort));
  for (const copy of ["", "next"]) {
    assert.ok(all(names(copy).httpsPort).every((port) => !mine.has(port)), copy);
    assert.ok(![names(copy).port, names(copy).phonePort].includes(DEMO.port), copy);
  }
  for (const port of [443, 8443, 10000, 4870, 4970]) assert.ok(!mine.has(port) && port !== DEMO.port);
});

test("one entry, a code for one phone, a new one with Enter, and after Ctrl+C everything is as it was", async (t) => {
  const { stand, port, demo, ask, base } = await setup(t), run = demo(["--phone"]);
  await run.says(/\d{4} \d{4}/);
  assert.match(run.said(), new RegExp(STOPS.replace("+", "\\+")));
  assert.deepEqual(stand.changes(), [on(port, DEMO.httpsPort)]);
  assert.deepEqual(stand.config().Web, { ...OTHERS.Web, [`${HOST}:${DEMO.httpsPort}`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } });
  const [link] = linksIn(run.said()), [digits] = digitsIn(run.said());
  assert.deepEqual(read(run.said()), squares(link), "the picture holds the link below it");
  assert.equal(new URL(link).host, `${HOST}:${DEMO.httpsPort}`);

  // Without a code nobody is in, and a code lets in one.
  assert.equal((await ask("/api/live")).status, 401);
  assert.equal((await ask("/", { host: `127.0.0.1:${port}` })).status, 403);
  const code = new URL(link).hash.slice(1), body = { code, token: "a".repeat(64) }, came = await ask("/api/signin", { body });
  assert.equal(came.status, 200, came.text);
  const { devices } = JSON.parse((await ask("/api/devices", { token: JSON.parse(came.text).token })).text);
  assert.equal(devices.length, 1);
  assert.equal((await ask("/api/signin", { body: { code, token: "b".repeat(64) } })).status, 401);
  assert.equal((await ask("/api/signin", { body: { digits, token: "b".repeat(64) } })).status, 401);

  run.child.stdin.write("\n");
  await until("there's a new code", () => linksIn(run.said()).length === 2 && digitsIn(run.said()).length === 2);
  assert.equal((await ask("/api/signin", { body: { digits: digitsIn(run.said())[1], token: "b".repeat(64) } })).status, 200);
  assert.equal(stand.changes().length, 1, "it's the same entry");

  assert.equal(await run.stop(), 0);
  assert.deepEqual(stand.changes(), [on(port, DEMO.httpsPort), off(DEMO.httpsPort)]);
  assert.deepEqual(stand.config(), OTHERS);
  assert.deepEqual(readdirSync(base), []);
});

test("the window that opens as a phone is still there, with the same code", async (t) => {
  const { demo } = await setup(t), run = demo(["--phone"]);
  await run.says(/http:\/\/phone\.localhost:\d+\/#[\w-]+\n/);
  const window = /http:\/\/(phone\.localhost:(\d+))\/#([\w-]+)/.exec(run.said())!;
  assert.ok(linksIn(run.said())[0].endsWith(`#${window[3]}`));
  const page = (host: string, origin = `http://${host}`) => new Promise<number>((resolve, reject) => { request({ host: "127.0.0.1", port: window[2], path: "/", headers: { host, origin } }, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end(); });
  assert.equal(await page(window[1]), 200);
  assert.equal(await page("evil.test"), 403, "a website that points its own name here gets nothing");
  assert.equal(await page(window[1], "http://evil.test"), 403);
  await run.stop();
});

for (const signal of ["SIGTERM", "SIGHUP"] as const) test(`${signal === "SIGHUP" ? "a closed terminal" : signal} takes the entry away too`, async (t) => {
  const { demo, stand } = await setup(t), run = demo(["--phone"]);
  await run.says(/\d{4} \d{4}/);
  if (signal === "SIGHUP") for (const stream of [run.child.stdout, run.child.stderr, run.child.stdin]) stream.destroy();
  await run.stop(signal);
  assert.deepEqual(stand.config(), OTHERS);
});

test("Ctrl+C before the entry is there leaves none", async (t) => {
  const { demo, stand } = await setup(t), run = demo(["--phone"]);
  await until("it begins", () => stand.calls().length > 0);
  await run.stop();
  assert.deepEqual(stand.config(), OTHERS);
});

test("after a kill, the next one takes over what's left and takes it away in the end", async (t) => {
  const { demo, stand, port } = await setup(t), first = demo(["--phone"]);
  await first.says(/\d{4} \d{4}/);
  await first.stop("SIGKILL");
  assert.notDeepEqual(stand.config(), OTHERS);
  const next = demo(["--phone"]);
  await next.says(/\d{4} \d{4}/);
  assert.equal(stand.changes().length, 1);
  await next.stop();
  assert.deepEqual([stand.changes(), stand.config()], [[on(port, DEMO.httpsPort), off(DEMO.httpsPort)], OTHERS]);
});

test("after a kill, `--phone off` takes away what's left, wherever it is, and nothing else", async (t) => {
  const { demo, stand, port } = await setup(t);
  // The app's own entry of another copy, and one that only looks like the demo's.
  const others = { [`${HOST}:8464`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4948" } } }, [`${HOST}:${DEMO.httpsPort}`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } } };
  stand.change(({ config }) => { Object.assign(config.Web, others); Object.assign(config.TCP, { 8464: { HTTPS: true }, [DEMO.httpsPort]: { HTTPS: true } }); });
  const before = stand.config(), run = demo(["--phone"]);
  await run.says(/\d{4} \d{4}/);
  assert.deepEqual(stand.changes(), [on(port, DEMO.httpsPort + 1)], "a port that's taken is left alone");
  assert.match(linksIn(run.said())[0], new RegExp(`:${DEMO.httpsPort + 1}/`));
  await run.stop("SIGKILL");
  const away = demo(["--phone", "off"]);
  await away.end();
  assert.equal(away.child.exitCode, 0, away.said());
  assert.match(away.said(), /has nothing of the demo/);
  assert.deepEqual([stand.changes().at(-1), stand.config()], [off(DEMO.httpsPort + 1), before]);
  const again = demo(["--phone", "off"]);
  await again.end();
  assert.match(again.said(), /has nothing of the demo/);
  assert.equal(stand.changes().length, 2);
});

test("with its port on this Mac taken, it says so, changes nothing, and leaves the other demo's entry alone", async (t) => {
  const { demo, stand, port } = await setup(t), first = demo(["--phone"]);
  await first.says(/\d{4} \d{4}/);
  const second = demo(["--phone"]);
  await second.says(`uses port ${port}`);
  await second.says(STOPS);
  assert.equal(await second.stop(), 0);
  assert.equal(stand.changes().length, 1);
  await first.stop();
  assert.deepEqual(stand.config(), OTHERS);
});

for (const [what, first, says] of [
  ["Tailscale is off", { backend: "Stopped" }, "Tailscale is off on this Mac"],
  ["it has no HTTPS", { certs: false }, "HTTPS certificates"],
  ["it refuses", { refuse: true }, "Tailscale didn't do it"],
] as const) test(`when ${what}, the demo starts all the same and says so, and Enter tries again`, async (t) => {
  const { demo, stand } = await setup(t, first), run = demo(["--phone"]);
  await run.says(says);
  await run.says(/http:\/\/phone\.localhost:\d+\/#[\w-]+\n/); // the window on this Mac works as without the option
  assert.deepEqual([linksIn(run.said()), stand.config()], [[], OTHERS]);
  const [, port, code] = /phone\.localhost:(\d+)\/#([\w-]+)/.exec(run.said())!;
  assert.equal((await fetch(`http://127.0.0.1:${/127\.0\.0\.1:(\d+)/.exec(run.said())![1]}/`)).status, 200);
  assert.equal(await new Promise((resolve, reject) => { request({ host: "127.0.0.1", port, path: "/api/signin", method: "POST", headers: { host: `phone.localhost:${port}`, "content-type": "application/json" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject).end(JSON.stringify({ code, token: "a".repeat(64) })); }), 200);
  stand.change((state) => { state.backend = "Running"; state.certs = true; delete state.refuse; });
  run.child.stdin.write("\n");
  await until("there's a code", () => linksIn(run.said()).length === 1);
  assert.equal(await run.stop(), 0);
  assert.deepEqual(stand.config(), OTHERS);
});

test("without Tailscale it starts too", async (t) => {
  const { demo } = await setup(t), run = demo(["--phone"], { COORDINATOR_TAILSCALE: "/nowhere/tailscale" });
  await run.says("Install it on both");
  await run.says(STOPS);
  assert.equal(await run.stop(), 0);
});

test("an entry that couldn't be taken away at once is tried again, as Ctrl+C pressed a few times also ends the command that does it", async (t) => {
  const { demo, stand } = await setup(t), run = demo(["--phone"]);
  await run.says(/\d{4} \d{4}/);
  stand.change((state) => { state.refuse = true; });
  run.child.kill("SIGINT");
  await until("it has tried three times", () => stand.changes().length >= 4 || run.child.exitCode !== null);
  stand.change((state) => { delete state.refuse; });
  await run.end();
  assert.deepEqual(stand.config(), OTHERS);
  assert.match(run.said(), /The demo's address is gone from Tailscale\./);
});

test("if it can't be taken away at all, the demo ends and says what to do", async (t) => {
  const { demo, stand } = await setup(t), run = demo(["--phone"]);
  await run.says(/\d{4} \d{4}/);
  stand.change((state) => { state.refuse = true; });
  assert.equal(await run.stop(), 0);
  assert.match(run.said(), /still in Tailscale[^]*To take it away: npm run demo -- --phone off/);
  const away = demo(["--phone", "off"]);
  await away.end();
  assert.equal(away.child.exitCode, 1);
  assert.match(away.said(), /couldn't be taken away/);
});

for (const [what, env] of [["Claude's", { CLAUDECODE: "1" }], ["a team's", { TEAM_KEY: "made-up" }], ["T3's", { T3CODE_THREAD_ID: "thread-1" }]] as const) test(`in ${what} session it refuses before it does anything`, async (t) => {
  const { demo, stand, base } = await setup(t);
  for (const args of [["--phone"], ["--phone", "off"]]) {
    const run = demo(args, env);
    await run.end();
    assert.equal(run.child.exitCode, 1);
    assert.match(run.said(), /^[^\n]*agent[^\n]*\n$/);
  }
  assert.deepEqual([stand.calls(), readdirSync(base)], [[], []]);
});

test("a word it doesn't know does nothing", async (t) => {
  const { demo, stand } = await setup(t), run = demo(["--phone", "of"]);
  await run.end();
  assert.equal(run.child.exitCode, 1);
  assert.match(run.said(), /npm run demo -- --phone off/);
  assert.deepEqual(stand.calls(), []);
});

test("without the option it never asks Tailscale, also in an agent's session", async (t) => {
  const { demo, stand, base } = await setup(t), run = demo([], { CLAUDECODE: "1" });
  await run.says(STOPS);
  assert.match(run.said(), /so a real phone can't use it/);
  assert.match(run.said(), /http:\/\/phone\.localhost:\d+\/#/);
  assert.equal(await run.stop(), 0);
  assert.deepEqual([stand.calls(), readdirSync(base)], [[], []]);
});
});
