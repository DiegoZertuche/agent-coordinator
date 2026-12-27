/** This copy is built on a computer where the real agent-team runs. So all it keeps, opens or is called by has names of its own.
 *  "" makes it the real one: change it here, take `-next` out of `name` and `bin` in package.json, and do the same for the app in ../src/copy.ts. */
export const COPY: string = "next";

/** In the home folder: the teams, their keys, and the command that the hooks call. */
export const FOLDER = COPY ? `.agent-team-${COPY}` : ".agent-team";
/** The first port that the office tries, on this computer and for phones. */
export const OFFICE = COPY ? 4970 : 4870;
/** What T3 calls this program where the person sees who has access. */
export const NAME = COPY ? `agent-team (${COPY})` : "agent-team";
