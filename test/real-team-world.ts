// The app with a real team next to it, for tests: the real program with its real board, git and hooks. Only its agents are scripted, so no model is asked, and T3 is the stand-in.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parts } from "../src/parts.ts";
import { Store } from "../src/store.ts";
import { TeamView } from "../src/team-view.ts";
import { Store as Keeps } from "../team/src/core/store.ts";
import { whatFailed } from "../team/test/heard.ts";
import { needs } from "../team/test/on-a-mac.ts";
import { pidsOf } from "../team/test/pids.ts";
import { program } from "../team/test/program.ts";
import { Standin } from "./standin.ts";
import { temp } from "./temp.ts";
import { Thread } from "./threads.ts";
import { until, untilSteps } from "./until.ts";

export const missing = needs((() => { try { execFileSync("openboard", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })(), "openboard");
/** How long a tap waits for Undo. Far longer than a test takes, so that only `pass` makes it go by. */
const HOLD = 3_600_000;
const TEAM = join(import.meta.dirname, "../team/bin/team");

/** The end for a test in which a team does all of its work. That took two minutes on GitHub, so this only ends one that would never end. */
export const WHOLE = 600_000;

/** The last thing that a team wrote in its log. As long as that changes, it's at work. `kept` is its folder. */
export function stepsOf(kept: string): unknown {
  const s = new Keeps(join(kept, "team.db"), true);
  try { return s.one("select max(id) id from log")!.id; } finally { s.close(); }
}

/** A repo with a team that runs, and the app next to it with nothing on its list yet. */
export async function world(t: TestContext, engine: string, { alerts = false, page = true, ...more }: { /** Whether a page is open all the time. Without one the app reads the team only for its alerts. */ page?: boolean; /** Whether the team's own notifications are on. They go to a file, and never to this Mac. */ alerts?: boolean } & Partial<Parameters<typeof parts>[0]> = {}) {
  const home = realpathSync(temp(t)), repo = join(home, "demo"), state = join(home, "state"), dir = join(home, "data");
  // Everything of its own: its folder, its T3, its home and the `t3` command.
  const env = { ...process.env, AGENT_TEAM_HOME: state, AGENT_TEAM_T3_HOME: join(home, "t3"), HOME: home, TEAM_NODE: process.execPath, TEAM_AS_PERSON: "1", PATH: `${join(home, "bin")}:${process.env.PATH}` };
  mkdirSync(repo);
  mkdirSync(join(home, "bin"));
  program(join(home, "bin/t3"), "#!/bin/sh\n");
  // In place of macOS's own command, so that no notification shows on this Mac.
  program(join(home, "bin/osascript"), `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$(printf %s "$last" | tr '\\n' ' ')" >> '${join(home, "said")}'\n`);
  assert.equal(execFileSync("sh", ["-c", "command -v osascript"], { env, encoding: "utf8" }).trim(), join(home, "bin/osascript"));
  writeFileSync(join(home, ".gitconfig"), "[user]\nname=t\nemail=t@example.com\n");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" });
  const run = (...args: string[]) => new Promise<string>((done, failed) => execFile(TEAM, args, { cwd: repo, env, encoding: "utf8" }, (error, out, err) => (error ? failed(new Error(err || out || error.message)) : done(out.trim()))).stdin!.end());
  const status = async () => JSON.parse(await run("status", "--json"));

  const store = new Store(dir), standin = new Standin();
  store.addProject(standin.add("mine", new Thread().ask("One").says("First.").end()));
  let app: Awaited<ReturnType<typeof begin>> | null = null;
  async function begin() {
    const app = parts({ store, connect: standin.connect, port: 0, dir, homes: join(home, "homes"), user: home, coord: "coord", teamHome: state, agentSession: false, teamEvery: 50, every: 20, talkEvery: 20, hold: HOLD, noteWait: 3_600_000, delay: () => new Promise((resolve) => setTimeout(resolve, 20)), ...more });
    await app.web.listen();
    app.start();
    const leave = page ? app.teams.watch() : () => {}, view = new TeamView(() => "env");
    return { ...app, base: `http://127.0.0.1:${new URL(app.web.signInLink()).port}`, shown: () => view.of(store.teams()[0], app.teams.of(store.teams()[0].id)), async close() { leave(); await app.stop(); } };
  }
  /** Its program stops its board. One that a test killed can't, and nobody else would. A board that's ending still writes, so this waits until it's gone. */
  const boardOff = async () => {
    const some = (tool: string) => { try { execFileSync(tool, ["-f", `openboard serve .*${state}/`]); return true; } catch { return false; } };
    if (some("pkill")) await until("the board ended", () => !some("pgrep"));
  };
  const open = async () => (app = await begin()), close = async () => { await app?.close(); app = null; };
  t.after(async () => {
    whatFailed(t, state);
    await run("down").catch(() => {});
    // That's said before the program has ended, because what's under way ends first. Until then it still writes into the folder.
    await until("the team's program ended", async () => (await pidsOf(`daemon.ts ${repo}$`)).length === 0);
    await boardOff();
    await close();
    store.close();
  });

  git("init", "-qb", "main");
  writeFileSync(join(repo, "README.md"), "demo\n");
  git("add", ".");
  git("commit", "-qm", "start");
  await run("init", "--protect", "tests/**", "--check", '[ -z "$TEAM_KEY$TEAM_DIR" ] && ! grep -n BROKEN *.txt'); // the scripted agents count on this check
  const file = join(repo, ".team/config.json"), config = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...config, engine: { use: join(import.meta.dirname, engine) }, tick_ms: 100, alerts }));
  git("add", "-A");
  git("commit", "-qm", "team");
  assert.match(await run("up"), /^running$/m);

  const first = await open(), found = await first.teams.find(repo);
  assert.ok("place" in found);
  const { id } = store.addTeam({ name: "Demo", repo: found.repo, place: found.place });
  await until("the page shows the team", async () => {
    if (!page) await first.teams.refresh(id);
    return first.shown().state === "No goal yet";
  });
  /** The time for Undo goes by, for every tap until now. */
  const pass = () => store.pages.run("UPDATE teamTaps SET due = due - ?", HOLD);
  /** What the team's own notifications said. */
  const said = () => (existsSync(join(home, "said")) ? readFileSync(join(home, "said"), "utf8").trim().split("\n").filter(Boolean) : []);
  const kept = join(state, "projects", found.place);
  /** The team meets its goal. That takes minutes on a slow computer. */
  const met = () => untilSteps("the goal is met", async () => (await status()).goal_state === "finished", () => stepsOf(kept));
  return { first, open, close, pass, said, store, standin, run, status, met, git, repo, id, kept };
}
