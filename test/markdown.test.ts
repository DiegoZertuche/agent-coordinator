import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blocks, render } from "../src/markdown.ts";

const html = (text: string) => render(text, { environmentId: "env-1" }).html.trim();
const has = (text: string, ...parts: string[]) => { for (const part of parts) assert.ok(html(text).includes(part), `${part}\nnot in\n${html(text)}`); };

test("headings, nested lists, tables and code come out as such", () => {
  has("## Title\n\n- one\n  - two\n\n1. first", "<h2>Title</h2>", "<ul>\n<li>one\n<ul>\n<li>two</li>", "<ol>");
  has("| a | b |\n|---|--:|\n| 1 | 2 |", '<div class="table"><table>', "<th>a</th>", '<td class="right">2</td>', "</table></div>");
  has("Use `npm`:\n\n```js\nif (a < b) {}\n```", "<code>npm</code>", "<pre><code", "if (a &lt; b) {}");
});

test("HTML in a reply is shown as text", () => {
  for (const text of ["<script>alert(1)</script>", '<img src=x onerror="alert(1)">', "<style>*{}</style>", '<a href="https://x.y">z</a>', "a <b>b</b>"]) {
    assert.doesNotMatch(html(text), /<(script|img|style|b)\b/);
    has(text, "&lt;");
  }
});

test("dangerous and unknown addresses aren't links", () => {
  for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "vscode://x", "t3code://settings", "//evil.test/x", "#top"]) {
    for (const text of [`[x](${href})`, `![x](${href})`, `[x](<${href}>)`]) assert.doesNotMatch(html(text), /<(a|img|button)\b/, text);
  }
});

test("web links open in a new tab and tell the site nothing", () => {
  has("[x](https://example.com/a?b=1&c=2)", '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">x</a>');
  has("See https://example.com.", '<a href="https://example.com" target="_blank" rel="noopener noreferrer">https://example.com</a>.');
});

test("a file name with a dot isn't taken for a website", () => {
  assert.equal(html("Read design.md and me@example.com"), "<p>Read design.md and me@example.com</p>");
});

test("a picture from the web becomes a link and loads nothing", () => {
  const { html, pictures } = render("![A cat](https://example.com/cat.png) ![](https://example.com/dog.png)", { environmentId: "env-1" });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<a href="https:\/\/example.com\/cat.png"[^>]*>A cat<\/a>/);
  assert.match(html, />https:\/\/example.com\/dog.png<\/a>/);
  assert.deepEqual(pictures, []);
});

test("a local picture is marked for the page, without an address", () => {
  const { html, pictures } = render('![The "list"](/dev/mine/a.png)', { environmentId: "env-1" });
  assert.equal(html.trim(), '<p><img data-picture="/dev/mine/a.png" alt="The &quot;list&quot;"></p>');
  assert.deepEqual(pictures, ["/dev/mine/a.png"]);
});

test("paths with spaces work as %20 and in angle brackets, for pictures and files", () => {
  for (const path of ["/dev/my%20app/a%20b.png", "</dev/my app/a b.png>"]) {
    assert.deepEqual(render(`![x](${path})`, { environmentId: "env-1" }).pictures, ["/dev/my app/a b.png"]);
    has(`[x](${path})`, '<button type="button" class="file" data-copy="/dev/my app/a b.png">x</button>');
  }
  assert.deepEqual(render("![x](</dev/100% & ü.png>)", { environmentId: "env-1" }).pictures, ["/dev/100% & ü.png"]);
});

test("a path in code or plain text isn't a picture", () => {
  assert.deepEqual(render("`![x](/dev/a.png)` and /dev/b.png and [c](/dev/c.png)", { environmentId: "env-1" }).pictures, []);
});

test("other local files are a name that can be copied", () => {
  has("[x.ts:42](/dev/x.ts:42)", '<button type="button" class="file" data-copy="/dev/x.ts:42">x.ts:42</button>');
  has("[the `plan`](docs/plan.md)", 'data-copy="docs/plan.md">the <code>plan</code></button>');
  has("![clip](/dev/clip.mp4)", 'data-copy="/dev/clip.mp4">clip</button>');
});

test("links to T3 threads open in T3", () => {
  has("[Worker](t3-thread://v2/env-9/thread_1)", '<a href="t3code://threads/env-9/thread_1">Worker</a>');
  has("[Worker](t3-thread://v1/thread_1)", '<a href="t3code://threads/env-1/thread_1">Worker</a>');
  for (const href of ["t3-thread://v2/env-9", "t3-thread://v3/a/b", "t3-thread://v2/a/b/c", "t3-thread://v2/a/b?prompt=x", "t3-thread://v2/../b"]) assert.equal(html(`[W](${href})`), "<p>W</p>", href);
});

test("nothing has a style or a script attribute", () => {
  const all = html('| a |\n|:-:|\n| 1 |\n\n[x](https://a.b "onclick=1") ![x](/a.png "t\\" onload=\\"1") <p onclick="x">\n\n```" onload="x\ncode\n```\n\n[a" onclick="x](/b)');
  assert.doesNotMatch(all.replace(/&quot;/g, "").replace(/"[^"]*"/g, '""').replace(/>[^<]*</g, "><"), /\s(style|on\w+)=/);
});

const joined = (text: string) => blocks(text).map(({ src, tail }) => src + tail).join("");
const AWKWARD = "\n\nIntro with *stars*, `code` and \\*escapes\\* &amp; [a link](https://example.com \"T\").\nSecond line.  \nThird.\n\nSetext\n======\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n```js\n- not a list\n\n# not a heading\n```\n\n<div onclick=\"x\">\n<script>alert(1)</script>\n</div>\n\n- one\n  goes on\n  - two\n    1. three\n\n    more of three\n- four\n\n* * *\n\n1) a\n2) b\n\n\n[ref]: https://example.com\n\n> quote\n- \n    code\n## Closed ##\n#### Deep\nend without a newline";

test("a text's blocks joined are the text, byte for byte", () => {
  const texts = ["coordinator", "ways-of-working", "checklists", "start"].map((name) => readFileSync(new URL(`../texts/${name}.md`, import.meta.url), "utf8"));
  for (const text of [...texts, AWKWARD, AWKWARD.replaceAll("\n", "\r\n"), "", "\n", "x", "- \n", "#\n", "\t- a\n", "- a\n\n\n\n  b\n"]) assert.equal(joined(text), text);
});

test("headings, paragraphs and list items can be edited as such, and anything else as its Markdown", () => {
  const kinds = (text: string) => blocks(text).map(({ kind, mark, html, depth }) => [kind, mark, html, depth]);
  assert.deepEqual(kinds("## A `b`\nText **x**\n- one\n  1. two\n- three\n"), [
    ["h2", "## ", "A <code>b</code>", 0], ["p", "", 'Text <strong data-mark="**">x</strong>', 0], ["li", "- ", "one", 0], ["li", "  1. ", "two", 1], ["li", "- ", "three", 0],
  ]);
  assert.deepEqual(blocks(AWKWARD).filter(({ kind }) => kind === "raw").map(({ src }) => src.trim().split("\n")[0]), ["", "Setext", "| a | b |", "```js", "<div onclick=\"x\">", "more of three", "* * *", "[ref]: https://example.com", "> quote", "- ", "## Closed ##"].filter((line) => !line.startsWith("<div")));
});

test("what an edit can't show keeps its Markdown", () => {
  const [{ html }] = blocks("\\*a\\* &amp; ![Cat](/a.png) <https://x.y> _b_ [c](https://z.z \"T\")\n");
  assert.equal(html, '<span data-src="\\*">*</span>a<span data-src="\\*">*</span> <span data-src="&amp;amp;">&amp;</span> <span data-src="![Cat](/a.png)">Cat</span> <span data-src="&lt;https://x.y&gt;">https://x.y</span> <em data-mark="_">b</em> <a data-to="https://z.z" data-title="T">c</a>');
});

test("HTML and scripts in a text stay text, also in the editor", () => {
  for (const { html } of blocks(`${AWKWARD}\n\n<img src=x onerror=alert(1)> [x](javascript:alert(1)) \`<b>\``)) assert.doesNotMatch(html, /<(script|img|div|b)\b|href=/);
});

test("a page of instructions shows no local picture", () => {
  const { html, pictures } = render("![Cat](/a.png)", { environmentId: "e", noPictures: true });
  assert.doesNotMatch(html, /<img/);
  assert.deepEqual(pictures, []);
});
