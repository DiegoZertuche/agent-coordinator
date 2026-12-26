// The Instructions screen: what coordinators are told, for all projects and for one, and how it got there.
import { esc, fill, make, morph } from './dom.js';
import { arrow, forAll, forOne } from './board.js';
import { diffHTML } from './diff.js';
import { openEditor } from './editor.js';
import { cast, crowd, solo } from './robots.js';

const VIEWS = ['rules', 'doc', 'versions', 'version'];
export const inRules = (view) => VIEWS.includes(view);
const LONG = 110; // words, before a part folds
const keyOf = ({ page, project }) => (project === null ? page : `${page}/${project}`);
const pathOf = (key) => `/api/pages/${key.split('/').map(encodeURIComponent).join('/')}`;

const MONTHS = { day: 'numeric', month: 'long' };
function dayOf(at) {
  const then = new Date(at), today = new Date(), days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : then.toLocaleDateString('en-GB', then.getFullYear() === today.getFullYear() ? MONTHS : { ...MONTHS, year: 'numeric' });
}
function momentOf(at) {
  const day = dayOf(at), time = new Date(at);
  return `${/^\d/.test(day) ? `on ${day}` : day.toLowerCase()} at ${time.getHours()}:${String(time.getMinutes()).padStart(2, '0')}`;
}

/** The same at the beginning of a line. */
export const whenOf = (at) => { const text = momentOf(at).replace(/^on /, ''); return text[0].toUpperCase() + text.slice(1); };

/** `S` is the page's state. The rest is how to ask the server, draw again, move around and say something. */
export function instructions({ S, bars, middle, isPhone, call, draw, visit, back, home, note, offer }) {
  /** What the server said last about each page, and about each version that was looked at. */
  const known = new Map(), versions = new Map();
  /** Parts that are folded out. */
  const unfolded = new Set();
  let feed = [], editor = null, screen = null, choice = null, shown = null;

  const entry = (key) => feed.find((entry) => keyOf(entry) === key);
  const projectOf = (key) => S.projects.get(key?.split('/')[1]);
  const seatOf = (id) => [...S.projects.keys()].indexOf(id);
  const titleOf = (key) => ({ ways: 'Ways of working', checklists: 'Checklists', fixed: 'What comes with the app' })[key] ?? projectOf(key)?.name ?? '';
  const get = async (path) => (await call(path)).json(), post = async (path, body) => (await call(path, body)).json();

  // ---------- text that isn't saved ----------
  /** Kept as Markdown with the version it started from, on this device only. */
  const draftOf = (key) => JSON.parse(localStorage.getItem(`page:${key}`));
  const keep = (key, draft) => (draft ? localStorage.setItem(`page:${key}`, JSON.stringify(draft)) : localStorage.removeItem(`page:${key}`));
  const nameField = () => middle.querySelector('#doc-name');
  /** What the open editor holds. */
  const written = () => ({ base: editor.base, text: editor.markdown(), ...(nameField() ? { name: nameField().value } : {}) });
  const same = (draft, { body, title }) => draft.text === body && (draft.name === undefined || draft.name === title);
  function changed() {
    const draft = written(), from = editor.from;
    keep(editor.key, same(draft, from) ? null : draft);
  }

  /** Every page may have changed while its text was being written. An accepted suggestion goes into that text too. */
  const following = new Map();
  async function follow(key) {
    const version = entry(key)?.version, open = editor?.key === key ? editor : null, draft = open ? written() : draftOf(key);
    if (!draft || !version || draft.base >= version || following.get(key) === version) return;
    following.set(key, version);
    try {
      if (open && same(draft, open.from)) {
        const page = await load(key, true);
        if (editor !== open) return;
        if (!same(written(), open.from)) { following.delete(key); return follow(key); }
        Object.assign(open, { base: page.version, from: page });
        open.replace(page.blocks);
        if (nameField()) nameField().value = page.title;
        return;
      }
      const next = await post(`${pathOf(key)}/follow`, { base: draft.base, body: draft.text });
      const now = editor?.key === key ? written() : draftOf(key);
      if (!now || now.base !== draft.base) return;
      if (now.text !== draft.text) { following.delete(key); return follow(key); } // more was written meanwhile
      if (next.base === draft.base) return; // Save will ask
      keep(key, { ...now, base: next.base, text: next.body });
      if (editor?.key === key) {
        editor.base = next.base;
        hold(() => editor.replace(next.blocks));
      }
    } catch {
      following.delete(key);
    }
  }

  // ---------- from the server ----------
  const loading = new Map();
  function load(key, fresh = false) {
    if (!fresh && loading.has(key)) return loading.get(key);
    const asked = (async () => {
      const from = sourceOf(key), page = await get(key === 'fixed' ? `/api/pages/fixed?project=${encodeURIComponent(S.pid ?? '')}` : pathOf(key));
      known.set(key, { ...page, from });
      return known.get(key);
    })().finally(() => loading.delete(key));
    loading.set(key, asked);
    return asked;
  }
  /** What the live data says about a page. When this changes, the page is asked for again. */
  const sourceOf = (key) => (key === 'fixed' ? `${S.pid}` : JSON.stringify([entry(key)?.version, entry(key)?.outside, projectOf(key)?.name]));
  /** Shows what is known, and asks for what isn't. */
  function want(key) {
    if (known.get(key)?.from !== sourceOf(key) && !loading.has(key)) load(key).then(() => { if (S.doc === key) draw(); }, () => {});
    return known.get(key);
  }
  function wantVersion(key, id) {
    const at = `${key} ${id} ${entry(key)?.version}`;
    if (!versions.has(at)) {
      versions.set(at, null);
      get(`${pathOf(key)}?version=${id}`).then((version) => { versions.set(at, version); draw(); }, () => versions.delete(at));
    }
    return versions.get(at);
  }

  function take(pages) {
    feed = pages ?? [];
    for (const key of feed.map(keyOf)) follow(key);
  }

  // ---------- the screens ----------
  const withFiles = () => feed.filter((entry) => entry.project !== null);
  const everyone = () => (withFiles().length ? crowd(withFiles().map((entry) => seatOf(entry.project))) : '');
  const scopeHTML = (key) => (key === 'fixed' ? '' : projectOf(key) ? forOne(titleOf(key), seatOf(projectOf(key).id)) : forAll(everyone()));
  const row = (key, icon = '') => `<li><button class="row link" data-doc="${esc(key)}" data-k="doc-${esc(key)}">${icon}<span class="t">${esc(titleOf(key))}${entry(key)?.outside ? '<small class="red">Changed outside the app</small>' : draftOf(key) ? '<small>Not saved yet</small>' : ''}</span>${arrow()}</button></li>`;
  function rulesHTML() {
    const own = withFiles().map(keyOf);
    return `<section><h2>${everyone()}For all projects</h2><ul class="links">${row('ways')}${row('checklists')}</ul></section>${
      own.length ? `<section class="ones"><h2>Only for one project</h2><p class="hint">If the two disagree, these win.</p><ul class="links">${own.map((key) => row(key, solo(seatOf(projectOf(key)?.id)))).join('')}</ul></section>` : ''}
      <button class="fixed quiet" data-doc="fixed" data-k="doc-fixed">What comes with the app${arrow()}</button>`;
  }

  /** The text to read. Long parts fold, so that a page of rules stays light. */
  function readHTML(key, html) {
    const page = make(`<div>${html}</div>`), parts = [[]];
    for (const el of page.children) {
      if (el.nodeName === 'H2') parts.push([]);
      parts.at(-1).push(el);
    }
    for (const list of page.querySelectorAll('ol')) [...list.children].forEach((li, i) => { li.dataset.n = `${(list.start || 1) + i}.`; });
    const all = (els) => els.map((el) => el.outerHTML).join('');
    return parts.filter((part) => part.length).map((part, i) => {
      const at = `part-${i}`, open = unfolded.has(at), long = part.map((el) => el.textContent).join(' ').split(/\s+/).length > LONG;
      if (key === 'fixed' && part[0].nodeName === 'H2') return `<section class="part shut"><h2><button data-part="${at}" data-k="${at}" aria-expanded="${open}">${esc(part[0].textContent)}</button></h2>${open ? all(part.slice(1)) : ''}</section>`;
      return `<section class="part">${all(long && !open ? part.slice(0, 2) : part)}${long && part.length > 2 ? `<button class="fold" data-part="${at}" data-k="${at}" aria-expanded="${open}">${open ? 'Less' : 'More'}</button>` : ''}</section>`;
    }).join('');
  }
  /** `of` says what the card shows. A tap carries it, and with another one the buttons are new ones too. */
  const pick = (why, changes, was, will, of, buttons) => `<div class="ask sug"><p class="q">Which one do you want to keep?</p><p class="why">${esc(why)}</p>${diffHTML(changes, was, will)}<div class="answers">${buttons.map(([name, text]) => `<button class="btn second" data-keep="${name}" data-of="${esc(of)}" data-k="keep-${name}-${esc(of)}">${text}</button>`).join('')}</div></div>`;
  /** Whose coordinator couldn't be told about this page. The app keeps trying, so there's nothing to do. */
  function unheardHTML(key) {
    const names = (entry(key)?.unheard ?? []).flatMap((id) => S.projects.get(id)?.name ?? []);
    return `<div role="status">${names.length ? `<p class="hint unheard">${esc([names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and '))} ${names.length > 1 ? 'haven’t' : 'hasn’t'} heard about this yet.</p>` : ''}</div>`;
  }
  function docHTML(key, page) {
    const title = `<h1 tabindex="-1">${esc(page.title ?? titleOf(key))}</h1>`;
    if (choice?.key === key) return `${title}${scopeHTML(key)}${pick('This page changed while you were writing.', choice.changes, 'Newer', 'Yours', choice.version, [['newer', 'Newer'], ['yours', 'Yours']])}`;
    if (page.outside && !editing()) return `${title}${scopeHTML(key)}${pick(`This was changed outside the app, ${momentOf(page.outside.at)}.`, page.outside.changes, 'In the app', 'Outside', `${page.outside.id} ${page.version}`, [['outside', 'Outside'], ['app', 'In the app']])}`;
    if (key === 'fixed') return `${title}<p class="hint">${page.name === null ? 'Every coordinator gets this.' : `Every coordinator gets this. Here it is as ${esc(page.name)} gets it.`}</p><div class="text">${readHTML(key, page.html)}</div>`;
    return `${title}<div class="under">${scopeHTML(key)}<button class="quiet earlier" data-do="versions" data-k="versions">Earlier versions${arrow()}</button></div>${unheardHTML(key)}<div class="text">${readHTML(key, page.html)}</div>`;
  }
  const whoHTML = ({ by, project }) => (by === 'user' ? 'by you' : by === 'suggestion' ? `suggested by ${project === null ? 'a coordinator' : esc(project)}` : '');
  const faceOf = ({ by, project }) => { const seat = [...S.projects.values()].findIndex((entry) => entry.name === project); return by === 'user' ? cast('me') : by === 'suggestion' && seat >= 0 ? solo(seat) : '<span class="none-yet"></span>'; };
  const versionsHTML = (key, page) => `<h1 tabindex="-1">Earlier versions</h1><p class="hint">${esc(titleOf(key))}</p><ul class="links history">${page.versions.map((version, i) => `<li><button class="row link" data-version="${version.id}" data-k="v-${version.id}">${faceOf(version)}<span class="t">${esc(version.label)}<small>${dayOf(version.at)}${whoHTML(version) ? `, ${whoHTML(version)}` : ''}${i ? '' : '. In use now'}</small></span>${arrow()}</button></li>`).join('')}</ul>`;
  function versionHTML({ at, label, html, changes, after, ...by }) {
    const who = whoHTML(by);
    return `<h1 tabindex="-1">${dayOf(at)}</h1><p class="hint">${esc(label)}.${who ? ` ${who[0].toUpperCase()}${who.slice(1)}.` : ''}</p>${html === null ? diffHTML(changes, 'Before', 'After') : `<div class="text">${readHTML('version', html)}</div>`}${
      after ? `<div class="back-to"><button class="btn" data-do="restore" data-k="restore">Restore this version</button><p class="hint">${after > 1 ? 'Everything changed after it goes back too.' : 'The change made after it goes back.'}</p></div>` : '<p class="hint">This is the version in use now.</p>'}`;
  }

  const editing = () => S.view === 'doc' && editor?.key === S.doc && S.edit;
  /** Makes a change without moving the line that is being read. */
  function hold(change) {
    const { top } = middle.getBoundingClientRect(), all = () => [...middle.querySelectorAll('.text :is(h2, h3, p, li, pre)')];
    const seen = middle.scrollTop > 40 && all().find((el) => el.getBoundingClientRect().bottom > top + 8), text = seen && seen.textContent, was = seen && seen.getBoundingClientRect().top, scroll = middle.scrollTop;
    change();
    const now = text && all().find((el) => el.textContent === text);
    if (now) middle.scrollTop += now.getBoundingClientRect().top - was;
    else middle.scrollTop = Math.min(scroll, middle.scrollHeight);
    return now || null;
  }

  function show(view) {
    const key = S.doc, at = [view, view === 'rules' ? '' : key, view === 'version' ? S.ver : ''].join(' ');
    if (at !== shown) {
      close();
      shown = at;
      unfolded.clear();
      choice = null;
      S.edit = view === 'doc' && key !== 'fixed' && draftOf(key) !== null;
      screen = make(view === 'rules' ? '<div class="rules enter"></div>' : `<article class="doc enter${key === 'fixed' ? ' given' : ''}"></article>`);
      middle.replaceChildren(screen);
    }
    if (view === 'rules') return morph(screen, rulesHTML());
    const page = want(key), version = view === 'version' ? wantVersion(key, S.ver) : null;
    if (!page || (view === 'version' && !version)) return;
    if (view === 'versions') return morph(screen, versionsHTML(key, page));
    if (view === 'version') return morph(screen, versionHTML(version));
    if (editing()) return;
    if (page.outside) S.edit = false;
    if (S.edit) return void open(page, draftOf(key));
    hold(() => morph(screen, docHTML(key, page)));
  }
  /** Another screen takes the place of this one. */
  function leave() {
    close();
    shown = null;
  }
  function close() {
    editor?.close();
    editor?.root.remove();
    editor = null;
  }

  // ---------- the bar with Edit, or Cancel and Save ----------
  function drawBars(view) {
    const on = inRules(view), key = S.doc, edit = on && view === 'doc' && editing(), name = titleOf(key), can = view === 'doc' && key !== 'fixed' && !entry(key)?.outside && !choice && known.has(key);
    const cancel = '<button class="flat-btn" data-do="cancel" data-k="cancel">Cancel</button>', save = `<button class="btn" data-do="save" data-k="save"><span class="t">${esc(!projectOf(key) ? 'Save for all projects' : name.length > 16 ? 'Save for this project' : `Save for ${name}`)}</span></button>`;
    const change = can && !edit ? '<button class="btn second" data-do="edit" data-k="edit">Edit</button>' : '', tools = '<div class="tools" role="toolbar" aria-label="Text" data-k="tools"><button data-tool="heading" aria-pressed="false">Heading</button><button data-tool="list" aria-pressed="false">List</button></div>';
    const up = { rules: home(), doc: 'Instructions', versions: name, version: 'Earlier versions' }[view];
    bars.top.hidden = isPhone() || !on;
    fill(bars.top, !on || isPhone() ? '' : edit ? cancel + tools + save : `<button class="flat-btn up" data-do="up" data-k="up">${arrow('left')}<span class="t">${esc(up)}</span></button>${change}`);
    bars.head.hidden = !isPhone() || !on;
    fill(bars.head, !on || !isPhone() ? '' : edit ? cancel + save : change);
    bars.low.hidden = !isPhone() || !edit;
    fill(bars.low, isPhone() && edit ? tools : '');
    if (edit) press(editor.current());
  }
  const press = (kind) => { for (const button of document.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', String(button.dataset.tool === kind)); };

  // ---------- writing ----------
  /** The page itself becomes writable, where it is. */
  async function open(page, draft) {
    const key = S.doc, blocks = draft ? (await post('/api/pages/blocks', { body: draft.text }).catch(() => null))?.blocks : page.blocks;
    if (!blocks || S.doc !== key || S.view !== 'doc' || !S.edit || editing()) return;
    close();
    const now = hold(() => {
      morph(screen, `${projectOf(key) ? `<label class="field"><span>Name</span><input id="doc-name" autocomplete="off" maxlength="40"></label>` : `<h1 tabindex="-1">${esc(titleOf(key))}</h1>`}<div class="under">${scopeHTML(key)}</div>`);
      const root = make(`<div class="text" id="editor" role="textbox" aria-multiline="true" aria-label="${esc(titleOf(key))}" spellcheck="false"></div>`);
      screen.append(root);
      screen.was = null;
      if (nameField()) nameField().value = draft?.name ?? page.title;
      editor = { ...openEditor(root, blocks, { changed, moved: press }), root, key, base: draft?.base ?? page.version, from: page };
    });
    if (!isPhone() || !draft) editor.enter(now ?? undefined);
    follow(key);
    draw();
  }

  async function save(over) {
    if (saving) return;
    const key = S.doc, draft = over ?? written(), page = editor?.from;
    if (page && same(draft, page) && !over) return stop(key);
    saving = true;
    try {
      const result = await post(`${pathOf(key)}/save`, { base: draft.base, body: draft.text, name: draft.name });
      if (result.newer) {
        const { changes } = await post(`${pathOf(key)}/compare`, { body: draft.text, name: draft.name });
        await load(key, true);
        choice = { key, changes, draft, version: known.get(key).version };
        S.edit = false;
        close();
        middle.scrollTop = 0;
        return draw();
      }
      keep(key, null);
      choice = null;
      await load(key, true);
      stop(key);
      offer(`Saved for ${projectOf(key) ? draft.name ?? titleOf(key) : 'all projects'}.`, () => takeBack(key, { version: result.version }));
    } catch (error) {
      note(error.status === 400 && error.says ? error.says : 'That didn’t work. Try again.');
    } finally {
      saving = false;
    }
  }
  let saving = false;
  /** Back to reading, at the same place. */
  function stop(key) {
    keep(key, null);
    S.edit = false;
    hold(() => {
      close();
      draw();
    });
    document.querySelector('[data-do=edit]')?.focus({ preventScroll: true });
  }
  function cancel() {
    const key = S.doc, draft = written(), isSame = same(draft, editor.from);
    stop(key);
    if (!isSame) getBack(key, draft);
  }
  const getBack = (key, draft) => offer('Not saved.', () => {
    keep(key, draft);
    if (S.view === 'doc' && S.doc === key) S.edit = true;
    draw();
  }, 'Get it back');

  async function takeBack(key, what) {
    const { done } = await post(`${pathOf(key)}/back`, what);
    if (!done) return note('This has changed since.');
    await load(key, true);
    draw();
  }
  async function keepOne(which, button) {
    const key = S.doc, all = [...button.closest('.answers').children];
    for (const el of all) el.disabled = true;
    try {
      if (which === 'yours') return await save({ ...choice.draft, base: choice.version });
      if (which === 'newer') {
        const { draft } = choice;
        choice = null;
        keep(key, null);
        stop(key);
        return getBack(key, draft);
      }
      const [outside, base] = button.dataset.of.split(' ').map(Number), result = await post(`${pathOf(key)}/keep`, { outside, which, base }).catch((error) => { if (error.status === 410) return { newer: true }; throw error; });
      if (result.newer) { await load(key, true); draw(); return note('This has changed. Look at it again.'); }
      await load(key, true);
      S.edit = Boolean(draftOf(key));
      draw();
      document.querySelector('[data-do=edit]')?.focus({ preventScroll: true });
      offer(which === 'outside' ? 'Kept the one from outside.' : 'Kept the one in the app.', () => takeBack(key, { outside, ...(which === 'outside' ? { version: result.version } : {}) }));
    } catch {
      note('That didn’t work. Try again.');
    } finally {
      for (const el of all) el.disabled = false;
    }
  }
  async function restore() {
    const key = S.doc, version = S.ver;
    try {
      const result = await post(`${pathOf(key)}/restore`, { base: entry(key).version, version });
      if (result.newer) return note('This has changed. Look at it again.');
      await load(key, true);
      back((from) => from.view === 'doc');
      offer('Restored.', () => takeBack(key, { version: result.version }));
    } catch {
      note('That didn’t work. Try again.');
    }
  }

  const go = {
    rules: () => { if (!inRules(S.view)) visit({ view: 'rules', open: null }); draw(); },
    up: () => back(),
    versions: () => step({ view: 'versions' }),
    edit: () => { S.edit = true; open(known.get(S.doc), draftOf(S.doc)); },
    save: () => save(),
    cancel, restore,
  };
  function step(to) {
    visit(to);
    wanted = true;
    draw();
  }
  /** The title gets the focus once the page is there. */
  let wanted = false;
  /** Whether the click was for this screen. */
  function click(button) {
    const d = button.dataset;
    if (d.doc) step({ view: 'doc', doc: d.doc });
    else if (d.version) step({ view: 'version', ver: Number(d.version) });
    else if (d.part) { unfolded.delete(d.part) || unfolded.add(d.part); draw(); }
    else if (d.keep) keepOne(d.keep, button);
    else if (d.tool) editor?.tool(d.tool);
    else if (d.do && go[d.do]) go[d.do]();
    else return false;
    return true;
  }
  document.addEventListener('mousedown', (e) => { if (e.target.closest('[data-tool]')) e.preventDefault(); }); // the cursor stays in the text
  document.addEventListener('input', (e) => { if (e.target.id === 'doc-name' && editor) changed(); });

  return {
    take, leave, click, bars: drawBars, editing,
    show(view) {
      show(view);
      const title = middle.querySelector('h1');
      if (wanted && (title || editor)) { wanted = false; if (!editor) title.focus({ preventScroll: true }); }
    },
    everyone,
    told: () => feed.some((entry) => entry.outside),
    /** Opens the page that was changed outside. False if that has been settled. */
    changed(id) {
      const found = feed.find((entry) => entry.outside === id);
      if (found) step({ view: 'doc', doc: keyOf(found) });
      return Boolean(found);
    },
    /** Whether a page or one of its versions can still be shown. */
    has: (key) => key === 'fixed' || entry(key) !== undefined,
  };
}
