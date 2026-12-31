import type { ChildProcess } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LIMIT, pause } from "./until.ts";

/** What a program says, for a test that waits for it. One that has ended does nothing more, so what it never said fails at once. Every failure has how the program ended and all it said, because one that shows once in many runs has to explain itself. */
export function heard(p: ChildProcess, limit = LIMIT) {
  let said = "", over = false;
  for (const out of [p.stdout, p.stderr]) out?.setEncoding("utf8").on("data", (s: string) => { said += s; });
  p.once("close", () => { over = true; }).once("error", (e) => { said += e.message; over = true; }); // at "close" all it said has come
  const how = () => { const code = p.exitCode ?? p.signalCode; return code === null ? "It still runs" : `It ended with ${code}`; };
  /** Waits until this is so, and no longer than the program is there. */
  const until = async (what: string, so: () => boolean) => {
    for (const end = performance.now() + limit; ; await pause(10)) {
      const ended = over; if (so()) return;
      if (ended || performance.now() > end) throw new Error(`${how()}${ended ? "" : `, and ${limit / 1000} s have passed`}, without this: ${what}\n${said ? `All it said:\n${said}` : "It said nothing."}`);
    }
  };
  return {
    said: () => said, until,
    says: (what: string | RegExp) => until(`it says ${what}`, () => (typeof what === "string" ? said.includes(what) : what.test(said))),
    /** Waits until it has ended, and gives its exit code. */
    ended: async () => { await until("it has ended, with all it started", () => over); return p.exitCode; },
  };
}

/** Says what the programs of teams in this folder wrote at last, if this test failed. Each is a program of its own, so nothing else tells why it did not do what the test waited for. */
export function whatFailed(t: { passed: boolean }, folder: string, say: (text: string) => void = console.error) {
  if (t.passed) return;
  const logs = readdirSync(folder, { recursive: true }).map(String).filter((f) => f.endsWith("daemon.log"));
  for (const f of logs) say(`What the team's program said:\n${readFileSync(join(folder, f), "utf8").slice(-3000)}`);
  if (!logs.length) say("The team's program never wrote anything.");
}
