// A team as HTML: its row, its page, a brief, an agent and the panel. What to say is decided by the server, and its rich text is made safe there.
import { arrow, mark } from './board.js';
import { esc } from './dom.js';
import { cast } from './robots.js';

/** How a team is, with its mark. */
export const stateHTML = (t, short) => `<span class="st ${t.mood}">${t.mood === 'resting' ? '' : mark(t.mood)}<span class="t">${esc(short ? t.state.replace(' for you', '') : t.state)}</span></span>`;
/** Whether it waits for the user, and nothing says that it can't hear them. */
export const needy = (t) => t.mood === 'needs';
const face = (t, a) => cast('worker', a.seat, t.off ? (t.mood === 'unsure' ? 'unsure' : 'stopped') : a.mark === 'needs' ? 'needs' : a.mark === 'next' ? 'resting' : 'working');
export const agentOf = (t, id) => t.agents.find((agent) => agent.id === id);
export const briefOf = (t, id) => t.briefs.find((brief) => brief.id === id);

// ---------- what it needs ----------
const fold = (key, name, unfold, inner) => `<button class="fold" data-fold="${esc(key)}" data-k="f-${esc(key)}" aria-expanded="${unfold.has(key)}">${name}</button>${unfold.has(key) ? `<div class="rich" data-k="in-${esc(key)}">${inner}</div>` : ''}`;
function planHTML(id, { briefs, roles, foot }, unfold) {
  return `<ol class="plan">${briefs.map((brief, i) => `<li data-k="${id}-${i}"><div><b>${esc(brief.title)}</b><span>${esc(brief.line)}</span>${brief.more ? fold(`${id}-b${i}`, 'All of it', unfold, brief.more) : ''}</div></li>`).join('')}</ol>${
    roles.map((role, i) => `<div class="newrole" data-k="${id}-r${i}"><p>New kind of agent: ${esc(role.name)}</p>${fold(`${id}-r${i}`, 'What it’s told', unfold, role.html)}</div>`).join('')}<div class="planfoot rich">${foot}</div>`;
}
const askHTML = (ask, unfold) => `<div class="ask" data-k="${ask.id}"><p class="q">${esc(ask.q)}</p>${ask.plan ? planHTML(ask.id, ask.plan, unfold) : ask.html ? `<div class="rich">${ask.html}</div>` : ''}</div>`;
/** On a phone's home. A plan is read on its own page. */
export function needHTML(t) {
  const [ask] = t.asks, plan = ask.plan, n = plan?.briefs.length;
  return `<section class="need" data-k="slot-${esc(t.id)}"><button class="whose" data-project="${esc(t.id)}" data-k="p-${esc(t.id)}">${cast('team', t.seat, t.mood)}<span class="name">${esc(t.name)}</span>${arrow()}</button><div class="ask"><p class="q">${esc(ask.q)}</p>${
    plan ? `<p class="why">${n === 1 ? 'One piece' : `${n} pieces`} of work. Nothing starts before you say yes.</p>` : ''}${
    plan || ask.html ? `<div class="answers"><button class="btn" data-project="${esc(t.id)}" data-k="read-${ask.id}">${plan ? 'Read the plan' : 'Read it'}</button></div>` : ''}</div></section>`;
}

/** A command such as "team-next up" stays on one line. */
const whole = (text) => esc(text).replace(/\bteam(?:-next)? (?:up|office)\b/g, '<span class="whole">$&</span>').replace(/--\w{0,20}/g, '<span class="whole">$&</span>');
/** Its page: the goal, how far it is, and what it needs from you. */
export function teamHTML(t, unfold) {
  return `${t.goal ? `<div class="msg me" data-k="goal"><p>${esc(t.goal)}</p></div>` : ''}${t.line ? `<p class="end" data-k="line" role="status">${whole(t.line)}</p>` : ''}${
    t.trouble.map((line, i) => `<p class="end" data-k="trouble-${i}">${esc(line)}</p>`).join('')}${t.asks.map((ask) => askHTML(ask, unfold)).join('')}${
    t.report !== null ? `<div class="metcard" data-k="met"><p class="q">The goal is met</p><div class="rich">${t.report}</div></div>` : ''}`;
}

// ---------- an agent and a brief ----------
const briefLink = (brief) => `<li data-k="go-${brief.id}"><button class="row link" data-brief="${brief.id}">${mark(brief.state)}<span class="t">${esc(brief.title)}</span>${arrow()}</button></li>`;
const agentLink = (t, agent) => `<li data-k="go-${esc(agent.id)}"><button class="row link" data-agent="${esc(agent.id)}">${face(t, agent)}<span class="t">${esc(agent.name)}</span>${arrow()}</button></li>`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export function agentHTML(t, a) {
  const brief = a.brief && briefOf(t, a.brief), n = a.steps.length, now = ['working', 'review', 'asks'].includes(a.mark) ? a.mark : 'done';
  return `<header>${face(t, a)}<div><h1 tabindex="-1">${esc(a.name)}</h1><span class="st">${mark(a.mark)}${esc(capital(a.words))}</span></div></header>${
    a.says ? `<p class="now" data-k="says">${esc(a.says)}</p>` : ''}${
    brief ? `<section data-k="brief"><h2>${brief.state === 'done' ? 'Last worked on' : a.role === 'verifier' ? 'Checks' : 'Works on'}</h2><ul class="links">${briefLink(brief)}</ul></section>` : ''}${
    n ? `<section data-k="latest"><h2>Latest</h2><ol class="steps">${a.steps.map((step, i) => { const state = i < n - 1 ? 'done' : now; return `<li class="${state}">${mark(state)}<span>${esc(step)}</span></li>`; }).join('')}</ol></section>` : ''}${
    a.note ? `<section data-k="note"><h2>From its checker</h2><p>${esc(a.note)}</p></section>` : ''}`;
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
export const TABS = [['briefs', 'Briefs'], ['agents', 'Agents']];
export function teamPanelHTML(t, { tab, open, unfold }) {
  const current = (id) => (open === id ? 'aria-current="true"' : '');
  if (tab === 'agents') {
    const all = t.agents.filter((agent) => agent.role !== 'coordinator');
    return all.length ? `<section><ul>${all.map((a) => `<li data-k="row-${esc(a.id)}"><button class="row" data-agent="${esc(a.id)}" ${current(a.id)}>${face(t, a)}<span class="t">${esc(a.name)}</span><span class="side">${esc(a.words)}</span></button></li>`).join('')}</ul></section>`
      : `<p class="none">${t.off || t.briefs.length ? 'Nobody is here.' : 'Nobody yet. Agents come once you approve a plan.'}</p>`;
  }
  const of = (...states) => t.briefs.filter((brief) => states.includes(brief.state)), row = (b) => `<li data-k="row-${b.id}"><button class="row" data-brief="${b.id}" ${current(b.id)}>${mark(b.state)}<span class="t">${esc(b.title)}</span></button></li>`;
  const group = (key, title, all) => (all.length ? `<section data-k="${key}"><h2>${title}</h2><ul>${all.map(row).join('')}</ul></section>` : ''), done = of('done');
  return `${t.goal ? `<section data-k="goal"><h2>Goal</h2><p class="goal">${esc(t.goal)}</p></section>` : ''}${t.briefs.length
    ? `${group('working', 'Working', of('working', 'asks'))}${group('review', 'Being checked', of('review'))}${group('next', 'Waiting', of('next'))}${done.length ? `<section data-k="done"><button class="fold" data-fold="briefs" data-k="f-briefs" aria-expanded="${unfold.has('briefs')}">Done</button>${unfold.has('briefs') ? `<ul>${done.map(row).join('')}</ul>` : ''}</section>` : ''}`
    : t.mood === 'unsure' ? '' : '<p class="none">The work shows up here once you approve a plan.</p>'}`;
}
