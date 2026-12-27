// The cards, tasks and threads as HTML, from the mockup. What to show is decided by the server.
import { esc } from './dom.js';
import { diffHTML } from './diff.js';
import { cast, solo } from './robots.js';

const WORDS = { needs: 'needs you', working: 'working', todo: 'to do', next: 'to do', done: 'finished', review: 'being checked', asks: 'waits for a colleague' };
const SHAPES = {
  needs: '<circle cx="10" cy="10" r="4.6" fill="currentColor"/><circle cx="10" cy="10" r="7.4" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  working: '<circle cx="10" cy="10" r="5.6" fill="none" stroke="currentColor" stroke-width="2.5"/>',
  todo: '<circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  done: '<circle cx="10" cy="10" r="7.2" fill="currentColor"/><path d="M6.8 10.3l2.3 2.3 4.2-4.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  review: '<circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="3.6 2.7"/>',
  stopped: '<rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor"/>',
  paused: '<path d="M7 5v10M13 5v10" fill="none" stroke="currentColor" stroke-width="2.6"/>',
  unsure: '<path d="M7.2 7.4a2.9 2.9 0 1 1 4.2 2.6c-1 .5-1.4 1-1.4 2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="10" cy="14.8" r="1.2" fill="currentColor"/>',
  add: '<path d="M10 5v10M5 10h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
};
Object.assign(SHAPES, { next: SHAPES.todo, asks: SHAPES.working, met: SHAPES.done });
export const mark = (state) => `<svg class="mark ${state}" viewBox="0 0 20 20" ${WORDS[state] ? `role="img" aria-label="${WORDS[state]}"` : 'aria-hidden="true"'}>${SHAPES[state]}</svg>`;
const ARROWS = { left: 'M12 4.5L6.5 10l5.5 5.5', right: 'M8 4.5l5.5 5.5L8 15.5', out: 'M7 13L14 6M8 6h6v6' };
export const arrow = (way = 'right') => `<svg class="arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="${ARROWS[way]}"/></svg>`;
export const inT3 = (t3, text, how = '') => (t3 ? `<a ${how} href="${esc(t3)}">${text}</a>` : text);
/** A builder. It keeps its face, because its ID stays. */
const worker = (thread) => cast('worker', Number(thread.id.slice(1)) + 4, { needs: 'needs', working: 'working', done: 'resting' }[thread.state]);
export const titleOf = (p, id) => [...p.tasks, ...p.threads].find((entry) => entry.id === id)?.title;

// ---------- what needs the user ----------
/** A suggestion's card is another one whenever its page changes, but it's still the same suggestion. */
export const baseOf = (id) => id.replace(/^(s\d+)-v\d+$/, '$1');
/** The cards of a project and the answers on their way. Each keeps its place while others come and go. */
export function waiting(p) {
  const found = new Map([...p.settled.map((settled) => [settled.card, { settled }]), ...p.cards.map((card) => [baseOf(card.id), { card }])]);
  const places = (p.places ?? []).filter((id) => found.has(id));
  p.places = [...places, ...[...found.keys()].filter((id) => !places.includes(id))];
  return p.places.map((id) => found.get(id));
}

/** What of it stands in the chat. A question that the talk has moved on from is only under its task. */
export const inChat = (p) => waiting(p).filter(({ card }) => !card?.away);
/** The one shown where there's room for one: the first in the chat, or else the first there is. */
export const firstOf = (p) => p.cards.find((card) => !card.away) ?? p.cards[0];

/** An option such as --name doesn't break after its dashes, where it would read as two words. */
export const options = (text) => esc(text).replace(/--\w{0,20}/g, '<span class="whole">$&</span>');
export const slot = (id) => `data-k="slot-${esc(id)}" data-slot="${esc(baseOf(id))}"`;
/** Who a text is for, next to its name. `crowd` is a picture of everyone who gets it. */
export const forAll = (crowd) => `<p class="scope">${crowd}<span>For all projects</span></p>`;
export const forOne = (name, seat) => `<p class="scope one">${solo(seat)}<span>Only for ${esc(name)}</span></p>`;
const picksHTML = (p, c) => `<div class="answers">${c.picks.map((pick, i) => `<button class="btn" data-card="${esc(c.id)}" data-pick="${i}" data-of="${esc(p.id)}" data-k="pick-${esc(c.id)}-${i}">${esc(pick)}</button>`).join('')}</div>`;
/** The whole change, as it stands in the file, and where it goes. */
const changeHTML = (p, c, { crowd, seat }) => `<p class="q">${esc(c.question)}</p><p class="why">${esc(c.why)}</p>${
  diffHTML([{ old: c.change.old ?? undefined, new: c.change.new ?? undefined }], 'Now', 'New', 'Now')}<p class="into">${esc(c.change.page)}</p>${c.change.all ? forAll(crowd) : forOne(p.name, seat)}${picksHTML(p, c)}`;
function askBody(p, c, whose) {
  const title = whose && c.thread && titleOf(p, c.thread);
  const why = c.refused ? '<p class="why" role="status">Not sent. T3 refused it.</p>' : '';
  return `${title ? `<button class="quiet about" data-open="${c.thread}" data-of="${esc(p.id)}">${esc(title)}</button>` : ''}<p class="q">${esc(c.question)}</p>${
    c.why ? `<p class="why">${esc(c.why)}</p>` : ''}${
    c.link ? `<p class="why"><a href="${esc(c.link)}" target="_blank" rel="noopener noreferrer">${esc(c.link)}</a></p>` : ''}${
    c.picture ? `<div class="rich"><img alt="" data-picture="${esc(c.picture)}"></div>` : ''}${
    c.detail ? `<pre>${c.detail.map(({ text, named }) => (named ? `<span class="named">${esc(text)}</span>` : options(text))).join('')}</pre>` : ''}${
    c.notes.map(({ label, text }) => `<p class="why">${esc(label)}: ${esc(text)}</p>`).join('')}${why}${
    c.kind === 'line' ? `<div class="answers">${inT3(c.t3, `Answer in T3${arrow('out')}`, 'class="btn"')}</div>` : picksHTML(p, c)}`;
}
export const settledHTML = (p, s, name) => `<p class="settled" ${slot(s.card)}>${s.undo === null ? '' : mark(s.no ? 'todo' : 'done')}<span>${name ? `${esc(name)}: ` : ''}${esc(s.text)}</span>${
  s.undo ? `<button class="quiet" data-undo="${esc(s.id)}" data-of="${esc(p.id)}">Undo</button>` : ''}</p>`;
/** `who` has what a suggestion's card shows of who it's for: its project's seat and the crowd. */
export const waitingHTML = (p, entries, whose = true, who = {}) => entries.map(({ card, settled }) =>
  (card ? `<div class="ask${card.kind === 'change' ? ' sug' : ''}" ${slot(card.id)}>${card.kind === 'change' ? changeHTML(p, card, who) : askBody(p, card, whose)}</div>` : settledHTML(p, settled))).join('');
/** On a phone's home, each with its project. */
export const homeHTML = (p, seat) => waiting(p).map(({ card, settled }) => (card
  ? `<section class="need" ${slot(card.id)}><button class="whose" data-project="${esc(p.id)}" data-k="p-${esc(p.id)}">${cast('list', seat, p.mood)}<span class="name">${esc(p.name)}</span>${arrow()}</button><div class="ask">${card.kind === 'change' ? `<p class="q">${esc(card.question)}</p><p class="why">${esc(card.why)}</p><div class="answers"><button class="btn" data-project="${esc(p.id)}" data-k="read-${esc(card.id)}">Read it</button></div>` : askBody(p, card, true)}</div></section>`
  : settledHTML(p, settled, p.name))).join('');

// ---------- a task or a thread, opened ----------
const stepsHTML = (steps) => `<ol class="steps">${steps.map(({ text, state }) => `<li class="${state}">${mark(state === 'next' ? 'todo' : state)}<span>${esc(text)}</span></li>`).join('')}</ol>`;
const link = (entry) => `<li data-k="go-${entry.id}"><button class="row link" data-open="${entry.id}">${entry.task ? worker(entry) : mark(entry.state)}<span class="t">${esc(entry.title)}</span>${arrow()}</button></li>`;

/** What the user wrote from here, with the replies to it. */
function saidHTML(p, id, sent) {
  let on = false;
  const said = p.order.map((key) => p.items.get(key)).filter((item) => { if (item.who === 'me') on = item.about === id; return on && !item.earlier && item.who !== 'from'; });
  if (said.length === 0) return '';
  return `<div class="log" data-k="said">${said.map((item) => {
    const under = item.waiting ? '<div class="under"><span>Waiting</span></div>' : '', key = `data-k="m-${esc(item.id)}"`;
    return item.who === 'note' ? `<div class="end" ${key}>${esc(item.text)}</div>` : item.who === 'me' ? `<div class="msg me" ${key}>${sent(p, item)}${item.text ? `<p>${esc(item.text)}</p>` : ''}${under}</div>` : `<div class="msg them" ${key}><div class="rich">${item.html}</div>${sent(p, item)}</div>`;
  }).join('')}${on && p.replying ? `<div class="typing" data-k="dots">${DOTS}</div>` : ''}</div>`;
}
export const DOTS = '<span class="dots3" role="img" aria-label="Working"><i></i><i></i><i></i></span>';

/** `sent` makes the pictures and files of a message. */
export function taskHTML(p, t, sent) {
  const threads = p.threads.filter((thread) => thread.task === t.id), now = t.now || (t.state === 'todo' ? 'Not started yet.' : '');
  const mine = waiting(p).filter(({ card, settled }) => (card ?? settled).task === t.id && !(card ?? settled).thread);
  const steps = t.steps.map((text, i) => ({ text, state: i < t.stepsDone ? 'done' : i === t.stepsDone && t.state !== 'todo' ? t.state : 'next' }));
  return `<header><h1 tabindex="-1">${esc(t.title)}</h1>${now ? `<p class="now">${esc(now)}</p>` : ''}</header>${waitingHTML(p, mine)}${
    t.state === 'todo' ? `<div class="answers" data-k="start"><button class="btn" data-start="${t.id}" data-revision="${t.revision}">Start</button></div>` : ''}${
    steps.length && t.state !== 'done' ? stepsHTML(steps) : ''}${
    threads.length ? `<section data-k="threads"><h2>${threads.length > 1 ? 'Threads' : 'Thread'}</h2><ul class="links">${threads.map(link).join('')}</ul></section>` : ''}${saidHTML(p, t.id, sent)}`;
}

/** The cards on a thread's page: its own, and those of its task. */
const cardsOf = (p, h) => waiting(p).filter(({ card, settled }) => { const of = card ?? settled; return of.thread ? of.thread === h.id : of.task === h.task; });
/** `talk` is what the user and the thread said to each other. It stands below this, and once there is any, the cards stand at its end. */
export function threadHTML(p, h, sent, talk) {
  const task = p.tasks.find((entry) => entry.id === h.task), talked = talk.order.length > 0, words = saidHTML(p, h.id, sent);
  // What stands in the conversation isn't said twice.
  const said = talk.order.map((id) => talk.items.get(id)), says = said.some(({ html }) => html && html === h.says) ? null : h.says, ending = said.at(-1)?.text === h.ending ? null : h.ending;
  const latest = h.steps ? stepsHTML(h.steps.map(({ text, state }) => ({ text, state: state === 'now' ? (h.state === 'needs' ? 'needs' : 'working') : state }))) : says ? `<div class="rich">${says}</div>` : '';
  return `<header>${worker(h)}<h1 tabindex="-1">${esc(h.title)}</h1></header>${
    h.asked ? `<section data-k="asked"><h2>Asked to</h2><p>${esc(h.asked)}</p></section>` : ''}${
    latest || ending ? `<section data-k="latest"><h2>Latest</h2>${latest}${ending ? `<p class="end" data-k="end">${esc(ending)}</p>` : ''}</section>` : ''}${talked ? '' : waitingHTML(p, cardsOf(p, h), false)}${words && `<section data-k="with-coordinator"><h2>You and the coordinator</h2>${words}</section>`}${
    task ? `<section data-k="task"><h2>Task</h2><ul class="links">${link(task)}</ul></section>` : ''}${
    h.t3 ? `<div data-k="t3"><a class="btn second" href="${esc(h.t3)}">Open in T3${arrow('out')}</a></div>` : ''}${talked ? '<section data-k="with-thread"><h2>You and this thread</h2></section>' : ''}`;
}
/** What stands at the end of that conversation. */
export function threadEndHTML(p, h, talk) {
  const mine = talk.order.length > 0 ? cardsOf(p, h) : [];
  return `${waitingHTML(p, mine, false)}${talk.replying && !mine.some(({ card }) => card?.thread === h.id) ? `<div class="typing" data-k="dots">${DOTS}</div>` : ''}`;
}

// ---------- the panel ----------
export function panelHTML(p, { tab, open, unfold }) {
  const row = (entry) => `<li data-k="row-${entry.id}"><button class="row" data-open="${entry.id}" ${open === entry.id ? 'aria-current="true"' : ''}>${entry.task ? worker(entry) : mark(entry.state)}<span class="t">${esc(entry.title)}</span></button></li>`;
  const group = (key, title, all, more = '') => (all.length || more ? `<section data-k="${key}"><h2>${title}</h2><ul>${all.map(row).join('')}${more}</ul></section>` : '');
  const folded = (title, all) => (all.length ? `<section data-k="done"><button class="fold" data-fold="${tab}" aria-expanded="${unfold.has(tab)}">${title}</button>${unfold.has(tab) ? `<ul>${all.map(row).join('')}</ul>` : ''}</section>` : '');
  const of = (state) => p[tab].filter((entry) => entry.state === state);
  if (tab === 'tasks') {
    return group('needs', 'Needs you', of('needs')) + group('working', 'Working', of('working')) + group('todo', 'To do', of('todo'),
      `<li data-k="add-${esc(p.id)}"><form class="row adder" id="addform">${mark('add')}<input id="addbox" aria-label="Add a task" placeholder="Add a task" autocomplete="off" enterkeyhint="done"></form></li>`) + folded('Done', of('done'));
  }
  if (p.threads.length === 0) return '<p class="none">No threads yet. One starts with each task.</p>';
  return group('needs', 'Needs you', of('needs')) + group('working', 'Working', of('working')) + folded('Finished', of('done'));
}
/** `dot`: the red one is on the tab where a card is. */
export const tabsHTML = (p, tabs, on, dot) => tabs.map(([id, name]) => `<button role="tab" data-tab="${id}" data-k="${id}" aria-selected="${id === on}">${name}${dot && id !== on && p.cards.some((card) => id === (card.away ? 'tasks' : 'chat')) ? '<i class="dot" role="img" aria-label="needs you"></i>' : ''}</button>`).join('');
