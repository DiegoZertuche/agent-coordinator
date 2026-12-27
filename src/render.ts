// What a coordinator's files say. Everything here only turns texts into other texts.
import { readFileSync } from "node:fs";
import { lineOf, type Decision, type Linked, type Question, type Task } from "./board.ts";
import { quoted } from "./starter.ts";

/** The pages people can change. `project` is each project's own. */
export type Page = "ways" | "checklists" | "project";
export type FileName = "AGENTS.md" | "CLAUDE.md" | "ways-of-working.md" | "project.md" | "status.md" | "decisions.md" | "checklists.md";
export type Facts = { name: string; purpose: string; folder: string; home: string; threadId: string; t3ProjectId: string; coord: string };
type Suggested = { id: number; page: Page; question: string; state: string; endedAt: number | null };
type Listed = {
  tasks: Task[]; links: Linked[]; /** When a thread was last checked, by its link. */ checks: Map<number, number>; questions: Question[]; suggestions: Suggested[];
  /** Files someone changed by hand, whose text the coordinator hasn't dealt with yet. */
  kept: { id: number; name: string; file: string }[];
  /** What the user wrote to its threads in the app. */
  written?: { threadId: string; text: string; at: number }[];
};

const text = (name: string) => readFileSync(new URL(`../texts/${name}.md`, import.meta.url), "utf8");
const lines = (from: string) => from.replaceAll("\r\n", "\n");

export const FILE_OF: Record<Page, FileName> = { ways: "ways-of-working.md", checklists: "checklists.md", project: "project.md" };
/** What a page is called on the screen. */
export const titleOf = (page: Page, project: string) => (page === "ways" ? "Ways of working" : page === "checklists" ? "Checklists" : project);
export const LOADER = ["AGENTS.md", "ways-of-working.md", "project.md", "status.md"].map((name) => `@${name}\n`).join("");

const headOf = (page: "ways" | "checklists") => `# ${titleOf(page, "")}\n\n`;
export const fileOf = (page: "ways" | "checklists", body: string) => headOf(page) + body;
export function bodyOf(page: "ways" | "checklists", file: string): string {
  const is = lines(file);
  return is.startsWith(headOf(page)) ? is.slice(headOf(page).length) : is;
}
/** What everyone starts with. After that, only the person changes it. */
export const STARTING = { ways: bodyOf("ways", text("ways-of-working")), checklists: bodyOf("checklists", text("checklists")) };

/** Whether only line breaks differ: another kind, or some at the end. */
export const sameText = (a: string, b: string) => lines(a).replace(/\n+$/, "") === lines(b).replace(/\n+$/, "");

/** The part that comes with the app, for one project. */
export function fixedText({ name, purpose, folder, home }: Facts): string {
  const filled: Record<string, string> = { project: name, purpose: purpose.trim().replace(/\.$/, "") || "a new project", "coordinator folder": home, "project folder": folder };
  // In one pass, so that braces in a name stay as they are.
  return text("coordinator").replace(/\{([a-z ]+)\}/g, (_all, what) => filled[what]);
}
/** The first message. It isn't in a file, or a coordinator would say hello again after each compaction. */
export const startText = () => text("start");

/** What another project's coordinator gets. Filled in one pass, so that braces in a message stay as they are. */
export function messageText({ project, message }: { project: string; message: string }): string {
  const name = /^[\w-]+$/.test(project) ? project : /["$`\\!]/.test(project) ? quoted(project) : `"${project}"`, filled: Record<string, string> = { project, name, message };
  return text("message").trimEnd().replace(/\{([a-z]+)\}/g, (_all, what) => filled[what]);
}

const NOTHING_YET = "Not written down yet.", NO_RULES = "None yet.";
export const projectBody = (purpose: string) => `## What it’s for\n${purpose.trim() || NOTHING_YET}\n\n## Its own rules\n${NO_RULES}\n`;
/** The first paragraph under "What it’s for". */
export function purposeOf(body: string): string {
  const [, found = ""] = /\n## What it[’']s for[^\S\n]*\n\s*([^]*?)(?=\n\s*\n|\n#|$)/.exec(`\n${lines(body)}`) ?? [];
  const is = found.replace(/\s*\n\s*/g, " ").trim();
  return is === NOTHING_YET || is.startsWith("#") ? "" : is;
}
const factsOf = ({ folder }: Facts) => `- **Folder:** \`${folder}\`\n- **Agent:** the default in \`ways-of-working.md\`, unless a rule below says otherwise\n\n`;
export const projectText = (facts: Facts, body: string) => `# ${facts.name}\n\n${factsOf(facts)}${body}`;
/** The name and text of a project.md that was changed outside, or null if it has lost its shape. */
export function readProject(file: string, facts: Facts): { name: string; body: string } | null {
  const [, name, rest] = /^# (\S.{0,39})\n\n([^]*)$/.exec(lines(file)) ?? [], head = factsOf(facts);
  return rest?.startsWith(head) ? { name: name.trim(), body: rest.slice(head.length) } : null;
}

/** What new coordinators run with. Null unless "Default model" names a Claude model and an effort. */
export function modelIn(ways: string): { model: string; effort: string } | null {
  const [, part = ""] = /\n#+[^\S\n]+default model[^\S\n]*\n([^]*?)(?=\n#|$)/i.exec(`\n${lines(ways)}`) ?? [];
  const model = /`(claude-[\w.-]+)`/.exec(part), effortIn = (from: string) => /`(low|medium|high|xhigh|max)`/.exec(from)?.[1];
  if (!model) return null;
  // The one said after the model is its own. Another model may stand before it.
  const effort = effortIn(part.slice(model.index)) ?? effortIn(part);
  return effort ? { model: model[1], effort } : null;
}

const two = (n: number) => String(n).padStart(2, "0");
export const day = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const STATES: Record<string, string> = { todo: "to do", working: "working", done: "done" };
export const minute = (at: number) => { const d = new Date(at); return `${day(at)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** How a suggestion ended, for its coordinator. */
export const ENDED: Record<string, string> = {
  open: "Waiting for the user.", held: "The user has just tapped.", applied: "Applied.", declined: "The user said no.", stale: "Not applied, because the text had changed.",
};
/** The open ones first, then the last three that ended. */
export const latest = <T extends Suggested>(all: T[]): T[] => [
  ...all.filter((one) => one.endedAt === null), ...all.filter((one) => one.endedAt !== null).sort((a, b) => b.endedAt! - a.endedAt! || b.id - a.id).slice(0, 3),
];

const NOTICE = "<!-- The app writes this from what `coord` stores. A change by hand is put back, and kept in `kept/`. -->";
const flat = (said: string) => said.replace(/\s*\n\s*/g, " ");
const sentence = (said: string) => flat(said).replace(/([^.!?…:])$/, "$1.");

/** How much a coordinator gets of what the user wrote to its threads. T3 has all of it. */
export const WROTE = 5;
export const clip = (text: string, most = 200) => (text.length <= most ? text : `${text.slice(0, most).trimEnd()}…`);
/** The same, and where the rest of it is. */
export const part = (text: string, rest: string, most?: number) => (clip(text, most) === text ? text : `${clip(text, most)} ${rest}`);

/** What the coordinator would otherwise have to remember. Loaded again after each compaction. */
export function statusText(facts: Facts, { tasks, links, checks, questions, suggestions, kept, written = [] }: Listed): string {
  const open = questions.filter((question) => question.state === "open"), active = tasks.filter((task) => task.state !== "done");
  const about = (task: Task) => {
    const state = open.some((question) => question.taskId === task.id) ? "needs the user" : STATES[task.state], next = task.steps[task.stepsDone];
    const steps = task.steps.length ? ` Steps: ${task.stepsDone} of ${task.steps.length} done${next ? `, next: ${sentence(next)}` : "."}` : "";
    const threads = links.filter((link) => link.taskId === task.id).map(({ id, threadId, asked }) => `\n  - Thread \`${threadId}\`: ${checks.has(id) ? `${sentence(asked)} Checked ${minute(checks.get(id)!)}.` : flat(asked)}`).join("");
    return `- **t${task.id} ${task.title}** [${state}].${task.now && ` ${sentence(task.now)}`}${steps}${threads}`;
  };
  const section = (title: string, rows: string[]) => (rows.length ? [`## ${title}\n${rows.join("\n")}`] : []);
  return `${[
    `# Status\n\n${NOTICE}${kept.map(({ id, name, file }) => `\n- **k${id}:** \`${name}\` was changed by hand. The changed text is in \`${file}\`. Bring in what's missing with \`coord\`, then run \`coord remove k${id}\`.`).join("")}${kept.length ? "\n" : ""}
- **Your thread ID:** \`${facts.threadId}\`
- **This project's \`projectId\` in T3:** \`${facts.t3ProjectId}\`
- **Your command:** \`${facts.coord}\`. Run it alone and it explains itself.`,
    ...section("Waiting for the user", open.map((question) => `- q${question.id}, on t${question.taskId}: ${lineOf(question)}`)),
    ...section("Open tasks", active.length ? active.map(about) : ["None yet."]),
    ...section("What the user wrote to your threads", written.slice(-WROTE).map((one) => `- \`${one.threadId}\`, ${day(one.at)}: ${part(flat(one.text), "All of it: `coord --all`")}`)),
    ...section("Suggested changes", latest(suggestions).map((one) => `- s${one.id}, for ${titleOf(one.page, facts.name)}: ${one.question} ${ENDED[one.state]}`)),
  ].join("\n\n")}\n`;
}

export const decisionsText = (decisions: Decision[]) =>
  `# Decisions\n\n${NOTICE}\n${decisions.map(({ id, text: said, at }) => `- ${day(at)} (d${id}): ${said.replaceAll("\n", "\n  ")}`).join("\n") || "None yet."}\n`;
