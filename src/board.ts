import { EventEmitter } from "node:events";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export type State = "todo" | "working" | "done";
export type Task = {
  id: number; title: string; now: string; steps: string[]; stepsDone: number; state: State; byUser: boolean;
  /** When the user tapped Start. Empty again once the coordinator changes the task. */
  startedAt: number | null; revision: number; changedAt: number;
};
export type Linked = {
  id: number; taskId: number; threadId: string; asked: string;
  /** Why the page can't show it: T3 has it in another project, or no longer has it. */
  problem: "elsewhere" | "gone" | "team" | null;
};
/** Never changes once asked, so an answer always belongs to the words the user saw. */
export type Question = {
  id: number; taskId: number; text: string; why: string; answers: string[]; link: string | null; picture: string | null;
  state: "open" | "answered" | "closed"; answer: string | null; askedAt: number; endedAt: number | null;
};
export type Decision = { id: number; text: string; at: number };
/** One tap of the user, from the wait for Undo until T3 has it. `target` is a question or a request of T3. */
export type Answer = {
  id: string; projectId: string; target: string; what: any; label: string;
  state: "held" | "sending" | "sent" | "undone" | "refused" | "dropped"; due: number; why: string | null; endedAt: number | null;
};
export type Removed = { name: string; threads: number; questions: number };

/**
 * A thread to settle: all its tasks are done, or its coordinator has checked its work. `id` is another one each time either happens, and `at` is when it last did.
 * `done` is the newest task that got done, if that's why. Otherwise `checkedAt` is the oldest check that counts here: work that came after it is unchecked.
 */
export type Due = { threadId: string; id: string; at: number; done: number | null; checked: number | null; checkedAt: number | null };

/** Something that can't be done, as a sentence for whoever asked. */
export class Problem extends Error {}

/** What a coordinator ends its reply with, so the question also reads well in T3. */
export const lineOf = (question: { text: string; answers: string[] }) => `${question.text} (${question.answers.join(" / ")})`;

export const TABLES = `
  CREATE TABLE known (projectId TEXT PRIMARY KEY, threadId TEXT NOT NULL UNIQUE, folder TEXT, home TEXT) STRICT;
  CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, title TEXT NOT NULL, now TEXT NOT NULL,
    steps TEXT NOT NULL, stepsDone INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('todo', 'working', 'done')),
    byUser INTEGER NOT NULL, key TEXT UNIQUE, startedAt INTEGER, revision INTEGER NOT NULL, changedAt INTEGER NOT NULL) STRICT;
  CREATE TABLE links (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, taskId INTEGER NOT NULL, threadId TEXT NOT NULL,
    asked TEXT NOT NULL, problem TEXT, UNIQUE (projectId, threadId)) STRICT;
  CREATE TABLE questions (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, taskId INTEGER NOT NULL, text TEXT NOT NULL,
    why TEXT NOT NULL, answers TEXT NOT NULL, link TEXT, picture TEXT, state TEXT NOT NULL CHECK (state IN ('open', 'answered', 'closed')),
    answer TEXT, askedAt INTEGER NOT NULL, endedAt INTEGER) STRICT;
  CREATE UNIQUE INDEX one_open_question ON questions (taskId) WHERE state = 'open';
  CREATE TABLE decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE answers (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, target TEXT NOT NULL, what TEXT NOT NULL, label TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('held', 'sending', 'sent', 'undone', 'refused', 'dropped')),
    due INTEGER NOT NULL, why TEXT, endedAt INTEGER) STRICT;
  CREATE UNIQUE INDEX one_answer ON answers (target) WHERE state IN ('held', 'sending', 'sent');`;

/** When each done task got done, and up to which of those the app has dealt with a thread. Tasks that an earlier version saw done have no row. */
export const DONE_TABLES = `
  CREATE TABLE IF NOT EXISTS finished (id INTEGER PRIMARY KEY AUTOINCREMENT, taskId INTEGER NOT NULL UNIQUE, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS settled (threadId TEXT PRIMARY KEY, finishedId INTEGER NOT NULL) STRICT;`;

/** When a coordinator last said that a linked thread's work is checked, and whether the app has dealt with that. */
export const CHECK_TABLES = `
  CREATE TABLE IF NOT EXISTS checked (id INTEGER PRIMARY KEY AUTOINCREMENT, linkId INTEGER NOT NULL UNIQUE, at INTEGER NOT NULL, dealt INTEGER NOT NULL DEFAULT 0) STRICT;`;

/**
 * Why questions have left the chat: `words` that the user wrote, a newer `question`, or the ID of their answer to another one,
 * which counts only while that answer does. `shownAgain` has since when one is in the chat (`at`), if that's later than when it
 * was asked, and when it was last brought back from outside the chat (`back`). `lastWrote` has when the user last wrote, and
 * `sendings` when they pressed Send for each of the latest messages from the app, or tapped an answer, by its ID there: to a coordinator, a
 * linked thread ("<project>:h1") or a team. `lastSent` has the latest one from before that. It stays, because an app from then may still run.
 */
export const CHAT_TABLES = `
  CREATE TABLE IF NOT EXISTS passed (questionId INTEGER NOT NULL, cause TEXT NOT NULL, PRIMARY KEY (questionId, cause)) STRICT;
  CREATE TABLE IF NOT EXISTS shownAgain (questionId INTEGER PRIMARY KEY, at INTEGER NOT NULL, back INTEGER) STRICT;
  CREATE TABLE IF NOT EXISTS lastWrote (projectId TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS lastSent (projectId TEXT PRIMARY KEY, id TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS sendings (toId TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (toId, id)) STRICT;
  INSERT OR IGNORE INTO sendings SELECT projectId, id, at FROM lastSent;
  INSERT OR IGNORE INTO passed SELECT id, 'question' FROM questions AS one WHERE state = 'open'
    AND EXISTS (SELECT 1 FROM questions WHERE projectId = one.projectId AND id > one.id AND askedAt > coalesce((SELECT at FROM shownAgain WHERE questionId = one.id), 0));`;
/** So many of `sendings` stay for each. Whoever has written that often since has gone on from what came before. */
const SENDINGS = 50;
/** An answer to the question `one` is on its way. */
const ANSWERING = "EXISTS (SELECT 1 FROM answers WHERE target = 'q' || one.id AND state IN ('held', 'sending'))";

/** A text as given, without the space around it. Too long or empty is refused, because cutting it would change its meaning. */
export function fit(text: string, name: string, limit: number, { lines = false, empty = false } = {}): string {
  const is = text.trim();
  if (is === "" && !empty) throw new Problem(`The ${name} can't be empty.`);
  if (!lines && /[\r\n]/.test(is)) throw new Problem(`The ${name} has to be one line.`);
  const long = [...is].length;
  if (long > limit) throw new Problem(`The ${name} can have ${limit.toLocaleString("en-US")} characters. This one has ${long.toLocaleString("en-US")}.`);
  return is;
}

const taskOf = (row: any): Task => ({
  id: row.id, title: row.title, now: row.now, steps: JSON.parse(row.steps), stepsDone: row.stepsDone, state: row.state,
  byUser: row.byUser === 1, startedAt: row.startedAt, revision: row.revision, changedAt: row.changedAt,
});
const questionOf = ({ projectId: _, ...row }: any): Question => ({ ...row, answers: JSON.parse(row.answers) });

/** What each project's coordinator keeps for the page. Emits "change", also when another program wrote. */
export class Board extends EventEmitter {
  #db: DatabaseSync;
  #writes = 0;
  #linksAt = "";
  #linksOf = new Map<string, Linked[]>();

  constructor(db: DatabaseSync) {
    super();
    this.setMaxListeners(100);
    this.#db = db;
  }

  tasks(projectId: string): Task[] {
    return this.#all("SELECT * FROM tasks WHERE projectId = ? ORDER BY id", projectId).map(taskOf);
  }
  /** Asked for each item of each linked thread, so it's read again only after a change, also one by another program. */
  links(projectId: string): Linked[] {
    const at = `${this.#writes} ${this.#version()}`;
    if (this.#linksAt !== at) this.#linksOf.clear();
    this.#linksAt = at;
    let links = this.#linksOf.get(projectId);
    if (!links) this.#linksOf.set(projectId, (links = this.#all("SELECT id, taskId, threadId, asked, problem FROM links WHERE projectId = ? ORDER BY id", projectId)));
    return links;
  }
  /** The links whose task isn't done. */
  active(projectId: string): number[] {
    return this.#all("SELECT links.id FROM links JOIN tasks ON tasks.id = links.taskId WHERE links.projectId = ? AND tasks.state != 'done'", projectId).map((row) => row.id);
  }
  /**
   * Threads to settle in T3, or one of them. Each task of a thread has to be done, or the thread checked for it, in every project on the list.
   * One of these has to be news since the app last dealt with the thread. Never a coordinator's own.
   */
  due(threadId: string | null = null): Due[] {
    return this.#all(`SELECT links.threadId, max(finished.id) AS done, max(finished.at) AS doneAt, max(checked.id) AS checked, max(checked.at) AS lastAt, min(checked.at) AS checkedAt,
        sum(tasks.state != 'done') = 0 AND max(finished.id) > coalesce((SELECT finishedId FROM settled WHERE settled.threadId = links.threadId), 0) AS byDone
      FROM links JOIN projects ON projects.id = links.projectId JOIN tasks ON tasks.id = links.taskId
      LEFT JOIN finished ON finished.taskId = tasks.id LEFT JOIN checked ON checked.linkId = links.id
      WHERE links.threadId = coalesce(?, links.threadId) AND links.threadId NOT IN (SELECT threadId FROM known)
      GROUP BY links.threadId HAVING sum(tasks.state != 'done' AND checked.id IS NULL) = 0 AND (byDone OR max(checked.dealt = 0))`, threadId)
      .map(({ threadId, done, doneAt, checked, lastAt, checkedAt, byDone }) => (byDone
        ? { threadId, id: `${done}`, at: doneAt, done, checked, checkedAt: null }
        : { threadId, id: `c${checked}`, at: Math.max(doneAt ?? 0, lastAt), done: null, checked, checkedAt }));
  }
  /** The app settled it, or leaves it where it is, until a task of it gets done again or it's checked again. */
  dealt({ threadId, done, checked }: Due) {
    this.#write(() => {
      if (done !== null) this.#run("INSERT OR REPLACE INTO settled VALUES (?, ?)", threadId, done);
      this.#run("UPDATE checked SET dealt = 1 WHERE id <= ? AND linkId IN (SELECT id FROM links WHERE threadId = ?)", checked, threadId);
    });
  }
  /** The coordinator says that a thread's work so far is checked. Each time counts anew. */
  check(projectId: string, threadId: string): Task {
    return this.#write(() => {
      const link = this.#get("SELECT id, taskId FROM links WHERE projectId = ? AND threadId = ?", projectId, threadId);
      if (!link) throw noThread(threadId);
      this.#run("INSERT OR REPLACE INTO checked (linkId, at) VALUES (?, ?)", link.id, Date.now());
      return this.#task(projectId, link.taskId);
    });
  }
  /** A thread got more work at `at`, or failed at it. What was checked before that no longer counts, in any project. */
  worked(threadId: string, at: number) {
    this.#write(() => this.#run("DELETE FROM checked WHERE at <= ? AND linkId IN (SELECT id FROM links WHERE threadId = ?)", at, threadId));
  }
  /** When each linked thread of a project was last checked, by its link. Without those that have worked on since, as far as the app has seen. */
  checks(projectId: string): Map<number, number> {
    return new Map(this.#all("SELECT linkId, at FROM checked JOIN links ON links.id = checked.linkId WHERE projectId = ?", projectId).map(({ linkId, at }) => [linkId, at]));
  }
  questions(projectId: string): Question[] {
    return this.#all("SELECT * FROM questions WHERE projectId = ? ORDER BY id", projectId).map(questionOf);
  }
  decisions(projectId: string): Decision[] {
    return this.#all("SELECT id, text, at FROM decisions WHERE projectId = ? ORDER BY at, id", projectId);
  }

  /** The same `key` adds a task once, also when it's sent twice. */
  addTask(projectId: string, given: Partial<Task> & { title: string }, key: string | null = null): Task {
    return this.#write(() => {
      const before = key === null ? undefined : this.#get("SELECT * FROM tasks WHERE key = ? AND projectId = ?", key, projectId);
      if (before) return taskOf(before);
      const task = checked({ now: "", steps: [], stepsDone: 0, state: "todo", ...given });
      const added = taskOf(this.#get("INSERT INTO tasks (projectId, title, now, steps, stepsDone, state, byUser, key, revision, changedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?) RETURNING *",
        projectId, task.title, task.now, JSON.stringify(task.steps), task.stepsDone, task.state, given.byUser ? 1 : 0, key, Date.now()));
      this.#finish(added, "todo");
      return added;
    });
  }

  changeTask(projectId: string, id: number, change: Partial<Task>): Task {
    return this.#write(() => {
      const before = this.#task(projectId, id), task = checked({ ...before, ...change });
      const open = this.#get("SELECT id FROM questions WHERE taskId = ? AND state = 'open'", id);
      if (task.state === "done" && open) throw new Problem(`t${id} can't be done while q${open.id} is open. Close it first: coord close q${open.id}`);
      const changed = taskOf(this.#get("UPDATE tasks SET title = ?, now = ?, steps = ?, stepsDone = ?, state = ?, startedAt = NULL, revision = revision + 1, changedAt = ? WHERE id = ? RETURNING *",
        task.title, task.now, JSON.stringify(task.steps), task.stepsDone, task.state, Date.now(), id));
      this.#finish(changed, before.state);
      return changed;
    });
  }

  /** The user tapped Start. False if the task is no longer the one on their screen. */
  startTask(projectId: string, id: number, revision: number, at: number): boolean {
    return this.#write(() => this.#run(
      "UPDATE tasks SET state = 'working', startedAt = ?, revision = revision + 1, changedAt = ? WHERE id = ? AND projectId = ? AND revision = ? AND state = 'todo'",
      at, at, id, projectId, revision) > 0);
  }

  link(projectId: string, taskId: number, threadId: string, asked: string): Linked {
    return this.#write(() => {
      this.#task(projectId, taskId);
      if (this.#get("SELECT 1 FROM known WHERE projectId = ? AND threadId = ?", projectId, threadId)) throw new Problem("That's the coordinator's own thread. Link the threads that do the work.");
      const sentence = fit(asked, `sentence for --asked`, 300);
      // What was checked was its work for the other task.
      this.#run("DELETE FROM checked WHERE linkId IN (SELECT id FROM links WHERE projectId = ? AND threadId = ? AND taskId != ?)", projectId, threadId, taskId);
      return this.#get(`INSERT INTO links (projectId, taskId, threadId, asked) VALUES (?, ?, ?, ?)
        ON CONFLICT (projectId, threadId) DO UPDATE SET taskId = excluded.taskId, asked = excluded.asked, problem = NULL
        RETURNING id, taskId, threadId, asked, problem`, projectId, taskId, threadId, sentence);
    });
  }

  /** The server's last verdict, so `coord` can tell why a thread isn't on the page. */
  setProblem(linkId: number, problem: Linked["problem"]) {
    this.#write(() => this.#run("UPDATE links SET problem = ? WHERE id = ? AND problem IS NOT ?", problem, linkId, problem));
  }

  ask(projectId: string, taskId: number, given: { text: string; why: string; answers: string[]; link?: string | null; picture?: string | null }): Question {
    return this.#write(() => {
      const task = this.#task(projectId, taskId);
      if (task.state === "done") throw new Problem(`t${taskId} is done. Open it again first: coord change t${taskId} --state working`);
      const open = this.#get("SELECT id FROM questions WHERE taskId = ? AND state = 'open'", taskId);
      if (open) throw new Problem(`t${taskId} already has an open question, q${open.id}. To bring it back into the chat: coord ask q${open.id}. To ask something else, close it first: coord close q${open.id}`);
      const text = fit(given.text, "question", 300), why = fit(given.why, "reason for --why", 1000, { lines: true });
      const answers = given.answers.map((answer) => fit(answer, "answer", 60));
      if (answers.length < 2 || answers.length > 4) throw new Problem(`A question needs two to four --answer. You gave ${answers.length}.`);
      if (new Set(answers).size < answers.length) throw new Problem("The answers have to be different from each other.");
      const link = given.link ?? null, picture = given.picture ?? null;
      if (link !== null && !/^https?:\/\/[^\s/]/.test(link)) throw new Problem("The --link has to be a web address that starts with https:// or http://.");
      if (picture !== null && !isAbsolute(picture)) throw new Problem("The --picture has to be the full path of a file.");
      const asked = questionOf(this.#get("INSERT INTO questions (projectId, taskId, text, why, answers, link, picture, state, askedAt) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?) RETURNING *",
        projectId, taskId, text, why, JSON.stringify(answers), link, picture, Date.now()));
      const wrote = this.#lastWrote(projectId);
      if (wrote > asked.askedAt) this.#run("INSERT INTO shownAgain VALUES (?, ?, NULL)", asked.id, wrote);
      this.#pass(projectId, "question", asked.id);
      return asked;
    });
  }

  /** The open questions that have left the chat, because the talk moved on. They stay open, and the user finds them under their tasks. */
  away(projectId: string): Set<number> {
    return new Set(this.#all(`SELECT DISTINCT one.id FROM questions AS one JOIN passed ON questionId = one.id WHERE projectId = ? AND one.state = 'open' AND NOT ${ANSWERING}
      AND (cause IN ('words', 'question') OR cause IN (SELECT id FROM answers WHERE state IN ('held', 'sending', 'sent'))) ORDER BY one.id`, projectId).map((row) => row.id));
  }
  /** Puts an open question into the chat again, in the place of the one that's there. It's still the same question. */
  bringBack(projectId: string, id: number): Question {
    return this.#write(() => {
      const question = this.#question(projectId, id);
      if (question.state !== "open") throw new Problem(ended(question));
      this.#free(question, "it doesn't come back");
      const at = this.#fromNow(projectId), back = this.away(projectId).has(id) ? at : this.backAt(id);
      this.#run("DELETE FROM passed WHERE questionId = ?", id);
      this.#run("INSERT OR REPLACE INTO shownAgain VALUES (?, ?, ?)", id, at, back);
      this.#pass(projectId, "question", id);
      return question;
    });
  }
  /** The user wrote to the coordinator at this time. What was asked before leaves the chat, unless they're just answering it. */
  wrote(projectId: string, at: number) {
    if (at > 0 && at !== this.#lastWrote(projectId)) this.#write(() => {
      this.#run("INSERT OR REPLACE INTO lastWrote VALUES (?, ?)", projectId, at);
      // Nobody had noted this when one was brought back after it, because the app was off. So it did come from outside the chat.
      this.#run("UPDATE shownAgain SET back = at WHERE at > ? AND questionId IN (SELECT id FROM questions WHERE projectId = ? AND state = 'open' AND max(askedAt, coalesce(back, 0)) < ?)", at, projectId, at);
    });
    const away = this.away(projectId), past = this.questions(projectId).filter((one) => one.state === "open" && !away.has(one.id) && this.since(projectId, one) < at);
    if (past.length > 0) this.#write(() => { for (const { id } of past) this.#run(`INSERT OR IGNORE INTO passed SELECT id, 'words' FROM questions AS one WHERE id = ? AND NOT ${ANSWERING}`, id); });
  }
  /** From when on a question waits for the user: since it was asked or brought back, or since their answer was taken back or didn't get there. */
  since(projectId: string, { id, askedAt }: Question): number {
    const shown = this.#get("SELECT at FROM shownAgain WHERE questionId = ?", id)?.at ?? 0;
    const again = this.#get("SELECT endedAt FROM answers WHERE projectId = ? AND target = ? AND state IN ('undone', 'refused', 'dropped') ORDER BY endedAt DESC", projectId, `q${id}`)?.endedAt ?? 0;
    return Math.max(askedAt, shown, again);
  }
  /** When the coordinator last brought this question back from outside the chat, or null. */
  backAt = (id: number): number | null => this.#get("SELECT back FROM shownAgain WHERE questionId = ?", id)?.back ?? null;
  #lastWrote = (projectId: string): number => this.#get("SELECT at FROM lastWrote WHERE projectId = ?", projectId)?.at ?? 0;
  /** Now, but not before what the user last wrote, even if the clock was set back since. Or what's shown now would leave at once. */
  #fromNow = (projectId: string) => Math.max(Date.now(), this.#lastWrote(projectId));
  /** Takes the other open questions out of the chat. One that the user is just answering goes only for a newer question, and one that came after `saw` stays. */
  #pass(projectId: string, cause: string, except: number, saw = Infinity) {
    for (const one of this.questions(projectId)) if (one.state === "open" && one.id !== except && this.since(projectId, one) < saw)
      this.#run(`INSERT OR IGNORE INTO passed SELECT id, ? FROM questions AS one WHERE id = ? AND (? = 'question' OR NOT ${ANSWERING})`, cause, one.id, cause);
  }

  close(projectId: string, id: number, answer?: string): Question {
    return this.#write(() => {
      const question = this.#question(projectId, id);
      if (question.state !== "open") throw new Problem(ended(question));
      this.#free(question);
      const said = answer === undefined ? null : fit(answer, "answer", 1000, { lines: true });
      return questionOf(this.#get("UPDATE questions SET state = ?, answer = ?, endedAt = ? WHERE id = ? RETURNING *", said === null ? "closed" : "answered", said, Date.now(), id));
    });
  }

  decide(projectId: string, text: string, at: number): Decision {
    return this.#write(() => this.#get("INSERT INTO decisions (projectId, text, at) VALUES (?, ?, ?) RETURNING id, text, at", projectId, fit(text, "decision", 2000, { lines: true }), at));
  }

  remove(projectId: string, what: { task?: number; question?: number; decision?: number; thread?: string }): Removed {
    return this.#write(() => {
      if (what.task !== undefined) {
        const task = this.#task(projectId, what.task);
        for (const question of this.questions(projectId)) if (question.taskId === task.id) this.#free(question);
        this.#uncheck(task.id);
        const threads = this.#run("DELETE FROM links WHERE taskId = ?", task.id), questions = this.#run("DELETE FROM questions WHERE taskId = ?", task.id);
        this.#run("DELETE FROM finished WHERE taskId = ?", task.id);
        this.#run("DELETE FROM tasks WHERE id = ?", task.id);
        return { name: task.title, threads, questions };
      }
      if (what.question !== undefined) {
        const question = this.#question(projectId, what.question);
        this.#free(question);
        this.#run("DELETE FROM questions WHERE id = ?", question.id);
        return { name: question.text, threads: 0, questions: 0 };
      }
      if (what.decision !== undefined) {
        const row = this.#get("DELETE FROM decisions WHERE id = ? AND projectId = ? RETURNING text", what.decision, projectId);
        if (!row) throw new Problem(`There's no decision d${what.decision} in this project. See them all: coord --all`);
        return { name: row.text, threads: 0, questions: 0 };
      }
      this.#run("DELETE FROM checked WHERE linkId IN (SELECT id FROM links WHERE threadId = ? AND projectId = ?)", what.thread!, projectId);
      if (this.#run("DELETE FROM links WHERE threadId = ? AND projectId = ?", what.thread!, projectId) === 0) throw noThread(what.thread!);
      return { name: what.thread!, threads: 0, questions: 0 };
    });
  }

  /** Takes a tap. A question has to be open, and the first answer wins. */
  hold(answer: Pick<Answer, "id" | "projectId" | "target" | "what" | "label" | "due">, saw = Infinity): "held" | "same" | "other" {
    return this.#write(() => {
      const before = this.#get("SELECT label FROM answers WHERE target = ? AND state IN ('held', 'sending', 'sent')", answer.target);
      if (before) return before.label === answer.label && this.#open(answer.target) ? "same" : "other";
      if (!this.#open(answer.target)) return "other";
      this.#run("DELETE FROM answers WHERE target = ?", answer.target);
      this.#run("INSERT INTO answers (id, projectId, target, what, label, state, due) VALUES (?, ?, ?, ?, ?, 'held', ?)",
        answer.id, answer.projectId, answer.target, JSON.stringify(answer.what), answer.label, answer.due);
      const question = questionIn(answer.target);
      if (question !== null) this.#pass(answer.projectId, answer.id, question, saw);
      if (saw < Infinity) this.#sent(answer.projectId, answer.id, saw);
      return "held";
    });
  }

  /** One step of an answer. False if it isn't at `from` any more, so two programs can't both take it. */
  move(id: string, from: Answer["state"], to: Answer["state"], why: string | null = null): boolean {
    return this.#write(() => {
      const row = this.#get("UPDATE answers SET state = ?, why = ?, endedAt = ? WHERE id = ? AND state = ? RETURNING target, label", to, why, to === "sending" ? null : Date.now(), id, from);
      if (row && to === "sent") this.#run("UPDATE questions SET state = 'answered', answer = ?, endedAt = ? WHERE id = ? AND state = 'open'", row.label, Date.now(), questionIn(row.target));
      return row !== undefined;
    });
  }

  /** The ones on their way, and those that didn't get there. */
  answers(projectId?: string): Answer[] {
    return this.#all("SELECT * FROM answers WHERE state IN ('held', 'sending', 'refused', 'dropped') AND projectId = coalesce(?, projectId) ORDER BY due, id", projectId ?? null)
      .map((row) => ({ ...row, what: JSON.parse(row.what) }));
  }

  /** What was tapped for a target, from the tap on and also after it was sent. T3 needs a moment to take its request away. */
  taken(projectId: string, target: string): string | undefined {
    return this.#get("SELECT label FROM answers WHERE target = ? AND projectId = ? AND state IN ('held', 'sending', 'sent')", target, projectId)?.label;
  }

  /** Whether a message to a coordinator is one of these answers and not something the user wrote. `id` is T3's. */
  isAnswer(projectId: string, id: string): boolean {
    return this.#get("SELECT 1 FROM answers WHERE projectId = ? AND id = ?", projectId, id.split(":").at(-1)!) !== undefined;
  }

  /** When an answer goes out, or undefined if the message isn't one. */
  dueAt = (projectId: string, id: string): number | undefined => this.#get("SELECT due FROM answers WHERE projectId = ? AND id = ?", projectId, id.split(":").at(-1)!)?.due;

  /** The user pressed Send in the app at this time. Noted before the message goes out. `to` is the project, "<project>:h1" for a linked thread, or the team. */
  sending(to: string, id: string, at: number) {
    this.#write(() => this.#sent(to, id, at));
  }
  #sent(to: string, id: string, at: number) {
    this.#run("INSERT OR REPLACE INTO sendings VALUES (?, ?, ?)", to, id, at);
    this.#run("DELETE FROM sendings WHERE toId = ? AND rowid NOT IN (SELECT rowid FROM sendings WHERE toId = ? ORDER BY rowid DESC LIMIT ?)", to, to, SENDINGS);
  }
  /** When they pressed Send for a message or tapped an answer, as far as the app knows, or `at`. */
  sentWhen(to: string, { id, at }: { id: string; at: number }): number {
    return Math.min(at, this.#get("SELECT at FROM sendings WHERE toId = ? AND id = ?", to, id.split(":").at(-1)!)?.at ?? at);
  }
  /**
   * When the user wrote a message that T3 or a team shows, or 0 for one of these answers. T3 and the team only know when it got
   * there, and what was asked while it was on its way would count as asked before.
   */
  wroteWhen(to: string, { id, at }: { id: string; at: number }): number {
    return this.isAnswer(to, id) ? 0 : this.sentWhen(to, { id, at });
  }

  /** T3 refused Start for good. The next try has to look like another one to T3. */
  notStarted(projectId: string, id: number, revision: number) {
    this.#write(() => this.#run("UPDATE tasks SET revision = revision + 1 WHERE id = ? AND projectId = ? AND revision = ?", id, projectId, revision));
  }

  /** Looks for changes by other programs until the returned function is called. */
  watch(every = 500): () => void {
    let last = this.#version();
    const timer = setInterval(() => {
      let now: number;
      try { now = this.#version(); } catch { return; } // the next look can say it
      if (now === last) return;
      last = now;
      this.emit("change");
    }, every).unref();
    return () => clearInterval(timer);
  }

  /** Changes when another connection has written. */
  #version(): number {
    return (this.#db.prepare("PRAGMA data_version").get() as { data_version: number }).data_version;
  }

  #task(projectId: string, id: number): Task {
    const row = this.#get("SELECT * FROM tasks WHERE id = ? AND projectId = ?", id, projectId);
    if (row) return taskOf(row);
    const all = this.tasks(projectId).map((task) => `t${task.id}`);
    throw new Problem(`There's no task t${id} in this project. ${all.length === 0 ? "It has no tasks yet." : `Its tasks: ${all.join(", ")}.`} See them all: coord --all`);
  }

  /** Remembers that a task got done. A change to one that was done already is none of that. What was checked before a task got done or was opened again no longer counts. */
  #finish({ id, state, changedAt }: Task, before: State) {
    if ((state === "done") !== (before === "done")) this.#uncheck(id);
    if (state === "done" && before !== "done") this.#run("INSERT OR REPLACE INTO finished (taskId, at) VALUES (?, ?)", id, changedAt);
    if (state !== "done") this.#run("DELETE FROM finished WHERE taskId = ?", id);
  }

  #uncheck(taskId: number) {
    this.#run("DELETE FROM checked WHERE linkId IN (SELECT id FROM links WHERE taskId = ?)", taskId);
  }

  #question(projectId: string, id: number): Question {
    const row = this.#get("SELECT * FROM questions WHERE id = ? AND projectId = ?", id, projectId);
    if (!row) throw new Problem(`There's no question q${id} in this project. See them all: coord --all`);
    return questionOf(row);
  }

  #open(target: string): boolean {
    const id = questionIn(target);
    return id === null || this.#get("SELECT 1 FROM questions WHERE id = ? AND state = 'open'", id) !== undefined;
  }

  /** Refuses while an answer to it is on its way. */
  #free(question: Question, so = "it can't be closed or removed") {
    if (question.state !== "open") return;
    const row = this.#get("SELECT label FROM answers WHERE target = ? AND state IN ('held', 'sending')", `q${question.id}`);
    if (row) throw new Problem(`The user has just answered q${question.id} with "${row.label}", so ${so}. Their message is on its way.`);
  }

  /** Every change reads and writes in one go, so two writers at once lose nothing. */
  #write<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    let result: T;
    try {
      result = work();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.#writes++;
    this.emit("change");
    return result;
  }
  #all(sql: string, ...values: any[]): any[] {
    return this.#db.prepare(sql).all(...values).map((row) => ({ ...row }));
  }
  #get(sql: string, ...values: any[]): any {
    const row = this.#db.prepare(sql).get(...values);
    return row && { ...row };
  }
  #run(sql: string, ...values: any[]): number {
    return Number(this.#db.prepare(sql).run(...values).changes);
  }
}

const noThread = (threadId: string) => new Problem(`There's no linked thread ${threadId} in this project. See them all: coord --all`);
const ended = ({ id, answer }: Question) => `q${id} is already closed${answer === null ? "." : `, with "${answer}".`}`;
const questionIn = (target: string): number | null => (/^q\d+$/.test(target) ? Number(target.slice(1)) : null);

function checked(task: Pick<Task, "title" | "now" | "steps" | "stepsDone" | "state">) {
  const steps = task.steps.map((step) => fit(step, "step", 200));
  if (steps.length > 40) throw new Problem(`A task can have 40 steps. You gave ${steps.length}.`);
  if (!Number.isInteger(task.stepsDone) || task.stepsDone < 0 || task.stepsDone > steps.length) {
    throw new Problem(`${task.stepsDone} steps can't be done: this task has ${steps.length} step${steps.length === 1 ? "" : "s"}. Say how many are done with --steps-done.`);
  }
  return { title: fit(task.title, "title", 120), now: fit(task.now, "text for --now", 600, { lines: true, empty: true }), steps, stepsDone: task.stepsDone, state: task.state };
}
