// All that `coord` can do about a page: ask the user for a change. Applying one is in instructions.ts, which coord never loads.
import { Problem, fit } from "./board.ts";
import type { Suggestion } from "./pages.ts";
import { headingOf, headings, patch } from "./patch.ts";
import { FILE_OF, titleOf, type Page } from "./render.ts";
import type { Store } from "./store.ts";

export type Given = { question: string; why: string; old?: string | null; new?: string | null; under?: string | null; after?: string | null };

/** The two buttons of its card. */
export const picksOf = ({ old, new: will }: Pick<Suggestion, "old" | "new">): [string, string] => [old === null ? "Add" : will === null ? "Remove" : "Change", "Don’t"];
/** For T3, where an answer can't count. */
export const lineFor = (one: Suggestion) => `${one.question} Open the app to tap ${picksOf(one)[0]} or Don't.`;

export function suggest(store: Store, projectId: string, page: Page, given: Given): Suggestion {
  const { pages } = store;
  return pages.write(() => {
    const project = store.projects().find((entry) => entry.id === projectId)!, current = pages.current(page, page === "project" ? projectId : null);
    if (pages.home(projectId) === null || current === null) throw new Problem("This project doesn't have its files from the app yet, so there's nothing to change.");
    const title = titleOf(page, project.name), { body } = current;
    const question = fit(given.question, "question", 300), why = fit(given.why, "reason for --why", 1000, { lines: true });
    const line = (text: string | null | undefined, name: string) => (text == null ? null : fit(text, name, 1000).replace(/^(?:[-*+]|\d+[.)])\s+/, ""));
    const old = line(given.old, "text for --old"), will = line(given.new, "text for --new"), after = line(given.after, "text for --after");
    if (old === null && will === null) throw new Problem("Say what to change with --old, --new or both.");
    if (old === will) throw new Problem("The new wording says the same as the old one.");
    if (will !== null && /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|[>|<]|```|~~~|(=+|-+)$)/.test(will)) throw new Problem("The new wording is one line of text. It can't start with a mark such as #, >, | or -.");

    let heading = given.under?.trim().replace(/^#+\s+/, "") ?? null;
    if (heading !== null && headings(body).filter((entry) => entry === heading).length !== 1) throw new Problem(`${title} has no heading “${heading}”, or has it twice. Its headings: ${headings(body).join(", ")}.`);
    if (old === null && heading === null) throw new Problem(`Say where the new line goes with --under. The headings: ${headings(body).join(", ")}.`);
    if (old !== null && heading === null) {
      const found = headingOf(body, old);
      if (found === "none") throw new Problem(`That line isn't in ${title}. Give it exactly as it is in ${FILE_OF[page]}, without the "- ".`);
      if (found === "several") throw new Problem(`That line is in ${title} more than once. Say which one with --under "<heading>".`);
      heading = found.heading;
    }
    const change = { old, new: will, heading, after: old === null ? after : null };
    if (patch(body, change) === null) throw new Problem(`${old === null ? "The line for --after" : "That line"} isn't under “${heading}” in ${title}, or is there twice. Give it exactly as it is in ${FILE_OF[page]}, without the "- ".`);
    const same = pages.suggestions(projectId).find((one) => one.endedAt === null && one.page === page && one.old === old && one.new === will && one.heading === heading);
    if (same) throw new Problem(`s${same.id} already suggests that. To word it differently, take it back first: coord remove s${same.id}`);
    return pages.get("INSERT INTO suggestions (projectId, page, question, why, old, new, heading, after, state, askedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?) RETURNING *",
      projectId, page, question, why, old, will, heading, change.after, Date.now());
  });
}

/** The coordinator takes its suggestion back. */
export function withdraw({ pages }: Store, projectId: string, id: number): string {
  return pages.write(() => {
    const one = pages.suggestions(projectId).find((entry) => entry.id === id);
    if (!one) throw new Problem(`There's no suggestion s${id} in this project. See them all: coord --all`);
    if (one.state === "held") throw new Problem(`The user has just tapped on s${id}, so it can't be taken back.`);
    pages.run("UPDATE suggestions SET state = 'removed', endedAt = coalesce(endedAt, ?) WHERE id = ?", Date.now(), id);
    return one.question;
  });
}

/** The coordinator has dealt with a file someone changed by hand. The copy stays. */
export function settled({ pages }: Store, projectId: string, id: number): string {
  return pages.write(() => {
    const one = pages.kept(projectId).find((entry) => entry.id === id);
    if (!one) throw new Problem(`There's no open copy k${id} in this project.`);
    pages.run("UPDATE kept SET doneAt = ? WHERE id = ?", Date.now(), id);
    return one.file;
  });
}
