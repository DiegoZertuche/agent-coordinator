// Changes what is on the page in place, so nothing being read, typed or selected is lost.
export const $ = (q) => document.querySelector(q);
export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt()};`);
export const make = (html) => { const el = document.createElement('template'); el.innerHTML = html; return el.content.firstElementChild; };
/** Changes an element only if its content differs, so focus and animations survive. */
export const fill = (el, html) => { if (el.was !== html) el.innerHTML = el.was = html; };

/** Like `fill`, but keeps every element that is still there. Those with the same `data-k` stay the same element, wherever they are in the list. */
export function morph(el, html) {
  if (el.was === html) return;
  el.was = html;
  const next = document.createElement('template');
  next.innerHTML = html;
  sync(el, next.content);
}

const keyOf = (node) => (node.nodeType === 1 && node.dataset.k) || null;
function sync(from, to) {
  const next = [...to.childNodes], keep = new Set(next.map(keyOf)), used = new Set();
  for (const node of [...from.childNodes]) if (keyOf(node) && !keep.has(keyOf(node))) node.remove();
  let at = from.firstChild;
  for (const node of next) {
    const key = keyOf(node);
    let same = key ? [...from.children].find((el) => keyOf(el) === key) : at;
    while (!key && same && (keyOf(same) || same.nodeName !== node.nodeName)) same = same.nextSibling;
    if (same && (same.nodeName !== node.nodeName || used.has(same))) same = null;
    if (same) while (at !== same && at && !keyOf(at)) { const gone = at; at = at.nextSibling; gone.remove(); }
    const now = same ?? node;
    if (same) update(same, node);
    if (now === at) at = at.nextSibling;
    else from.insertBefore(now, at);
    used.add(now);
  }
  for (const node of [...from.childNodes]) if (!used.has(node)) node.remove();
}

function update(el, next) {
  if (el.nodeType !== 1) return void (el.data !== next.data && (el.data = next.data));
  for (const { name, value } of next.attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  // A canvas keeps the size it was painted with, and a picture what it shows.
  const own = el.nodeName === 'CANVAS' ? ['width', 'height'] : el.nodeName === 'IMG' && el.dataset.picture ? ['src'] : [];
  if ('live' in el.dataset) own.push('style'); // placed by whoever draws it
  for (const { name } of [...el.attributes]) if (!next.hasAttribute(name) && !own.includes(name)) el.removeAttribute(name);
  sync(el, next);
}

/** Makes a change without moving the first of these parts that is in view. */
export function anchor(scroller, parts, change) {
  const { top, bottom } = scroller.getBoundingClientRect(), topOf = (el) => el.getBoundingClientRect().top;
  const seen = [...scroller.querySelectorAll(parts)].filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > top && r.top < bottom; }).map((el) => [el, topOf(el)]);
  change();
  const [still, was] = seen.find(([el]) => el.isConnected && el.getBoundingClientRect().height > 0) ?? [];
  if (still) scroller.scrollTop += topOf(still) - was;
}
