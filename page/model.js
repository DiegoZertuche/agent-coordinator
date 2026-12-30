// The model a coordinator runs on: the button in the message box, the list above it on a computer, the page of its own, and the same page for a new project.
// The page shows what the server says T3 has or gets next. Only the user's tap changes it.
import { $, esc, morph } from './dom.js';

/** A model in the provider's own words, such as "Opus 5.6 · high". */
export const short = (label, effort) => `${label}${effort ? ` · ${effort}` : ''}`;

const CHECK = '<svg class="check" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>', GAP = 8;
/** All models by provider, and the efforts of the one that's on. `now` is `{ provider, model, effort }`, or null if none is. */
function choicesHTML(groups, now, head) {
  const on = groups.find((group) => group.provider === now?.provider)?.models.find((one) => one.model === now.model), to = (provider, model) => `data-provider="${esc(provider)}" data-of-model="${esc(model)}"`;
  const part = (title, inner, k, chips = '') => `<section data-k="${esc(k)}"><${head}>${esc(title)}</${head}><div ${chips} role="radiogroup" aria-label="${esc(title)}">${inner}</div></section>`;
  return groups.map(({ provider, name, models }) => part(name || provider, models.map((one) => `<button type="button" class="pickrow" role="radio" aria-checked="${one === on}" ${to(provider, one.model)} data-k="m-${esc(one.model)}"><span class="radio"></span><span class="t">${esc(one.label)}</span>${CHECK}</button>`).join(''), `g-${provider}`)).join('')
    + (on?.levels.length ? part('Effort', on.levels.map((level) => `<button type="button" role="radio" aria-checked="${level === now.effort}" ${to(now.provider, now.model)} data-effort="${esc(level)}" data-k="e-${esc(level)}">${esc(level)}</button>`).join(''), 'effort', `class="chips${on.levels.length > 5 ? ' many' : ''}"`) : '');
}
const choiceOf = ({ provider, ofModel, effort }) => ({ provider, model: ofModel, ...(effort === undefined ? {} : { effort }) });
/** One model after another, and the efforts after those. Moving there picks nothing yet. */
function step(e) {
  const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!by || !e.target.matches('.models [data-provider]')) return;
  e.preventDefault();
  const all = [...e.target.closest('.models').querySelectorAll('[data-provider]')];
  all[(all.indexOf(e.target) + by + all.length) % all.length].focus();
}
document.addEventListener('keydown', step);

/** What a new coordinator gets instead of the default. `offers` is what the server says there is. */
export function newModel(offers) {
  /** Null as long as the user has picked nothing, so it goes on being the default. */
  let picked = null;
  const now = () => picked ?? offers()?.usual ?? null;
  return {
    get picked() { return picked && { provider: picked.provider, model: picked.model, effort: picked.effort }; },
    forget() { picked = null; },
    said: () => (now() ? short(now().label, now().effort) : offers()?.groups.length ? 'Choose a model' : 'T3 hasn’t said yet which there are'),
    isSet: () => now() !== null,
    html: () => `<article class="set models" data-k="new-model"><header><h1 tabindex="-1">Model</h1></header>${offers()?.groups.length ? choicesHTML(offers().groups, now(), 'h2') : '<p class="hint">T3 hasn’t said yet which models there are.</p>'}</article>`,
    click(b) {
      const { provider, ofModel, effort } = b.dataset, row = offers()?.groups.find((group) => group.provider === provider)?.models.find((one) => one.model === ofModel), was = now()?.effort;
      if (row) picked = { provider, model: row.model, label: row.label, effort: effort ?? (row.levels.includes(was) ? was : row.usual) };
    },
  };
}

export function models({ S, act, call, draw, note, here, writes, isPhone, isPage, openPage }) {
  const button = $('#model'), pop = $('#models'), pane = $('#pane');
  /** The project whose list is open above the box. */
  let open = null;
  /** The projects with a tap on its way, by what the page showed before. Until it shows something else, another tap could mean something the user hasn't seen. */
  const busy = new Map();
  /** Why the last tap did nothing, and which of T3's own answers were said already. */
  const wrong = new Map(), told = new Map();
  const look = () => call('/api/models', {}).catch(() => {}); // what's new comes with the live data
  const isSeen = (pid) => open === pid || (isPage() && here()?.id === pid);

  const wrongHTML = (p) => { const why = wrong.get(p.id) ?? p.model.problem; return why ? `<p class="wrong" role="alert" data-k="wrong">${esc(why)}</p>` : ''; };
  const hintOf = ({ name, model: { handoff } }) => `Starts with ${name}’s next reply.${handoff ? ` ${name} gets your chat first, shortened if it’s long, and uses your ${handoff} plan.` : ''}`;
  const tells = ({ model: { waits, handoff } }) => waits || Boolean(handoff);

  function close(focus = false) {
    if (open === null) return;
    wrong.delete(open);
    open = null;
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus({ preventScroll: true });
  }
  /** What the page has to say stands above the list and makes it grow upwards. The list itself stays where it was opened, so nothing moves under the pointer. */
  function fillPop(p) {
    morph(pop, `<div data-k="tells">${wrongHTML(p)}${tells(p) ? `<p class="hint" role="status" data-k="hint">${esc(hintOf(p))}</p>` : ''}</div><div class="choices" data-k="choices">${choicesHTML(p.models, p.model, 'h3')}</div>`);
    if (place !== null) stay();
  }
  /** Where the list begins, how far down it may go, and how much of it had no room above, all measured in the pane. */
  let place = null;
  function stay() {
    const [says, all] = pop.children, top = Math.max(GAP, place.top - says.offsetHeight), cut = top + says.offsetHeight - place.top;
    pop.style.top = `${top}px`;
    pop.style.maxHeight = `${place.end - top}px`;
    all.scrollTop += cut - place.cut;
    place.cut = cut;
  }
  /** Right above the button, as low as the whole list needs. */
  function put() {
    const at = button.getBoundingClientRect(), frame = pane.getBoundingClientRect(), y = at.top - frame.top - pane.clientTop - GAP, [says] = pop.children;
    pop.style.left = `${Math.max(GAP, Math.min(at.left - frame.left - pane.clientLeft - 4, pane.clientWidth - pop.offsetWidth - GAP))}px`;
    pop.style.maxHeight = `${y - GAP}px`;
    const top = y - pop.offsetHeight;
    // One that has all it needs may grow a little further down, for a model with more efforts.
    place = { top: top + says.offsetHeight, end: pop.lastElementChild.scrollHeight > pop.lastElementChild.clientHeight ? y : pane.clientHeight - GAP, cut: 0 };
    stay();
  }
  function show(p) {
    open = p.id;
    place = null;
    wrong.delete(p.id);
    pop.setAttribute('aria-label', `${p.name}’s model`);
    fillPop(p);
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    put();
    const on = pop.querySelector('[aria-checked=true]') ?? pop.querySelector('button');
    on?.focus({ preventScroll: true });
    on?.scrollIntoView({ block: 'nearest' });
    look();
  }

  async function pick(p, choice) {
    const { model: now } = p, seen = JSON.stringify(now);
    if (busy.has(p.id) || (choice.effort === undefined ? now.provider === choice.provider && now.model === choice.model : now.effort === choice.effort)) return;
    busy.set(p.id, seen);
    wrong.delete(p.id);
    const free = () => { if (busy.get(p.id) === seen) busy.delete(p.id); };
    try {
      await act(p.id, 'model', choice);
      setTimeout(free, 3000);
    } catch ({ status, says }) {
      free();
      const why = status === 503 ? 'Can’t reach T3, so nothing was changed.' : status === 410 && says !== 'archived' ? 'T3 doesn’t offer this model any more.' : [404, 409, 410].includes(status) ? 'This has changed. Look at it again.' : 'That didn’t work. Try again.';
      if (!isSeen(p.id)) return note(why, 6000);
      wrong.set(p.id, why);
      if (status === 410) look();
    }
    draw();
  }

  addEventListener('resize', () => { if (open !== null) put(); });
  // By keyboard it closes behind whoever leaves it.
  pop.addEventListener('focusout', ({ relatedTarget: to }) => { if (to && !pop.contains(to) && to !== button) close(); });

  return {
    /** With each change of the page. */
    draw() {
      const p = writes() ? here() : undefined, m = p?.model;
      button.hidden = !m;
      if (m) {
        button.setAttribute('aria-label', `${p.name}’s model: ${short(m.label, m.effort)}`);
        button.setAttribute('aria-haspopup', isPhone() ? 'false' : 'dialog');
        morph(button.firstElementChild, `<span class="t">${esc(m.label)}</span>${m.effort ? `<span>${esc(short('', m.effort))}</span>` : ''}`);
      }
      if (open !== null && (open !== p?.id || !m || isPhone())) close();
      if (open !== null) fillPop(p);
      for (const { id, name, model } of S.projects.values()) {
        if (busy.has(id) && busy.get(id) !== JSON.stringify(model)) busy.delete(id);
        const why = model?.problem ?? null;
        if (why === (told.get(id) ?? null)) continue;
        told.set(id, why);
        if (why && !isSeen(id)) note(`${name}: ${why}`, 6000);
      }
    },
    html: (p) => (!p.model ? `<article class="set models" data-k="no-model"><header><h1 tabindex="-1">${esc(p.name)}’s model</h1></header><p class="hint">T3 hasn’t said yet which one it is.</p></article>`
      : `<article class="set models" data-k="model-page"><header><h1 tabindex="-1">${esc(p.name)}’s model</h1></header>${choicesHTML(p.models, p.model, 'h2')}<div class="says-below${tells(p) || wrong.has(p.id) || p.model.problem ? ' told' : ''}" data-k="below">${wrongHTML(p)}<p class="hint" role="status" data-k="hint">${esc(hintOf(p))}</p></div></article>`),
    /** What the menu of a project says, or nothing where there's no project. */
    item(el, p) {
      el.dataset.of = p?.model ? p.id : '';
      if (p?.model) morph(el, `<span>${esc(p.name)}’s model</span><small>${esc(short(p.model.label, p.model.effort))}</small>`);
    },
    /** True if the tap was for one of these. */
    click(b) {
      if (b.dataset.do === 'model' || (b === button && isPhone())) {
        wrong.delete(here().id);
        look();
        openPage();
        return true;
      }
      if (b === button) {
        if (open !== null) close(true);
        else show(here());
        return true;
      }
      if (b.dataset.provider === undefined || !(isPage() || pop.contains(b)) || !here()?.model) return false;
      pick(here(), choiceOf(b.dataset));
      return true;
    },
    beside: (target) => { if (!target.closest('#models, #model')) close(); },
    /** True if it was open. */
    shut() { const was = open !== null; close(true); return was; },
  };
}
