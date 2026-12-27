// The commands a user types, long histories and a T3 restart, on a throwaway T3. Calls no model: its agent
// command is a stand-in that fails at once, so each turn ends with an error.
//   node test/live/commands.ts [folder]
import { spawn } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../../src/t3.ts";
import { Page, Window } from "./client.ts";
import { T3, newProject, newThread, ownFolder, portOf, report, sleep, throwaway, until } from "./throwaway.ts";
import { temp } from "../temp.ts";

const TURNS = 65;
const base = ownFolder();
const { note, check, end } = report();
// macOS allows about 100 characters for the path of the app's socket.
const bin = join(base, "bin"), dir = join(temp(), "app");
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const t3 = await throwaway(join(base, "server"), 3796, { command: join(bin, "claude") });
// T3's own command, pointed at the throwaway's data.
writeFileSync(join(bin, "t3"), `#!/bin/sh\nexec '${T3}' "$@" --base-dir '${t3.data}'\n`, { mode: 0o755 });

const env = { ...t3.env, COORDINATOR_DIR: dir, COORDINATOR_PORT: String(portOf(4749)), COORDINATOR_T3_URL: t3.url, COORDINATOR_T3_HOME: t3.data, COORDINATOR_T3_COMMAND: join(bin, "t3"), COORDINATOR_NO_BROWSER: "1", COORDINATOR_TAILSCALE: "/nowhere/tailscale", COORDINATOR_PUSHES: "off" };
/** Runs one of the app's commands as a user would, and answers its question with yes. */
function run(...args: string[]) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/main.ts", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  const out = { text: "" };
  child.stdout.on("data", (chunk) => (out.text += chunk));
  child.stderr.on("data", (chunk) => (out.text += chunk));
  child.stdin.end("yes\n");
  return { child, out, ended: new Promise<number | null>((resolve) => child.once("exit", resolve)) };
}
const finish = async (...args: string[]) => { const { out, ended } = run(...args); const code = await ended; return { code, text: out.text }; };

let app: ReturnType<typeof run> | undefined, owner: Awaited<ReturnType<typeof connect>> | undefined;
try {
  await t3.start();
  await t3.pair(join(base, "window"));
  owner = await connect({ t3Url: t3.url, dir: join(base, "window") });
  const W = new Window(owner), home = await newProject(t3, "home"), builders = await newProject(t3, "builders");
  const long = await newThread(owner, home, "long"), second = await newThread(owner, home, "second");
  await W.watch(long);
  const turns = (async () => {
    for (let i = 1; i <= TURNS; i++) {
      await W.send(long, `Turn ${i}`);
      await until(`turn ${i} to end`, () => W.ended(long).length === i, 20_000);
    }
  })();

  const added = await finish("add", "--name", "Long one", "--thread", `t3-thread://v2/${owner.environmentId}/${long}`, "--project", builders);
  check("npm run add: asks, pairs with T3 and adds the project", added.code === 0 && /Connect to T3 now/.test(added.text) && /Paired with T3/.test(added.text) && /Added Long one/.test(added.text));
  check("the key's file is readable only by this user", (statSync(join(dir, "t3-device.json")).mode & 0o777) === 0o600 && (statSync(dir).mode & 0o777) === 0o700);
  const [again, thread, project] = await Promise.all([
    finish("add", "--name", "Long one", "--thread", long, "--project", builders),
    finish("add", "--name", "X", "--thread", "no-such-thread"),
    finish("add", "--name", "X", "--thread", long, "--project", "no-such-project"),
  ]);
  check("npm run add twice changes nothing, and doesn't ask again", again.code === 0 && again.text.trim() === "Long one is already on the list.", again.text.trim());
  check("npm run add refuses what T3 doesn't know", thread.code === 1 && thread.text.trim() === "T3 has no thread with that ID." && project.code === 1 && project.text.trim() === "T3 has no project with that ID.");
  await turns;
  note(`${TURNS} turns are there`);

  app = run("start");
  const link = await until("the sign-in link", () => /http:\/\/127\.0\.0\.1:\d+\/#\S+/.exec(app!.out.text)?.[0], 20_000);
  const page = await Page.open(link);
  await until("the connection", () => page.status === "connected", 20_000);
  const id = await until("the project", () => page.projects()[0]);
  await until("the chat", () => page.of(id)!.loaded);
  const first = page.items(id).length;
  check("a long thread opens with its latest part", Boolean(page.has(id, `Turn ${TURNS}`)) && page.items(id).every((item) => item.text !== "Turn 1") && page.of(id)!.hasOlder, `${first} of ${TURNS * 2} lines`);
  let pages = 0;
  while (page.of(id)!.hasOlder) { check(`older messages, page ${++pages}`, (await page.act(id, "older")) === 204); await sleep(150); }
  const asked = page.items(id).filter((item) => item.who === "me").map((item) => item.text);
  check("older messages go back to the beginning, each once and in order", JSON.stringify(asked) === JSON.stringify(Array.from({ length: TURNS }, (_, i) => `Turn ${i + 1}`)), `${asked.length} messages`);

  const added2 = await finish("add", "--name", "Second", "--thread", second);
  const other = await until("the second project", () => page.projects().find((entry) => page.of(entry)!.name === "Second" && page.of(entry)!.loaded), 5_000);
  check("a project added while the app runs shows up by itself", added2.code === 0 && Boolean(other));

  await W.command(second, { type: "thread.delete" });
  await until("the page to notice", () => page.of(other)!.refused === "gone", 10_000);
  check("a thread deleted in T3 is said to be gone, and the other project stays connected", page.status === "connected" && page.of(id)!.loaded);

  await t3.stop();
  await until("the page to say so", () => page.status === "offline", 20_000);
  check("T3 stops: the page says it isn't running, and keeps the chat", page.items(id).length >= TURNS * 2);
  await t3.start();
  await until("the page to recover", () => page.status === "connected", 40_000);
  check("T3 starts again: the page reconnects by itself, and sending works", (await page.send(id, "After the restart")) === 204);
  await until("the message", () => page.has(id, "After the restart"), 10_000);
  check("after the restart the deleted thread is still only its own project's problem", page.of(other)!.refused === "gone" && page.of(id)!.refused === null);
  const removed = await finish("remove", "--name", "Second");
  check("npm run remove takes it off the list", removed.code === 0 && /^Removed Second/.test(removed.text.trim()));
  check("nothing is repeated after the restart", page.items(id).filter((item) => item.who === "me").length === TURNS + 1);

  const twice = await finish("start");
  check("npm start again gives a new link to the running app", twice.code === 0 && /already running/.test(twice.text) && /#\S{40,}/.test(twice.text));
  app.child.kill("SIGINT");
  check("Ctrl+C stops the app", (await app.ended) === 0);
  page.close();
} catch (error) {
  check("ran to the end", false, `${(error as Error).stack}\n${app?.out.text ?? ""}`);
} finally {
  app?.child.kill("SIGKILL");
  await owner?.close().catch(() => {});
  await t3.stop();
}
end();
process.exit();
