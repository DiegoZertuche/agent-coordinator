// The command coordinators keep their list with. It works on the app's own data and never talks to T3.
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { lineOf, Problem, type Board, type Question, type State, type Task } from "./board.ts";
import { config } from "./config.ts";
import { Files } from "./files.ts";
import { Messages, type Message } from "./messages.ts";
import { clip as short, day, ENDED, latest, minute, part, purposeOf, titleOf, type Page } from "./render.ts";
import { quoted } from "./starter.ts";
import { Store, type Project } from "./store.ts";
import type { Wrote } from "./written.ts";
import { lineFor, picksOf, settled, suggest, withdraw } from "./suggest.ts";
import { readThreadId } from "./thread-id.ts";

/** `thread` is the T3 thread it was called from, as T3 says it. */
type Io = { cwd: string; dir: string; thread?: string; name: string; stdin(): Promise<string>; print(text: string): void; fail(text: string): void; /** How long it waits while another program has the data. */ patience?: number };
type Use = { form: string; what: string; example: string; options: Record<string, "one" | "many" | "flag"> };

export const USES: Record<string, Use> = {
  add: {
    form: `add "<title>" [--now "<what's happening>"] [--step "<step>"]… [--steps-done <number>] [--working]`,
    what: "Adds a task. The title is what the user sees in their list, so a few plain words. Without --working it goes under To do.",
    example: `add "Reminder emails" --now "Writing the first version." --step "Write the email" --step "Try it on a real booking" --working`,
    options: { now: "one", step: "many", "steps-done": "one", working: "flag" },
  },
  change: {
    form: `change <task> [--title "<title>"] [--now "<what's happening>"] [--step "<step>"]… [--steps-done <number>] [--state todo|working|done]`,
    what: "Changes only what you give. --step replaces the whole list of steps. A task with an open question shows as needing the user by itself.",
    example: `change t1 --now "Trying it on a real booking." --steps-done 1`,
    options: { title: "one", now: "one", step: "many", "steps-done": "one", state: "one" },
  },
  link: {
    form: `link <task> <thread ID or link> --asked "<one sentence>"`,
    what: "Shows a thread under a task. The sentence tells the user what the thread was asked to do. Again for the same thread changes its sentence or moves it to another task.",
    example: `link t1 mcp:launch:8dcb --asked "Write a short reminder for people with a booking."`,
    options: { asked: "one" },
  },
  checked: {
    form: "checked <thread ID or link>",
    what: "Says that you've checked a thread's work and it's right. The app then settles the thread in T3 as soon as nothing is open there, so T3 stops listing it. Its task stays as it is until you change it. Say it for each thread, and again once you've checked more work. Say it before you send the thread more work.",
    example: "checked mcp:launch:8dcb",
    options: {},
  },
  ask: {
    form: `ask <task> "<question>" --why "<reason and what you recommend>" --answer "<answer>" --answer "<answer>" [--link <web address>] [--picture <file>]`,
    what: "Asks the user, with two to four short answers they can tap. Then end your reply with the line it prints. Ask one thing at a time: the chat shows only the newest question, and only until the user writes something or answers another one. After that it stays open under its task. Only if you need the answer now, bring it back with its ID alone, such as ask q1. Something ready for review or a failure you can't fix is a question too. A picture has to be inside the project's folder or a worktree of it.",
    example: `ask t1 "When should reminders go out?" --why "I'd take the day before, so people can still change plans." --answer "The day before" --answer "That morning"`,
    options: { why: "one", answer: "many", link: "one", picture: "one" },
  },
  close: {
    form: `close <question> [--answer "<what they said>"]`,
    what: "Closes a question that the user answered in T3, or that is no longer needed. A tap on the page closes it by itself. To change a question, close it and ask again.",
    example: `close q1 --answer "The day before"`,
    options: { answer: "one" },
  },
  decide: {
    form: `decide "<decision>" [--on <date>]`,
    what: "Notes something the user decided, with today's date unless you give another one.",
    example: `decide "Reminders go out only to people who agreed to emails." --on 2026-12-24`,
    options: { on: "one" },
  },
  suggest: {
    form: `suggest <ways|project|checklists> "<question>" --why "<reason>" [--old "<line as it is now>"] [--new "<new wording>"] [--under "<heading>"] [--after "<line>"]`,
    what: "Suggests a change to ways-of-working.md, to your own project.md or to checklists.md. Give --old and --new to change a line, only --new with --under to add one, only --old to take one out. The user sees the whole change on a card, and it counts only after they tap it in the app. If they say yes in the chat, ask them to tap the card. After that the app changes the file and tells you.",
    example: `suggest checklists "Add a check for phones?" --why "Two pages broke on a phone." --under "Checking finished work" --new "Look at it at phone size too"`,
    options: { why: "one", old: "one", new: "one", under: "one", after: "one" },
  },
  tell: {
    form: `tell <project> "<message>"`,
    what: "Writes to another project's coordinator, up to 2,000 characters. It gets your message as a request from you, not from the user, when it's free. An answer comes to you in the same way. Only a project's own coordinator can do this. After six messages between the same two, the user has to write to one of you before you can go on.",
    example: `tell Postcard "Which day does the January issue go out? I need it for the banner."`,
    options: {},
  },
  remove: {
    form: "remove <task, question, decision, suggestion or thread ID>",
    what: "Takes out something added by mistake, or a suggestion that's no longer needed. A finished task isn't a mistake: use change with --state done. For a file that was changed by hand, such as k1, it notes that you've dealt with it. Nothing in T3 is touched.",
    example: "remove t3",
    options: {},
  },
};
const STATES: Record<string, string> = { todo: "to do", working: "working", done: "done" };
const LATEST = { answers: 3, done: 5, decisions: 15, messages: 5 };
/** How much of a long message to a thread comes with the next command. */
const PART = 1000;

const shown = ([title, lines]: [string, string[]]) => `${title}\n${lines.join("\n")}`;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const under = (text: string) => text.replaceAll("\n", "\n      ");

/** Whether another program had the data for longer than this one waits. */
const isLocked = (error: unknown) => ((error as { errcode?: number }).errcode ?? 0) % 256 === 5; // SQLITE_BUSY, with what SQLite may add to it

/** Runs one command. Gives the exit code. The data is opened only for a command that works on it. */
export async function run(args: string[], io: Io): Promise<0 | 1> {
  let store: Store | null = null, stored = false;
  try {
    const asked = await understand(args, io);
    if (typeof asked === "string") { io.print(asked); return 0; }
    // Nothing else stands still while this waits. SQLite has no queue, so on a busy Mac the turn of a program can be long in coming.
    store = new Store(io.dir, { patience: io.patience ?? 30_000 });
    store.board.once("change", () => { stored = true; });
    // Read before the command, which may take a thread off the list, and with it what was written there.
    const own = speaks(store, io), news = own ? store.written.news(own.id) : [];
    const said = act(asked, store, io, news);
    // The app writes the files too, when it runs. What the command did is stored either way.
    const files = new Files({ store, coord: quoted(join(io.dir, "coord")) });
    for (const { projectId } of store.pages.homes()) try { files.writeLists(projectId); } catch {}
    io.print(said + newsOf(store, io, own, news));
    return 0;
  } catch (error) {
    if (isLocked(error)) {
      io.fail(stored ? `That's stored, but the app's data was too busy to say more. Don't run it again. See it with ${io.name}` : "The app's data was busy, so nothing was changed. Run the same command again.");
      return stored ? 0 : 1;
    }
    if (!(error instanceof Problem)) throw error;
    // The path it was called by, so the reader can copy the line.
    io.fail(error.message.replaceAll(": coord", `: ${io.name}`));
    return 1;
  } finally {
    store?.close();
  }
}

/** What the user wrote to the coordinator's threads since it last ran a command. It comes along here, so that nothing has to wake it for that. */
function newsOf(store: Store, io: Io, own: Project | null, unread: Wrote[]): string {
  let news: Wrote[] = [];
  // The command is done by now. What can't be noted as told comes along with the next one.
  try { news = store.written.tell(unread); } catch (error) { if (!isLocked(error)) throw error; }
  if (own === null || news.length === 0) return "";
  const links = new Set(store.board.links(own.id).map(({ id }) => id)), checks = store.board.checks(own.id);
  const lines = news.map(({ linkId, threadId, at, text }) => `The user wrote to your thread ${threadId} on ${minute(at)}: ${under(part(text, links.has(linkId) ? `All of it: ${io.name} --all` : "All of it is in that thread in T3.", PART))}`);
  const again = news.some(({ linkId, at }) => links.has(linkId) && !(checks.get(linkId)! > at));
  return `\n\n${lines.join("\n")}\nThe thread answers them itself. This is only so that you know.${again ? " If you had checked its work before that, check it again." : ""}`;
}

type Asked = { command: string; given: Awaited<ReturnType<typeof read>>; wrong(what: string): Problem };
/** What was asked for, or the text for someone who only needs help. */
async function understand(args: string[], io: Io): Promise<Asked | string> {
  // From another folder it's natural to say the project first, before the command.
  const [option, said] = /^--project(?:=([^]*))?$/.exec(args[0] ?? "") ?? [], rest = args.slice(said === undefined ? 2 : 1);
  if (option && rest.length > 0) args = [rest[0], `--project=${said ?? args[1]}`, ...rest.slice(1)];
  const { name } = io, first = args[0];
  const command = first !== undefined && !/^--(all|project|help)(=|$)/.test(first) ? first : "";
  const use = USES[command];
  const wrong = (what: string) => new Problem(use ? `${what}\nLike this: ${name} ${use.form}` : what);
  const unknown = (word: string) => new Problem(`There's no command called ${word}. The commands are: ${Object.keys(USES).join(", ")}, help. Explain one: coord help add`);
  if (command === "help" || args.includes("--help")) {
    const about = command === "help" ? args[1] : command;
    if (!about || about.startsWith("--")) return help(name);
    if (!Object.hasOwn(USES, about)) throw unknown(about);
    return `${name} ${USES[about].form}\n\n${USES[about].what}\nAny one text can be -, which reads it from standard input.\n\nFor example: ${name} ${USES[about].example}`;
  }
  if (command !== "" && !Object.hasOwn(USES, command)) throw unknown(command);

  const given = await read(command === "" ? args : args.slice(1), { ...(OWN.includes(command) ? {} : { project: "one" }), ...(use ? use.options : { all: "flag" }) }, `coord${command && ` ${command}`}`, wrong, io);
  return { command, given, wrong };
}

/** `news` is what the user wrote that this coordinator hasn't seen yet. */
function act({ command, given, wrong }: Asked, store: Store, io: Io, news: Wrote[]): string {
  const { name } = io;
  const { board } = store, project = SPEAKS[command] ? speaker(store, io, SPEAKS[command]) : find(store, io, given.one.project, command), id = project.id;
  // A worker sits in the project's folder too, and another coordinator could go there.
  if (command === "suggest" && io.thread !== undefined && io.thread !== project.threadId) throw new Problem("Only this project's coordinator can suggest a change. If you work for it, tell it what you'd change.");
  const texts = (names: string[]) => {
    const [extra] = given.texts.slice(names.length);
    if (extra !== undefined) throw wrong(`That's one text too many: ${extra}. Put quotes around each text.`);
    const missing = names[given.texts.length];
    if (missing !== undefined) throw wrong(`coord ${command} needs ${missing}.`);
    return given.texts;
  };
  const number = (text: string, kind: "t" | "q", name: string) => {
    const found = new RegExp(`^${kind}(\\d+)$`).exec(text);
    if (!found) throw wrong(`coord ${command} needs a ${name}, such as ${kind}1. This isn't one: ${text}.`);
    return Number(found[1]);
  };
  const needs = (option: string) => {
    if (given.one[option] === undefined) throw wrong(`coord ${command} needs --${option}.`);
    return given.one[option];
  };
  const task = () => {
    const change: Partial<Task> = {};
    if (given.one.title !== undefined) change.title = given.one.title;
    if (given.one.now !== undefined) change.now = given.one.now;
    if (given.many.step) change.steps = given.many.step;
    if (given.one["steps-done"] !== undefined) {
      if (!/^\d+$/.test(given.one["steps-done"])) throw wrong("--steps-done needs a number.");
      change.stepsDone = Number(given.one["steps-done"]);
    }
    if (given.one.state !== undefined) {
      if (!Object.hasOwn(STATES, given.one.state)) throw wrong("--state can be todo, working or done.");
      change.state = given.one.state as State;
    }
    return change;
  };

  switch (command) {
    case "":
      texts([]);
      return overview(project, store, name, given.flags.has("all"), speaks(store, io)?.id === id, news);
    case "add": {
      const [title] = texts(["a title"]);
      const made = board.addTask(id, { ...task(), title, state: given.flags.has("working") ? "working" : "todo" });
      return `Added t${made.id} ${made.title} [${STATES[made.state]}].`;
    }
    case "change": {
      const which = number(texts(["a task, such as t1"])[0], "t", "task"), change = task();
      if (Object.keys(change).length === 0) throw wrong("Say what to change.");
      const after = board.changeTask(id, which, change), done = `steps done ${after.stepsDone} of ${after.steps.length}`;
      const parts = Object.keys(change).map((key) => (key === "state" ? `state ${after.state}` : key === "stepsDone" ? done : key));
      return `Changed t${which}: ${parts.join(", ")}.`;
    }
    case "link": {
      const [on, thread] = texts(["a task, such as t1", "a thread's ID or link"]), which = number(on, "t", "task"), found = readThreadId(thread);
      if (!found) throw wrong("That isn't a thread ID or a link to a thread in T3.");
      board.link(id, which, found.threadId, needs("asked"));
      return `Linked to t${which}. The page shows it once T3 confirms that it's in this project. If it doesn't, coord says why.`;
    }
    case "checked": {
      const [thread] = texts(["a thread's ID or link"]), found = readThreadId(thread);
      if (/^t\d+$/.test(thread)) throw new Problem("That's a task. Name the thread whose work you checked. See them all: coord --all");
      if (!found) throw wrong("That isn't a thread ID or a link to a thread in T3.");
      const task = board.check(id, found.threadId);
      return `Noted that ${found.threadId} is checked. The app settles it in T3 once nothing is open there. t${task.id} stays as it is.\nIf the thread gets more work, check that too and say it again.`;
    }
    case "ask": {
      const before = board.away(id), again = /^q\d+$/.test(given.texts[0] ?? "");
      const say = (question: Question) => `End your reply with exactly this line, so it's in T3 too:\n\n${lineOf(question)}\n\nThere's no answer yet. When the user answers, you get a message such as "${board.tasks(id).find((entry) => entry.id === question.taskId)!.title}: ${question.answers[0]}".`;
      if (again) {
        if (given.texts.length > 1 || Object.keys(given.one).some((option) => option !== "project") || given.many.answer) throw wrong(`A question never changes. To change ${given.texts[0]}, close it and ask again.`);
        const question = board.bringBack(id, number(given.texts[0], "q", "question")), left = leftOf(store, id, name, before);
        return `q${question.id} is back in the chat, as it was asked.${store.isArchived(id) ? ` ${LATER}` : ""}\n${say(question)}${left && `\n\n${left}`}`;
      }
      const [on, text] = texts(["a task, such as t1", "a question"]), which = number(on, "t", "task");
      const question = board.ask(id, which, { text, why: needs("why"), answers: given.many.answer ?? [], link: given.one.link, picture: given.one.picture && pictureAt(resolve(io.cwd, given.one.picture)) });
      const left = leftOf(store, id, name, before), two = [...board.away(id)].some((one) => !before.has(one));
      return `Asked as q${question.id}. ${store.isArchived(id) ? LATER : "The card is on the user's page."}\n${say(question)}${unseen(store.folders(id), question, name)}${left && `\n\n${two ? "Ask one thing at a time. " : ""}${left}`}${unchecked(board, id, which, name)}`;
    }
    case "close": {
      const question = board.close(id, number(texts(["a question, such as q1"])[0], "q", "question"), given.one.answer);
      return `Closed q${question.id}${question.answer === null ? "" : ` with "${question.answer}"`}.`;
    }
    case "decide": {
      const [text] = texts(["a decision"]);
      const { id: made, at } = board.decide(id, text, given.one.on === undefined ? Date.now() : dateOf(given.one.on, wrong));
      return `Noted d${made}, ${day(at)}.`;
    }
    case "suggest": {
      const [page, question] = texts(["ways, project or checklists", "a question"]);
      if (!["ways", "project", "checklists"].includes(page)) throw wrong(`coord suggest needs ways, project or checklists first. This isn't one: ${page}.`);
      const made = suggest(store, id, page as Page, { question, why: needs("why"), ...given.one }), [tap] = picksOf(made), title = titleOf(made.page, project.name);
      const did = made.old === null ? "add a line to" : made.new === null ? "take a line out of" : "change a line in", sees = made.old === null ? "the new line" : made.new === null ? "that line struck through" : "both wordings";
      return `Suggested s${made.id}: ${did} ${title}${made.heading === null ? "" : `, under “${made.heading}”`}.\n${store.isArchived(id) ? LATER : `The user sees ${sees}.`} Nothing changes until they tap ${tap}.\nEnd your reply with this line:\n\n${lineFor(made)}\n\nOnly the tap counts. If the user says yes here in the chat, ask them to tap the card.`;
    }
    case "tell": {
      const [to, text] = texts(["a project's name", "a message"]), messages = new Messages(store), others = store.projects().filter((other) => other.id !== id), away = store.archived(), reach = others.filter((other) => !away.has(other.id));
      const now = named(store, to), wrote = messages.named(id, to), other = now?.id ?? wrote;
      if (now && wrote && now.id !== wrote) {
        const { name } = others.find((one) => one.id === wrote)!;
        throw new Problem(`The ${now.name} that wrote to you is called ${name} now, and another project is called ${now.name}. To answer, write to ${name}. If you mean the other one, ask the user to tell it.`);
      }
      if (other === undefined) throw new Problem(reach.length === 0 ? "There's no other project on the list." : `There's no project called ${to} on the list. You can reach: ${reach.map((one) => one.name).join(", ")}.`);
      const { toName } = messages.send(id, other, text);
      return `Sent to ${toName}. Its coordinator gets it as soon as it's free, or once the app runs again. coord shows whether it has arrived.\nIf you asked something, the answer comes later as a message of its own. Don't wait for it: end your turn, and say who you asked.`;
    }
    default: {
      const [what] = texts(["a task, question, decision, suggestion or thread ID"]), [, kind, n] = /^([tqdsk])(\d+)$/.exec(what) ?? [];
      if (kind === "s") return `Took back ${what} “${withdraw(store, id, Number(n))}”. The user no longer sees it.`;
      if (kind === "k") return `Noted that ${what} is dealt with. The copy stays in ${settled(store, id, Number(n))}.`;
      if (kind === undefined) {
        const found = readThreadId(what);
        if (!found) throw wrong("That isn't a task, question, decision, suggestion or thread ID.");
        board.remove(id, { thread: found.threadId });
        return "Removed the thread from this project's page. It's untouched in T3.";
      }
      const gone = board.remove(id, kind === "t" ? { task: Number(n) } : kind === "q" ? { question: Number(n) } : { decision: Number(n) });
      if (kind !== "t") return `Removed ${what} "${gone.name}"`;
      const parts = [...(gone.threads ? [count(gone.threads, "thread")] : []), ...(gone.questions ? [count(gone.questions, "question")] : [])];
      const threads = gone.threads === 0 ? "" : gone.threads === 1 ? " The thread itself is untouched in T3." : " The threads themselves are untouched in T3.";
      return `Removed ${what} ${gone.name}${parts.length ? `, with ${parts.join(" and ")}` : ""}.${threads}`;
    }
  }
}

/** What a coordinator hears instead of what the user sees, while they have put its project away. */
const LATER = "The user has archived this project, so they see this once it's back.";

type Given = { texts: string[]; one: Record<string, string>; many: Record<string, string[]>; flags: Set<string> };

/** Every option takes the next word as it is, so an answer such as -n works. A word with spaces is always text. */
async function read(args: string[], options: Use["options"], command: string, wrong: (what: string) => Problem, io: Io): Promise<Given> {
  const given: Given = { texts: [], one: {}, many: {}, flags: new Set() };
  let piped = false;
  const text = async (word: string) => {
    if (word !== "-") return word;
    if (piped) throw new Problem("Only one text can be -, because there's one standard input.");
    piped = true;
    return io.stdin();
  };
  for (let i = 0; i < args.length; i++) {
    const [, name, value] = /^--([a-z][a-z-]*)(?:=([^]*))?$/.exec(args[i]) ?? [];
    if (name === undefined) {
      given.texts.push(await text(args[i]));
      continue;
    }
    if (!Object.hasOwn(options, name)) throw wrong(`${command} has no --${name}.`);
    if (options[name] === "flag") {
      given.flags.add(name);
      continue;
    }
    const next = value ?? args[++i];
    if (next === undefined || (value === undefined && next.startsWith("--") && Object.hasOwn(options, next.slice(2)))) throw wrong(`--${name} needs a text after it.`);
    if (options[name] === "many") (given.many[name] ??= []).push(await text(next));
    else if (given.one[name] !== undefined) throw wrong(`--${name} is there twice.`);
    else given.one[name] = await text(next);
  }
  return given;
}

/** These have no --project, so nobody uses them for another project. */
const OWN = ["checked", "suggest", "tell"];
/** What only a coordinator itself can say, so there's no other project to name. And what anyone else hears. */
const SPEAKS: Record<string, string> = {
  tell: "Only a coordinator can write to another one, from its own thread or its own folder. If you work for one, tell it what you need.",
  checked: "Only a coordinator can say that work is checked, from its own thread or its own folder. If you work for one, tell it that you're done.",
};

const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };

const isIn = (here: string, at: string | null) => at !== null && (here === real(at) || here.startsWith(real(at) + sep));
function named(store: Store, name: string): Project | undefined {
  const all = store.projects(), same = all.filter((project) => project.name.toLowerCase() === name.trim().toLowerCase());
  return all.find((project) => project.name === name.trim()) ?? (same.length === 1 ? same[0] : undefined);
}

/** The project whose coordinator runs this. T3 gives every thread its ID, so it isn't taken for a worker in the same folder. Outside T3 only a folder that no worker uses can tell. */
function speaker(store: Store, { cwd, thread }: Io, no = SPEAKS.tell): Project {
  const all = store.projects(), here = real(cwd), places = (project: Project) => store.folders(project.id);
  if (thread === undefined) {
    const found = all.find((project) => { const { folder, home } = places(project); return isIn(here, home) && !isIn(here, folder); });
    if (found) return found;
  }
  const own = all.find((project) => project.threadId === thread);
  if (!own) throw new Problem(no);
  const inside = (project: Project) => { const { folder, home } = places(project); return isIn(here, folder) || isIn(here, home); };
  const other = inside(own) ? undefined : all.find(inside);
  if (other) throw new Problem(`You're in the folder of ${other.name}, and this thread is the coordinator of ${own.name}. Run it in your own folder.`);
  return own;
}
function speaks(store: Store, io: Io): Project | null {
  try {
    return speaker(store, io);
  } catch (error) {
    if (error instanceof Problem) return null;
    throw error;
  }
}

/** By name, or by the folder: the project's own, its coordinator's, or one inside them. */
function find(store: Store, { cwd }: Io, name: string | undefined, command: string): Project {
  const all = store.projects(), names = all.map((project) => project.name).join(", ");
  if (all.length === 0) throw new Problem("There are no projects on the list yet. The user adds one with npm run add, in the app's own folder.");
  if (name !== undefined) {
    const found = named(store, name);
    if (!found) throw new Problem(`There's no project called ${name} on the list (${names}).`);
    return found;
  }
  const here = real(cwd), unknown: string[] = [];
  const fits = all.filter((project) => {
    const { folder, home } = store.folders(project.id);
    if (folder === null && home === null) unknown.push(project.name);
    return isIn(here, folder) || isIn(here, home);
  });
  if (fits.length === 1) return fits[0];
  // Suggesting has no --project, so nobody suggests for another project.
  const which = command === "suggest" ? "Run it in your own folder." : undefined;
  if (fits.length > 1) throw new Problem(`This folder belongs to ${fits.length} projects: ${fits.map((project) => project.name).join(", ")}. ${which ?? `Say which one: coord ${command && `${command} … `}--project ${quoted(fits[0].name)}`}`);
  if (unknown.length > 0) throw new Problem(`The app hasn't noted the folder of ${unknown.join(", ")} yet. It does when it runs. ${which ?? "Until then, say which one: coord --project <name>"}`);
  throw new Problem(`This folder doesn't belong to a project on the list (${names}). ${which ?? "Say which one: coord --project <name>"}`);
}

/** The open questions that aren't in the chat any more, in one line. `before` are those that weren't there already. Nobody can answer now what the user put away. */
function leftOf(store: Store, projectId: string, name: string, before?: Set<number>): string {
  const away = store.board.away(projectId), [first, ...more] = away, how = store.isArchived(projectId) ? "" : ` Only if you need ${more.length ? "an" : "its"} answer now: ${name} ask q${first}`;
  return first === undefined ? "" : `Still open, but no longer in the chat: ${[...away].map((id) => `q${id}${before === undefined || before.has(id) ? "" : " (left just now)"}`).join(", ")}.${how}`;
}

function pictureAt(path: string): string {
  if (!existsSync(path) || !statSync(path).isFile()) throw new Problem(`There's no file ${path}.`);
  if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) throw new Problem("A picture has to be a PNG, JPEG, GIF or WebP file.");
  return path;
}

/** The page shows no picture from elsewhere. The project's worktrees are known only to T3, so this is a warning. */
function unseen({ folder, home }: { folder: string | null; home: string | null }, { id, picture }: { id: number; picture: string | null }, name: string): string {
  const roots = [folder, home].filter((root) => root !== null);
  if (picture === null || roots.length === 0 || roots.some((root) => real(picture).startsWith(real(root) + sep))) return "";
  return `\n\nThe page can only show pictures inside ${roots[0]} or a worktree of it. This one is outside, so the user may see only its name. If so, copy it there, take the question back with ${name} remove q${id}, and ask again.`;
}

/** A reminder that costs no turn. Work that's ready for the user has been checked by then, and the question may also be about something else. */
function unchecked(board: Board, projectId: string, taskId: number, name: string): string {
  const checks = board.checks(projectId), left = board.links(projectId).filter((link) => link.taskId === taskId && link.problem === null && !checks.has(link.id));
  return left.length === 0 ? "" : `\n\nIf you've checked the work of ${left.length === 1 ? "its thread" : "one of its threads"}, say so, and T3 stops listing it: ${name} checked ${left.length === 1 ? left[0].threadId : "<thread ID>"}`;
}

function dateOf(text: string, wrong: (what: string) => Problem): number {
  const [, year, month, date] = (/^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? []).map(Number);
  const at = new Date(year, month - 1, date, 12).getTime();
  if (Number.isNaN(at) || day(at) !== text) throw wrong("--on needs a date, such as 2026-12-24.");
  if (text > day(Date.now())) throw new Problem(`${text} is still ahead. A decision has the date it was made.`);
  return at;
}

function help(name: string): string {
  return `The page where the user follows this project shows what you keep here: tasks, the threads that work on them, questions and decisions.
${name} alone prints all of it. That's enough to pick the work up again, for example after a compaction.

Commands:
${Object.values(USES).map((use) => `  ${name} ${use.form}\n      ${use.what}`).join("\n")}
  ${name} --all
      Prints everything, also finished tasks, old questions and old decisions.

IDs: t1 is a task, q1 a question, d1 a decision, s1 a suggested change. A thread has its ID from T3.
Any one text can be -, which reads it from standard input. Use that for long text or text with quotes.
The project is found by the folder you're in. From another folder, add --project <name>. That doesn't work with ${OWN.slice(0, -1).join(", ")} and ${OWN.at(-1)}, which are only for your own project.
One command with an example: ${name} help ask`;
}

/** Everything a coordinator needs that has lost its memory. What isn't printed is counted. `own` is false for anyone else who looks. */
function overview(project: Project, store: Store, name: string, all: boolean, own: boolean, news: Wrote[]): string {
  const { board, pages } = store, away = store.archived(), others = own && !away.has(project.id) ? store.projects().filter((other) => other.id !== project.id && !away.has(other.id)) : [];
  // What hasn't arrived yet is still on its way to this one, so it can't be read here first.
  const messages = own ? new Messages(store).of(project.id).filter((one) => one.fromId === project.id || one.state === "arrived") : [], said = all ? messages : messages.slice(-LATEST.messages);
  const written = store.written.of(project.id), isNew = new Set(own ? news.map(({ id }) => id) : []), wrote = written.filter(({ id }, i) => all || isNew.has(id) || i >= written.length - LATEST.messages);
  const clip = (text: string) => (all ? text : short(text));
  const state = (one: Message) => ({ arrived: "arrived", waiting: "not there yet", dropped: "not delivered, because one of you was taken off the list" })[one.state];
  const reach: [string, string[]] = ["OTHER PROJECTS", others.length === 0 ? [] : [
    ...others.map((other) => { const what = purposeOf(pages.current("project", other.id)?.body ?? ""); return what ? `${other.name}: ${clip(what)}` : other.name; }),
    `Ask or tell one of them something: ${name} tell ${quoted(others[0].name)} "<message>"`,
  ]];
  const suggestions = pages.suggestions(project.id), kept = pages.kept(project.id);
  const tasks = board.tasks(project.id), links = board.links(project.id), checks = board.checks(project.id), questions = board.questions(project.id), decisions = board.decisions(project.id);
  const intro = `${project.name}: what the user sees on their page. Keep it true.${away.has(project.id) ? `\n${LATER}` : ""}`, next = `Next: ${name} help`;
  if (tasks.length + decisions.length + suggestions.length + kept.length + messages.length === 0) return `${intro}\n\nNothing here yet. Add the first task: ${name} add "<title>" --now "<what's happening>"\n${others.length === 0 ? "" : `\n${shown(reach)}\n\n`}${next}`;
  const open = questions.filter((question) => question.state === "open"), onTheWay = new Map(board.answers(project.id).filter(({ state }) => state === "held" || state === "sending").map((answer) => [answer.target, answer.label]));
  const titled = (question: Question) => `t${question.taskId} ${tasks.find((task) => task.id === question.taskId)?.title}`;
  const waits = (task: Task) => open.some((question) => question.taskId === task.id);
  const full = (task: Task) => [
    `t${task.id}  ${task.title} [${waits(task) ? "needs the user" : STATES[task.state]}]`,
    ...(task.byUser ? ["    Added by the user on the page."] : []),
    ...(task.startedAt === null ? [] : [`    The user tapped Start on ${minute(task.startedAt)}. You haven't changed it since.`]),
    ...(task.now ? [`    Now: ${under(task.now)}`] : []),
    ...(task.steps.length ? [`    Steps: ${task.stepsDone} of ${task.steps.length} done. ${task.steps.map((step, i) => (i < task.stepsDone ? `✓ ${step}` : step)).join(" · ")}`] : []),
    ...links.filter((link) => link.taskId === task.id).flatMap((link) => [
      `    Thread ${link.threadId}: ${link.asked}`,
      ...(checks.has(link.id) && task.state !== "done" ? [`      Checked ${minute(checks.get(link.id)!)}.`] : []),
      ...(link.problem === "elsewhere" ? ["      Not on the page: T3 says this thread isn't in this project."] : link.problem === "gone" ? ["      Not on the page: T3 no longer has this thread."] : link.problem === "team" ? [`      Not on the page: this is an agent of a team. Only the team gives it work. Take it off: ${name} remove ${link.threadId}`] : []),
    ]),
  ].join("\n");

  const answered = questions.filter((question) => question.state !== "open").sort((a, b) => b.endedAt! - a.endedAt! || b.id - a.id);
  const done = tasks.filter((task) => task.state === "done").sort((a, b) => b.changedAt - a.changedAt || b.id - a.id);
  const rank = (task: Task) => (waits(task) ? 0 : task.state === "working" ? 1 : 2);
  const active = tasks.filter((task) => task.state !== "done").sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  const answers = all ? answered : answered.slice(0, LATEST.answers), finished = all ? done : done.slice(0, LATEST.done), noted = all ? decisions : decisions.slice(-LATEST.decisions);
  const parts: [string, string[]][] = [
    ["NEEDS THE USER", open.map((question) => {
      const answer = onTheWay.get(`q${question.id}`);
      return `q${question.id}  ${lineOf(question)}\n    For ${titled(question)}. Asked ${minute(question.askedAt)}. ${answer === undefined ? "No answer yet." : `The user has just answered "${answer}". Their message is on its way.`}\n    Why: ${under(question.why)}`;
    }).concat(leftOf(store, project.id, name) || [])],
    ["CHANGED BY HAND", kept.map((one) => `k${one.id}  ${one.name}. The changed text is in ${one.file}. Bring in what's missing, then: ${name} remove k${one.id}`)],
    ["SUGGESTED CHANGES", (all ? suggestions : latest(suggestions)).map((one) => `s${one.id}  ${one.question} (${titleOf(one.page, project.name)}) ${ENDED[one.state]}`)],
    [all ? "ANSWERS" : "LATEST ANSWERS", answers.map((question) => `q${question.id}  ${question.text} → ${question.answer === null ? "closed without an answer" : `"${under(question.answer)}"`} (${titled(question)}, ${minute(question.endedAt!)})`)],
    ["TASKS", active.map(full)],
    [all ? `DONE (${done.length})` : `DONE (${done.length}, titles only)`, finished.map((task) => (all ? full(task) : `t${task.id}  ${task.title}`))],
    ["DECISIONS", noted.map((decision) => `d${decision.id}  ${day(decision.at)}  ${under(decision.text)}`)],
    ["THE USER WROTE TO YOUR THREADS", wrote.map((one) => `${one.threadId}, ${minute(one.at)}: ${under(all ? one.text : part(one.text, `All of it: ${name} --all`, isNew.has(one.id) ? PART : undefined))}`)],
    ["MESSAGES", said.map((one) => (one.fromId === project.id ? `To ${one.toName}, ${minute(one.askedAt)}, ${state(one)}: ` : `From ${one.fromName}, ${minute(one.endedAt!)}: `) + under(clip(one.text)))],
    reach,
  ];
  const rest = (n: number, word: string) => (n > 0 ? [count(n, word)] : []);
  const older = [...rest(decisions.length - noted.length, "older decision"), ...rest(answered.length - answers.length, "older answer"), ...rest(done.length - finished.length, "finished task"), ...rest(messages.length - said.length, "older message"), ...(written.length > wrote.length ? [`${count(written.length - wrote.length, "older message")} to your threads`] : [])].join(", ");
  const details = all || done.length === 0 ? "" : done.length > finished.length ? " and the details of the others" : `${older && " and "}the details of finished tasks`;
  const hidden = older + details;
  // What the coordinator reads here isn't news to it afterwards.
  if (own) store.written.tell(news);
  return [intro, ...parts.filter(([, lines]) => lines.length > 0).map(shown), `${hidden && `Not shown: ${hidden}. See everything: ${name} --all\n`}${next}`].join("\n\n");
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  // Only the command in the data folder says which data it is. Without that, a run from a checkout would open the user's own.
  const dir = process.env.COORDINATOR_DIR && config().dir;
  if (!dir) console.error("This file isn't run by itself. Use the coord command in the app's data folder. The app gives each coordinator the line for it.");
  process.exitCode = !dir ? 1 : await run(process.argv.slice(2), {
    cwd: process.cwd(), dir, thread: process.env.T3CODE_THREAD_ID, name: quoted(join(dir, "coord")),
    stdin: async () => { let text = ""; for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk; return text; },
    print: (text) => console.log(text), fail: (text) => console.error(text),
  });
}
