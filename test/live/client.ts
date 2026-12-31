// The two ends of the live checks: a page without a browser, and T3's own window.
import { randomUUID } from "node:crypto";
import { connect as dial, createServer, type AddressInfo, type Socket } from "node:net";
import * as t3 from "../../vendor/t3-client/client.js";
import type { Connection } from "../../src/t3.ts";
import { sleep } from "./throwaway.ts";

type Item = { id: string; who: string; text?: string; html?: string; live?: true; earlier?: true; waiting?: string; from?: string; project?: string; behind?: string; folds?: true; brief?: true };
type Card = { id: string; kind: string; thread: string | null; question: string; why: string | null; detail: { text: string }[] | null; picks: string[] };
type Seen = { context?: { percent: number; says: string } | null; model?: { provider: string; model: string; label: string; effort: string | null; levels: string[]; name: string; waits: boolean; handoff: string | null; problem: string | null } | null; models?: { provider: string; name: string; models: { model: string; label: string; on: boolean }[] }[]; id: string; name: string; t3: string | null; mood: string; replying: boolean; cards: Card[]; settled: { id: string; text: string }[]; tasks: { id: string; title: string; state: string; revision: number }[]; threads: { id: string; title: string; state: string; steps: { text: string; state: string }[] | null; says: string | null }[]; runId: string | null; hasOlder: boolean; seenAt: string | null; loaded: boolean; refused: string | null };

/** Speaks to the app's server exactly as the page does. */
export class Page {
  status = "";
  /** The top line of the live feed, without the projects: `setups`, `pages` and `list` among others. */
  feed: any = {};
  versionNote: string | null = null;
  /** What it asked the server for besides the live stream, by project. */
  asked: string[] = [];
  /** Every change, with what the chat looked like after it. */
  frames: { at: number; id: string; mood: string; live: number }[] = [];
  /** Which page this is for the app. It gets the linked thread that it has open. */
  readonly id = `page-${randomUUID()}`;
  #talks = new Map<string, any>();
  /** Everything received, to search for what must not be there. */
  raw = "";
  #base: string;
  #token = "";
  #projects = new Map<string, Seen & { all: Map<string, Item>; order: string[] }>();
  #stop = new AbortController();

  get #headers() {
    return { "x-page-token": this.#token, "x-page": this.id };
  }
  private constructor(base: string) {
    this.#base = base;
  }

  static async open(link: string): Promise<Page> {
    const { origin, hash } = new URL(link), page = new Page(origin);
    const answer = await fetch(`${origin}/api/signin`, { method: "POST", body: JSON.stringify({ code: hash.slice(1) }) });
    page.#token = ((await answer.json()) as { token: string }).token;
    const live = await fetch(`${origin}/api/live`, { headers: page.#headers, signal: page.#stop.signal });
    let first = () => {};
    const ready = new Promise<void>((resolve) => { first = resolve; });
    void (async () => {
      const text = new TextDecoder();
      let rest = "";
      for await (const chunk of live.body!) {
        const lines = (rest + text.decode(chunk, { stream: true })).split("\n");
        rest = lines.pop()!;
        for (const line of lines) if (line !== "") { page.#take(line); first(); } // an empty one only says that the app is there
      }
    })().catch(() => {});
    await ready;
    return page;
  }

  #take(line: string) {
    this.raw += line;
    const { projects, talks, ...feed } = JSON.parse(line), { status, versionNote } = feed;
    Object.assign(this, { status, versionNote, feed });
    for (const id of this.#talks.keys()) if (!feed.talkList.includes(id)) this.#talks.delete(id);
    for (const { items, order, ...about } of talks) {
      const talk = Object.assign(this.#talks.get(about.id) ?? { all: new Map(), order: [] }, about);
      this.#talks.set(about.id, talk);
      for (const item of items) talk.all.set(item.id, item);
      if (order) talk.order = order;
    }
    for (const { items, order, ...about } of projects) {
      const project = Object.assign(this.#projects.get(about.id) ?? { all: new Map(), order: [] }, about);
      this.#projects.set(about.id, project);
      for (const item of items) project.all.set(item.id, item);
      if (order) project.order = order;
      this.frames.push({ at: Date.now(), id: about.id, mood: project.mood, live: this.items(about.id).find((item) => item.live)?.html?.length ?? 0 });
    }
  }

  /** What a project asks the user first. */
  need(id: string): string | undefined {
    return this.of(id)?.cards[0]?.question;
  }
  projects(): string[] {
    return [...this.#projects.keys()];
  }
  of(id: string): Seen | undefined {
    return this.#projects.get(id);
  }
  items(id: string): Item[] {
    const project = this.#projects.get(id);
    return project ? project.order.map((item) => project.all.get(item)!) : [];
  }
  /** The linked thread that this page has open, with what was written in it. */
  talk(id: string, thread: string): { hasOlder: boolean; replying: boolean; step: string | null; items: Item[] } | undefined {
    const talk = this.#talks.get(`${id}:${thread}`);
    return talk && { ...talk, items: talk.order.map((item: string) => talk.all.get(item)) };
  }
  openThread(id: string, thread: string) {
    return this.act(id, "open", { thread });
  }
  /** What is on the page, as text. */
  text(id: string): string {
    return this.items(id).map((item) => item.text ?? item.html).join("\n");
  }
  has(id: string, text: string): Item | undefined {
    return this.items(id).find((item) => (item.text ?? item.html)!.includes(text));
  }

  async act(id: string, action: string, body: object = {}): Promise<number> {
    this.asked.push(id);
    return (await fetch(`${this.#base}/api/projects/${id}/${action}`, { method: "POST", headers: this.#headers, body: JSON.stringify(body) })).status;
  }
  /** Any other request of the page, with what it answers. */
  async post(path: string, body: object = {}): Promise<{ status: number; body: any }> {
    const answer = await fetch(`${this.#base}/api/${path}`, { method: "POST", headers: this.#headers, body: JSON.stringify(body) }), text = await answer.text();
    return { status: answer.status, body: text && JSON.parse(text) };
  }
  async get(path: string): Promise<any> {
    return (await fetch(`${this.#base}/api/${path}`, { headers: this.#headers })).json();
  }
  send(id: string, text: string, message: string = randomUUID()) {
    return this.act(id, "send", { id: message, text });
  }
  close() {
    this.#stop.abort();
  }
}

/** A second T3 client that does what T3's own window does, and keeps T3's full view of each thread. */
export class Window {
  #connection: Connection;
  #states = new Map<string, any>();

  constructor(connection: Connection) {
    this.#connection = connection;
  }
  async watch(threadId: string) {
    this.#states.set(threadId, t3.initialThreadStreamState);
    void this.#connection.t3.follow(threadId, undefined, (item) => {
      this.#states.set(threadId, t3.applyThreadStreamItem(this.#states.get(threadId), item));
    }).catch(() => {});
    while (this.view(threadId) === null) await sleep(20);
  }
  view(threadId: string): any {
    return this.#states.get(threadId).projection;
  }
  state(threadId: string): any {
    return this.#states.get(threadId);
  }
  command(threadId: string, command: object) {
    return this.#connection.t3.dispatch({ commandId: `test-${randomUUID()}`, threadId, ...command });
  }
  send(threadId: string, text: string, more: object = { deliveryIntent: "auto", dispatchMode: { type: "start_immediately" } }) {
    return this.command(threadId, { type: "message.dispatch", createdBy: "user", creationSource: "web", messageId: `test-${randomUUID()}`, text, attachments: [], ...more });
  }
  queue(threadId: string, text: string) {
    return this.send(threadId, text, { dispatchMode: { type: "queue_after_active" } });
  }
  running(threadId: string): any {
    return this.view(threadId).runs.find((run: any) => ["preparing", "starting", "running", "waiting"].includes(run.status));
  }
  ended(threadId: string): any[] {
    return this.view(threadId).runs.filter((run: any) => ["completed", "interrupted", "failed", "cancelled"].includes(run.status));
  }
  /** T3's own rule for "ended during a snooze, so no alert": snoozedCompletion in AgentAwarenessRelay.ts, isSnoozed in ProjectionStore.ts. */
  silent(threadId: string): boolean {
    const { snoozedUntil, snoozedAt } = this.view(threadId).thread, last = this.ended(threadId).at(-1), completed = last?.completedAt?.epochMilliseconds;
    if (completed === undefined || last.status !== "completed") return false;
    if (snoozedAt != null && completed < snoozedAt.epochMilliseconds) return false;
    return snoozedUntil != null && snoozedUntil.epochMilliseconds > completed;
  }
  /** All the text an agent wrote in a thread. */
  replies(threadId: string): string {
    return this.view(threadId).messages.filter((message: any) => message.role === "assistant").map((message: any) => message.text).join("\n");
  }
}

/** What the app sends, readable. The frames of a WebSocket hide it behind a key they carry themselves. */
function plain(chunk: Buffer): string {
  let out = chunk.toString("latin1");
  for (let at = 0; at + 6 <= chunk.length && chunk[at + 1] & 0x80;) {
    let size = chunk[at + 1] & 0x7f, head = 2;
    if (size === 126) { size = chunk.readUInt16BE(at + 2); head = 4; } else if (size === 127) { size = Number(chunk.readBigUInt64BE(at + 2)); head = 10; }
    const key = chunk.subarray(at + head, at + head + 4), body = Buffer.from(chunk.subarray(at + head + 4, at + head + 4 + size));
    for (let i = 0; i < body.length; i++) body[i] ^= key[i % 4];
    out += body.toString("latin1");
    at += head + 4 + size;
  }
  return out;
}

/** Passes everything through to T3 until it is cut, which breaks the connection as a lost network does. */
export async function cable(to: string) {
  const sockets = new Set<Socket>(), back = new Map<Socket, Socket>();
  let broken = false, trap: { text: string; seen: () => void } | null = null;
  const server = createServer((from) => {
    if (broken) return void from.destroy();
    const on = dial(Number(new URL(to).port), "127.0.0.1");
    back.set(on, from);
    on.on("close", () => back.delete(on));
    for (const [a, b] of [[from, on], [on, from]] as const) {
      sockets.add(a);
      if (a === from) a.prependListener("data", (chunk: Buffer) => {
        // Unpacked text only: T3 offers no compression if nobody asks for it.
        const ask = chunk.indexOf(/sec-websocket-extensions/i.exec(chunk.subarray(0, 4096).toString("latin1"))?.[0] ?? "\0none");
        if (ask >= 0 && chunk.subarray(0, 4).toString() === "GET ") chunk.write("x", ask);
        if (trap && plain(chunk).includes(trap.text)) { mute(); trap.seen(); trap = null; }
      });
      a.pipe(b);
      a.on("error", () => {});
      a.on("close", () => { b.destroy(); sockets.delete(a); });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const cut = () => { broken = true; for (const socket of sockets) socket.destroy(); };
  /** What's sent still reaches T3, but nothing comes back. */
  const mute = () => { for (const [on, from] of back) { on.unpipe(from); on.resume(); } };
  /** Resolves when the app sends this. T3 gets it, and its answer is lost. */
  const loseAnswerTo = (text: string) => new Promise<void>((seen) => { trap = { text, seen }; });
  return { loseAnswerTo, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, cut, mute, mend: () => { broken = false; }, close: () => { cut(); server.close(); } };
}
