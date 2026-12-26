// A new project: the form, and what is being made for it.
import { esc, make, morph } from './dom.js';
import { mark } from './board.js';
import { cast } from './robots.js';

/** As the server names a folder, so the person sees where it goes. */
const slug = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
const STEPS = [['folder', 'Folder'], ['t3', 'T3 project'], ['coordinator', 'Coordinator']];
const stepOf = ({ step }) => STEPS.findIndex(([name]) => name === step);
const FIELDS = { name: '#n-name', purpose: '#n-why', folder: '#n-folder' };

/** `made` is called with the ID of a project once the server has taken it. */
export function newProject({ call, starts, made, note }) {
  /** What was typed, until it's a project. Its ID stays the same, so a second try can't make a second one. */
  let typed = null, form = null, busy = false;
  const fresh = () => ({ id: crypto.randomUUID(), name: '', purpose: '', folder: null });
  const field = (name) => form.querySelector(FIELDS[name]);
  const folder = () => typed.folder ?? `${starts()}${slug(typed.name)}`;

  function show(middle) {
    typed ??= fresh();
    if (form?.isConnected) {
      if (typed.folder === null && !busy) field('folder').value = folder();
      return;
    }
    form = make(`<form class="new enter" id="newform" novalidate>
      <label><span>Name</span><input id="n-name" autocomplete="off" maxlength="40" enterkeyhint="next"></label>
      <label><span>What’s it for?</span><input id="n-why" autocomplete="off" maxlength="500" placeholder="One sentence is plenty" enterkeyhint="done"></label>
      <label><span>Folder</span><input id="n-folder" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <button class="btn" id="n-create">Create</button></form>`);
    middle.replaceChildren(form);
    field('name').value = typed.name;
    field('purpose').value = typed.purpose;
    field('folder').value = folder();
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
  const ready = () => { form.querySelector('.btn').disabled = busy || typed.name.trim() === ''; };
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
    input.closest('label').after(wrong);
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
      await call('/api/new', { id, name: typed.name, purpose: typed.purpose, folder: folder() });
      typed = null;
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
  morph(el, `<h1 tabindex="-1">Setting up ${esc(setup.name)}</h1><div role="status"><ol class="steps">${STEPS.map(([, name], i) => {
    const state = i < at ? 'done' : i > at ? 'next' : failed ? 'needs' : 'working';
    return `<li class="${state}">${mark(state === 'next' ? 'todo' : state)}<span>${name}${state === 'needs' ? `<small class="red">${esc(setup.problem)}</small>` : ''}</span></li>`;
  }).join('')}</ol></div>${failed ? `<div class="tries"><button class="btn" data-again="${esc(setup.id)}" data-k="again">Try again</button><button class="quiet" data-off="${esc(setup.id)}" data-k="off">Take it off the list</button></div>` : ''}${isPhone ? atDesk('wide', setup, seat) : ''}`);
}

/** A phone that was opened while the Mac can't be reached. */
export function showAway(middle) {
  if (middle.firstElementChild?.matches('.away')) return;
  middle.replaceChildren(make(`<div class="setup away enter" role="status"><h1>Can’t reach your Mac</h1><p>It may be asleep, or Tailscale may be off. This page keeps trying.</p>${cast('wide', 0, 'resting')}</div>`));
}
