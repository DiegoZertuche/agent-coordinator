/** "" is the real agent-team. A word such as "next" makes a copy that can run beside it on the same computer: all that it keeps, opens or is called by then has names of its own.
 *  Change it here, put `-next` behind `name` and `bin` in package.json, do the same for the app in ../src/copy.ts, and run `npm install`. */
export const COPY: string = "";

/** In the home folder: the teams, their keys, and the command that the hooks call. */
export const FOLDER = COPY ? `.agent-team-${COPY}` : ".agent-team";
/** The first port that the office tries, on this computer and for phones. */
export const OFFICE = COPY ? 4970 : 4870;
/** What T3 calls this program where the person sees who has access. */
export const NAME = COPY ? `agent-team (${COPY})` : "agent-team";
