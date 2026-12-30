// A new project: the form, and what is being made for it.
import { esc, make, morph } from './dom.js';
import { arrow, mark } from './board.js';
import { newModel } from './model.js';
import { cast } from './robots.js';
import { teamForm } from './team-new.js';

/** As the server names a folder, so the person sees where it goes. */
const slug = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
const STEPS = [['folder', 'Folder'], ['t3', 'T3 project'], ['coordinator', 'Coordinator']], TEAM_STEPS = [['folder', 'Folder'], ['rules', 'Safety rules'], ['coordinator', 'Coordinator']];
const stepsOf = ({ team }) => (team ? TEAM_STEPS : STEPS);
const stepOf = (setup) => stepsOf(setup).findIndex(([name]) => name === setup.step);
const FIELDS = { name: '#n-name', purpose: '#n-why', folder: '#n-folder', model: '#n-model' };

/** What stands above both forms, with the way back to the choice. */
export const chosenHTML = (kind) => `<div class="chosen">${kind === 'team' ? cast('team', 2, 'resting') : cast('list', 3, 'resting')}<span class="name">${kind === 'team' ? 'A team' : 'Just a coordinator'}</span><button type="button" data-kind="">Change</button></div>`;
const kindsHTML = () => `<div class="kinds enter"><h1 tabindex="-1">Who should do it?</h1><div class="two"><button class="kind" data-kind="solo"><span class="stagebox">${cast('desk', 3, 'resting')}</span><span class="name">Just a coordinator</span><span class="what">One agent you talk to. It starts the work for you and keeps a list of tasks.</span></button>
  <button class="kind" data-kind="team"><span class="stagebox">${cast('group')}</span><span class="name">A team</span><span class="what">For one big goal. A coordinator makes a plan, you approve it, and its agents do the work together.</span></button></div></div>`;

/** First who should do it, and then the form for that. What was typed in either stays. */
export function newProject(how) {
  let kind = null;
  const model = newModel(how.offers), forms = { solo: soloForm({ ...how, model, made: (id) => { kind = null; how.made(id); } }), team: teamForm({ ...how, made: (id) => { kind = null; how.made(id); }, slug, chosenHTML }) };
  return {
    show(middle) {
      if (kind) return forms[kind].show(middle);
      if (!middle.querySelector(':scope > .kinds')) middle.replaceChildren(make(kindsHTML()));
    },
    /** True if the tap chose one of the two, or went back to the choice. */
    click(b, middle) {
      if (b.dataset.kind === undefined) return forms.team.click(b);
      const was = kind;
      kind = b.dataset.kind || null;
      this.show(middle);
      kind ? this.focus() : middle.querySelector(`[data-kind=${was}]`)?.focus({ preventScroll: true });
      return true;
    },
    /** The page to pick its model on, and a tap there. */
    models: () => { kind ??= 'solo'; return model.html(); },
    pick: (b) => model.click(b),
    focus: () => (kind ? forms[kind].focus() : document.querySelector('.kinds h1')?.focus({ preventScroll: true })),
  };
}

/** `made` is called with the ID of a project once the server has taken it. */
function soloForm({ call, starts, model, made, note }) {
  /** What was typed, until it's a project. Its ID stays the same, so a second try can't make a second one. */
  let typed = null, form = null, busy = false;
  const fresh = () => ({ id: crypto.randomUUID(), name: '', purpose: '', folder: null });
  const field = (name) => form.querySelector(FIELDS[name]);
  const folder = () => typed.folder ?? `${starts()}${slug(typed.name)}`;

  function drawModel() {
    const { firstElementChild: said, classList } = field('model');
    said.textContent = model.said();
    classList.toggle('unset', !model.isSet());
  }
  function show(middle) {
    typed ??= fresh();
    if (form?.isConnected) {
      drawModel();
      if (typed.folder === null && !busy) field('folder').value = folder();
      return;
    }
    form = make(`<form class="new enter" id="newform" novalidate>${chosenHTML('solo')}
      <label><span>Name</span><input id="n-name" autocomplete="off" maxlength="40" enterkeyhint="next"></label>
      <label><span>What’s it for?</span><input id="n-why" autocomplete="off" maxlength="500" placeholder="One sentence is plenty" enterkeyhint="done"></label>
      <label><span>Folder</span><input id="n-folder" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <div class="runs"><span class="lab" id="n-model-is">Model</span><button type="button" class="opens" id="n-model" data-k="n-model" aria-labelledby="n-model-is n-model"><span class="t"></span>${arrow()}</button></div>
      <button class="btn" id="n-create">Create</button></form>`);
    middle.replaceChildren(form);
    field('name').value = typed.name;
    field('purpose').value = typed.purpose;
    field('folder').value = folder();
    drawModel();
    ready();
    form.addEventListener('input', ({ target }) => {
      const [name] = Object.entries(FIELDS).find(([, id]) => target.matches(id));
      typed[name] = target.value;
      if (name === 'name' && typed.folder === null) field('folder').value = folder();
      unsay();
      ready();
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); create(); });
  }
  const ready = () => { form.querySelector('#n-create').disabled = busy || typed.name.trim() === ''; };
  function unsay() {
    form.querySelector('.wrong')?.remove();
    for (const input of form.querySelectorAll('[aria-invalid]')) { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
  }
  function say(text, name) {
    unsay();
    const wrong = make('<p class="wrong" id="n-wrong" role="alert"></p>');
    wrong.textContent = text;
    if (!name) return form.querySelector('.btn').before(wrong);
    const input = field(name);
    input.closest('label, .runs').after(wrong);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', 'n-wrong');
    input.focus();
  }

  async function create() {
    if (busy || typed.name.trim() === '') return;
    const { id } = typed;
    busy = true;
    for (const input of form.querySelectorAll('input')) input.readOnly = true;
    ready();
    try {
      await call('/api/new', { id, name: typed.name, purpose: typed.purpose, folder: folder(), model: model.picked });
      typed = null;
      model.forget();
      form.remove();
      made(id);
    } catch (error) {
      if (error.status === 400 && error.says) say(error.says, error.field);
      else note('That didn’t work. Try again.');
    }
    busy = false;
    if (!typed) return;
    for (const input of form.querySelectorAll('input')) input.readOnly = false;
    ready();
  }
  return { show, focus: () => form?.querySelector('input').focus({ preventScroll: true }) };
}

/** Its coordinator arrives at its desk with each step, and waves if one failed. */
export const atDesk = (scene, setup, seat) => (setup.problem === null ? cast(scene, seat, 'setup', stepOf(setup)) : cast(scene, seat, 'needs'));

/** What is made, one after the other. A step that failed says why, and can be tried again. */
export function showSetup(middle, setup, seat, isPhone) {
  let el = middle.firstElementChild;
  if (!el?.matches('.setup')) {
    el = make('<div class="setup enter"></div>');
    middle.replaceChildren(el);
  }
  const at = stepOf(setup), failed = setup.problem !== null;
  morph(el, `<h1 tabindex="-1">Setting up ${esc(setup.name)}</h1><div role="status"><ol class="steps">${stepsOf(setup).map(([, name], i) => {
    const state = i < at ? 'done' : i > at ? 'next' : failed ? 'needs' : 'working';
    return `<li class="${state}">${mark(state === 'next' ? 'todo' : state)}<span>${name}${state === 'needs' ? `<small class="red">${esc(setup.problem).replace(/\n/g, '<br>')}</small>` : ''}</span></li>`;
  }).join('')}</ol></div>${failed ? `<div class="tries"><button class="btn" data-again="${esc(setup.id)}" data-k="again">Try again</button><button class="quiet" data-off="${esc(setup.id)}" data-k="off">Take it off the list</button></div>` : ''}${isPhone ? atDesk('wide', setup, seat) : ''}`);
}

/** A phone that was opened while the Mac can't be reached. */
export function showAway(middle) {
  if (middle.firstElementChild?.matches('.away')) return;
  middle.replaceChildren(make(`<div class="setup away enter" role="status"><h1>Can’t reach your Mac</h1><p>It may be asleep, or Tailscale may be off. This page keeps trying.</p>${cast('wide', 0, 'resting')}</div>`));
}
