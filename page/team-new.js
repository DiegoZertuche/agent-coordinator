// A new team: its name, its folder, and its goal unless the user wants to write that in the chat. What a team would mean for that folder is asked from the server before anything can be started.
import { esc, make, morph } from './dom.js';

export function teamForm({ call, starts, made, note, slug, chosenHTML }) {
  /** What was typed, until it's a team. Its ID stays the same, so a second try can't make a second one. */
  let typed = null, form = null, busy = false;
  /** What is known about the folder in the form: null while it's looked at, and `asked` is the one that was asked about. */
  let looked = null, asked = null, timer;
  /** The folders to choose from. Null until they're known. */
  let folders = null;
  const fresh = () => ({ id: crypto.randomUUID(), name: '', goal: '', where: 'new', path: null, pick: null, other: '' });
  const at = (q) => form.querySelector(q);
  /** The folder as it stands in the form, or an empty text. */
  const folder = () => (typed.where === 'new' ? typed.path ?? (slug(typed.name) ? `${starts()}${slug(typed.name)}` : '') : typed.pick === 'other' ? typed.other : typed.pick ?? '').trim();

  function show(middle) {
    typed ??= fresh();
    if (form?.isConnected) return void (typed.where === 'new' && typed.path === null && !busy && follow());
    form = make(`<form class="new enter" id="newform" novalidate>${chosenHTML('team')}
      <label><span>Name</span><input id="n-name" autocomplete="off" maxlength="40" enterkeyhint="next"></label>
      <label id="n-goal-of"><span>What should be done?</span><textarea id="n-goal" rows="4" placeholder="What you want. You can also leave this empty and write it in the chat."></textarea></label>
      <div><span class="lab" id="n-where">Folder</span><div class="chips" role="radiogroup" aria-labelledby="n-where"><button type="button" role="radio" data-where="new">Make a new one</button><button type="button" role="radio" data-where="have">Use one I have</button></div>
        <div class="folders" id="n-folders" role="radiogroup" aria-label="Which folder"></div><input id="n-folder" aria-label="Where the folder is" placeholder="~/…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <div id="n-means" role="status"></div>
      <button class="btn" id="n-create">Start the team</button></form>`);
    middle.replaceChildren(form);
    at('#n-name').value = typed.name;
    at('#n-goal').value = typed.goal;
    looked = asked = null;
    call('/api/new/folders').then((response) => response.json()).then((found) => { folders = found; if (typed?.where === 'have' && typed.pick === null && !found.length) typed.pick = 'other'; form.isConnected && draw(); }, () => { folders ??= []; });
    form.addEventListener('input', ({ target }) => {
      if (target.id === 'n-name') typed.name = target.value;
      if (target.id === 'n-goal') typed.goal = target.value;
      if (target.id === 'n-folder') typed[typed.where === 'new' ? 'path' : 'other'] = target.value;
      unsay();
      draw();
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); create(); });
    draw();
  }
  function draw() {
    const { where, pick } = typed, types = where === 'new' || pick === 'other', input = at('#n-folder');
    for (const chip of form.querySelectorAll('[data-where]')) chip.setAttribute('aria-checked', String(chip.dataset.where === where));
    morph(at('#n-folders'), where === 'new' ? '' : folders === null ? '<p class="hint">Looking…</p>' : [...folders.map(({ name, folder }) => [folder, name]), ['other', folders.length ? 'Another folder' : 'A folder of mine']].map(([value, name]) =>
      `<button type="button" class="pickrow" role="radio" aria-checked="${pick === value}" data-pick="${esc(value)}" data-k="${esc(value)}"><span class="radio"></span><span class="t">${esc(name)}</span></button>`).join(''));
    input.hidden = !types;
    if (types && document.activeElement !== input) input.value = where === 'new' ? folder() || starts() : typed.other;
    follow();
  }
  /** Asks about the folder once the typing rests. */
  function follow() {
    const now = folder();
    if (now !== asked) {
      [asked, looked] = [now, null];
      clearTimeout(timer);
      if (now && now !== starts()) timer = setTimeout(look, 300);
    }
    if (typed.where === 'new' && typed.path === null && document.activeElement !== at('#n-folder')) at('#n-folder').value = now || starts();
    means();
  }
  async function look() {
    const mine = asked;
    let found;
    try { found = await (await call('/api/new/look', { folder: mine }, AbortSignal.timeout(60_000))).json(); }
    catch (error) { found = { says: [], no: error.status === 400 && error.says ? error.says : 'This folder couldn’t be looked at.', team: null, mark: null }; }
    if (mine !== asked || !form?.isConnected) return;
    looked = found;
    means();
  }
  function means() {
    const waits = asked && asked !== starts() && looked === null, has = looked?.team;
    morph(at('#n-means'), waits ? '<p class="hint">Looking at the folder…</p>' : !looked ? '' : `${looked.says.length ? `<ul class="means">${looked.says.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}${has?.goal ? `<p class="hint">Its goal: ${esc(has.goal)}</p>` : ''}${
      looked.no ? `<p class="wrong" role="alert">${esc(looked.no)}</p><button type="button" class="quiet" data-look>Look again</button>` : ''}`);
    at('#n-goal-of').hidden = Boolean(has);
    at('#n-create').textContent = has ? 'Add the team' : 'Start the team';
    at('#n-create').disabled = busy || typed.name.trim() === '' || !looked || Boolean(looked.no);
  }
  function unsay() {
    form.querySelector('.wrong.said')?.remove();
    for (const input of form.querySelectorAll('[aria-invalid]')) { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
  }
  function say(text, name) {
    unsay();
    const wrong = make('<p class="wrong said" id="n-wrong" role="alert"></p>'), input = { name: '#n-name', goal: '#n-goal' }[name];
    wrong.textContent = text;
    if (!input) return at('#n-create').before(wrong);
    at(input).closest('label').after(wrong);
    at(input).setAttribute('aria-invalid', 'true');
    at(input).setAttribute('aria-describedby', 'n-wrong');
    at(input).focus();
  }
  async function create() {
    if (at('#n-create').disabled) return;
    const { id, name, goal } = typed, { mark } = looked;
    const still = (on) => { busy = on; for (const el of form.querySelectorAll('input, textarea')) el.readOnly = on; for (const el of form.querySelectorAll('button:not(#n-create)')) el.disabled = on; means(); };
    unsay();
    still(true);
    try {
      await call('/api/new/team', { id, name, goal, folder: asked, mark }, AbortSignal.timeout(60_000));
      typed = null;
      busy = false;
      form.remove();
      return made(id);
    } catch (error) {
      if (error.status === 409 && error.says) { say(error.says); looked = null; look(); }
      else if (error.status === 400 && error.says) say(error.says, error.field);
      else note('That didn’t work. Try again.');
    }
    still(false);
  }
  return {
    show, focus: () => form?.querySelector('input').focus({ preventScroll: true }),
    click(b) {
      const d = b.dataset;
      if (!form?.contains(b) || busy) return false;
      if (d.where) Object.assign(typed, { where: d.where, pick: d.where === 'have' && folders?.length === 0 ? 'other' : typed.pick });
      else if (d.pick) typed.pick = d.pick;
      else if ('look' in d) { asked = null; }
      else return false;
      unsay();
      draw();
      if (d.pick === 'other') at('#n-folder').focus();
      return true;
    },
  };
}
