/** "" is the real app. A word such as "next" makes a copy that can run beside it on the same Mac: all that it keeps, opens or is called by then has names of its own.
 *  Do the same for teams in team/src/copy.ts, which says what else has to change with it. */
export const COPY: string = "";

export const names = (copy = COPY) => (copy ? {
  /** In the home folder: the app's data, and the folders of new coordinators. */
  data: `.coordinator-${copy}`, homes: `Coordinators-${copy}`,
  /** On this Mac: for the page, and for phones through Tailscale. */
  port: 4947, phonePort: 4948,
  /** The first of the 17 ports in Tailscale that a phone's address can have. */
  httpsPort: 8464,
  /** What macOS calls it when it starts with the Mac, and T3 where the user sees who has access. */
  label: `app.coordinator-ui.${copy}`, inT3: `Coordinator (${copy})`,
  /** On the page's tab, below its icon on a phone, and in its alerts. A phone cuts it off after about 10 letters, so what's different comes first. */
  app: `${copy[0].toUpperCase()}${copy.slice(1)} Coordinators`,
  /** The command of the teams, for whoever types it. */
  team: `team-${copy}`,
  /** In the home folder: what the teams keep. Only their own program writes there. */
  teams: `.agent-team-${copy}`,
  /** None until someone names one. */
  t3Url: null,
  /** Folders of the real app and the real teams, in the home folder. A copy never writes there. */
  theirs: [".coordinator", "Coordinators", ".agent-team"],
} : {
  data: ".coordinator", homes: "Coordinators", port: 4747, phonePort: 4748, httpsPort: 8444, label: "app.coordinator-ui", inT3: "Coordinator", app: "Coordinators", team: "team", teams: ".agent-team", t3Url: "http://127.0.0.1:3773", theirs: [],
});
