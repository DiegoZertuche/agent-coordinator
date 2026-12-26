import MarkdownIt from "markdown-it";

/** `breaks` stays off and web addresses need their https://, or "design.md" would become a link. */
const md = new MarkdownIt({ html: false, linkify: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

type Env = { environmentId: string; pictures: string[]; closing: string[]; noPictures: boolean };
type Target = { kind: "web" | "thread" | "file"; href: string } | null;

const escape = md.utils.escapeHtml;
const SEGMENT = String.raw`(?!\.+(?:/|$))[\w.:-]+`;
const THREAD = new RegExp(`^t3-thread://(?:v1/|v2/(${SEGMENT})/)(${SEGMENT})$`);
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

/** What an address in a message may become. Anything unknown is only its text. */
function targetOf(href: string, env: Env): Target {
  if (/^https?:\/\//i.test(href)) return { kind: "web", href };
  const thread = THREAD.exec(href);
  if (thread) return { kind: "thread", href: `t3code://threads/${thread[1] ?? env.environmentId}/${thread[2]}` };
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?|$)/i.test(href)) return null;
  try {
    return { kind: "file", href: decodeURIComponent(href) };
  } catch {
    return null;
  }
}

function open(target: Target): [string, string] {
  if (target === null) return ["", ""];
  const href = escape(target.href);
  if (target.kind === "web") return [`<a href="${href}" target="_blank" rel="noopener noreferrer">`, "</a>"];
  if (target.kind === "thread") return [`<a href="${href}">`, "</a>"];
  return [`<button type="button" class="file" data-copy="${href}">`, "</button>"];
}

md.renderer.rules.link_open = (tokens, index, _options, env: Env) => {
  const [start, end] = open(targetOf(tokens[index].attrGet("href") ?? "", env));
  env.closing.push(end);
  return start;
};
md.renderer.rules.link_close = (_tokens, _index, _options, env: Env) => env.closing.pop() ?? "";

md.renderer.rules.image = (tokens, index, options, env: Env, self) => {
  const token = tokens[index];
  const src = token.attrGet("src") ?? "";
  const alt = self.renderInlineAsText(token.children ?? [], options, env);
  const target = targetOf(src, env);
  if (!env.noPictures && target?.kind === "file" && target.href.startsWith("/") && PICTURE.test(target.href)) {
    env.pictures.push(target.href);
    return `<img data-picture="${escape(target.href)}" alt="${escape(alt)}">`;
  }
  // Inside a link, another link or button isn't valid.
  const [start, end] = env.closing.length > 0 ? ["", ""] : open(target);
  return `${start}${escape(alt || src)}${end}`;
};

// markdown-it aligns columns with a style attribute, which the page's policy blocks.
for (const rule of ["th_open", "td_open"]) {
  md.renderer.rules[rule] = (tokens, index, options, _env, self) => {
    const token = tokens[index];
    const side = /text-align:(\w+)/.exec(token.attrGet("style") ?? "")?.[1];
    token.attrs = side && side !== "left" ? [["class", side]] : null;
    return self.renderToken(tokens, index, options);
  };
}
md.renderer.rules.table_open = () => '<div class="table"><table>\n';
md.renderer.rules.table_close = () => "</table></div>\n";

/** Safe HTML for a reply, and the local pictures it names. */
export function render(text: string, { environmentId, noPictures = false }: { environmentId: string; noPictures?: boolean }): { html: string; pictures: string[] } {
  const env: Env = { environmentId, pictures: [], closing: [], noPictures };
  return { html: md.render(text, env), pictures: env.pictures };
}

/**
 * One part of a page as the editor shows it: a heading, a paragraph, a list item, or anything else as its Markdown.
 * `src` and `tail`, the line break and empty lines after it, are exactly what the text has there.
 */
export type Block = { kind: "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "li" | "raw"; depth: number; /** What stands before the words, such as "- ". */ mark: string; html: string; src: string; tail: string };

/** Keeps apart what `md` joins, such as an escaped star, so that the editor can put it back. */
const plain = new MarkdownIt({ html: false, linkify: false }).disable("text_join");
type Token = ReturnType<typeof plain.parse>[number];

export function blocks(text: string): Block[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [], tokens = plain.parse(text, {});
  const found: { from: number; to: number; kind: Block["kind"]; depth: number; mark: string; inline: Token | null }[] = [];
  const closeOf = (i: number) => { let j = i + 1; while (tokens[j].level !== tokens[i].level) j++; return j; };
  const raw = (token: Token, depth: number) => found.push({ from: token.map![0], to: token.map![1], kind: "raw", depth, mark: "", inline: null });
  const read = (from: number, to: number, depth: number) => {
    for (let i = from; i < to; i++) {
      const token = tokens[i], end = token.nesting === 1 ? closeOf(i) : i;
      if (token.type === "heading_open" || token.type === "paragraph_open") {
        const inline = tokens[i + 1], line = lines[token.map![0]].replace(/\r?\n$/, ""), mark = token.type === "heading_open" ? /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(line)?.[0] : /^\s*/.exec(line)![0];
        // With closing marks, or a line under it, a heading isn't only its mark and its words.
        const simple = mark !== undefined && (token.type === "paragraph_open" ? depth === 0 : line.trimEnd() === `${mark}${inline.content}`.trimEnd());
        if (simple) found.push({ from: token.map![0], to: token.map![1], kind: token.type === "heading_open" ? (token.tag as Block["kind"]) : "p", depth, mark, inline });
        else raw(token, depth);
      } else if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
        for (let at = i + 1; at < end; at = closeOf(at) + 1) item(at, closeOf(at), depth);
      } else raw(token, depth);
      i = end;
    }
  };
  const item = (at: number, end: number, depth: number) => {
    const first = tokens[at + 1], [from] = tokens[at].map!, mark = /^\s*(?:[-*+]|\d+[.)])(?:\s+|$)/.exec(lines[from].replace(/\r?\n$/, ""))?.[0];
    const empty = first.type === "list_item_close";
    if (mark === undefined || (!empty && (first.type !== "paragraph_open" || first.map![0] !== from))) return raw(tokens[at], depth);
    found.push({ from, to: empty ? from + 1 : first.map![1], kind: "li", depth, mark, inline: empty ? null : tokens[at + 2] });
    if (!empty) read(closeOf(at + 1) + 1, end, depth + 1);
  };
  read(0, tokens.length, 0);

  const out: Block[] = [], isBlank = (line: string) => line.trim() === "";
  let done = 0;
  /** What no token stands for, such as the address of a link further up. */
  const between = (to: number) => {
    for (; done < to; done++) {
      const last = out.at(-1);
      if (isBlank(lines[done]) && last) last.tail += lines[done];
      else if (last?.kind === "raw" && !/\n.*\n/.test(last.tail) && last.src !== "") { last.src += last.tail + lines[done].replace(/\r?\n$/, ""); last.tail = /\r?\n$/.exec(lines[done])?.[0] ?? ""; }
      else out.push(ending({ kind: "raw", depth: 0, mark: "", html: "", src: lines[done], tail: "" }));
    }
  };
  for (const { from, to, inline, ...block } of found) {
    between(from);
    let end = to;
    while (end > from + 1 && isBlank(lines[end - 1])) end--;
    const src = lines.slice(from, end).join("");
    out.push(ending({ ...block, html: block.kind === "raw" ? "" : inlineHTML(inline?.children ?? []), src, tail: "" }));
    done = end;
  }
  between(lines.length);
  for (const block of out) if (block.kind === "raw") block.html = escape(block.src);
  return out;
}
/** Its line break belongs to what follows it. */
function ending(block: Block): Block {
  const end = /\r?\n$/.exec(block.src)?.[0] ?? "";
  return { ...block, src: block.src.slice(0, block.src.length - end.length), tail: end };
}

const kept = (src: string, shown: string) => `<span data-src="${escape(src)}">${escape(shown)}</span>`;
function inlineHTML(tokens: Token[]): string {
  let auto = false;
  return tokens.map((token) => {
    const { type, content, markup } = token;
    if (type === "text") return auto ? kept(`<${content}>`, content) : escape(content);
    if (type === "text_special") return kept(markup, content);
    if (type === "softbreak") return "\n";
    if (type === "hardbreak") return "<br>";
    if (type === "code_inline") return `<code>${escape(content)}</code>`;
    if (type === "image") return kept(`![${content}](${token.attrGet("src")})`, content || token.attrGet("src")!);
    if (type === "link_open") {
      if ((auto = markup === "autolink")) return "";
      const title = token.attrGet("title");
      return `<a data-to="${escape(token.attrGet("href")!)}"${title ? ` data-title="${escape(title)}"` : ""}>`;
    }
    if (type === "link_close") { const was = auto; auto = false; return was ? "" : "</a>"; }
    const tag = /^(strong|em|s)_(open|close)$/.exec(type);
    return tag === null ? escape(content) : tag[2] === "open" ? `<${tag[1]} data-mark="${escape(markup)}">` : `</${tag[1]}>`;
  }).join("");
}
