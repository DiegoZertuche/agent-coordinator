// Long-term sign-in, on two throwaway servers at once. T3's one-hour limit can't be changed, so this waits it out.
//   node test/live/signin.ts [folder] [minutes, default 65]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Link } from "../../src/link.ts";
import { connect } from "../../src/t3.ts";
import { newProject, newThread, ownFolder, report, sleep, throwaway, until, words } from "./throwaway.ts";

const base = ownFolder(), [minutes = "65"] = words;
const wait = Number(minutes) * 60_000;
const { note, check, end } = report();
const expires = (dir: string) => JSON.parse(readFileSync(join(dir, "t3-device.json"), "utf8")).expires as number;
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19);

/** Both T3 and the app are off for longer than the token lasts. */
async function off() {
  const t3 = await throwaway(join(base, "off"), 3766), dir = join(base, "off", "app");
  try {
    await t3.start();
    await t3.pair(dir);
    await (await connect({ t3Url: t3.url, dir })).close();
    const before = expires(dir);
    await t3.stop();
    note(`off: T3 and the app are off now. The token ends at ${clock(before)} UTC.`);
    await sleep(wait);
    await t3.start();
    note(`off: started again at ${clock(Date.now())} UTC, token ${Date.now() > before ? "expired" : "still valid"}`);
    const again = await connect({ t3Url: t3.url, dir });
    await again.t3.projects();
    check("off: connects without pairing again", true);
    if (wait > 3600_000) check("off: with a renewed token", expires(dir) > before && Date.now() > before, `now ends at ${clock(expires(dir))}`);
    await again.close();
  } finally {
    await t3.stop();
  }
}

/** The app stays connected past the end of its first token, is then signed out in T3, and pairs again. */
async function open() {
  const t3 = await throwaway(join(base, "open"), 3767), dir = join(base, "open", "app");
  let link: Link | undefined;
  try {
    await t3.start();
    await t3.pair(dir);
    let connections = 0;
    const setup = await connect({ t3Url: t3.url, dir });
    const projectId = await newProject(t3, "open");
    const threadId = await newThread(setup, projectId, "open");
    await setup.close();
    const project = { id: "open", name: "open", t3ProjectId: projectId, threadId, threadProjectId: projectId };
    link = new Link({ connect: async () => { const made = await connect({ t3Url: t3.url, dir }); connections++; return made; }, projects: () => [project] });
    link.start();
    await until("the connection", () => link!.status === "connected");
    const before = expires(dir);
    note(`open: connected. The token ends at ${clock(before)} UTC.`);
    await sleep(wait);
    const at = new Date().toISOString();
    await link.seen("open", at);
    await until("the update", () => link!.chat("open").seenAt === at, 10_000);
    check("open: a command and its live update still work", true, `at ${clock(Date.now())}`);
    if (wait > 3600_000) check("open: the token renewed under the open connection, which never dropped", expires(dir) > before && connections === 1, `${connections} connection(s), token now ends at ${clock(expires(dir))}`);

    const sessions = JSON.parse(await t3.t3("auth", "session", "list", "--json"));
    const mine = sessions.filter((session: any) => session.client.label === "Coordinator");
    check("open: T3 lists the app by its name, with the two permissions", mine.length === 1 && mine[0].scopes.join() === "orchestration:read,orchestration:operate");
    await t3.t3("auth", "session", "revoke", mine[0].sessionId);
    await until("signed out", () => link!.status === "signed-out", 30_000);
    check("open: ending the sign-in in T3 ends the open connection", true);
    await t3.pair(dir);
    await until("connected again", () => link!.status === "connected", 30_000);
    check("open: after pairing again it reconnects by itself", true);
  } finally {
    await link?.stop();
    await t3.stop();
  }
}

for (const result of await Promise.allSettled([off(), open()])) if (result.status === "rejected") check("ran to the end", false, String(result.reason?.stack ?? result.reason));
end();
