// A team as HTML: its row, its page, a brief, an agent and the panel. What to say is decided by the server, and its rich text is made safe there.
import { DOTS, arrow, inT3, mark, settledHTML, slot, waiting } from './board.js';
import { esc } from './dom.js';
import { cast } from './robots.js';

/** How a team is, with its mark. */
export const stateHTML = (t, short) => `<span class="st ${t.mood}">${t.mood === 'resting' ? '' : mark(t.mood)}<span class="t">${esc(short ? t.state.replace(' for you', '') : t.state)}</span></span>`;
/** Who works meanwhile. It stands beside what the team needs. */
export const worksHTML = (t) => (t.works ? `<span class="st working">${mark('working')}<span class="t">${esc(t.works)}</span></span>` : '');
/** The one shown where there's room for one: the first in the chat, or else the first there is. */
export const firstAsk = (t) => t.asks.find((ask) => !ask.away) ?? t.asks[0];
/** Whether it waits for the user, and nothing says that it can't hear them. */
export const needy = (t) => t.mood === 'needs';
const face = (t, a) => cast('worker', a.seat, t.off ? (t.mood === 'unsure' ? 'unsure' : 'stopped') : a.mark === 'needs' ? 'needs' : a.mark === 'next' ? 'resting' : 'working');
export const agentOf = (t, id) => t.agents.find((agent) => agent.id === id);
export const briefOf = (t, id) => t.briefs.find((brief) => brief.id === id);

// ---------- what it needs ----------
const fold = (key, name, unfold, inner) => `<button class="fold" data-fold="${esc(key)}" data-k="f-${esc(key)}" aria-expanded="${unfold.has(key)}">${name}</button>${unfold.has(key) ? `<div class="rich" data-k="in-${esc(key)}">${inner}</div>` : ''}`;
function planHTML(id, { goal, replaces, start, briefs, roles, foot }, unfold) {
  return `${goal ? `<div class="forgoal" data-k="${id}-goal"><p>The goal</p><p class="goal">${esc(goal)}</p>${replaces ? `<p class="why">${esc(replaces)}</p>` : ''}</div>` : ''}<ol class="plan">${briefs.map((brief, i) => `<li data-k="${id}-${i}"><div><b>${esc(brief.title)}</b><span>${esc(brief.line)}</span>${brief.more ? fold(`${id}-b${i}`, 'All of it', unfold, brief.more) : ''}</div></li>`).join('')}</ol>${
    roles.map((role, i) => `<div class="newrole" data-k="${id}-r${i}"><p>New kind of agent: ${esc(role.name)}</p>${fold(`${id}-r${i}`, 'What it’s told', unfold, role.html)}</div>`).join('')}<div class="planfoot rich">${foot}${start ? `<p>${esc(start)}</p>` : ''}</div>`;
}
/** Whether nothing can be said to it: it isn't there, or its program is from an earlier version. */
export const deaf = (t) => t.off || t.old;
/** Why a tap on this card wasn't sent. */
const noteHTML = ({ note }) => (note ? `<p class="why" role="status">${esc(note)}</p>` : '');
/** What can be tapped, and the way to the user's own words. Only a button approves something. Only a question that has left the chat can be put away, and -1 says so (`NOT_NEEDED` in src/team-answers.ts). */
function answersHTML(t, { id, picks, words, t3, says, away }) {
  if (deaf(t)) return `<p class="waitsoff">You can answer once the team ${t.off ? 'runs' : 'was started'} again.</p>`;
  const own = (name, how) => `<button class="${how}" data-words="${esc(id)}" data-of="${esc(t.id)}" data-k="words-${esc(id)}">${name}</button>`;
  const buttons = picks.map((pick, i) => `<button class="btn" data-card="${esc(id)}" data-pick="${i}"${says ? ` data-says="${esc(says)}"` : ''} data-of="${esc(t.id)}" data-k="pick-${esc(id)}-${i}">${esc(pick)}</button>`).join('') + (t3 ? inT3(t3, `Open in T3${arrow('out')}`, 'class="btn"') : '')
    + (words === 'changes' ? own('Ask for changes', 'btn second') : words === 'answer' && !picks.length ? own('Answer in your own words', 'btn') : '');
  return `${buttons ? `<div class="answers">${buttons}</div>` : ''}${words === 'answer' && picks.length ? own('Answer in your own words', 'own') : ''}${
    away ? `<button class="own" data-card="${esc(id)}" data-pick="-1" data-of="${esc(t.id)}" data-k="away-${esc(id)}">Not needed any more</button>` : ''}`;
}
const askHTML = (t, ask, unfold) => `<div class="ask" ${slot(ask.id)}><p class="q">${esc(ask.q)}</p>${ask.plan ? planHTML(ask.id, ask.plan, unfold) : ask.html ? `<div class="rich">${ask.html}</div>` : ''}${noteHTML(ask)}${answersHTML(t, ask)}</div>`;
/** Where the cards of a team stand. Each keeps its place while others come and go, and a tapped one makes room for what was tapped. */
const places = new Map();
function cardsOf(t, asks, settled, key = t.id) {
  const all = { cards: asks, settled, places: places.get(key) }, found = waiting(all);
  places.set(key, all.places);
  return found;
}
const cardsHTML = (t, entries, unfold) => entries.map(({ card, settled }) => (card ? askHTML(t, card, unfold) : settledHTML(t, settled))).join('');
/** On a phone's home. A plan is read on its own page. */
export function needHTML(t) {
  return cardsOf(t, needy(t) ? t.asks : [], t.settled.filter(({ card }) => card.startsWith('a')), `${t.id} home`).map(({ card, settled }) => (card ? needCard(t, card) : settledHTML(t, settled, t.name))).join('');
}
function needCard(t, ask) {
  const plan = ask.plan, n = plan?.briefs.length;
  return `<section class="need" ${slot(ask.id)}><button class="whose" data-project="${esc(t.id)}" data-k="p-${esc(t.id)}-${esc(ask.id)}">${cast('team', t.seat, t.mood)}<span class="name">${esc(t.name)}</span>${worksHTML(t)}${arrow()}</button><div class="ask"><p class="q">${esc(ask.q)}</p>${
    plan ? `<p class="why">${n === 1 ? 'One piece' : `${n} pieces`} of work. Nothing starts before you say yes.</p>` : ''}${ask.kind === 'question' ? '' : noteHTML(ask)}${
    ask.kind === 'question' ? `${ask.html ? `<div class="rich">${ask.html}</div>` : ''}${noteHTML(ask)}${answersHTML(t, ask)}`
      : `<div class="answers"><button class="btn" data-project="${esc(t.id)}" data-k="read-${esc(ask.id)}">${plan ? 'Read the plan' : 'Read it'}</button></div>`}</div></section>`;
}

const NEXT = '<div class="answers" data-k="next"><button class="btn" data-words="goal" data-k="set-goal">Set the next goal</button></div>';
/** Its cards in the chat. Those that are away have left it. */
const inChat = (t) => cardsOf(t, t.asks.filter(({ away }) => !away), t.settled.filter(({ card, away }) => card.startsWith('a') && !away));
/** Whether the report of a goal is the last thing in the chat. Then it has the button for the next one, and otherwise that's at the end, where the user is. */
export const endsIn = (t, talk, id) => talk.order.at(-1) === id && talk.items.get(id)?.who === 'report' && !inChat(t).length;
/** The end of the coordinator's chat: how far the team is, what it needs from you, and whether the coordinator is answering. */
export function endHTML(t, talk, unfold) {
  const cards = inChat(t);
  return `${t.line ? `<p class="end" data-k="line" role="status">${esc(t.line)}</p>` : ''}${t.gone ? `<div class="answers" data-k="gone"><button class="btn second" data-off-team="${esc(t.id)}">Take it off the list</button></div>` : ''}${
    t.trouble.map((line, i) => `<p class="end" data-k="trouble-${i}">${esc(line)}</p>`).join('')}${cardsHTML(t, cards, unfold)}${
    t.next && !endsIn(t, talk, talk.order.at(-1)) ? NEXT : ''}${typing(talk, cards.some(({ card }) => card?.agent === talk.agent))}`;
}
/** `held`: its own session waits for the user, so it can't go on. */
export const typing = (talk, held = false) => (talk.replying && !held ? `<div class="typing" data-k="dots">${DOTS}</div>` : '');
/** What the team says about a goal it met. The one that the chat ends in leads on to the next goal. */
export const metHTML = (t, { html }, last) => `<p class="q">The goal is met</p><div class="rich">${html}</div>${last && t.next ? NEXT : ''}`;

// ---------- an agent and a brief ----------
const briefLink = (brief) => `<li data-k="go-${brief.id}"><button class="row link" data-brief="${brief.id}">${mark(brief.state)}<span class="t">${esc(brief.title)}</span>${arrow()}</button></li>`;
const agentLink = (t, agent) => `<li data-k="go-${esc(agent.id)}"><button class="row link" data-agent="${esc(agent.id)}">${face(t, agent)}<span class="t">${esc(agent.name)}</span>${arrow()}</button></li>`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export function agentHTML(t, a, t3) {
  const brief = a.brief && briefOf(t, a.brief), n = a.steps.length, now = ['working', 'review', 'asks'].includes(a.mark) ? a.mark : 'done';
  const cards = cardsOf(t, [...t.asks, ...t.restarts].filter(({ agent }) => agent === a.id), t.settled.filter(({ card }) => card === `r-${a.id}`), `${t.id} ${a.id}`);
  return `<header>${face(t, a)}<div><h1 tabindex="-1">${esc(a.name)}</h1><span class="st">${mark(a.mark)}${esc(capital(a.words))}</span></div></header>${cardsHTML(t, cards, new Set())}${
    a.says ? `<p class="now" data-k="says">${esc(a.says)}</p>` : ''}${
    brief ? `<section data-k="brief"><h2>${brief.state === 'done' ? 'Last worked on' : a.role === 'verifier' ? 'Checks' : 'Works on'}</h2><ul class="links">${briefLink(brief)}</ul></section>` : ''}${
    n ? `<section data-k="latest"><h2>Latest</h2><ol class="steps">${a.steps.map((step, i) => { const state = i < n - 1 ? 'done' : now; return `<li class="${state}">${mark(state)}<span>${esc(step)}</span></li>`; }).join('')}</ol></section>` : ''}${
    a.note ? `<section data-k="note"><h2>From its checker</h2><p>${esc(a.note)}</p></section>` : ''}${
    t3 ? `<div data-k="t3"><a class="btn second" href="${esc(t3)}">Open in T3${arrow('out')}</a></div>` : ''}`;
}
const STATE = { working: 'Being worked on', asks: 'Waits for an answer', review: 'Being checked', next: 'Waiting for its turn', done: 'Done' };
export function briefHTML(t, b) {
  const who = b.who.map((id) => agentOf(t, id)).filter(Boolean), by = `<section data-k="who"><h2>${b.state === 'done' ? 'Done by' : 'With'}</h2>`;
  return `<header><h1 tabindex="-1">${esc(b.title)}</h1><p class="now st">${mark(b.state)}${STATE[b.state]}</p></header>${b.html ? `<div class="rich" data-k="words">${b.html}</div>` : ''}${
    b.done ? `<section data-k="done"><h2>Done when</h2><p>${esc(b.done)}</p></section>` : ''}${b.note ? `<section data-k="note"><h2>What it waits for</h2><p>${esc(b.note)}</p></section>` : ''}${
    who.length || b.by ? `${by}${who.length ? `<ul class="links">${who.map((agent) => agentLink(t, agent)).join('')}</ul>` : ''}${b.by ? `<p>${esc(b.by)}</p>` : ''}</section>`
      : b.state === 'done' ? '' : `${by}<p>Nobody yet. The coordinator gives it to whoever is free.</p></section>`}`;
}

// ---------- the panel ----------
/** The first lines of its goal, and the rest behind a button. Each goal has a key of its own, so the next one begins folded. */
function goalHTML(t, unfold) {
  const key = `goal-${t.goalId}`, open = unfold.has(key);
  return `<section data-k="goal"><h2>Goal</h2><p class="goal${open ? '' : ' short'}">${esc(t.goal)}</p><button class="fold" data-fold="${esc(key)}" data-k="f-${esc(key)}" aria-expanded="${open}">All of it</button></section>`;
}
/** Only once it's on the page it's known whether anything of it is cut off. */
export function foldGoal(lists) {
  const goal = lists.querySelector('[data-k=goal] > .goal');
  if (goal) goal.nextElementSibling.hidden = goal.matches('.short') && goal.scrollHeight <= goal.clientHeight + 1;
}
export const TABS = [['briefs', 'Briefs'], ['agents', 'Agents']];
export function teamPanelHTML(t, { tab, open, unfold }) {
  const current = (id) => (open === id ? 'aria-current="true"' : '');
  if (tab === 'agents') {
    const all = t.agents.filter((agent) => agent.role !== 'coordinator');
    return all.length ? `<section><ul>${all.map((a) => `<li data-k="row-${esc(a.id)}"><button class="row" data-agent="${esc(a.id)}" ${current(a.id)}>${face(t, a)}<span class="t">${esc(a.name)}</span><span class="side">${esc(a.words)}</span></button></li>`).join('')}</ul></section>`
      : `<p class="none">${t.off || t.briefs.length ? 'Nobody is here.' : 'Nobody yet. Agents come once you approve a plan.'}</p>`;
  }
  const waits = cardsOf(t, t.asks.filter(({ away }) => away), t.settled.filter(({ away }) => away), `${t.id} briefs`);
  const of = (...states) => t.briefs.filter((brief) => states.includes(brief.state)), row = (b) => `<li data-k="row-${b.id}"><button class="row" data-brief="${b.id}" ${current(b.id)}>${mark(b.state)}<span class="t">${esc(b.title)}</span></button></li>`;
  const group = (key, title, all) => (all.length ? `<section data-k="${key}"><h2>${title}</h2><ul>${all.map(row).join('')}</ul></section>` : ''), done = of('done');
  return `${waits.length ? `<section data-k="needs"><h2>Needs you</h2>${cardsHTML(t, waits, unfold)}</section>` : ''}${t.goal ? goalHTML(t, unfold) : ''}${t.briefs.length
    ? `${group('working', 'Working', of('working', 'asks'))}${group('review', 'Being checked', of('review'))}${group('next', 'Waiting', of('next'))}${done.length ? `<section data-k="done"><button class="fold" data-fold="briefs" data-k="f-briefs" aria-expanded="${unfold.has('briefs')}">Done</button>${unfold.has('briefs') ? `<ul>${done.map(row).join('')}</ul>` : ''}</section>` : ''}`
    : t.mood === 'unsure' ? '' : '<p class="none">The work shows up here once you approve a plan.</p>'}`;
}
