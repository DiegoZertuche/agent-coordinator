import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import openboard, { split } from "../src/connectors/messages/openboard.ts";
import { needs } from "./on-a-mac.ts";
import { signInAsPerson } from "./person.ts";
import { program } from "./program.ts";

const missing = needs((() => { try { execFileSync("openboard", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })(), "openboard");

test("the real Openboard: names, threads, mentions, bookmarks, a person, and a restart", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-"));
  const make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} });
  let b = make();
  try {
    await b.setup(["runner", "ada", "ben"]);
    const start = (await b.since(null)).bookmark;
    const p = await b.post("ada", "- hello @ben and @you");
    assert.equal((await b.post("ben", "got it", p.thread)).thread, p.thread);

    const one = await b.since(start);
    assert.deepEqual(one.posts.map((x) => [x.author, x.person, x.text, x.mentions]), [["ada", false, "- hello @ben and @you", ["ben", "you"]], ["ben", false, "got it", []]]);
    assert.deepEqual((await b.since(one.bookmark)).posts, []);
    assert.deepEqual((await b.read(p.thread)).map((x) => x.text), ["- hello @ben and @you", "got it"]);
    assert.deepEqual((await b.read()).map((x) => x.id), [p.id]);

    const say = await signInAsPerson(await b.signIn!());
    await say("@ada approve", "team/demo", p.thread);
    const two = await b.since(one.bookmark);
    assert.deepEqual(two.posts.map((x) => [x.author, x.person, x.thread, x.mentions]), [["you", true, p.thread, ["ada"]]]);

    await b.close!(); b = make(); await b.setup(["runner", "ada", "ben", "cy"]); // same board, one more agent
    await b.post("cy", "late but here"); assert.deepEqual((await b.since(two.bookmark)).posts.map((x) => x.author), ["cy"]);
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});

test("it posts as the person for a program of theirs: once for each key, also after a restart, and in parts when it's long", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} });
  let b = make();
  try {
    await b.setup(["runner", "ada"]); const start = (await b.since(null)).bookmark, link = await b.signIn!(), p = await b.post("ada", "two date formats, @you");
    await b.since(start); const [one] = await b.say!("Which two, @ada? And what does @you mean", "key-1", p.thread), [two] = await b.say!("A thread of its own", "key-2");
    assert.deepEqual([one.author, one.person, one.thread, one.text, one.mentions], ["you", true, p.thread, "Which two, @ada? And what does @you mean", ["ada", "you"]]); assert.equal(two.thread, two.id);
    assert.deepEqual((await b.say!("Which two, @ada? And what does @you mean", "key-1", p.thread)).map((x) => x.id), [one.id]);
    const all = await b.since(start); assert.deepEqual(all.posts.map((x) => [x.id, x.author, x.person, x.thread]), [[p.id, "ada", false, p.thread], [one.id, "you", true, p.thread], [two.id, "you", true, two.id]]);
    await (await signInAsPerson(link))("from the board's own page", "team/demo", p.thread); // a link they got before that still works
    assert.deepEqual((await b.since(all.bookmark)).posts.map((x) => [x.author, x.text]), [["you", "from the board's own page"]]);

    const from = (await b.since(all.bookmark)).bookmark; await b.close!(); b = make(); await b.setup(["runner", "ada"]);
    assert.deepEqual((await b.say!("A thread of its own", "key-2")).map((x) => x.id), [two.id]); assert.deepEqual((await b.since(from)).posts, []);
    const list = Array.from({ length: 700 }, (_, i) => `- line ${i} of something long`).join("\n"), parts = await b.say!(list, "key-3");
    assert.ok(parts.length > 1 && parts.every((x) => x.thread === parts[0].id && x.person)); assert.deepEqual(parts.map((x) => x.text).join("\n").match(/- line .*/g), list.split("\n"));
    assert.deepEqual((await b.say!(list, "key-3")).map((x) => x.id), parts.map((x) => x.id)); assert.deepEqual((await b.since(from)).posts.map((x) => x.id), parts.map((x) => x.id));
    await assert.rejects(b.say!("hello", "key-4", "nowhere"), (e: Error) => !/obw1_|cookie|csrf/i.test(e.message));
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});
test("it says of each post whether it came from here or was written on the board's own page, also after a restart and a lost login", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} }), me = `you@${"demo"}.local`;
  const here = (posts: { here?: boolean; text: string }[]) => posts.map((x) => [x.here ?? false, x.text.slice(0, 40)]), signedOut = (n: number) => { const all = JSON.parse(execFileSync("openboard", ["admin", "credentials", "--json", "--data-dir", join(dir, "board")], { encoding: "utf8" })).credentials.filter((c: any) => c.type === "session"); assert.equal(all.length, n); return all.filter((c: any) => c.status !== "active").length; };
  let b = make();
  try {
    await b.setup(["runner", "ada"]); const start = (await b.since(null)).bookmark, p = await b.post("ada", "two date formats, @you"), say = await signInAsPerson(await b.signIn!());
    await say("approve", "team/demo", p.thread); await b.say!("approve", "key-1", p.thread); await say("approve", "team/demo", p.thread);
    const one = await b.since(start); assert.deepEqual(here(one.posts), [[false, "two date formats, @you"], [false, "approve"], [true, "approve"], [false, "approve"]]);
    assert.equal(signedOut(2), 0); await b.close!(); b = make(); await b.setup(["runner", "ada"]); assert.equal(signedOut(2), 1, "it signs out of the board when it ends");
    assert.deepEqual(here((await b.since(start)).posts), here(one.posts), "it still knows");
    execFileSync("openboard", ["admin", "revoke", me, "--data-dir", join(dir, "board")], { stdio: "ignore" });
    const long = `ask @${me} and @you\n${"- a line of something long\n".repeat(700)}approve`; await b.say!(long, "key-2", p.thread); await b.say!("again", "key-3");
    const two = await b.since(one.bookmark); assert.ok(two.posts.length > 2 && two.posts.every((x) => x.here)); assert.deepEqual(two.posts.slice(0, -1).map((x) => x.text), b.asRead!(long), "and what was written reads as it said it would");
    await b.close!(); b = make(); await b.setup(["runner", "ada"]); // with nothing read since the first of its sign-ins, as after a crash
    assert.deepEqual(here((await b.since(start)).posts), here([...one.posts, ...two.posts]), "it knows all of its sign-ins, and not only the last one");
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});
test("it finds its sign-ins again on the board when its note of them is damaged or gone, and reads nothing when it can't", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), note = join(dir, "logins-here.json"), broken = join(dir, "broken"), bin = join(dir, "openboard");
  program(bin, `#!/bin/sh\n[ "$1 $2" = "admin credentials" ] && [ -e "${broken}" ] && { echo "no such list" >&2; exit 1; }\nexec openboard "$@"\n`);
  const make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: { bin } }), here = (posts: { here?: boolean; text: string }[]) => posts.map((x) => [x.here, x.text]);
  let b = make(); const again = async () => { await b.close!(); b = make(); await b.setup(["runner"]); };
  try {
    await b.setup(["runner"]); const start = (await b.since(null)).bookmark, say = await signInAsPerson(await b.signIn!());
    await b.say!("approve", "key-1"); await again(); await say("approve, on its page", "team/demo"); await b.say!("approve again", "key-2");
    const all = [[true, "approve"], [false, "approve, on its page"], [true, "approve again"]], ids = JSON.parse(readFileSync(note, "utf8")); assert.equal(ids.length, 2);
    for (const text of ["", '["crd_', "null", "{}", "[1]", undefined]) {
      await b.close!(); if (text === undefined) rmSync(note); else writeFileSync(note, text); b = make(); await b.setup(["runner"]);
      assert.deepEqual(here((await b.since(start)).posts), all, `with ${text}`); assert.deepEqual(JSON.parse(readFileSync(note, "utf8")), ids, "and it's written down again");
    }
    writeFileSync(note, ""); await again(); writeFileSync(broken, "");
    for (const f of [() => b.since(start), () => b.read(), () => b.say!("hello", "key-3")]) await assert.rejects(f, (e: Error) => /can't tell which of your posts came from the app/.test(e.message) && /no such list/.test(e.message) && !/JSON|crd_/.test(e.message));
    assert.equal(readFileSync(note, "utf8"), "", "it doesn't pass for one without sign-ins");
    rmSync(broken); assert.deepEqual(here((await b.since(start)).posts), all, "it goes on by itself"); await b.say!("hello", "key-3"); assert.equal(JSON.parse(readFileSync(note, "utf8")).length, 3);
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});
test("its login for that is kept nowhere, and it makes a new one when the board doesn't know it any more", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), b = openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} });
  try {
    await b.setup(["runner"]); await b.say!("one", "key-1");
    const texts = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? texts(join(d, f.name)) : f.isFile() && !f.name.startsWith("tls-") ? [readFileSync(join(d, f.name), "latin1")] : []));
    assert.ok(texts(dir).every((s) => !/obw1_[\w-]{8}/.test(s)), "no link that signs in as the person");
    execFileSync("openboard", ["admin", "revoke", `you@${"demo"}.local`, "--data-dir", join(dir, "board")], { stdio: "ignore" });
    const [two] = await b.say!("two", "key-2"); assert.equal(two.text, "two");
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});

/** Another program at that port. It takes every call and never says a word. */
const hold = (port: number, host = "127.0.0.1") => new Promise<Server & { drop: () => Promise<void> }>((ok, bad) => {
  const calls = new Set<any>(), s: any = createServer((c) => { calls.add(c); c.on("error", () => {}); });
  s.drop = () => new Promise<void>((r) => { s.close(() => r()); for (const c of calls) c.destroy(); });
  s.once("error", bad); s.listen(port, host, () => ok(s));
});
const until = async <T>(f: () => T | undefined | false) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) { const v = f(); if (v) return v; } throw new Error("gave up waiting"); };

/** Another program has the port that a new board was to get. */
const portTaken = (host: string) => async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), asked = join(dir, "asked"), go = join(dir, "go"), bin = join(dir, "openboard");
  // The real board, except that its first start waits until the other program is there.
  program(bin, `#!/bin/sh\nif [ "$1" = serve ] && [ ! -e '${asked}' ]; then\n  echo "$*" > '${asked}.new'; mv '${asked}.new' '${asked}'\n  while [ ! -e '${go}' ]; do sleep 0.05; done\n  sleep 0.5\nfi\nexec openboard "$@"\n`);
  const b = openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: { bin } }); let other: Awaited<ReturnType<typeof hold>> | undefined;
  try {
    const ready = b.setup(["runner", "ada"]); ready.catch(() => {});
    const port = Number((await until(() => existsSync(asked) && readFileSync(asked, "utf8"))).match(/--port (\d+)/)![1]);
    other = await hold(port, host); writeFileSync(go, "");
    await ready;
    const start = (await b.since(null)).bookmark; await b.post("ada", "here"); assert.deepEqual((await b.since(start)).posts.map((x) => x.text), ["here"]);
    if (host === "127.0.0.1") assert.notEqual(Number(readFileSync(join(dir, "board-port"), "utf8")), port);
  } finally { await b.close!(); await other?.drop(); rmSync(dir, { recursive: true, force: true }); }
};
test("a new board never takes a program that got its port first for itself", { skip: missing }, portTaken("127.0.0.1"));
// There the board starts beside such a program. Elsewhere it ends at once, as in the test above.
test("On a Mac: a new board never takes a program that got its port at all addresses first for itself", { skip: missing }, portTaken("0.0.0.0"));

// `ps` says whose the process ID is that a team's program noted before it was killed.
test("On a Mac: a board that a killed team left behind is ended by the next start, and another program with its number is not", { skip: missing }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} }), note = join(dir, "board.pid"), first = make(), next = make();
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); t.after(() => other.kill("SIGKILL"));
  try {
    await first.setup(["runner", "ada"]); const left = Number(readFileSync(note, "utf8")); process.kill(left, 0);
    await next.setup(["runner", "ada"]); assert.throws(() => process.kill(left, 0), { code: "ESRCH" }); assert.notEqual(Number(readFileSync(note, "utf8")), left);
    await next.close!(); writeFileSync(note, String(other.pid)); await next.setup(["runner", "ada"]); assert.deepEqual([other.exitCode, other.signalCode], [null, null]); process.kill(other.pid!, 0);
  } finally { await first.close!(); await next.close!(); rmSync(dir, { recursive: true, force: true }); }
});

test("a board that already has its logins keeps its port, and says so when another program has it", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), make = () => openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} });
  let b = make(), other: Awaited<ReturnType<typeof hold>> | undefined;
  try {
    await b.setup(["runner", "ada"]); const start = (await b.since(null)).bookmark; await b.post("ada", "before"); await b.close!();
    const port = Number(readFileSync(join(dir, "board-port"), "utf8")); other = await hold(port); b = make();
    await assert.rejects(b.setup(["runner", "ada"]), (e: Error) => e.message.includes(`another program uses port ${port}`));
    await assert.rejects(b.setup(["runner", "ada"]), /another program uses port/, "also when it is asked again");
    await other.drop(); other = undefined; assert.equal(Number(readFileSync(join(dir, "board-port"), "utf8")), port);
    await b.setup(["runner", "ada"]).catch((e: Error) => { throw new Error(`${e.message}\nThe board itself said: ${readFileSync(join(dir, "board.log"), "utf8").slice(-600)}`); });
    assert.deepEqual((await b.since(start)).posts.map((x) => x.text), ["before"]);
  } finally { await b.close!(); await other?.drop(); rmSync(dir, { recursive: true, force: true }); }
});

test("a post that is too long for the board goes in as a message with the rest below it", { skip: missing }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-ob-")), b = openboard({ project: "demo", repo: "/repo", dir, shared: dir, options: {} });
  const list = Array.from({ length: 400 }, (_, i) => `- task ${i} was checked by someone who had not seen it`).join("\n");
  try {
    await b.setup(["runner", "ada"]);
    const start = (await b.since(null)).bookmark, p = await b.post("ada", `@you all done\n\n${list}`);
    const { posts } = await b.since(start), all = posts.map((x) => x.text).join("\n");
    assert.ok(posts.length > 1); assert.deepEqual([posts[0].id, posts[0].thread, posts[0].mentions], [p.id, p.thread, ["you"]]);
    assert.ok(posts.every((x) => x.author === "ada" && x.thread === p.thread)); assert.match(posts[0].text, /^@you all done\n/);
    assert.deepEqual(all.match(/- task .*/g), list.split("\n")); // every line, whole and in order

    // The board has a longer name for the person than we do, and it is that one that has to fit.
    const start2 = (await b.since(null)).bookmark, r = await b.post("ada", `@you ${"x".repeat(9990)}`, p.thread), two = (await b.since(start2)).posts;
    assert.equal(r.thread, p.thread); assert.ok(two.length > 1 && two.every((x) => x.thread === p.thread));
    const start3 = (await b.since(null)).bookmark; await b.post("ada", "x".repeat(10_000)); assert.equal((await b.since(start3)).posts.length, 1);
  } finally { await b.close!(); rmSync(dir, { recursive: true, force: true }); }
});

test("a long text is cut where a reader would pause, and nothing gets lost", () => {
  const more = "\n\n(more below)", cut = (s: string, max: number) => split(s, max, more);
  assert.deepEqual(cut("short", 40), ["short"]); assert.deepEqual(cut("x".repeat(40), 40), ["x".repeat(40)]);
  assert.deepEqual(cut("one two\nthree\n\nfour five\nsix\n\nseven eight nine ten", 44), [`one two\nthree\n\nfour five\nsix${more}`, "seven eight nine ten"]); // between paragraphs
  assert.deepEqual(cut("- first line\n- second line\n- third line is here", 40), [`- first line\n- second line${more}`, "- third line is here"]); // between lines
  assert.deepEqual(cut("the plan\n\n1. first\n2. second\n3. third\n4. fourth", 42), [`the plan\n\n1. first\n2. second${more}`, "3. third\n4. fourth"]); // a blank line near the start would leave the first message almost empty
  assert.deepEqual(cut("aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii", 34), [`aaaa bbbb cccc dddd${more}`, "eeee ffff gggg hhhh iiii"]); // between words
  for (const s of ["y".repeat(500), "😀".repeat(250), `x${"😀".repeat(250)}`, `intro\n\n${"z".repeat(300)}\n\nend`]) {
    const l = cut(s, 60); assert.ok(l.every((x) => x.length <= 60 && x.isWellFormed()), "each part fits, and no character is cut in two");
    assert.equal(l.map((x) => x.replace(more, "")).join("").replaceAll("\n", ""), s.replaceAll("\n", ""));
  }
});
