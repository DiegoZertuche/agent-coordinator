import { execFile } from "node:child_process";
import * as client from "../vendor/t3-client/client.js";
import { Device, PROTOCOL } from "./device.ts";
import type { NewProject, T3 } from "./gate.ts";
import { readThreadId } from "./thread-id.ts";

/** The T3 version `vendor/t3-client` was built from. */
export const BUILT_FOR = "0.1.18";
/** The T3 versions the checks in `test/live/` passed with. */
export const TESTED: ReadonlySet<string> = new Set(["0.1.16", BUILT_FOR]);

export class NotPaired extends Error {}
/** T3 isn't running. */
export class Unreachable extends Error {}
/** T3 runs, but no longer speaks what this app speaks. */
export class Refused extends Error {}
/** T3 got the command and said no. It says the same about trouble of its own, also when it had already taken it. */
export class Declined extends Error {}

/** Tells T3's no apart from a connection that broke. */
export const declined = (error: any): unknown =>
  error?._tag === "OrchestrationV2DispatchCommandError" ? new Declined(error.detail ?? error.message) : error;

export interface Connection {
  t3: T3;
  environmentId: string;
  version: string;
  close(): Promise<void>;
}

const FOLDERS_FOR = 5_000;

/** Makes a T3 project for a folder. The same IDs give the same project. */
export async function createProject(device: Device, { commandId, projectId, title, folder }: NewProject): Promise<void> {
  const response = await device.fetch("/api/projects/mutate", "POST", JSON.stringify({ type: "project.create", commandId, projectId, title, workspaceRoot: folder }));
  if (response.ok) return;
  // Without a reason, because T3 gives none here.
  if (response.status === 503) throw new Error("T3 is still starting.");
  throw new Declined("T3 didn't make a project for this folder.");
}

/** T3's own command marks a message as not from the user, and says which ID it got. It makes a short sign-in of its own, with full access, so only the gate calls it. */
export function sendNote(command: string, threadId: string, text: string): Promise<string | null> {
  if (threadId.startsWith("-") || readThreadId(threadId)?.threadId !== threadId) return Promise.reject(new Error("That isn't a thread ID."));
  return new Promise((resolve, reject) => {
    const child = execFile(command, ["thread", "send", threadId, "-", "--json"], { timeout: 30_000 }, (error, out, said) => {
      if (error === null) resolve(messageIn(out));
      else if ((error as NodeJS.ErrnoException).code === "ENOENT") reject(new Error("The t3 command wasn't found."));
      else reject(new Error(`T3 didn't take the note. ${said.trim().split("\n").at(-1)?.slice(0, 300) ?? ""}`.trim()));
    });
    child.stdin!.on("error", () => {});
    child.stdin!.end(text);
  });
}

/** Without it the app looks for the message in the thread. */
function messageIn(out: string): string | null {
  try {
    const { messageId } = JSON.parse(out);
    return typeof messageId === "string" ? messageId : null;
  } catch {
    return null;
  }
}

/** Connects to T3 as this app's paired device. */
export async function connect({ t3Url, dir, t3Command = "t3" }: { t3Url: string; dir: string; t3Command?: string }): Promise<Connection> {
  // Read from disk each time, so a new pairing is picked up without a restart.
  const device = Device.load(t3Url, dir);
  if (device === null) throw new NotPaired("This app isn't paired with T3 yet.");
  const about = await describe(t3Url);
  if (String(about.orchestrationProtocolVersion) !== PROTOCOL) throw new Refused("T3 speaks another protocol version.");

  const socketUrl = await device.socketUrl();
  let session: Awaited<ReturnType<typeof client.openSession>>;
  try {
    session = await client.openSession({ httpBase: t3Url, socketUrl, environmentId: about.environmentId });
  } catch (error) {
    throw TESTED.has(about.serverVersion) ? error : new Refused("This T3 version doesn't accept the connection.");
  }
  // T3 ends a connection whose token runs out, so it's renewed while the connection is open.
  const keep = setInterval(() => device.fresh().catch(() => {}), 60_000);

  const get = async (path: string) => {
    const response = await device.fetch(path);
    if (!response.ok) throw new Error(`T3 couldn't answer (${response.status}).`);
    return response.json() as Promise<any>;
  };
  const t3: T3 = {
    follow: (threadId, after, onItem) =>
      session.stream("subscribeThread", {
        threadId,
        requestCompletionMarker: true,
        acceptTextDeltas: true,
        acceptBoundedSnapshot: true,
        ...(after === undefined ? {} : { afterSequence: after }),
      }, onItem),
    history: async (threadId, cursor) =>
      client.decodeHistoryPage(await get(`/api/orchestration/threads/${encodeURIComponent(threadId)}/history?cursor=${encodeURIComponent(cursor)}`)),
    dispatch: (command) => within(20_000, session.call("dispatchCommand", command)).catch((error) => { throw declined(error); }),
    // The whole thread, because T3's shorter answers leave out the run of a message that was taken back.
    runs: async (threadId) => (await get(`/api/orchestration/threads/${encodeURIComponent(threadId)}`)).projection.runs,
    projects: briefly(async () => (await get("/api/projects")).projects),
    createProject: (given) => createProject(device, given),
    note: (threadId, text) => sendNote(t3Command, threadId, text),
    threads: briefly(async () => {
      const [active, archived] = await Promise.all([get("/api/orchestration/shell"), session.call("getArchivedShellSnapshot", {})]);
      return [...active.threads, ...archived.threads];
    }),
  };
  return {
    t3,
    environmentId: about.environmentId,
    version: about.serverVersion,
    close: async () => {
      clearInterval(keep);
      await session.close();
    },
  };
}

async function describe(t3Url: string): Promise<any> {
  try {
    const response = await fetch(new URL("/.well-known/t3/environment", t3Url), { signal: AbortSignal.timeout(5_000) });
    // It answers 503 while it starts.
    if (!response.ok) throw new Error(String(response.status));
    return await response.json();
  } catch {
    throw new Unreachable("T3 isn't running.");
  }
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("T3 didn't answer in time.")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Shares one answer for a few seconds, because a page can ask for many pictures at once. */
function briefly<T>(ask: () => Promise<T>): (fresh?: boolean) => Promise<T> {
  let answer: Promise<T> | null = null;
  return (fresh = false) => {
    if (answer === null || fresh) {
      const mine = (answer = ask());
      const forget = () => { if (answer === mine) answer = null; };
      mine.then(() => setTimeout(forget, FOLDERS_FOR).unref(), forget);
    }
    return answer;
  };
}
