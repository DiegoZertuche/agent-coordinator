// Old and new wording next to each other, with the words that differ marked. The server says which lines belong together.
import { esc } from './dom.js';

function align(a, b) {
  const m = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), out = [];
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push([a[i++], b[j++]]);
    else if (j >= b.length || (i < a.length && m[i + 1][j] >= m[i][j + 1])) out.push([a[i++], null]);
    else out.push([null, b[j++]]);
  }
  return out;
}

const MARKS = /^[\s.,;:!?]+$/, wordsOf = (text) => text.split(/(\s+|[.,;:!?]+(?=\s|$))/).filter(Boolean);
/** One side of a changed line, with the words that differ joined into runs. */
function marked(pairs, side) {
  const tag = side ? 'ins' : 'del', words = pairs.filter((pair) => pair[side] !== null).map((pair) => ({ text: pair[side], on: pair[1 - side] === null }));
  // Where the same comma stands before a run and at its end, the first one is marked.
  for (let end = words.length - 1; end > 0; end--) {
    if (!words[end].on || words[end + 1]?.on || !MARKS.test(words[end].text)) continue;
    let start = end;
    while (words[start - 1]?.on) start--;
    if (words[start - 1]?.text === words[end].text) { words[start - 1].on = true; words[end].on = false; }
  }
  // A comma or space alone doesn't split a run.
  words.forEach((word, i) => {
    if (word.on || !MARKS.test(word.text)) return;
    let next = i;
    while (words[next] && !words[next].on && MARKS.test(words[next].text)) next++;
    if (words[i - 1]?.on && words[next]?.on) word.on = true;
  });
  let out = '', run = '';
  const end = () => {
    const [, before, middle, after] = /^(\s*)([^]*?)(\s*)$/.exec(run);
    out += middle ? `${esc(before)}<${tag}>${esc(middle)}</${tag}>${esc(after)}` : esc(run);
    run = '';
  };
  for (const { text, on } of words) {
    if (on) run += text;
    else { end(); out += esc(text); }
  }
  end();
  return out;
}

const LIMIT = 4_000_000;
/** `list` has lines with `old`, `new` or both, and the heading they stand under. */
export const diffHTML = (list, was = 'Now', will = 'New', gone = 'Taken out') => list.map((line, i) => {
  const both = line.old !== undefined && line.new !== undefined, a = both ? wordsOf(line.old) : [], b = both ? wordsOf(line.new) : [];
  // Two very long texts are shown whole. Comparing each word with each would stop the page.
  const pairs = a.length * b.length > LIMIT ? [...a.map((word) => [word, null]), ...b.map((word) => [null, word])] : align(a, b);
  return `<div class="diff">${line.head && line.head !== list[i - 1]?.head ? `<p class="at">${esc(line.head)}</p>` : ''}${
    line.old === undefined ? '' : `<div class="was"><span class="lab">${both ? was : gone}</span><p>${both ? marked(pairs, 0) : `<del>${esc(line.old)}</del>`}</p></div>`}${
    line.new === undefined ? '' : `<div class="will"><span class="lab">${both ? will : 'New line'}</span><p>${both ? marked(pairs, 1) : `<ins>${esc(line.new)}</ins>`}</p></div>`}</div>`;
}).join('');
