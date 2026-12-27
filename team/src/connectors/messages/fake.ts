import type { Messages, Post } from "../../core/types.ts";

/** An in-memory board for tests. `person()` posts the way a signed-in person would. */
export class FakeMessages implements Messages {
  posts: Post[] = [];
  members = new Set<string>();
  down = false;
  /** Takes what the person says, and its answer gets lost. */
  loses = false;
  longest = Infinity;
  /** How it reads there what somebody wrote. */
  reads = (text: string) => text;
  private keys = new Map<string, Post[]>();
  async setup(agents: string[]) { for (const a of agents) this.members.add(a); }
  async post(agent: string, text: string, thread?: string) {
    if (this.down) throw new Error("the board is down");
    if (agent !== "runner" && !this.members.has(agent)) throw new Error(`${agent} has no login`);
    return this.put(agent, false, text, thread);
  }
  person(text: string, thread?: string) { return this.put("you", true, text, thread); }
  async say(text: string, key: string, thread?: string) {
    if (this.down) throw new Error("the board is down");
    let posts = this.keys.get(key);
    if (!posts) {
      const [head, ...rest] = this.asRead(text), first = this.put("you", true, head, thread, true).id;
      for (const s of rest) this.put("you", true, s, thread ?? first, true);
      this.keys.set(key, (posts = this.posts.slice(-1 - rest.length)));
    }
    if (this.loses) throw new Error("no answer");
    return posts;
  }
  asRead(text: string) { return (text.length > this.longest ? text.split("\n") : [text]).map(this.reads); }
  put(author: string, person: boolean, text: string, thread?: string, here = false) {
    const id = `m${this.posts.length + 1}`;
    this.posts.push({ id, thread: thread ?? id, author, person, here, text: this.reads(text), mentions: [...text.matchAll(/@([a-z][a-z0-9-]*)/g)].map((m) => m[1]) });
    return { id, thread: thread ?? id };
  }
  async read(thread?: string) { return this.posts.filter((p) => (thread ? p.thread === thread : p.thread === p.id)); }
  async since(bookmark: string | null) {
    if (this.down) throw new Error("the board is down");
    return { posts: bookmark === null ? [] : this.posts.slice(Number(bookmark)), bookmark: String(this.posts.length) };
  }
}
