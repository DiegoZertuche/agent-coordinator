// Puts the app together. The real start, the demo and the tests all use this, so they run the same thing.
import { Alerts } from "./alerts.ts";
import { Answers } from "./answers.ts";
import { Changes } from "./changes.ts";
import { Files } from "./files.ts";
import { Instructions } from "./instructions.ts";
import { Left } from "./left.ts";
import { Link } from "./link.ts";
import { Messages } from "./messages.ts";
import { ModelPicks } from "./model-picks.ts";
import { Notes } from "./notes.ts";
import { Push } from "./push.ts";
import { Quiet } from "./quiet.ts";
import { Settle } from "./settle.ts";
import { Setups } from "./setup.ts";
import type { Store } from "./store.ts";
import { Stuck } from "./stuck.ts";
import type { Connection } from "./t3.ts";
import { TeamBoard } from "./team-board.ts";
import { TeamView } from "./team-view.ts";
import { Talks, crewOf, memberOf } from "./talks.ts";
import { TeamAlerts } from "./team-alerts.ts";
import { TeamAnswers, whenSent } from "./team-answers.ts";
import { TeamCare } from "./team-care.ts";
import { TeamSetups } from "./team-setup.ts";
import { Teams, type Act, type Acted, type Looked } from "./teams.ts";
import { Tailscale, type Reach } from "./tailscale.ts";
import { View } from "./view.ts";
import { Web, type Address } from "./web.ts";

type Given = {
  store: Store; connect: () => Promise<Connection>; port: number;
  /** The port for phones, and the `tailscale` command that leads there, or null without one. Tests can give an address instead. Without `phone`, the app is only for this Mac. */
  phone?: { port: number; tailscale?: string | null; address?: () => Address | null; reach?: () => Reach; publish?: () => Promise<Reach> };
  /** The app's data folder, where coordinators' folders go, the user's home folder, and how coordinators call `coord`. */
  dir: string; homes: string; user: string; coord: string;
  /** Where agent-team keeps its teams, if not in its usual place, and how often the ones on the list are looked at. */
  teamHome?: string; teamEvery?: number; talkEvery?: number;
  /** The data folder of the T3 that teams use, if one was named. And what does for the user what no running team can, if not agent-team itself. */
  t3Home?: string | null; act?: (what: Act) => Promise<Acted | Looked>; agentSession?: boolean;
  onProblem?: (what: string) => (projectId: string, error: Error | null) => void;
  /** Shorter times, for tests. */
  delay?: (ms: number) => Promise<void>; hold?: number; every?: number; tendEvery?: number; noteWait?: number; noteAgain?: number; noteEvery?: number; beat?: number; keep?: number; patience?: number; alertWait?: number; alertLasts?: number; quietEvery?: number; settleEvery?: number; now?: () => number;
  /** Where the app says what only its log keeps. */
  log?: (line: string) => void;
  /** How alerts leave this Mac. Without it, none do. */
  post?: typeof fetch;
};

const nowhere = async () => { throw new Error("no alerts from here"); };

export function parts({ store, connect, port, phone, dir, homes, user, coord, teamHome, teamEvery, talkEvery, t3Home, act, agentSession, onProblem = () => () => {}, delay, hold, every, tendEvery, noteWait, noteAgain, noteEvery, beat, keep, patience, alertWait, alertLasts, quietEvery, settleEvery, now, log, post = nowhere }: Given) {
  const { board, pages } = store;
  const messages = new Messages(store);
  const teams = new Teams({ store, home: teamHome, every: teamEvery, t3Home, act, session: agentSession }), teamCare = new TeamCare({ teams, home: teamHome });
  const link = new Link({
    connect, delay, tendEvery, now, projects: () => store.projects(), links: (id) => board.links(id), active: (id) => [...board.active(id), ...store.written.lately(id)], due: (threadId) => board.due(threadId)[0], setups: () => pages.setups(), delivered: (id) => messages.delivered(id), member: memberOf(store, teams), crew: crewOf(store, teams),
    onProblem: (linkId, problem) => board.setProblem(linkId, problem), onFolders: (id, roots) => store.setFolders(id, roots),
  });
  const answers = new Answers({ board, link, hold, every }), instructions = new Instructions({ store, hold });
  const files = new Files({ store, coord, onProblem: onProblem("Couldn't write the files of") });
  const setups = new Setups({ store, gate: link.gate, catalog: () => link.catalog, files, dir, homes, user, teamHome, delay }), teamSetups = new TeamSetups({ store, teams, dir, homes, user, teamHome, parent: () => setups.parent(), delay });
  const changes = new Changes({ store, wait: noteWait }), notes = new Notes({ store, link, sources: [changes, messages, new Stuck({ store, link, now })], every: noteEvery, again: noteAgain, onProblem: onProblem("Couldn't send the note to") });
  const push = new Push({ store, post, now }), picks = new ModelPicks({ store, link, every }), view = new View({ link, store, instructions, picks }), teamView = new TeamView(() => link.environmentId, (teamId, taps) => whenSent(store, teamId, taps));
  const alerts = new Alerts({ store, link, view, push, now, wait: alertWait, teams: new TeamAlerts({ store, teams, teamCare, teamView, push, now, lasts: alertLasts }) }), quiet = new Quiet({ store, link, push, now, every: quietEvery }), settle = new Settle({ store, link, every: settleEvery }), left = new Left({ store, link });
  const teamAnswers = new TeamAnswers({ store, teams, hold, every }), talks = new Talks({ store, teams, link, every: talkEvery });
  const web = new Web({ link, store, answers, picks, instructions, setups, teamSetups, teams, teamCare, teamView, teamBoard: new TeamBoard(() => link.environmentId), teamAnswers, talks, push, alerts, view, unheard: (page, id) => changes.unheard(page, id).filter((one) => !store.isArchived(one) && notes.isFailing(one, "changes")), coord, port, now, beat, keep, patience, log, phone: phone && { port: phone.port, address: phone.address ?? (() => tailscale!.address()), reach: phone.reach ?? (() => tailscale?.reach() ?? { state: "on" }), publish: phone.publish ?? (async () => tailscale?.publish() ?? { state: "on" }) } });
  const signedIn = () => store.devices.list(now?.()).some(({ door }) => door === "phone");
  const tailscale = phone?.tailscale === undefined ? null : new Tailscale({
    command: phone.tailscale, store, port: phone.port, needed: () => signedIn() || web.codes.open((now ?? Date.now)()) || web.adding > 0,
    door: { open: () => web.openPhone(), close: () => web.closePhone() },
  });
  /** The last phone may have been signed out, or ran out. */
  const look = () => void tailscale?.look();
  let tidying: NodeJS.Timeout | undefined;
  /** What a locked database didn't let it do comes with the next one. */
  const tidy = () => { try { store.devices.tidy(now?.()); } catch {} };
  return {
    link, teams, teamCare, talks, teamAnswers, answers, instructions, files, setups, teamSetups, messages, notes, push, alerts, web, tailscale,
    start() {
      messages.start(link);
      store.written.start(link);
      left.start();
      link.start();
      answers.start();
      picks.start();
      teamAnswers.start();
      talks.start();
      instructions.start();
      files.start();
      setups.resume();
      teamSetups.resume();
      notes.start();
      alerts.start();
      quiet.start();
      settle.start();
      store.devices.tidy(now?.());
      tidying = setInterval(tidy, 60_000).unref();
      store.devices.on("change", look);
      tailscale?.on("change", () => web.onDevices());
      tailscale?.start();
    },
    async stop() {
      answers.stop();
      picks.stop();
      teamAnswers.stop();
      talks.stop();
      instructions.stop();
      files.stop();
      setups.stop();
      teamSetups.stop();
      teamCare.stop();
      await notes.stop();
      await alerts.stop();
      await quiet.stop();
      await settle.stop();
      await link.stop();
      messages.stop(link);
      store.written.stop(link);
      left.stop();
      await setups.idle();
      await teamSetups.idle();
      clearInterval(tidying);
      store.devices.off("change", look);
      await tailscale?.stop();
      await web.close();
      await teams.stop();
    },
  };
}
