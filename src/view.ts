import { NOTE } from "./answers.ts";
import { lineOf, type Board, type Question } from "./board.ts";
import { type Item } from "./chat.ts";
import type { Context } from "./context.ts";
import type { Instructions } from "./instructions.ts";
import type { Link } from "./link.ts";
import type { ModelPicks } from "./model-picks.ts";
import { groupsOf, shownOf, type Shown as Model } from "./models.ts";
import { render } from "./markdown.ts";
import type { Pages, Suggestion } from "./pages.ts";
import { titleOf } from "./render.ts";
import type { Asked, Part } from "./requests.ts";
import type { Project, Store } from "./store.ts";
import { lineFor, picksOf } from "./suggest.ts";
import type { Step } from "./worker.ts";

/** What waits for the user. `line` can't be answered here and leads to T3. What T3 would get stays in the server. */
export type Card = {
  id: string; kind: "ask" | "allow" | "choose" | "line" | "change"; task: string | null; thread: string | null; question: string; why: string | null;
  detail: Part[] | null; notes: Asked["notes"]; picks: string[]; link: string | null; picture: string | null; t3: string | null;
  /** T3 refused the last answer. */
  refused: boolean;
  /** What a coordinator wants changed in its instructions, whole, and on which page. `all` means that it's in force for every project. */
  change: { old: string | null; new: string | null; page: string; all: boolean } | null;
  /** A question that has left the chat, because the talk moved on. It's only under its task and in the list. */
  away: boolean;
};
/** An answer on its way. `undo` is null for a note that one wasn't sent. `no` is a suggestion that wasn't taken. */
export type Settled = { id: string; card: string; no?: true; text: string; task: string | null; thread: string | null; undo: boolean | null };
/** What the coordinator runs on from its next reply on. `waits`: the one that's running still has another. `handoff` names the provider that takes over then. */
export type ShownModel = Model & { waits: boolean; handoff: string | null; problem: string | null };
export type ShownTask = { id: string; title: string; now: string; steps: string[]; stepsDone: number; state: "needs" | "working" | "todo" | "done"; revision: number };
export type ShownThread = { id: string; task: string; title: string; asked: string; state: "needs" | "working" | "done"; steps: Step[] | null; loaded: boolean; t3: string | null };
type Shown = { of: Item; environmentId: string; json: string; pictures: string[] };

/** The words of a line without what a model may put around it: bold, a quote mark, quotation marks or spaces. */
const words = (line: string) => line.replace(/^[\s>*_"“”]+|[\s*_"“”]+$/g, "").replace(/\s+/g, " ");

/** Takes the lines of open questions off the end of a reply, because their cards stand there. The line of one whose card has `left` stays. */
function withoutLines(text: string, asked: string[], left: string[], live: boolean): string {
  const lines = text.trimEnd().split("\n");
  const known = (last: string) => asked.some((line) => line === last || (live && last.length > 8 && line.startsWith(last)));
  const end = lines.findLastIndex((line) => { const last = words(line); return last !== "" && !known(last) && !left.includes(last); }) + 1;
  return [...lines.slice(0, end), ...lines.slice(end).filter((line) => words(line) === "" || !known(words(line)))].join("\n").trimEnd();
}

/** Puts a project together for the page, from T3's live state and the board. Its T3 IDs appear only inside links that open T3. */
export class View {
  #link: Link;
  #board: Board;
  #pages: Pages;
  #instructions: Instructions;
  #picks: ModelPicks | undefined;
  #shown = new Map<string, Map<string, Shown>>();
  /** What `#kept` gave last for each conversation, and for which list of items. A long thread isn't gone through again when nothing in it is new. */
  #same = new Map<string, { items: Item[]; environmentId: string; is: Shown[] }>();

  constructor({ link, store, instructions, picks }: { link: Link; store: Store; instructions: Instructions; picks?: ModelPicks }) {
    this.#link = link;
    this.#board = store.board;
    this.#pages = store.pages;
    this.#instructions = instructions;
    this.#picks = picks;
  }

  /**
   * The open questions of `coord ask` that make room, because the user has written since and the coordinator is busy with
   * that: everywhere, with their marks. Once it's through, those it didn't close need the user again, though not in the chat.
   */
  aside(projectId: string): Set<number> {
    const board = this.#board, last = Math.max(0, ...this.#link.handles(projectId).map((message) => board.wroteWhen(projectId, message)));
    return new Set(last === 0 ? [] : board.questions(projectId).filter((question) => question.state === "open" && board.since(projectId, question) < last).map((question) => question.id));
  }
  /** The open questions that have left the chat. What the user has just written counts at once, before the board has noted it. */
  #away(projectId: string, open: Question[]): Set<number> {
    const board = this.#board, away = board.away(projectId), here = open.filter(({ id }) => !away.has(id));
    if (here.length === 0) return away;
    const at = this.#link.wroteAt(projectId, (message) => board.wroteWhen(projectId, message));
    return new Set([...away, ...here.filter((question) => board.since(projectId, question) < at).map(({ id }) => id)]);
  }

  of(project: Project) {
    const { id, name } = project, link = this.#link, board = this.#board;
    const { items, mood, ...chat } = link.chat(id), { environmentId } = link;
    const tasks = board.tasks(id), links = board.links(id), open = board.questions(id).filter((question) => question.state === "open"), answers = board.answers(id);
    const onTheWay = answers.filter((answer) => answer.state === "held" || answer.state === "sending");
    const aside = this.aside(id), waiting = open.filter((question) => !aside.has(question.id) && !onTheWay.some((answer) => answer.target === `q${question.id}`));
    const away = this.#away(id, open), lines = (gone: boolean) => open.filter((question) => away.has(question.id) === gone).map(lineOf);
    const refused = (target: string) => answers.some((answer) => answer.target === target && answer.state === "refused");
    const workers = links.flatMap((entry) => { const worker = link.worker(id, entry.id); return worker ? [{ entry, worker }] : []; });

    const cards: Card[] = [];
    const requests = (linkId: number | null, taskId: number | null, t3: string | null) => {
      const from = { task: taskId === null ? null : `t${taskId}`, thread: linkId === null ? null : `h${linkId}` }, { cards: asked, line } = link.requests(id, linkId);
      for (const { requestId: _, picks, ...card } of asked) if (board.taken(id, card.id) === undefined) cards.push({ ...card, ...from, picks: picks.map((pick) => pick.label), link: null, picture: null, t3: null, refused: refused(card.id), away: false });
      if (line !== null) cards.push({ ...blank, ...from, id: `line-${from.thread ?? "own"}`, kind: "line", question: line, t3 });
    };
    const t3 = link.threadLink(project.threadId);
    requests(null, null, t3);
    for (const question of waiting) cards.push({ ...blank, id: `q${question.id}`, kind: "ask", task: `t${question.taskId}`, question: question.text, why: question.why, picks: question.answers, link: question.link, picture: question.picture, refused: refused(`q${question.id}`), away: away.has(question.id) });
    for (const { entry, worker } of workers) requests(entry.id, entry.taskId, worker.t3);

    const suggested = this.#pages.suggestions(id);
    for (const one of suggested) if (one.state === "open") cards.push(this.#cardOf(one, name));

    const asks = (taskId: number) => waiting.some((question) => question.taskId === taskId);
    const threads = workers.map(({ entry, worker }): ShownThread => ({
      id: `h${entry.id}`, task: `t${entry.taskId}`, title: worker.title, asked: entry.asked, state: asks(entry.taskId) ? "needs" : worker.state,
      steps: worker.steps, loaded: worker.loaded, t3: worker.t3,
    }));
    const shownTasks = tasks.map((task): ShownTask => ({
      id: `t${task.id}`, title: task.title, now: task.now, steps: task.steps, stepsDone: task.stepsDone, state: asks(task.id) ? "needs" : task.state, revision: task.revision,
    }));
    const settled = answers.flatMap((answer): Settled[] => {
      const question = open.find((entry) => `q${entry.id}` === answer.target), thread = links.find((entry) => entry.id === answer.what.link);
      const entry = { id: answer.id, card: answer.target, task: question ? `t${question.taskId}` : null, thread: thread ? `h${thread.id}` : null };
      if (answer.state === "dropped") return answer.endedAt! + NOTE > Date.now() ? [{ ...entry, text: answer.why ?? "", undo: null }] : [];
      return answer.state === "refused" ? [] : [{ ...entry, text: answer.label, undo: answer.state === "held" }];
    });
    for (const one of suggested) if (one.state === "held" || ((one.state === "applied" || one.state === "declined") && one.endedAt! + NOTE > Date.now())) settled.push(settledOf(one, name));
    const busy = mood === "working" || workers.some(({ worker }) => worker.state === "working");
    return {
      ...this.#modelOf(id, mood === "working"), id, name, t3, ...chat, mood: cards.length > 0 ? "needs" as const : busy ? "working" as const : "resting" as const,
      /** The coordinator itself, which is what the dots in the chat are about. */
      replying: mood === "working", cards, settled, tasks: shownTasks, threads, items: this.#items(id, items, [...lines(false), ...suggested.map(lineFor)], lines(true), [...threads, ...shownTasks]),
    };
  }

  /** What T3 has, or what the user has chosen since and T3 gets next, and how full the session is for that. */
  #modelOf(projectId: string, replying: boolean): { model: ShownModel | null; models: ReturnType<typeof groupsOf>; context: Context | null } {
    const link = this.#link, now = link.selection(projectId), pick = this.#picks?.of(projectId) ?? null, next = pick && pick.state !== "refused" ? pick.want : now;
    if (next === null) return { model: null, models: [], context: null };
    const ran = link.ranOn(projectId), shown = shownOf(link.catalog, next);
    return { model: { ...shown, waits: next !== now && replying, handoff: ran !== null && ran !== next.instanceId ? shown.name || next.instanceId : null, problem: pick?.state === "refused" ? pick.why : null }, models: groupsOf(link.catalog, next), context: link.context(projectId, next) };
  }

  /** What was written in a linked thread that someone has opened, as far as it's loaded. Null for one that nobody has, or that T3 doesn't confirm. */
  talk(projectId: string, linkId: number) {
    const whole = this.#board.links(projectId).some(({ id }) => id === linkId) ? this.#link.whole(projectId, linkId) : null;
    if (!whole) return null;
    const { items, ...about } = whole, id = `${projectId}:h${linkId}`;
    return { id, project: projectId, thread: `h${linkId}`, ...about, items: this.#kept(id, items) };
  }
  /** The same for every opened one of a project. */
  talks(projectId: string) {
    return this.#board.links(projectId).flatMap(({ id }) => this.talk(projectId, id) ?? []);
  }

  /** Local pictures that are on the page right now. */
  pictures(project: Project): Set<string> {
    const { items, cards } = this.of(project);
    return new Set([...[...items, ...this.talks(project.id).flatMap((talk) => talk.items)].flatMap((item) => item.pictures), ...cards.flatMap((card) => card.picture ?? [])]);
  }

  /** The title a message is about, or undefined if there's no such task or thread in the project. */
  titleOf(project: Project, about: string): string | undefined {
    const { tasks, threads } = this.of(project);
    return [...tasks, ...threads].find((entry) => entry.id === about)?.title;
  }

  #cardOf(one: Suggestion, name: string): Card {
    const fits = this.#instructions.fits(one), version = this.#pages.current(one.page, one.page === "project" ? one.projectId : null)!.id;
    return {
      ...blank, id: `s${one.id}-v${version}`, kind: "change", question: one.question, why: fits ? one.why : "The page has changed since. This no longer fits.",
      picks: fits ? picksOf(one) : ["OK"], change: { old: one.old, new: one.new, page: titleOf(one.page, name), all: one.page !== "project" },
    };
  }

  #items(projectId: string, items: Item[], asked: string[], left: string[], titled: { id: string; title: string }[]): Shown[] {
    const lines = asked.map(words), stay = left.map(words), titles = titled.toSorted((a, b) => b.title.length - a.title.length);
    return this.#kept(projectId, items.flatMap((item) => {
      if (item.who === "them" && lines.length > 0) {
        const text = withoutLines(item.text, lines, stay, item.live === true);
        if (text === "" && !item.files) return [];
        if (text !== item.text.trimEnd()) item = { ...item, text };
      }
      if (item.who === "me" && item.text.startsWith("About ")) {
        // Only files about something leave nothing after the title.
        const about = titles.find(({ title }) => item.text.startsWith(`About ${title}: `) || (item.files && item.text === `About ${title}:`));
        if (about) item = { ...item, about: about.id, text: item.text.slice(`About ${about.title}: `.length) };
      }
      return [item];
    }));
  }
  /** No page shows this thread any more. */
  forget(projectId: string, linkId: number) {
    for (const kept of [this.#shown, this.#same]) kept.delete(`${projectId}:h${linkId}`);
  }
  /** Each as the page gets it, and the same object as before if nothing about it is new. */
  #kept(key: string, items: Item[]): Shown[] {
    const { environmentId } = this.#link, same = this.#same.get(key);
    if (same?.items === items && same.environmentId === environmentId) return same.is;
    const old = this.#shown.get(key), shown = new Map<string, Shown>();
    for (const item of items) {
      const last = old?.get(item.id), same = last && last.environmentId === environmentId && isSame(last.of, item);
      shown.set(item.id, same ? last : show(item, environmentId));
    }
    this.#shown.set(key, shown);
    const is = [...shown.values()];
    this.#same.set(key, { items, environmentId, is });
    return is;
  }
}

const blank = { task: null, thread: null, why: null, detail: null, notes: [], picks: [], link: null, picture: null, t3: null, refused: false, change: null, away: false };

/** What a tap on a suggestion did, or will do once the time for Undo is over. */
function settledOf(one: Suggestion, name: string): Settled {
  const [what] = picksOf(one), page = titleOf(one.page, name), yes = one.pick === 0;
  const text = yes ? `${{ Change: "Changed in", Add: "Added to", Remove: "Taken out of" }[what]} ${page}` : { Change: "Not changed", Add: "Not added", Remove: "Not taken out" }[what]!;
  return { id: `s${one.id}`, card: `s${one.id}`, text, task: null, thread: null, undo: one.state === "held", ...(yes ? {} : { no: true as const }) };
}

/** Compared part by part, because a thread can have a thousand of them, and this runs with every change. */
function isSame(a: Item, b: Item): boolean {
  const parts = Object.keys(b) as (keyof Item)[];
  return parts.length === Object.keys(a).length && parts.every((part) => a[part] === b[part] || (typeof b[part] === "object" && JSON.stringify(a[part]) === JSON.stringify(b[part])));
}
/** The user's own messages stay plain text. Replies become safe HTML. */
function show(item: Item, environmentId: string): Shown {
  if (item.who !== "them") return { of: item, environmentId, json: JSON.stringify(item), pictures: [] };
  const { html, pictures } = render(item.text, { environmentId });
  const { text: _text, ...rest } = item;
  return { of: item, environmentId, json: JSON.stringify({ ...rest, html }), pictures };
}
