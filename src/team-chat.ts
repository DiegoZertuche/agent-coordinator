// The conversation with an agent of a team, put together from two sides: what the user said through this app or agent-team's own office, which the team
// keeps, and what the agent says in its own thread, which T3 has.
import { talkOf, type Item } from "./chat.ts";
import { isPutAway } from "./team-answers.ts";
import type { Said, TeamState } from "./teams.ts";

/** `unread`: the agent gets it at its next step. `label` says what a message answers. A `report` is what the team says about a goal it met. */
export type TalkItem = Omit<Item, "who" | "waiting"> & { who: "me" | "them" | "note" | "report"; waiting?: "unread"; label?: string };
export type Conversation = { items: TalkItem[]; /** It has read the user's last words and is at work on them. */ replying: boolean; hasOlder: boolean; loaded: boolean };

/** A turn that begins this close to the moment a message was read began with that message. */
const CLOSE = 2_000;

/** A question's first sentence, or all of it if it's short, and what's left. Anything with marks in it stays in the rest, where they mean something. */
export function questionOf(text: string): { q: string | null; rest: string } {
  const [first] = /^[^\n?.!]{1,160}\?(?=\s|$)/.exec(text) ?? /^[^\n]{1,160}$/.exec(text) ?? [""];
  return first !== "" && !/[*_`<>[\]()\\~]|:\/\//.test(first) ? { q: first, rest: text.slice(first.length).trim() } : { q: null, rest: text };
}

const isPower = (kind: Said["kind"]) => kind === "stopped" || kind === "started";
const both = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
function shownOf({ id, kind, text, about, once, at, read, unmerged }: Said, brings: boolean): TalkItem[] {
  const base = { id: once ?? `s${id}`, at: new Date(at).toISOString() }, q = about === null ? null : questionOf(about).q;
  if (isPower(kind)) return [{ ...base, who: "note", text: kind === "stopped" ? "You stopped the team." : "You started the team again." }];
  if (kind === "approved" || kind === "passed") return [{ ...base, who: "note", text: kind === "approved" ? "You approved the plan" : `You approved “${about}”` }];
  if (isPutAway({ kind, text })) return [{ ...base, who: "note", text: q === null ? "You put a question away" : `You put away “${q}”` }];
  const label = kind === "goal" ? "Goal" : kind === "changes" ? "Changes to the plan" : kind === "sent-back" ? `Changes to “${about}”` : kind === "answer" ? (q === null ? "Answer" : `Answer to: ${q}`) : undefined;
  return [{ ...base, who: "me", text, ...(label && { label }), ...(read === null && { waiting: "unread" as const }) },
    ...(unmerged.length ? [{ ...base, id: `${base.id}-unmerged`, who: "note" as const, text: `The last result isn’t merged, so this goal starts without it. If it builds on that, ${brings ? "tell the coordinator" : `merge ${both(unmerged)} and set the goal again`}.` }] : [])];
}

/** `state` is T3's copy of the agent's thread, or null without one. `brings`: whether a plan of this team can bring its goal, and so change where it starts. */
export function conversation(team: TeamState, name: string, state: any, brings = true): Conversation {
  const mine = team.said.filter((one) => one.to === name), since = team.talks[name]?.since ?? 0, loaded = Boolean(state?.projection), leads = team.agents?.some((agent) => agent.name === name && agent.role === "coordinator") ?? name === "coordinator";
  const chat = loaded ? talkOf(state, mine.flatMap(({ read }) => read ?? []), since) : null, starts = chat?.starts ?? [];
  /** Where a message stands: where it was read, and at the end until then. T3 can have the turn it began a little earlier than the team wrote that down. */
  const placeOf = ({ kind, text, at, read }: Said) => {
    if (kind === "approved" || kind === "passed" || isPower(kind) || isPutAway({ kind, text })) return at;
    if (read === null) return Infinity;
    const start = starts.findLast((one) => one <= read + CLOSE);
    return start !== undefined && start >= read - CLOSE ? Math.min(read, start) : read;
  };
  const told = [...mine.map((one) => ({ place: placeOf(one), items: shownOf(one, brings), heard: isPower(one.kind) || (isPutAway(one) && one.read === null) ? null : one.read !== null })),
    ...(leads ? team.reports : []).map(({ id, at, text }) => ({ place: at, items: [{ id: `report-${id}`, who: "report" as const, text, at: new Date(at).toISOString() }], heard: false }))].toSorted((a, b) => a.place - b.place);
  const first = chat?.hasOlder ? state.projection.visibleTurnItems[0]?.item : undefined, from = first === undefined ? 0 : (first.startedAt ?? first.updatedAt).epochMilliseconds;
  const items: TalkItem[] = [];
  /** Whether the user had the last word so far, and the agent knows it. */
  let heard = false;
  const tell = (until: number) => {
    while (told.length && told[0].place <= until) {
      const { place, items: said, heard: now } = told.shift()!;
      if (place < from) continue; // it shows once T3's part from then is loaded too
      items.push(...said);
      if (place !== Infinity) heard = now ?? heard;
    }
  };
  for (const item of chat?.items ?? []) {
    tell(chat!.began.get(item.id) ?? Date.parse(item.at));
    const { waiting, files, ...rest } = item, who = item.who === "from" ? "note" : item.who;
    items.push({ ...rest, who, ...(waiting && { waiting: "unread" as const }), ...(files && { files: files.map((file) => ({ ...file, picture: false })) }) });
    heard = who === "me" && !waiting;
  }
  tell(Infinity);
  return { items, replying: chat?.mood === "working" && heard, hasOlder: chat?.hasOlder ?? false, loaded };
}
