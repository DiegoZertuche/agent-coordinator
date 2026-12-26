// Changes one line of a page. A change that doesn't fit exactly once changes nothing.
import type { Change } from "./pages.ts";

type Line = { text: string; heading: string | null; /** Its place among the headings, because two can have the same name. */ part: number; mark: string; said: string; kind: "text" | "heading" | "blank" | "code" };

/** Each line with the heading it stands under. `mark` is what makes it a list item, `said` the rest. */
function read(text: string): Line[] {
  let heading: string | null = null, part = 0, fence: string | null = null;
  return text.split("\n").map((line): Line => {
    const bar = /^\s*(```+|~~~+)/.exec(line)?.[1];
    const code = fence !== null || bar !== undefined;
    if (bar !== undefined && fence === null) fence = bar;
    else if (fence !== null && bar?.startsWith(fence)) fence = null;
    if (code) return { text: line, heading, part, mark: "", said: line, kind: "code" };
    const title = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1];
    if (title !== undefined) {
      heading = title;
      return { text: line, heading, part: ++part, mark: "", said: title, kind: "heading" };
    }
    const [, mark, said] = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(.*?)\s*$/.exec(line)!;
    return { text: line, heading, part, mark, said, kind: said === "" ? "blank" : "text" };
  });
}

const places = (lines: Line[], said: string) => lines.flatMap((line, i) => (line.kind === "text" && line.said === said ? [i] : []));
const next = (mark: string) => mark.replace(/\d+/, (n) => String(Number(n) + 1));

export function patch(text: string, { old, new: will, heading, after }: Change): string | null {
  const lines = read(text), only = (said: string) => { const all = places(lines, said).filter((i) => lines[i].heading === heading); return all.length === 1 ? all[0] : null; };
  const out = lines.map((line) => line.text), done = () => out.join("\n");
  if (old !== null) {
    const i = only(old);
    if (i === null) return null;
    if (will !== null) out[i] = lines[i].mark + will;
    // A paragraph has an empty line on both sides, and one of them goes with it.
    else out.splice(i, lines[i - 1]?.kind === "blank" && lines[i + 1]?.kind === "blank" ? 2 : 1);
    return done();
  }
  if (will === null || heading === null) return null;
  if (after !== null) {
    const i = only(after);
    if (i === null) return null;
    out.splice(i + 1, 0, ...(isItem(lines[i]) ? [next(lines[i].mark) + will] : ["", will]));
    return done();
  }
  const heads = lines.flatMap((line, i) => (line.kind === "heading" && line.heading === heading ? [i] : []));
  if (heads.length !== 1) return null;
  const inside = lines.flatMap((line, i) => (line.part === lines[heads[0]].part && line.kind !== "heading" && line.kind !== "blank" ? [i] : []));
  if (inside.length === 0) out.splice(heads[0] + 1, 0, `- ${will}`);
  else if (inside.length === 1 && lines[inside[0]].said === "None yet.") out[inside[0]] = `- ${will}`;
  else {
    const last = inside.at(-1)!;
    // The list the part ends with, by its outermost items.
    let i = last;
    while (i > heads[0] && lines[i].kind === "text" && !(isItem(lines[i]) && !/^\s/.test(lines[i].mark))) i--;
    out.splice(last + 1, 0, ...(isItem(lines[i]) && lines[last].mark !== "" ? [next(lines[i].mark) + will] : ["", will]));
  }
  return done();
}
const isItem = (line: Line) => line.kind === "text" && /\S/.test(line.mark);

/** The heading a line stands under, if the line is there once. */
export function headingOf(text: string, said: string): { heading: string | null } | "none" | "several" {
  const lines = read(text), all = places(lines, said);
  return all.length === 0 ? "none" : all.length > 1 ? "several" : { heading: lines[all[0]].heading };
}
export const headings = (text: string): string[] => read(text).flatMap((line) => (line.kind === "heading" ? [line.said] : []));

/** What changed between two versions, in a few words. */
export function labelOf(before: string, after: string): string {
  const parts = (text: string) => {
    const by = new Map<string | null, string[]>();
    for (const line of read(text)) if (line.kind !== "blank" && line.kind !== "heading") by.set(line.heading, [...(by.get(line.heading) ?? []), line.text.trimEnd()]);
    return by;
  };
  const heads = { was: headings(before), is: headings(after) }, was = parts(before), is = parts(after);
  const added = heads.is.filter((head) => !heads.was.includes(head)), gone = heads.was.filter((head) => !heads.is.includes(head));
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter((head) => (was.get(head) ?? []).join("\n") !== (is.get(head) ?? []).join("\n"));
  if (added.length === 1 && gone.length === 0 && changed.every((head) => head === added[0])) return `Added “${added[0]}”`;
  if (gone.length === 1 && added.length === 0 && changed.every((head) => head === gone[0])) return `Took out “${gone[0]}”`;
  const names = changed.filter((head) => !added.includes(head!) && !gone.includes(head!));
  if (names.length === 0) return changed.length === 0 || added.length + gone.length > 0 ? "Changed the headings" : "Changed the text";
  const [head] = names;
  if (names.length > 1 || added.length + gone.length > 0) return head === null ? "Changed the beginning and more" : `Changed “${head}” and more`;
  if (head === null) return "Changed the beginning";
  const a = was.get(head) ?? [], b = is.get(head) ?? [], more = b.length > a.length;
  const long = more ? b : a, short = more ? a : b;
  if (long.length === short.length + 1 && long.some((_, i) => long.toSpliced(i, 1).join("\n") === short.join("\n"))) return more ? `Added a line to “${head}”` : `Took a line out of “${head}”`;
  return `Changed “${head}”`;
}

/** Both lists in one, with what they share side by side. */
function align<T>(was: T[], is: T[], same: (a: T, b: T) => boolean): [T | null, T | null][] {
  // The longest run both have, counted from the end.
  const long = Array.from({ length: was.length + 1 }, () => new Uint32Array(is.length + 1)), out: [T | null, T | null][] = [];
  for (let i = was.length - 1; i >= 0; i--) for (let j = is.length - 1; j >= 0; j--) long[i][j] = same(was[i], is[j]) ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
  for (let i = 0, j = 0; i < was.length || j < is.length; ) {
    if (i < was.length && j < is.length && same(was[i], is[j])) out.push([was[i++], is[j++]]);
    else if (j === is.length || (i < was.length && long[i + 1][j] >= long[i][j + 1])) out.push([was[i++], null]);
    else out.push([null, is[j++]]);
  }
  return out;
}

/** What's new and what's gone, under each heading, in the order of the page. */
export function changes(before: string, after: string): { heading: string | null; now: string[]; gone: string[] }[] {
  const said = (text: string) => read(text).filter((line) => line.kind !== "blank" && line.kind !== "heading").map((line) => ({ heading: line.heading, text: line.text.trimEnd() }));
  const found = new Map<string | null, { heading: string | null; now: string[]; gone: string[] }>();
  const at = (heading: string | null) => found.get(heading) ?? found.set(heading, { heading, now: [], gone: [] }).get(heading)!;
  for (const [was, is] of align(said(before), said(after), (a, b) => a.text === b.text && a.heading === b.heading)) {
    if (is === null) at(was!.heading).gone.push(was!.text);
    else if (was === null) at(is.heading).now.push(is.text);
  }
  return [...found.values()];
}

/** For the page: each line that was changed, taken out or added. The words are shown as they stand in the file. */
export type Difference = { head: string; old?: string; new?: string };
export function compare(before: string, after: string): Difference[] {
  const looks = (line: Line) => (line.kind === "heading" ? /^#*/.exec(line.text)![0] : /\d/.test(line.mark) ? "1" : line.mark.trim());
  const said = (text: string) => read(text).filter((line) => line.kind !== "blank"), head = (line: Line) => (line.kind === "heading" ? "" : line.heading ?? "");
  const near = (a: Line, b: Line) => {
    const words = new Set(a.said.toLowerCase().split(/\W+/)), others = b.said.toLowerCase().split(/\W+/);
    return a.said === b.said || others.filter((word) => words.has(word)).length / Math.max(words.size, others.length) > 0.3;
  };
  const out: Difference[] = [];
  let gone: Line[] = [], came: Line[] = [];
  const flush = () => {
    for (const line of gone) {
      const i = came.findIndex((other) => near(line, other)), [now] = i < 0 ? [] : came.splice(i, 1);
      if (!now) out.push({ head: head(line), old: line.said });
      else out.push(now.said === line.said ? { head: head(now), old: line.text.trim(), new: now.text.trim() } : { head: head(now), old: line.said, new: now.said });
    }
    for (const line of came) out.push({ head: head(line), new: line.said });
    gone = [];
    came = [];
  };
  for (const [was, is] of align(said(before), said(after), (a, b) => a.said === b.said && looks(a) === looks(b))) {
    if (was && is) flush();
    else if (was) gone.push(was);
    else came.push(is!);
  }
  flush();
  return out;
}
