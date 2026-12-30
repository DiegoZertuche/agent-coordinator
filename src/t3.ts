import { execFile } from "node:child_process";
import * as client from "../vendor/t3-client/client.js";
import { NO_T3, t3Env } from "./config.ts";
import { Device, PROTOCOL } from "./device.ts";
import type { NewFile, NewProject, T3 } from "./gate.ts";
import { catalogOf } from "./models.ts";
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

type Session = Awaited<ReturnType<typeof client.openSession>>;
/** T3 gives a signed address for one file, and the address itself is the permission. So it never goes into an error. */
export async function handOver(session: Session, t3Url: string, { picture, name, type, size }: NewFile, body: AsyncIterable<Uint8Array>): Promise<string> {
  const { attachmentId, relativeUrl } = await within(20_000, session.call("attachmentsCreateUploadUrl", { type: picture ? "image" : "file", name, mimeType: type, sizeBytes: size }));
  try {
    const response = await fetch(new URL(relativeUrl, t3Url), { method: "POST", body, duplex: "half", redirect: "error", signal: AbortSignal.timeout(300_000), headers: { "content-type": "application/octet-stream" } } as unknown as RequestInit);
    if (!response.ok) throw new Error();
  } catch {
    await drop(session, attachmentId).catch(() => {}); // else T3 clears it away after a day
    throw new Error("T3 didn't take the file.");
  }
  return attachmentId;
}
const drop = (session: Session, attachmentId: string) => within(20_000, session.call("attachmentsDelete", { attachmentId }));
/** Reads a file of a message, up to a size. Null if T3 has it no more or it's larger. */
export async function readFile(session: Session, t3Url: string, attachmentId: string, limit: number): Promise<Buffer | null> {
  const { relativeUrl } = await within(20_000, session.call("assetsCreateUrl", { resource: { _tag: "attachment", attachmentId } }))
    .catch((error) => { if (error?._tag === "AssetAttachmentNotFoundError") return { relativeUrl: null }; throw error; });
  if (relativeUrl === null) return null;
  const address = new URL(relativeUrl, t3Url);
  if (address.origin !== new URL(t3Url).origin) return null;
  let response: Response;
  try {
    response = await fetch(address, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error("T3 didn't give the file.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.ok || response.body === null) return void (await response.body?.cancel()) ?? null;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > limit) return null; // leaving the loop ends the request
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** T3's own command marks a message as not from the user, and says which ID it got. It makes a short sign-in of its own, with full access, so only the gate calls it. */
export function sendNote(command: string, threadId: string, text: string, t3Home?: string | null): Promise<string | null> {
  if (threadId.startsWith("-") || readThreadId(threadId)?.threadId !== threadId) return Promise.reject(new Error("That isn't a thread ID."));
  return new Promise((resolve, reject) => {
    const child = execFile(command, ["thread", "send", threadId, "-", "--json"], { timeout: 30_000, env: t3Env(t3Home) }, (error, out, said) => {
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
export async function connect({ t3Url, dir, t3Command = "t3", t3Home }: { t3Url: string | null; dir: string; t3Command?: string; t3Home?: string | null }, open: typeof client.openSession = client.openSession): Promise<Connection> {
  // Read from disk each time, so a new pairing is picked up without a restart.
  const device = t3Url === null ? null : Device.load(t3Url, dir);
  if (t3Url === null) throw new NotPaired(NO_T3);
  if (device === null) throw new NotPaired("This app isn't paired with T3 yet.");
  const about = await describe(t3Url);
  if (String(about.orchestrationProtocolVersion) !== PROTOCOL) throw new Refused("T3 speaks another protocol version.");

  const socketUrl = await device.socketUrl();
  let session: Session;
  try {
    session = await open({ httpBase: t3Url, socketUrl, environmentId: about.environmentId });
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
    whole: async (threadId) => (await get(`/api/orchestration/threads/${encodeURIComponent(threadId)}`)).projection,
    // It also says whose accounts these are, and that goes no further than here.
    catalog: async () => catalogOf((await within(20_000, session.call("serverGetConfig", {}))).providers),
    projects: briefly(async () => (await get("/api/projects")).projects),
    createProject: (given) => createProject(device, given),
    upload: (file, body) => handOver(session, t3Url, file, body),
    discard: (attachmentId) => drop(session, attachmentId),
    file: (attachmentId, limit) => readFile(session, t3Url, attachmentId, limit),
    note: (threadId, text) => sendNote(t3Command, threadId, text, t3Home),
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
