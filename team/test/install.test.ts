import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COPY } from "../src/copy.ts";

const ROOT = join(import.meta.dirname, ".."), TEAM = COPY ? `team-${COPY}` : "team", readme = readFileSync(join(ROOT, "README.md"), "utf8");
test("On a Mac: the install step in the README puts a working `team` command on the path", (t) => {
  assert.match(readme, /^npm install -g \.\/team$/m);
  const to = mkdtempSync(join(tmpdir(), "team-install-")), at = (cwd: string, cmd: string, ...a: string[]) => execFileSync(cmd, a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: `${join(to, "bin")}:${process.env.PATH}` } });
  t.after(() => rmSync(to, { recursive: true, force: true }));
  at(join(ROOT, ".."), "npm", "install", "-g", "./team", "--prefix", to, "--offline", "--no-audit", "--no-fund");
  assert.equal(at(tmpdir(), "sh", "-c", `command -v ${TEAM}`).trim(), join(to, "bin", TEAM)); assert.match(at(to, TEAM, "help"), /a coordinator and the agents it briefs/);
});
