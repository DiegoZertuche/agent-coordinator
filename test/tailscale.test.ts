import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { createServer, Socket, type Server } from "node:net";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { findCommand } from "../src/command.ts";
import { Tailscale } from "../src/tailscale.ts";
import { OTHERS, standTailscale } from "./stand-tailscale.ts";
import { temp } from "./temp.ts";
import { LIMIT } from "./until.ts";

const ON = "serve --bg --yes --https=8444 http://127.0.0.1:4748", OFF = "serve --yes --https=8444 --set-path=/ off";
const MINE = { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } };

/** The app's own port is made up here: whether it could be opened is what `door` says. */
function setup(t: TestContext, first: Parameters<typeof standTailscale>[1] = {}, { command, real = false }: { command?: string; real?: boolean } = {}) {
  const dir = temp(t), stand = standTailscale(dir, first), store = new Store(join(dir, "data"));
  const state = { needed: true, free: true, open: false, busy: new Set<number>() };
  const make = () => new Tailscale({
    command: command ?? stand.command, run: real || command || first.hang ? undefined : stand.run, store, port: 4748, from: 8444, needed: () => state.needed, patience: first.hang ? 300 : LIMIT,
    door: { open: async () => (state.open = state.free), close: async () => { state.open = false; } }, listens: async (port) => state.busy.has(port),
  });
  t.after(() => store.close());
  return { dir, stand, store, state, make, tailscale: make() };
}

test("the whole life of a phone runs exactly these commands, and leaves the user's other entries as they were", async (t) => {
  const { stand, state, tailscale, store } = setup(t, {}, { real: true });
  assert.deepEqual(await tailscale.look(), { state: "off" });
  assert.deepEqual(stand.calls(), [], "without a phone, Tailscale isn't even asked");
  assert.equal(tailscale.address(), null);
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.deepEqual(tailscale.address(), { host: "my-mac.example.ts.net:8444", origin: "https://my-mac.example.ts.net:8444" });
  assert.equal(state.open, true);
  assert.deepEqual(stand.config().Web, { ...OTHERS.Web, "my-mac.example.ts.net:8444": MINE });
  await tailscale.publish();
  await tailscale.look();
  assert.deepEqual(stand.changes(), [ON], "once is enough");
  state.needed = false;
  assert.deepEqual(await tailscale.look(), { state: "off" });
  assert.deepEqual(stand.changes(), [ON, OFF]);
  assert.deepEqual(stand.config(), OTHERS);
  assert.deepEqual([state.open, tailscale.address(), store.setting("httpsPort")], [false, null, null]);
  for (const call of stand.calls()) assert.doesNotMatch(call, /(^| )(funnel|up|set|cert|reset|set-config|clear)( |$)/);
});

test("the address stays the same after a restart", async (t) => {
  const { stand, make, tailscale } = setup(t);
  await tailscale.publish();
  const again = make();
  assert.deepEqual(await again.look(), { state: "on" });
  assert.equal(again.address()!.host, "my-mac.example.ts.net:8444");
  assert.deepEqual(stand.changes(), [ON]);
});

test("a port that another entry or program has is skipped", async (t) => {
  const { stand, state, tailscale } = setup(t);
  stand.change(({ config }) => { config.TCP[8444] = { TCPForward: "127.0.0.1:22" }; config.Foreground = { session: { TCP: { 8445: { HTTPS: true } } } }; });
  state.busy.add(8446);
  await tailscale.publish();
  assert.equal(tailscale.address()!.host, "my-mac.example.ts.net:8447");
  assert.deepEqual(stand.config().TCP[8444], { TCPForward: "127.0.0.1:22" });
});

for (const [what, entry] of Object.entries({
  "leads elsewhere": { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } },
  "has a second path": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" }, "/other": { Proxy: "http://127.0.0.1:9999" } } },
  "shows a folder": { Handlers: { "/": { Path: "/tmp" } } },
})) test(`an entry on the app's port that ${what} isn't the app's: phones are kept out, and it's never removed`, async (t) => {
  const { stand, state, tailscale } = setup(t);
  await tailscale.publish();
  stand.change(({ config }) => { config.Web["my-mac.example.ts.net:8444"] = entry; });
  assert.deepEqual(await tailscale.look(), { state: "trouble", why: "taken" });
  assert.equal(tailscale.address(), null);
  state.needed = false;
  await tailscale.look();
  assert.deepEqual(stand.config().Web["my-mac.example.ts.net:8444"], entry);
  assert.deepEqual(stand.changes(), [ON]);
});

test("after its port was taken, adding a phone takes the next one", async (t) => {
  const { stand, tailscale } = setup(t);
  await tailscale.publish();
  stand.change(({ config }) => { config.Web["my-mac.example.ts.net:8444"] = { Handlers: { "/": { Text: "mine" } } }; });
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.equal(tailscale.address()!.host, "my-mac.example.ts.net:8445");
});

test("a public entry closes the phone's door, also in a session of its own, and isn't used", async (t) => {
  const { stand, tailscale } = setup(t);
  await tailscale.publish();
  for (const config of [{ AllowFunnel: { "my-mac.example.ts.net:8444": true } }, { Foreground: { s: { AllowFunnel: { "my-mac.example.ts.net:8444": true } } } }]) {
    stand.change((state) => { delete state.config.AllowFunnel; delete state.config.Foreground; Object.assign(state.config, config); });
    assert.deepEqual(await tailscale.look(), { state: "trouble", why: "public" });
    assert.equal(tailscale.address(), null);
    assert.deepEqual(await tailscale.publish(), { state: "trouble", why: "public" });
  }
  stand.change((state) => { delete state.config.Foreground; state.config.AllowFunnel = { "my-mac.example.ts.net:443": true }; });
  assert.deepEqual(await tailscale.look(), { state: "on" }, "another program's entry may be public");
});

test("an entry that's gone isn't put back until a phone is added again", async (t) => {
  const { stand, tailscale } = setup(t);
  await tailscale.publish();
  stand.change((state) => { state.config = structuredClone(OTHERS); });
  assert.deepEqual(await tailscale.look(), { state: "trouble", why: "gone" });
  assert.equal(tailscale.address(), null);
  assert.deepEqual(stand.changes(), [ON]);
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.equal(tailscale.address()!.host, "my-mac.example.ts.net:8444");
});

test("no entries at all is fine too", async (t) => {
  const { tailscale } = setup(t, { config: null });
  assert.deepEqual(await tailscale.publish(), { state: "on" });
});

test("another name for the Mac ends the old address, and adding a phone brings the new one", async (t) => {
  const { stand, tailscale } = setup(t);
  await tailscale.publish();
  stand.change((state) => { state.name = "new-name.example.ts.net"; });
  assert.deepEqual(await tailscale.look(), { state: "trouble", why: "gone" });
  assert.equal(tailscale.address(), null);
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.equal(tailscale.address()!.host, "new-name.example.ts.net:8444");
});

test("the app's own port taken at the start: its entry goes, so the tailnet never reaches that program", async (t) => {
  const { stand, state, tailscale, make } = setup(t);
  await tailscale.publish();
  state.free = false;
  const again = make();
  assert.deepEqual(await again.look(), { state: "trouble", why: "port" });
  assert.deepEqual(stand.changes(), [ON, OFF]);
  assert.deepEqual(await again.publish(), { state: "trouble", why: "port" });
  state.free = true;
  assert.deepEqual(await again.publish(), { state: "on" });
  assert.equal(again.address()!.host, "my-mac.example.ts.net:8444");
});

for (const [what, first, why] of [
  ["Tailscale is off", { backend: "Stopped" }, "stopped"], ["it isn't signed in", { backend: "NeedsLogin" }, "stopped"], ["secure addresses are off", { certs: false }, "no-https"],
  ["it doesn't answer", { hang: true }, "failed"], ["it answers something else", { says: "no idea" }, "failed"], ["it answers null", { says: "null" }, "failed"], ["it refuses the change", { refuse: true }, "failed"],
] as const) test(`${what}: no address, no change and no crash`, async (t) => {
  const { stand, tailscale, state } = setup(t, first);
  assert.deepEqual(await tailscale.publish(), { state: "trouble", why });
  assert.deepEqual([tailscale.address(), stand.config(), state.open], [null, OTHERS, false]);
});

test("without the command it says so", async (t) => {
  const { tailscale } = setup(t, {}, { command: "/nowhere/tailscale" });
  assert.deepEqual(await tailscale.publish(), { state: "trouble", why: "missing" });
  const none = new Tailscale({ command: null, store: setup(t).store, port: 4748, needed: () => true, door: { open: async () => true, close: async () => {} } });
  assert.deepEqual(await none.publish(), { state: "trouble", why: "missing" });
});

test("one missed answer doesn't throw a phone out, two do", async (t) => {
  const { stand, tailscale } = setup(t);
  await tailscale.publish();
  stand.change((state) => { state.says = "busy"; });
  await tailscale.look();
  assert.notEqual(tailscale.address(), null);
  assert.deepEqual(await tailscale.look(), { state: "trouble", why: "failed" });
  assert.equal(tailscale.address(), null);
  stand.change((state) => { delete state.says; });
  assert.deepEqual(await tailscale.look(), { state: "on" });
});

test("another entry that changed at the same moment is mentioned, and nothing more is done", async (t) => {
  const { stand, tailscale } = setup(t, { meanwhile: { "my-mac.example.ts.net:443": { Handlers: { "/": { Text: "x" } } } } });
  assert.deepEqual(await tailscale.publish(), { state: "trouble", why: "others-changed" });
  assert.deepEqual(stand.changes(), [ON]);
  assert.deepEqual(await tailscale.publish(), { state: "on" });
});

test("two taps at once make one entry", async (t) => {
  const { stand, tailscale } = setup(t);
  assert.deepEqual(await Promise.all([tailscale.publish(), tailscale.publish(), tailscale.look()]), [{ state: "on" }, { state: "on" }, { state: "on" }]);
  assert.deepEqual(stand.changes(), [ON]);
});

test("a removal that failed is tried again", async (t) => {
  const { stand, state, tailscale } = setup(t);
  await tailscale.publish();
  state.needed = false;
  stand.change((stand) => { stand.refuse = true; });
  assert.deepEqual(await tailscale.look(), { state: "trouble", why: "failed" });
  assert.equal(tailscale.address(), null, "phones are out at once");
  stand.change((stand) => { delete stand.refuse; });
  assert.deepEqual(await tailscale.look(), { state: "off" });
  assert.deepEqual(stand.config(), OTHERS);
});

test("an entry that was made although the command failed is known, and taken away in the end", async (t) => {
  const { stand, state, tailscale, store } = setup(t, { late: true });
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.equal(store.setting("httpsPort"), "8444");
  stand.change((state) => { delete state.late; });
  state.needed = false;
  await tailscale.look();
  assert.deepEqual(stand.config(), OTHERS);
});

test("if Tailscale can't say whether it was made, that's found out later", async (t) => {
  const { stand, state, tailscale, store } = setup(t, { late: true }), run = stand.run;
  let quiet = false;
  stand.run = async (args) => { if (quiet) throw new Error("no answer"); try { return await run(args); } catch (error) { quiet = true; throw error; } };
  const app = new Tailscale({ command: stand.command, run: (args) => stand.run(args), store, port: 4748, from: 8444, needed: () => state.needed, door: { open: async () => true, close: async () => {} }, listens: async () => false });
  assert.deepEqual(await app.publish(), { state: "trouble", why: "failed" });
  quiet = false;
  stand.change((state) => { delete state.late; });
  state.needed = false;
  assert.deepEqual(await app.look(), { state: "off" });
  assert.deepEqual([stand.config(), store.setting("httpsPort"), tailscale.address()], [OTHERS, null, null]);
});

test("an entry of the app that it doesn't remember is used again, not left behind", async (t) => {
  const { stand, tailscale, store } = setup(t);
  await tailscale.publish();
  store.set("httpsPort", null);
  await tailscale.look();
  assert.deepEqual(await tailscale.publish(), { state: "on" });
  assert.deepEqual([stand.changes(), tailscale.address()!.host], [[ON], "my-mac.example.ts.net:8444"]);
});

test("signed out from another terminal: the door closes with the next look", async (t) => {
  const { state, make, tailscale } = setup(t);
  await tailscale.publish();
  const { needed } = state;
  state.needed = false;
  await make().withdraw();
  Object.assign(state, { needed, open: true });
  assert.deepEqual(await tailscale.look(), { state: "off" });
  assert.deepEqual([tailscale.address(), state.open], [null, false]);
});

test("it says when something changed", async (t) => {
  const { stand, tailscale } = setup(t), seen: string[] = [];
  tailscale.on("change", () => { const reach = tailscale.reach(); seen.push(reach.state === "trouble" ? reach.why : reach.state); });
  await tailscale.publish();
  await tailscale.look();
  stand.change((state) => { state.backend = "Stopped"; });
  await tailscale.look();
  assert.deepEqual(seen, ["on", "stopped"]);
});

test("the command is found in PATH first, then in the usual places", () => {
  const dir = temp(), file = join(dir, "tailscale");
  assert.equal(findCommand("tailscale", { PATH: dir }, ["/nowhere/tailscale"]), null);
  writeFileSync(file, "");
  assert.equal(findCommand("tailscale", { PATH: dir }, []), null, "one that can't be run doesn't count");
  chmodSync(file, 0o755);
  assert.equal(findCommand("tailscale", { PATH: `/nowhere:${dir}` }, []), file);
  assert.equal(findCommand("tailscale", { PATH: "" }, ["/nowhere/tailscale", file]), file);
});

test("a program that listens on the port is noticed", async (t) => {
  t.mock.method(Socket.prototype, "setTimeout", function (this: Socket) { return this; }); // one that says nothing for a second counts as there, and a busy computer can be that slow
  const server: Server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { listens } = await import("../src/tailscale.ts"), { port } = server.address() as { port: number };
  assert.equal(await listens(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await listens(port), false);
});
