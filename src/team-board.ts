// A team's board for the page: every thread in one line, and one thread as a conversation. What agents wrote becomes safe HTML, as in a chat, or text that the page escapes.
import { render } from "./markdown.ts";
import { faceOf, inApp, nameOf } from "./team-view.ts";
import type { Post, Thread, Threads } from "./teams.ts";

export type ShownThreads = { of: number; threads: { id: string; title: string; line: string; once: string | null }[] };
/** `text` is what the user wrote, and `html` what anyone else did. `id` ends with the one it was sent with from this app, if it was. All parts of a long message have that one. A `seat` of -1 is the coordinator's, and the team's own program has none. */
export type BoardItem = { id: string; who: "me" | "them"; at: string; name?: string; seat?: number; text?: string; html?: string };
/** `older` is how many posts come before these. */
export type ShownThread = { id: string; title: string; line: string; older: number; items: BoardItem[] };

/** How agents and agent-team begin a post, and what that is in the user's words. */
const KINDS: Record<string, string> = { question: "Question", finding: "Finding", decision: "Decision", done: "Result", summary: "Result", status: "News", blocked: "Problem" };
const LONGEST = 140;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const repliesOf = (n: number) => (n === 0 ? "no replies" : n === 1 ? "1 reply" : `${n} replies`);
const TOLD = /^your person told ([\w-]+)(?: directly)?: /;
/** What the user said to an agent is on the board too, in the words of the team's own program. A question for the user doesn't say how to answer it on Openboard's own page, because that does nothing from here. */
const wordsOf = ({ by, text }: Post) => (text.startsWith("question: @you ") ? inApp(text) : by !== "runner" ? text : TOLD.test(text) ? text.replace(TOLD, (_, agent) => `You told ${nameOf(agent)}: `) : inApp(text));

/** What a thread is about, and what's left to say below that. A first line that's too long or has marks in it is there in full below. */
function topicOf(post: Post): { kind: string | null; title: string; rest: string } {
  const [, word, after] = post.by === "you" ? [] : (/^([a-z]+): +(\S[^]*)$/i.exec(wordsOf(post)) ?? []), kind = word === undefined || !Object.hasOwn(KINDS, word.toLowerCase()) ? null : KINDS[word.toLowerCase()];
  const text = (kind === null ? wordsOf(post) : after!.replace(/^(?:@[\w-]+[,:]? +)+/, "")).trim();
  const [line] = /^[^\n]*/.exec(text)!, [first] = /^[^\n.!?]+[.!?](?=\s)/.exec(line) ?? [line];
  if (first.length <= LONGEST && !/[*_`<>[\]\\~|]|^\s*(?:#|[-+] |\d+[.)] )|:\/\//.test(first)) return { kind, title: capital(first.replace(/\.$/, "")), rest: text.slice(first.length).trim() };
  const plain = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`~]|^\s*(?:#+|[-+]|\d+[.)])\s+/g, "").trim();
  return { kind, title: capital(plain.length > LONGEST ? `${plain.slice(0, LONGEST).trimEnd()}…` : plain) || "…", rest: line === text && plain === line && plain.length <= LONGEST ? "" : text };
}
const from = (kind: string | null, by: string) => { const who = by === "you" ? "you" : by === "runner" ? "the team" : nameOf(by); return kind === null ? `From ${who}` : `${kind} from ${who}`; };

export class TeamBoard {
  #environment: () => string;
  constructor(environment: () => string) {
    this.#environment = environment;
  }

  threads({ of, threads }: Threads): ShownThreads {
    return { of, threads: threads.map((post) => { const { kind, title } = topicOf(post); return { id: post.id, title, line: `${from(kind, post.by)}, ${repliesOf(post.more)}`, once: post.once }; }) };
  }
  thread({ id, first, older, posts }: Thread): ShownThread {
    const { kind, title } = topicOf(first), begins = posts[0]?.id === first.id;
    // Only what's loaded has all of its first post.
    const rest = begins ? topicOf(posts[0]).rest : "";
    return { id, title, line: from(kind, first.by), older, items: posts.flatMap((post, i) => (i === 0 && begins ? (rest === "" ? [] : [this.#item(post, rest)]) : [this.#item(post, wordsOf(post))])) };
  }
  #item({ id, by, at, once }: Post, text: string): BoardItem {
    const what = { id: once === null ? id : `${id}/${once}`, at: new Date(at).toISOString() };
    if (by === "you") return { ...what, who: "me", text };
    return { ...what, who: "them", name: by === "runner" ? "The team" : nameOf(by), ...(by !== "runner" && { seat: by === "coordinator" ? -1 : faceOf(by) }), html: render(text, { environmentId: this.#environment(), noPictures: true }).html };
  }
}
