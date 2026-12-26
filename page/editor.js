// Writing a page of instructions where it stands. Every line knows the Markdown it came from,
// so what isn't touched goes back to the file exactly as it was.
import { esc } from './dom.js';

const LINES = 'h1, h2, h3, h4, h5, h6, p, li, pre';
/** Holds an empty line open, and is no part of the text. */
const HOLDER = '<br data-end>';
const isHeading = (el) => /^H\d$/.test(el.nodeName);
const isEmpty = (el) => el.textContent === '' && !el.querySelector('br:not([data-end])');

/**
 * Makes `root` a text to write in. `blocks` is what the server made of the Markdown.
 * `changed` is called after every change, `moved` whenever the cursor may stand somewhere else.
 */
export function openEditor(root, blocks, { changed, moved }) {
  /** Every line that came from a file, by the number its element carries. */
  let origins = [];
  /** Empty lines before the first line. */
  let lead = '';
  let past = [], future = [], last = null, composing = false, waits = null;
  const lines = () => [...root.querySelectorAll(LINES)];

  // ---------- from the server's blocks ----------
  function build(blocks) {
    lead = '';
    const from = origins.length, list = [];
    for (const block of blocks) {
      if (block.kind === 'raw' && block.src === '' && list.length === 0) lead += block.tail;
      else list.push(block);
    }
    const html = list.map((block, i) => {
      const at = `data-i="${from + i}"${block.depth ? ` class="d${Math.min(block.depth, 4)}"` : ''}`;
      if (block.kind === 'raw') return ['pre', `<pre ${at}>${block.html}</pre>`];
      return block.kind === 'li' ? [/\d/.test(block.mark) ? 'ol' : 'ul', `<li ${at}>${block.html}</li>`] : ['', `<${block.kind} ${at}>${block.html}</${block.kind}>`];
    });
    root.innerHTML = html.map(([list, line], i) => (list === 'ol' || list === 'ul' ? `${html[i - 1]?.[0] === list ? '' : `<${list}>`}${line}${html[i + 1]?.[0] === list ? '' : `</${list}>`}` : line)).join('');
    for (const el of root.querySelectorAll('[data-src]')) el.dataset.is = el.textContent;
    // A line break inside a paragraph shows as a space, as it does when the page is read.
    for (const el of root.querySelectorAll(LINES.replace(', pre', ''))) {
      for (const node of textsOf(el)) {
        if (!node.data.includes('\n')) continue;
        const parts = node.data.split('\n').map((part) => esc(part)).join('<span data-src="\n" data-is=" "> </span>'), piece = document.createElement('template');
        piece.innerHTML = parts;
        node.replaceWith(piece.content);
      }
    }
    lines().forEach((el, i) => { origins.push({ ...list[i], was: write(el), next: from + i + 1 < from + list.length ? from + i + 1 : null }); });
    // The items of one numbered list, so that it's only counted again if it changed.
    for (const run of runs(lines())) run.forEach((el) => { origins[el.dataset.i].run = run.map((el) => Number(el.dataset.i)); });
    tidy();
  }

  // ---------- back to Markdown ----------
  function inline(node) {
    return [...node.childNodes].map((child) => {
      if (child.nodeType === 3) return child.data;
      if (child.nodeType !== 1 || child.matches('[data-end]')) return '';
      if (child.nodeName === 'BR') return '  \n';
      const inner = inline(child), { src, is, mark, to, title } = child.dataset;
      if (src !== undefined) return child.textContent === is ? src : child.textContent;
      if (inner.trim() === '') return inner;
      if (mark !== undefined) { // Markdown wants the marks right at the words
        const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(inner);
        return `${before}${mark}${words}${mark}${after}`;
      }
      if (child.nodeName === 'CODE') {
        const text = child.textContent, fence = '`'.repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1), gap = /^`|`$|^ .* $/.test(text) ? ' ' : '';
        return `${fence}${gap}${text}${gap}${fence}`;
      }
      if (to !== undefined) return `[${inner}](${/[\s()]/.test(to) || to === '' ? `<${to}>` : to}${title ? ` "${title.replaceAll('"', '\\"')}"` : ''})`;
      return inner;
    }).join('');
  }
  const write = (el) => (el.nodeName === 'PRE' ? el.textContent : inline(el).trim());

  /** Numbered items that count together: next to each other, with only deeper lines between. */
  function runs(all) {
    const out = [], open = new Map();
    for (const el of all) {
      const depth = depthOf(el), ordered = el.nodeName === 'LI' && el.parentNode.nodeName === 'OL';
      for (const at of [...open.keys()]) if (at > depth || (at === depth && !ordered)) open.delete(at);
      if (!ordered) continue;
      if (!open.has(depth)) { open.set(depth, []); out.push(open.get(depth)); }
      open.get(depth).push(el);
    }
    return out;
  }
  const depthOf = (el) => Number(/^d(\d)$/.exec(el.className)?.[1] ?? 0);
  const originOf = (el) => (el.dataset.i === undefined ? null : origins[el.dataset.i]);
  const partsOf = (mark) => /^(\s*)(\d+)([.)])(\s*)$/.exec(mark);

  /** What stands before the words of each list item. */
  function marksOf(all) {
    const marks = new Map(), counted = new Set();
    for (const run of runs(all)) {
      const known = run.map(originOf).filter((origin) => origin?.kind === 'li' && partsOf(origin.mark)), first = known[0]?.run ?? [];
      if (known.length === run.length && first.length === run.length && run.every((el, i) => Number(el.dataset.i) === first[i])) {
        run.forEach((el) => marks.set(el, originOf(el).mark));
        counted.add(first);
        continue;
      }
      // The second half of a list that was split goes on counting.
      const numbers = first.map((i) => Number(partsOf(origins[i].mark)[2])), begin = counted.has(first) ? Number(partsOf(known[0].mark)[2]) : numbers[0] ?? 1, step = numbers.length > 1 && numbers[1] === numbers[0] ? 0 : 1, [, before = '', , sign = '.', gap = ' '] = partsOf(known[0]?.mark ?? '1. ');
      run.forEach((el, i) => marks.set(el, `${before}${begin + i * step}${sign}${gap || ' '}`));
      if (known.length) counted.add(first);
    }
    let dash = null;
    const bullets = all.filter((el) => el.nodeName === 'LI' && !marks.has(el)), own = (el) => { const origin = originOf(el); return origin?.kind === 'li' && !partsOf(origin.mark) ? origin.mark : null; };
    for (const el of bullets) {
      // A new item looks like the ones next to it.
      const near = own(el) ?? (dash?.parentNode === el.parentNode && depthOf(dash) === depthOf(el) ? marks.get(dash) : null) ?? [...el.parentNode.children].filter((other) => depthOf(other) === depthOf(el)).map(own).find(Boolean) ?? '- ';
      marks.set(el, /\s$/.test(near) ? near : `${near} `);
      if (own(el) !== null && isEmpty(el)) marks.set(el, own(el));
      dash = el;
    }
    return marks;
  }

  const sort = (el, text) => (isHeading(el) ? 'heading' : el.nodeName === 'PRE' ? 'raw' : el.nodeName === 'LI' ? el.parentNode.nodeName : /^([-*+]|\d+[.)])\s/.test(text) ? 'UL' : 'P');
  function markdown() {
    const all = lines(), marks = marksOf(all), out = [], shifts = [], used = new Set();
    for (const el of all) {
      const origin = originOf(el), first = !used.has(el.dataset.i), text = write(el), depth = depthOf(el);
      if (origin) used.add(el.dataset.i);
      const kind = el.nodeName === 'PRE' ? 'raw' : el.nodeName.toLowerCase(), mark = kind === 'li' ? marks.get(el) : isHeading(el) ? (origin?.kind === kind && origin.mark ? origin.mark.replace(/(#)$/, '$1 ') : `${'#'.repeat(Number(kind[1]))} `) : '';
      // Under a number with more digits, what belongs to it has to stand further in.
      const shift = shifts.slice(0, depth).reduce((sum, by) => sum + (by ?? 0), 0);
      shifts.length = depth;
      if (kind === 'li') shifts[depth] = origin?.kind === 'li' ? mark.length - origin.mark.length : 0;
      const same = first && origin?.kind === kind && text === origin.was && (kind !== 'li' || mark === origin.mark);
      if (!same && text.trim() === '') continue;
      const src = same ? origin.src : kind === 'raw' ? text.replace(/\n+$/, '') : `${mark}${text.replaceAll('\n', `\n${' '.repeat(kind === 'li' ? mark.length : 0)}`)}`;
      out.push({ i: first && origin ? Number(el.dataset.i) : null, origin, kind, sort: sort(el, text), src: shifted(src, shift) });
    }
    return lead + out.map((line, n) => line.src + tailOf(line, out[n + 1])).join('');
  }
  const shifted = (src, by) => (by === 0 ? src : src.split('\n').map((line) => (line.trim() === '' ? line : by > 0 ? ' '.repeat(by) + line : line.replace(new RegExp(`^ {0,${-by}}`), ''))).join('\n'));
  /** The line break after a line, and the empty lines if there are any. */
  function tailOf(line, next) {
    const origin = line.i === null ? null : line.origin;
    if (!next) return origin?.next === null ? origin.tail : origins.findLast((origin) => origin.next === null)?.tail || '\n';
    if (origin && origin.next !== null && origin.kind === line.kind) {
      if (next.i === origin.next && next.origin.kind === next.kind) return origin.tail;
      // The same two kinds of lines as before keep their distance.
      const was = origins[origin.next], kind = was.kind === 'li' ? (partsOf(was.mark) ? 'OL' : 'UL') : was.kind === 'raw' ? 'raw' : was.kind === 'p' ? 'P' : 'heading';
      if (kind === next.sort) return origin.tail;
    }
    const list = (line) => line.sort === 'UL' || line.sort === 'OL';
    return line.sort === 'heading' || (list(line) && list(next)) ? '\n' : '\n\n';
  }

  // ---------- keeping the page in shape ----------
  function tidy() {
    if (lines().length === 0) root.innerHTML = '<p></p>';
    for (const list of root.querySelectorAll('ul, ol')) if (list.children.length === 0) list.remove();
    for (const list of [...root.querySelectorAll('ul, ol')]) {
      while (list.nextElementSibling?.nodeName === list.nodeName) { const next = list.nextElementSibling; list.append(...next.childNodes); next.remove(); }
    }
    for (const el of lines()) {
      for (const part of el.querySelectorAll('strong, em, s, code, a, [data-src]')) if (part.textContent === '') part.remove();
      const end = el.querySelector('[data-end]'), final = textsOf(el).at(-1), open = isEmpty(el) || (el.nodeName === 'PRE' && final?.data.endsWith('\n')) || [...el.childNodes].filter((node) => node !== end && (node.nodeType !== 3 || node.data)).at(-1)?.nodeName === 'BR';
      if (open && (!end || end.nextSibling)) { end?.remove(); el.insertAdjacentHTML('beforeend', HOLDER); }
      else if (!open) end?.remove();
    }
    const marks = marksOf(lines());
    for (const el of root.querySelectorAll('li')) {
      if (el.parentNode.nodeName === 'OL') el.dataset.n = marks.get(el).trim();
      else delete el.dataset.n;
    }
  }

  // ---------- where the cursor stands ----------
  const lineAt = (node) => { const el = node?.nodeType === 1 ? node : node?.parentElement; return el && root.contains(el) ? el.closest(LINES) : null; };
  /** A place in the text as a line and a number of characters in it. */
  function placeOf(node, offset) {
    if (!root.contains(node)) return null;
    let el = lineAt(node);
    if (!el) { // between two lines
      const next = node.childNodes[offset], after = next && (next.nodeType === 1 ? (next.matches(LINES) ? next : next.querySelector(LINES)) : null);
      el = after ?? lines().at(-1);
      return { line: lines().indexOf(el), at: after ? 0 : lengthOf(el) };
    }
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(node, offset);
    return { line: lines().indexOf(el), at: lengthOf(range.cloneContents()) };
  }
  /** Letters, with one for each line break. */
  const lengthOf = (node) => piecesOf(node).reduce((sum, piece) => sum + (piece.nodeType === 3 ? piece.data.length : 1), 0);
  const textsOf = (node) => piecesOf(node).filter((piece) => piece.nodeType === 3);
  function piecesOf(node) {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), out = [];
    while (walk.nextNode()) if (walk.currentNode.nodeType === 3 || (walk.currentNode.nodeName === 'BR' && !walk.currentNode.matches('[data-end]'))) out.push(walk.currentNode);
    return out;
  }
  function nodeAt({ line, at }) {
    const all = lines(), el = all[Math.min(line, all.length - 1)], pieces = piecesOf(el);
    for (const piece of pieces) {
      const length = piece.nodeType === 3 ? piece.data.length : 1;
      if (piece.nodeType === 3 && at <= length) return [piece, at];
      if (piece.nodeType === 1 && at === 0) return [piece.parentNode, [...piece.parentNode.childNodes].indexOf(piece)];
      at -= length;
    }
    const end = el.querySelector('[data-end]');
    return end ? [end.parentNode, [...end.parentNode.childNodes].indexOf(end)] : [el, el.childNodes.length];
  }
  function selection() {
    const s = getSelection(), from = s.rangeCount ? placeOf(s.anchorNode, s.anchorOffset) : null, to = from && placeOf(s.focusNode, s.focusOffset);
    return from && to ? { from, to } : null;
  }
  function select(from, to = from) {
    getSelection().setBaseAndExtent(...nodeAt(from), ...nodeAt(to));
  }
  const inOrder = ({ from, to }) => (from.line < to.line || (from.line === to.line && from.at <= to.at) ? [from, to] : [to, from]);

  // ---------- one change at a time ----------
  const state = () => ({ html: root.innerHTML, selection: selection() });
  /** Remembers what was there. Words typed within a second of each other are one step. */
  function remember(kind, now = performance.now()) {
    if (kind !== 'typing' || last?.kind !== kind || now - last.at > 1000) past.push(state());
    if (past.length > 300) past.shift();
    future = [];
    last = { kind, at: now };
  }
  function done() {
    tidy();
    changed();
    look();
  }
  const look = () => moved(current());
  function step(from, to) {
    if (from.length === 0) return;
    to.push(state());
    const { html, selection: was } = from.pop();
    root.innerHTML = html;
    last = null;
    if (was) { select(was.from, was.to); reveal(); }
    changed();
    look();
  }
  const undo = () => step(past, future), redo = () => step(future, past);

  /** Takes out what is between two places, and joins the lines at its ends. */
  function cut(from, to) {
    const range = document.createRange(), all = lines(), a = all[from.line], b = all[to.line];
    range.setStart(...nodeAt(from));
    range.setEnd(...nodeAt(to));
    if (a === b) range.deleteContents();
    else if (lengthOf(a) === 0) { // the line that has words keeps what it is
      range.setStart(b, 0);
      range.deleteContents();
      for (const el of all.slice(from.line, to.line)) el.remove();
    } else {
      const rest = document.createRange();
      rest.setStart(...nodeAt(to));
      rest.setEnd(b, b.childNodes.length);
      const tail = a.nodeName === 'PRE' ? document.createTextNode(textsOf(rest.cloneContents()).map((node) => node.data).join('')) : rest.extractContents(), head = document.createRange();
      head.setStart(...nodeAt(from));
      head.setEnd(a, a.childNodes.length);
      head.deleteContents();
      for (const el of all.slice(from.line + 1, to.line + 1)) el.remove();
      a.append(tail);
    }
    const left = a.isConnected ? a : b;
    left.querySelectorAll('[data-end]').forEach((end) => end.remove());
    left.normalize();
    tidy();
    select(from);
    return from;
  }

  function type(place, text) {
    let [node, offset] = nodeAt(place);
    if (node.nodeType === 3) {
      // A code word, a link and an escaped sign end where they end. A space after bold words isn't bold either.
      const around = node.parentElement.closest('code, a, strong, em, s, [data-src]');
      if (around && offset === node.data.length && textsOf(around).at(-1) === node && (around.matches('[data-src]') || /^\s/.test(text))) {
        const next = document.createTextNode('');
        around.after(next);
        [node, offset] = [next, 0];
      }
      node.insertData(offset, text);
    } else node.insertBefore(document.createTextNode(text), node.childNodes[offset] ?? null);
    lineAt(node).normalize();
    return { line: place.line, at: place.at + text.length };
  }

  /** Another kind of line with the same words. A list opens around it. */
  function become(el, name) {
    if (el.nodeName.toLowerCase() === name) return el;
    const next = document.createElement(name), list = el.nodeName === 'LI' ? el.parentNode : null;
    if (el.dataset.i !== undefined) next.dataset.i = el.dataset.i;
    if (el.nodeName === 'PRE') next.textContent = el.textContent;
    else next.append(...el.childNodes);
    if (list) {
      const rest = list.cloneNode(false);
      while (el.nextSibling) rest.append(el.nextSibling);
      list.after(next, ...(rest.children.length ? [rest] : []));
      el.remove();
      if (list.children.length === 0) list.remove();
    } else el.replaceWith(next);
    if (name !== 'li') return next;
    const [before, after] = [next.previousElementSibling, next.nextElementSibling], isList = (el) => el?.matches('ul, ol');
    if (isList(before)) before.append(next);
    else if (isList(after)) after.prepend(next);
    else {
      const ul = document.createElement('ul');
      next.replaceWith(ul);
      ul.append(next);
    }
    return next;
  }

  /** Splits the line at a place. The second half is a line of the same kind, or plain text after a heading. */
  function split(place) {
    const el = lines()[place.line];
    if (el.nodeName === 'PRE') {
      const { textContent } = el;
      if (place.at < textContent.length || !textContent.endsWith('\n')) return type(place, '\n');
      el.textContent = textContent.replace(/\n+$/, ''); // an empty line at its end leads out of it
      el.after(document.createElement('p'));
    } else if (el.nodeName === 'LI' && isEmpty(el)) {
      become(el, 'p');
      return place;
    } else {
      const range = document.createRange(), before = place.at === 0 && isHeading(el), next = document.createElement(isHeading(el) && !before ? 'p' : el.nodeName);
      range.setStart(...nodeAt(place));
      range.setEnd(el, el.childNodes.length);
      next.className = el.className;
      if (!next.className) next.removeAttribute('class');
      next.append(range.extractContents());
      if (place.at === 0 && el.dataset.i !== undefined) { // an empty line came in front of it
        next.dataset.i = el.dataset.i;
        delete el.dataset.i;
        if (before) become(el, 'p');
      }
      el.isConnected ? el.after(next) : lines()[place.line].after(next);
    }
    return { line: place.line + 1, at: 0 };
  }

  function edit(kind, work) {
    const now = selection();
    if (!now) return;
    remember(kind);
    const [from, to] = inOrder(now), at = work(from.line === to.line && from.at === to.at ? from : cut(from, to), from, to);
    tidy();
    select(at);
    reveal();
    changed();
    look();
  }
  const insert = (text, kind = 'typing') => edit(kind, (at) => {
    const parts = text.replace(/\r\n?/g, '\n').split('\n'), whole = lines()[at.line].nodeName === 'PRE';
    if (whole) return type(at, parts.join('\n'));
    parts.filter((part, i) => part.trim() || i === 0 || i === parts.length - 1).forEach((part, i) => {
      if (i > 0) { tidy(); at = split(at); tidy(); }
      if (part) at = type(at, part);
    });
    return at;
  });

  /** One or more lines become a heading or a list, or plain text again. */
  function tool(kind) {
    const now = selection();
    if (!now) return;
    remember('tool');
    const [from, to] = inOrder(now), all = lines().slice(from.line, to.line + 1), is = kind === 'heading' ? isHeading : (el) => el.nodeName === 'LI', off = is(lines()[now.from.line]);
    for (const el of all) if (off ? is(el) : !is(el)) become(el, off ? 'p' : kind === 'heading' ? 'h2' : 'li').removeAttribute('class');
    done();
    select(now.from, now.to);
    look();
  }
  /** The kind of line the cursor is in. */
  function current() {
    const el = lineAt(getSelection().anchorNode);
    return el === null ? null : isHeading(el) ? 'heading' : el.nodeName === 'LI' ? 'list' : 'text';
  }
  function reveal() {
    const el = lineAt(getSelection().focusNode), range = getSelection().rangeCount ? getSelection().getRangeAt(0).getClientRects()[0] : null;
    if (!el) return;
    const view = root.closest('#view'), { top, bottom } = view.getBoundingClientRect(), spot = range ?? el.getBoundingClientRect();
    if (spot.top < top + 8) view.scrollTop -= top + 8 - spot.top;
    else if (spot.bottom > bottom - 16) view.scrollTop += Math.min(spot.bottom - bottom + 16, spot.top - top - 8);
  }

  function erase(e, forward) {
    const now = selection();
    if (!now) return;
    const [from, to] = inOrder(now), all = lines(), el = all[from.line], alone = from.line === to.line && from.at === to.at;
    if (alone && !forward && from.at === 0) {
      if (el.nodeName === 'LI' || isHeading(el)) return edit('tool', (at) => { become(el, 'p').removeAttribute('class'); return at; });
      if (from.line === 0) return;
      return edit('cut', () => cut({ line: from.line - 1, at: lengthOf(all[from.line - 1]) }, from));
    }
    if (alone && forward && from.at === lengthOf(el)) {
      if (from.line === all.length - 1) return;
      return edit('cut', () => cut(from, { line: from.line + 1, at: 0 }));
    }
    if (!alone) return edit('cut', (at) => at);
    const [target] = e.getTargetRanges(), a = target && placeOf(target.startContainer, target.startOffset), b = target && placeOf(target.endContainer, target.endOffset);
    if (!a || !b) return;
    edit('typing', () => cut(...inOrder({ from: a, to: b })));
  }

  const HANDLED = {
    insertText: (e) => {
      const at = selection()?.from, el = at && lines()[at.line];
      // A dash and a space start a list, as people expect.
      if (e.data === ' ' && el?.nodeName === 'P' && /^[-*•]$/.test(el.textContent) && at.at === 1) return edit('tool', () => { el.textContent = ''; become(el, 'li'); return { line: at.line, at: 0 }; });
      insert(e.data ?? '');
    },
    insertReplacementText: (e) => {
      const [target] = e.getTargetRanges(), text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      if (target) select(placeOf(target.startContainer, target.startOffset), placeOf(target.endContainer, target.endOffset));
      insert(text, 'paste');
    },
    insertParagraph: () => edit('enter', split),
    insertLineBreak: () => edit('enter', (at) => {
      const el = lines()[at.line];
      if (el.nodeName === 'PRE' || isHeading(el)) return split(at);
      const [node, offset] = nodeAt(at), range = document.createRange();
      range.setStart(node, offset);
      range.insertNode(document.createElement('br'));
      return { line: at.line, at: at.at + 1 };
    }),
    insertFromPaste: (e) => insert(e.dataTransfer?.getData('text/plain') ?? '', 'paste'),
    insertFromDrop: (e) => {
      const [target] = e.getTargetRanges(), text = e.dataTransfer?.getData('text/plain') ?? '';
      if (target) select(placeOf(target.startContainer, target.startOffset));
      insert(text, 'paste');
    },
    historyUndo: undo,
    historyRedo: redo,
  };
  root.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertCompositionText' || composing) return; // the keyboard is still putting a letter together
    e.preventDefault();
    if (e.inputType.startsWith('delete')) erase(e, /Forward/.test(e.inputType));
    else HANDLED[e.inputType]?.(e);
  });
  root.addEventListener('compositionstart', () => {
    const now = selection();
    if (now) {
      remember('typing');
      const [from, to] = inOrder(now);
      if (from.line !== to.line) cut(from, to);
    }
    composing = true;
  });
  root.addEventListener('compositionend', () => {
    composing = false;
    const now = selection();
    for (const el of root.querySelectorAll(':scope > div')) become(el, 'p');
    tidy();
    if (now) select(now.from, now.to);
    done();
    if (waits) replace(waits);
  });
  root.addEventListener('input', () => changed()); // only what the browser wrote itself
  root.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (key === 'y' && e.ctrlKey) { e.preventDefault(); redo(); }
  });
  const follows = () => { if (root.contains(getSelection().anchorNode)) look(); };
  document.addEventListener('selectionchange', follows);

  /** Another text took the place of this one, such as one with an accepted suggestion in it. The cursor stays in its line. */
  function replace(blocks) {
    if (composing) { waits = blocks; return; }
    waits = null;
    const now = selection(), was = now && lines().map((el) => el.textContent);
    build(blocks);
    past = [];
    future = [];
    last = null;
    if (!now) return;
    const next = lines().map((el) => el.textContent), find = ({ line, at }) => { const same = next.reduce((best, text, i) => (text === was[line] && (best < 0 || Math.abs(i - line) < Math.abs(best - line)) ? i : best), -1); return { line: same < 0 ? Math.min(line, next.length - 1) : same, at: same < 0 ? 0 : at }; };
    select(find(now.from), find(now.to));
  }

  root.contentEditable = 'true';
  build(blocks);
  return { markdown, undo, redo, tool, replace, current, close: () => document.removeEventListener('selectionchange', follows),
    /** Puts the cursor at the end of a line. */
    enter(el = lines()[0]) {
      root.focus({ preventScroll: true });
      select({ line: Math.max(0, lines().indexOf(el)), at: lengthOf(el) });
      look();
    } };
}
