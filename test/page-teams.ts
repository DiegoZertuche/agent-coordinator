// Opens the page with made-up teams on the list, for the browser checks.
import type { TestContext } from "node:test";
import { madeTeams } from "./made-teams.ts";
import { open, until } from "./page.ts";
import { homes, team } from "./samples.ts";
import type { StandTeam } from "./stand-teams.ts";

type Options = NonNullable<Parameters<typeof open>[2]>;
/** The mockup's coordinators and teams, or only some of the teams. */
export async function start(t: TestContext, { names, extra, solo = true, ...options }: Options & { names?: string[]; extra?: (stand: Parameters<NonNullable<Options["teams"]>>[0]) => Record<string, StandTeam>; solo?: boolean } = {}) {
  let made: Record<string, StandTeam> = {};
  const { threads, board } = team({ two: false }), all = solo ? { board, fill: (store: any, user: string) => homes(store, user) } : {};
  const app = await open(t, solo ? threads : {}, { ...all, ...options, teams: (stand) => (made = { ...madeTeams(stand, names), ...extra?.(stand) }) });
  const { page, store } = app, ids = Object.fromEntries(store.teams().map(({ name, id }) => [name, id]));
  const row = (name: string) => page.locator(`#groups [data-project="${ids[name]}"]`).first();
  await until("every team was read", async () => (await page.locator("#groups").textContent())!.includes("Looking…") === false);
  return { ...app, made, ids, row, order: () => page.locator("#groups .project .name").allTextContents(), who: (name: string) => page.locator(`.who[data-agent="${name}"]`), see: (text: string) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor() };
}
