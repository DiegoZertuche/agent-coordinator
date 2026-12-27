import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NAME } from "../src/copy.ts";
import { connectT3, disconnectT3, t3Access } from "../src/connectors/engine/t3-access.ts";

const DAY = 86_400_000;
/** A stand-in for T3: its server, and the `t3` command that makes and ends codes and accesses. Addresses, fields and answers are those of T3 Code 0.1.18, as test/live/connect.ts checks. */
async function t3(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "team-access-"))), home = join(dir, "teams"), data = join(dir, "t3"), bin = join(dir, "bin"), book = join(dir, "book.json"), said = join(dir, "said");
  for (const d of [bin, join(data, "userdata")]) mkdirSync(d, { recursive: true });
  type Book = { codes: { id: string; label: string; credential: string; ttl: string }[]; sessions: { sessionId: string; client: { label: string }; issuedAt: string; token: string }[] };
  const get = (): Book => JSON.parse(readFileSync(book, "utf8")), put = (b: Book) => writeFileSync(book, JSON.stringify(b)); put({ codes: [], sessions: [] });
  writeFileSync(join(bin, "t3"), `#!${process.execPath}
const fs = require("fs"), a = process.argv.slice(2), f = ${JSON.stringify(book)}, b = JSON.parse(fs.readFileSync(f)), at = (n) => a[a.indexOf(n) + 1], show = (x) => console.log(JSON.stringify(x));
fs.appendFileSync(${JSON.stringify(said)}, process.env.T3CODE_HOME + " " + a.join(" ") + "\\n");
const what = a.slice(1, 3).join(" ");
if (what === "pairing create") { const c = { id: "c" + Math.random(), label: at("--label"), credential: "SECRET-CODE-" + Math.random(), ttl: at("--ttl") }; b.codes.push(c); show(c); }
if (what === "pairing list") show(b.codes.map(({ credential, ...c }) => c));
if (what === "pairing revoke") b.codes = b.codes.filter((c) => c.id !== a[3]);
if (what === "session list") show(b.sessions.map(({ token, ...s }) => s));
if (what === "session revoke") b.sessions = b.sessions.filter((s) => s.sessionId !== a[3]);
fs.writeFileSync(f, JSON.stringify(b));
`); chmodSync(join(bin, "t3"), 0o755);
  const x = { fail: "", asked: [] as any[], stuck: false, days: 30 }, grants = new Set<string>();
  const server = createServer((req, res) => {
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      const say = (code: number, o: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); }, path = req.url!, b = get();
      if (x.fail && path.endsWith(x.fail)) return say(500, { error: "broken" });
      if (path === "/.well-known/oauth-authorization-server") return say(200, { authorization_endpoint: `${origin}/oauth/mcp/authorize`, token_endpoint: `${origin}/oauth/mcp/token`, registration_endpoint: `${origin}/oauth/mcp/register`, revocation_endpoint: `${origin}/oauth/mcp/revoke` });
      if (path === "/oauth/mcp/register") return say(200, { client_id: "c1" });
      if (path === "/oauth/mcp/decision") {
        const { authorization, decision } = JSON.parse(body); x.asked.push({ authorization, ...decision, code: "…" });
        if (!b.codes.some((c) => c.credential === decision.code)) return say(400, { _tag: "AuthMcpApprovalError", message: "That pairing code is unknown, expired, or already used." });
        put({ ...b, codes: b.codes.filter((c) => c.credential !== decision.code) }); grants.add("g1"); return say(200, { redirectTo: `${authorization.redirect_uri}?code=g1&state=${authorization.state}` });
      }
      if (path === "/oauth/mcp/token") {
        if (!grants.delete(new URLSearchParams(body).get("code")!)) return say(400, { error: "invalid_grant" });
        const token = `SECRET-TOKEN-${Math.random()}`; put({ ...b, sessions: [...b.sessions, { sessionId: token.slice(-8), client: { label: NAME }, issuedAt: new Date().toISOString(), token }] });
        return x.fail === "after" ? say(500, { error: "broken" }) : say(200, { access_token: token, expires_in: x.days * DAY / 1000 });
      }
      if (path === "/oauth/mcp/revoke") { if (!x.stuck) put({ ...b, sessions: b.sessions.filter((s) => s.token !== new URLSearchParams(body).get("token")) }); return say(200, {}); }
      if (path === "/mcp") return say(b.sessions.some((s) => `Bearer ${s.token}` === req.headers.authorization) ? 200 : 401, {});
      say(404, {});
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  writeFileSync(join(data, "userdata/server-runtime.json"), JSON.stringify({ origin }));
  const was = { ...process.env }; Object.assign(process.env, { AGENT_TEAM_HOME: home, AGENT_TEAM_T3_HOME: data, T3CODE_HOME: "/another/t3", PATH: `${bin}:${process.env.PATH}` });
  t.after(() => { server.closeAllConnections(); server.close(); for (const k of ["AGENT_TEAM_HOME", "AGENT_TEAM_T3_HOME", "T3CODE_HOME", "PATH"]) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; rmSync(dir, { recursive: true, force: true }); });
  return { x, get, put, home, data, file: join(home, "t3-access.json"), half: join(home, "t3-connecting.json"), said: () => (existsSync(said) ? readFileSync(said, "utf8") : ""), stop: () => { server.closeAllConnections(); server.close(); } };
}
const hides = (text: string) => assert.doesNotMatch(text, /SECRET/);

test("a yes gives all teams access for 30 days, with a code that nobody sees and that is used at once", async (t) => {
  const s = await t3(t); assert.deepEqual(t3Access(), { is: "none", until: null, half: false });
  const now = await connectT3(); hides(JSON.stringify(now)); assert.equal(now.is, "on"); assert.ok(Math.abs(now.until! - Date.now() - 30 * DAY) < 60_000);
  assert.equal(statSync(s.file).mode & 0o077, 0); assert.deepEqual([s.get().codes, s.get().sessions.length, existsSync(s.half)], [[], 1, false]);
  // No wider than what `team connect` asks for, and only with the T3 that was named.
  const [{ authorization, access }] = s.x.asked; assert.deepEqual([authorization.scope, access], ["orchestration:read orchestration:operate", "auto"]);
  hides(s.said()); for (const line of s.said().trim().split("\n")) assert.ok(line.startsWith(`${s.data} auth `), line); assert.match(s.said(), /pairing create --json --ttl 20s .*--scope orchestration:read --scope orchestration:operate$/m);
});
test("connecting again early replaces the access, and leaves only one", async (t) => {
  const s = await t3(t); await connectT3(); const [{ token }] = s.get().sessions; await connectT3();
  assert.equal(s.get().sessions.length, 1); assert.notEqual(s.get().sessions[0].token, token); assert.equal(JSON.parse(readFileSync(s.file, "utf8")).token, s.get().sessions[0].token);
});
test("an access that ran out is named as one, and nothing renews it by itself", async (t) => {
  const s = await t3(t); await connectT3(); const a = JSON.parse(readFileSync(s.file, "utf8")), n = s.said(); writeFileSync(s.file, JSON.stringify({ ...a, until: 5 }));
  assert.deepEqual(t3Access(), { is: "ended", until: 5, half: false }); assert.equal(s.said(), n);
});
test("it is taken back in T3 first, and gone here only when T3 says so", async (t) => {
  const s = await t3(t); await connectT3(); s.x.stuck = true; await assert.rejects(disconnectT3(), (e: Error) => { hides(e.message); return /still takes the access/.test(e.message); }); assert.equal(t3Access().is, "on");
  s.x.stuck = false; assert.deepEqual(await disconnectT3(), { is: "none", until: null, half: false }); assert.deepEqual(s.get().sessions, []); assert.equal(existsSync(s.file), false);
  await connectT3(); s.stop(); await assert.rejects(disconnectT3(), /does not answer/); assert.equal(t3Access().is, "on", "it still works, so it still says so");
});
test("a try that breaks off leaves no code and no access behind", async (t) => {
  const s = await t3(t);
  for (const fail of ["/register", "/decision", "/token", "after"]) {
    s.x.fail = fail; await assert.rejects(connectT3(), (e: Error) => { hides(e.message); return true; }, fail);
    assert.deepEqual([s.get().codes, s.get().sessions, existsSync(s.half), existsSync(s.file)], [[], [], false, false], fail);
  }
});
test("a try whose program was ended halfway shows, and the next one clears up after it", async (t) => {
  const s = await t3(t), mine = { sessionId: "old", client: { label: NAME }, issuedAt: new Date(Date.now() - DAY).toISOString(), token: "of another computer user" }, app = { ...mine, sessionId: "app", client: { label: "Something else" }, issuedAt: new Date().toISOString() };
  mkdirSync(s.home, { recursive: true }); writeFileSync(s.half, JSON.stringify({ pid: 2 ** 30, at: Date.now() - 1000 })); s.put({ codes: [{ id: "c", label: `${NAME}: a yes`, credential: "x", ttl: "" }, { id: "d", label: "another", credential: "y", ttl: "" }], sessions: [mine, app, { ...mine, sessionId: "left", issuedAt: new Date().toISOString() }] });
  assert.equal(t3Access().half, true); assert.deepEqual(await disconnectT3(), { is: "none", until: null, half: false });
  assert.deepEqual([s.get().codes.map((c) => c.id), s.get().sessions.map((x) => x.sessionId)], [["d"], ["old", "app"]]);
});
test("while T3 is closed the access is still known, and nothing is said about it that T3 did not say", async (t) => {
  await t3(t); await connectT3(); const at = join(process.env.AGENT_TEAM_T3_HOME!, "userdata/server-runtime.json"), was = readFileSync(at, "utf8"), { until } = t3Access();
  rmSync(at); assert.deepEqual(t3Access(), { is: "on", until, half: false }); assert.equal(t3Access(until! + 1).is, "ended"); // T3 takes this file away when it closes
  await assert.rejects(disconnectT3()); await assert.rejects(connectT3()); assert.equal(t3Access().is, "on");
  writeFileSync(at, was); await disconnectT3(); rmSync(at); assert.equal(t3Access().is, "none");
});
test("without a T3 that someone named, or with one that is not there, nothing is asked of any", async (t) => {
  const s = await t3(t); delete process.env.AGENT_TEAM_T3_HOME; await assert.rejects(connectT3(), /has no T3/); assert.equal(t3Access().is, "no-t3"); assert.equal(s.said(), "");
  process.env.AGENT_TEAM_T3_HOME = s.data; s.stop(); await assert.rejects(connectT3(), /does not answer/); assert.equal(existsSync(s.half), false); assert.equal(s.said(), "");
});
