// Pictures and files: added at the message box, on their way to T3, and shown in the chat. The page keeps what isn't sent yet in the browser's own storage, so a closed page loses nothing.
import { $, esc, make, morph } from './dom.js';

const MB = 1024 * 1024;
/** T3's limits, as in `src/uploads.ts`. T3's own window also makes pictures this small, because a model takes no larger ones. */
const PICTURE = 10 * MB, FILE = 50 * MB, PICTURES = 80 * MB, MOST = 100, EDGE = 2000, SMALL = 396;
/** One after the other, because T3 gives each file five minutes. */
const TRIES = 5, STALLED = 30_000, LONGEST = 290_000;
const named = (names, one, many) => (names.length === 1 ? `“${names[0]}” ${one}` : `${names.length} files ${many}`);
const WHY = {
  large: (names) => `${named(names, 'is too large, so it wasn’t added.', 'are too large, so they weren’t added.')} A file can have up to 50 MB.`,
  empty: (names) => `${named(names, 'is empty, so it wasn’t added.', 'are empty, so they weren’t added.')}`,
  unread: (names) => `${named(names, 'couldn’t be read, so it wasn’t added.', 'couldn’t be read, so they weren’t added.')}`,
  folder: () => 'A folder can’t be added, only files.',
  heic: (names) => `${named(names, 'is an iPhone photo (HEIC)', 'are iPhone photos (HEIC)')}, which this browser can’t open. Use Safari, or save ${names.length === 1 ? 'it' : 'them'} as JPEG.`,
  many: (names) => `A message can have up to ${MOST} files, so ${names.length === 1 ? `“${names[0]}” wasn’t` : `${names.length} weren’t`} added.`,
  sum: (names) => `A message can have up to 80 MB of pictures, so ${names.length === 1 ? `“${names[0]}” wasn’t` : `${names.length} weren’t`} added.`,
};

// ---------- pictures ----------
/** By the first bytes, as the app looks at them too. */
async function kindOf(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer()), at = (from, word) => [...word].every((c, i) => b[from + i] === c.charCodeAt());
  return at(1, 'PNG\r\n') && b[0] === 0x89 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : at(0, 'GIF8') ? 'image/gif' : at(0, 'RIFF') && at(8, 'WEBP') ? 'image/webp' : null;
}
async function opened(blob, use) {
  const img = new Image(), url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    return await use(img, img.naturalWidth, img.naturalHeight);
  } finally {
    img.src = '';
    URL.revokeObjectURL(url);
  }
}
async function drawn(img, [x, y, w, h], width, height, type) {
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d', { alpha: type !== 'image/jpeg' });
  Object.assign(canvas, { width, height });
  if (type === 'image/jpeg') { pen.fillStyle = '#fff'; pen.fillRect(0, 0, width, height); }
  pen.drawImage(img, x, y, w, h, 0, 0, width, height);
  const blob = await new Promise((done) => canvas.toBlob(done, type, 0.9));
  canvas.width = canvas.height = 0; // a phone has little memory for these
  if (!blob) throw new Error('not drawn');
  return blob;
}
/** The middle of a picture as a small square, so a chat full of photos stays light. */
const smallOf = (blob) => opened(blob, (img, w, h) => {
  const edge = Math.min(w, h), to = Math.min(edge, SMALL);
  return drawn(img, [(w - edge) / 2, (h - edge) / 2, edge, edge], to, to, 'image/jpeg');
});
/** What is sent for a file: a picture in a kind and size that T3 takes, or the file as it is. Throws a word of `WHY`. */
async function prepared(file) {
  if (file.size === 0) throw 'empty';
  if (file.size > FILE) throw 'large';
  let blob;
  try {
    blob = new Blob([await file.arrayBuffer()], { type: file.type }); // a copy, because the file can be gone or changed later
  } catch {
    throw 'unread';
  }
  const heic = /^image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name), kind = await kindOf(blob), plain = { blob, name: file.name || 'file', type: file.type, picture: false };
  if (!heic && kind === null && !/^image\/(?!svg)/.test(file.type)) return plain;
  try {
    return await opened(blob, async (img, w, h) => {
      const scale = Math.min(1, EDGE / Math.max(w, h));
      if (!w || !h) return plain;
      if (kind === 'image/gif' ? blob.size <= PICTURE : kind !== null && scale === 1 && blob.size <= PICTURE) return { ...plain, type: kind, picture: true, small: await smallOf(blob) };
      if (kind === 'image/gif') return plain; // redrawn, it would stand still
      const to = [[0, 0, w, h], Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
      let less = await drawn(img, ...to, heic || kind === 'image/jpeg' ? 'image/jpeg' : 'image/png');
      if (less.size > PICTURE) less = await drawn(img, ...to, 'image/jpeg');
      return { blob: less, name: `${plain.name.replace(/\.\w{1,5}$/, '')}.${less.type === 'image/jpeg' ? 'jpg' : 'png'}`, type: less.type, picture: true, small: await smallOf(less) };
    });
  } catch {
    if (heic) throw 'heic';
    return plain; // it only says that it's a picture
  }
}

// ---------- what isn't sent yet ----------
/** In the browser's storage, by the file's ID. What it doesn't take, such as in a private window, stays only as long as the page. */
const held = new Map();
let base = null;
/** An iPhone closes the connection to it when the app was in the background for long, so it's opened once more. */
const inBase = (mode, work) => ask(mode, work).catch(() => { base = null; return ask(mode, work); });
function ask(mode, work) {
  base ??= new Promise((resolve, reject) => {
    const asked = indexedDB.open('files', 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore('files');
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
  return base.then((db) => new Promise((resolve, reject) => {
    const change = db.transaction('files', mode), asked = work(change.objectStore('files'));
    change.oncomplete = () => resolve(asked.result);
    change.onerror = change.onabort = () => reject(change.error);
  }));
}
const put = (id, kept) => inBase('readwrite', (files) => files.put({ ...kept, at: Date.now() }, id)).catch(() => { held.set(id, kept); });
/** Undefined if it isn't there. An error says only that it can't be read right now. */
const get = async (id) => held.get(id) ?? inBase('readonly', (files) => files.get(id));
function forget(id) {
  held.delete(id);
  inBase('readwrite', (files) => files.delete(id)).catch(() => {});
}
/** Clears what no message has any more. Only after a minute, because another tab may just be adding it. */
async function tidy(wanted) {
  const [ids, all] = await Promise.all([inBase('readonly', (files) => files.getAllKeys()), inBase('readonly', (files) => files.getAll())]);
  ids.forEach((id, i) => { if (!wanted().has(id) && Date.now() - all[i].at > 60_000) forget(id); });
}

/**
 * `drafts` reads and writes a project's draft, `online` says whether T3 can be reached, `changed` is called when the box looks
 * different, `ready` when all files of a project are there, and `say` shows a line, with `true` if it's about files that weren't added. `edited` means that it's another message now,
 * and `halt` that it no longer goes out by itself.
 */
export function attachments({ drafts, projects, here, online, sending, token, signedOut, drop, changed, edited, halt, ready, say, hold }) {
  const adding = new Map(), going = new Map(), tries = new Map(), later = new Map(), smalls = new Map();
  const button = $('#add'), input = $('#pick'), box = $('#box'), list = $('#added'), status = $('#going');
  const filesOf = (pid) => drafts.of(pid).files ?? [];
  let picking = false, was = false, chain = Promise.resolve();

  /** Changes a project's files as they are now, because much can have happened since they were read. */
  function change(pid, work) {
    const draft = drafts.of(pid);
    drafts.keep(pid, { ...draft, files: work(draft.files ?? []) });
    changed(pid);
  }

  // ---------- adding ----------
  /** One after the other, so that a phone never opens two large photos at once, and they keep their order. */
  function add(pid, files, folders = 0) {
    if (!files.length && !folders) return;
    const count = adding.get(pid) ?? { done: 0, all: 0 }, problems = new Map(folders ? [['folder', ['']]] : []);
    count.all += files.length;
    adding.set(pid, count);
    say(pid, null);
    if (!sending(pid)) edited(pid);
    changed(pid);
    chain = chain.then(async () => {
      for (const file of files) {
        try {
          if (filesOf(pid).length >= MOST) throw 'many';
          const { blob, small, name, type, picture } = await prepared(file), id = crypto.randomUUID();
          if (picture && filesOf(pid).reduce((sum, one) => sum + (one.picture ? one.size : 0), blob.size) > PICTURES) throw 'sum';
          await put(id, { blob, small });
          if (small) smalls.set(id, URL.createObjectURL(small));
          // What T3 is getting right now, or may have already, stays as it is. This belongs to another message.
          while (sending(pid)) await new Promise((resolve) => setTimeout(resolve, 50));
          if (drafts.of(pid).posted) edited(pid);
          change(pid, (files) => [...files, { id, name, type, size: blob.size, picture }]);
          pump();
        } catch (why) {
          const word = WHY[why] ? why : 'unread';
          problems.set(word, [...(problems.get(word) ?? []), file.name]);
        }
        count.done++;
        changed(pid);
      }
      if (count.done >= count.all) adding.delete(pid);
      if (problems.size) halt(pid); // the user may not want it without what's missing
      if (problems.size) say(pid, [...problems].map(([why, names]) => WHY[why](names)).join(' '), true);
      changed(pid);
      check(pid);
    });
  }
  button.addEventListener('click', () => { picking = true; input.click(); });
  input.addEventListener('cancel', () => { picking = false; });
  input.addEventListener('change', () => {
    picking = false;
    const files = [...input.files];
    input.value = ''; // else the same file can't be chosen twice
    if (here()) add(here(), files);
  });
  const usable = () => here() && !box.hidden;
  addEventListener('paste', (e) => {
    const { files, types } = e.clipboardData, elsewhere = e.target.closest?.('input, textarea, [contenteditable]');
    if (!files.length || !usable() || (elsewhere && elsewhere.id !== 'text')) return;
    // Text from a document or a table comes with a picture of itself.
    if (types.includes('text/html') && e.clipboardData.getData('text/plain').trim()) return;
    e.preventDefault();
    add(here(), [...files]);
  });
  // Anywhere else on the page the browser would leave it and open the file.
  const over = (e) => usable() && $('#pane').contains(e.target);
  for (const kind of ['dragenter', 'dragover']) addEventListener(kind, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = over(e) ? 'copy' : 'none';
    box.classList.toggle('drop', Boolean(over(e)));
  });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) box.classList.remove('drop'); });
  addEventListener('drop', (e) => {
    box.classList.remove('drop');
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (!over(e)) return;
    const items = [...e.dataTransfer.items].filter((item) => item.kind === 'file'), folder = (item) => item.webkitGetAsEntry?.()?.isDirectory;
    add(here(), items.filter((item) => !folder(item)).map((item) => item.getAsFile()).filter(Boolean), items.filter(folder).length);
  });

  list.addEventListener('click', (e) => {
    const off = e.target.closest('[data-less]'), pid = here();
    if (!off || !pid || sending(pid)) return;
    const { less: id } = off.dataset, at = filesOf(pid).findIndex((file) => file.id === id);
    say(pid, null);
    edited(pid);
    change(pid, (files) => files.filter((file) => file.id !== id));
    gone(id);
    drop(pid, id);
    ([...list.querySelectorAll('[data-less]')].at(at) ?? list.querySelector('li:last-child [data-less]') ?? button).focus({ preventScroll: true });
  });
  function gone(id) {
    going.get(id)?.stop();
    clearTimeout(later.get(id));
    for (const map of [tries, later, going]) map.delete(id);
    if (smalls.has(id)) URL.revokeObjectURL(smalls.get(id));
    smalls.delete(id);
    forget(id);
  }

  // ---------- on their way ----------
  /** Starts what can start. Called whenever something could have changed that. */
  function pump() {
    const now = online();
    if (now && !was) { tries.clear(); for (const timer of later.values()) clearTimeout(timer); later.clear(); }
    was = now;
    if (!now) return;
    for (const pid of projects()) check(pid); // another tab may have finished it
    for (const pid of projects()) for (const file of filesOf(pid)) {
      if (going.size) return;
      if (!file.up && !going.has(file.id) && !later.has(file.id) && (tries.get(file.id) ?? 0) < TRIES) upload(pid, file);
    }
  }
  async function upload(pid, file) {
    const { id, name, type, picture } = file, since = Date.now(), one = { sent: 0, stop: () => { one.stopped = true; one.request?.abort(); } };
    going.set(id, one);
    // Two tabs show the same draft, and one of them is enough.
    const status = await navigator.locks.request(`file ${id}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return 'elsewhere';
      const kept = await get(id);
      if (one.stopped) return 'stopped';
      return kept ? post(`/api/projects/${encodeURIComponent(pid)}/upload?${new URLSearchParams({ id, name, type, picture: picture ? '1' : '' })}`, kept.blob, one, pid) : 'lost';
    }).catch(() => 'unread');
    if (going.get(id) === one) going.delete(id);
    if (one.stopped) return pump();
    if (status === 401 && one.token === token()) return signedOut(); // with another one by now, it goes once more
    if (status === 204) {
      tries.delete(id);
      change(pid, (files) => files.map((other) => (other.id === id ? { ...other, up: true } : other)));
      check(pid);
    } else if (status === 'lost') {
      edited(pid);
      change(pid, (files) => files.filter((other) => other.id !== id));
      say(pid, `“${name}” isn’t in this browser any more. Add it again.`);
    } else if (status === 415) change(pid, (files) => files.map((other) => (other.id === id ? { ...other, picture: false } : other)));
    else {
      const late = Date.now() - since > LONGEST, count = status === 'elsewhere' ? 0 : late ? TRIES : (tries.get(id) ?? 0) + 1;
      tries.set(id, count);
      if (count < TRIES) later.set(id, setTimeout(() => { later.delete(id); pump(); }, status === 'elsewhere' ? 2000 : Math.min(500 * 2 ** count, 8000)));
      else if (online()) { halt(pid); say(pid, late ? `“${name}” took longer than 5 minutes, so it didn’t go through. Try again with a faster connection.` : `“${name}” didn’t go through. Tap Send to try again.`); }
      changed(pid);
    }
    pump();
  }
  /** Not `fetch`, because that doesn't say how much is on its way. */
  const post = (path, blob, one, pid) => new Promise((resolve) => {
    const request = (one.request = new XMLHttpRequest());
    let stalled;
    const moves = () => { clearTimeout(stalled); stalled = setTimeout(() => request.abort(), STALLED); };
    request.open('POST', path);
    request.setRequestHeader('x-page-token', one.token = token());
    request.upload.onprogress = ({ loaded }) => { one.sent = loaded; moves(); changed(pid); };
    request.onloadend = () => { clearTimeout(stalled); resolve(request.status); };
    moves();
    request.send(blob);
  });
  const settled = (pid) => !adding.has(pid) && filesOf(pid).every((file) => file.up);
  const check = (pid) => { if (settled(pid)) ready(pid); };

  // ---------- at the box ----------
  function draw(pid, waits) {
    const files = pid ? filesOf(pid) : [], count = adding.get(pid), open = files.filter((file) => !file.up);
    for (const { id, picture } of files) if (picture && !smalls.has(id)) {
      smalls.set(id, null);
      get(id).then((kept) => { if (kept?.small && smalls.get(id) === null) { smalls.set(id, URL.createObjectURL(kept.small)); changed(pid); } }, () => {});
    }
    const all = files.reduce((sum, file) => sum + file.size, 0) || 1, there = files.reduce((sum, file) => sum + (file.up ? file.size : Math.min(going.get(file.id)?.sent ?? 0, file.size)), 0);
    const part = `<span aria-hidden="true">, ${Math.min(99, Math.floor((there / all) * 100))}%</span>`, one = files.length === 1;
    const words = waits ? `Sends when ${one ? 'it’s' : 'they’re'} uploaded${part}` : count ? `Adding ${Math.min(count.done + 1, count.all)} of ${count.all}` : open.length ? `Uploading${one ? '' : ` ${files.length - open.length + 1} of ${files.length}`}${part}` : '';
    const html = files.map(({ id, name, picture, up }) => `<li data-k="${id}" class="${picture ? 'pic' : 'paper'}${up ? '' : ' open'}">${
      picture && smalls.get(id) ? `<img alt="${esc(name)}" src="${smalls.get(id)}">` : `<span>${esc(name)}</span>`}<button type="button" data-less="${id}" aria-label="Take off ${esc(name)}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8"/></svg></button></li>`).join('');
    if (list.was === html && status.was === words) return;
    const more = list.children.length < files.length;
    hold(() => {
      morph(list, html);
      list.hidden = !files.length;
      morph(status, words);
      status.hidden = !words;
    });
    if (more) list.scrollLeft = list.scrollWidth;
  }

  // ---------- in the chat ----------
  /** Small pictures of messages: their address, or null if T3 has them no more. Those of a message from this page are known by the end of its ID. */
  const shown = new Map(), own = new Map(), chips = new Map();
  const seenAs = (key) => {
    if (!shown.has(key)) {
      const [, id, n] = JSON.parse(key), url = [...own].find(([sent]) => id.endsWith(sent))?.[1][n];
      if (url) shown.set(key, url);
    }
    return shown.get(key);
  };
  /** The pictures in rows, and below them the files by name. */
  function sentHTML(p, { id, files = [] }, chip) {
    const all = files.map(({ name, picture }, n) => {
      const key = JSON.stringify([p.id, id, n]), src = picture ? seenAs(key) : null;
      chips.set(key, chip(name));
      return src === null ? [false, chip(name)] : [true, `<button type="button" class="pic" data-large="${esc(key)}" data-name="${esc(name)}" data-k="pic-${n}" aria-label="Open ${esc(name)}"><img alt="" data-sent="${esc(key)}"${src ? ` src="${src}"` : ''}></button>`];
    });
    return [true, false].map((picture) => all.filter(([is]) => is === picture).map(([, html]) => html).join('')).map((html, i) => (html ? `<div class="sent" data-k="sent-${i}">${html}</div>` : '')).join('');
  }
  const near = new IntersectionObserver((entries) => { for (const { isIntersecting, target } of entries) if (isIntersecting) { near.unobserve(target); small(target); } }, { rootMargin: '600px' });
  const seen = new WeakSet();
  /** Gets the pictures in a part of the page once they come near the screen. */
  function show(el) {
    for (const img of el.querySelectorAll('img[data-sent]:not([src])')) if (!seen.has(img)) { seen.add(img); near.observe(img); }
  }
  async function load(key) {
    const [pid, message, n] = JSON.parse(key), response = await fetch(`/api/projects/${encodeURIComponent(pid)}/sent?${new URLSearchParams({ message, n })}`, { headers: { 'x-page-token': token() }, signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw Object.assign(new Error('no picture'), { status: response.status });
    return response.blob();
  }
  async function small(img) {
    const key = img.dataset.sent;
    for (let tries = 1; img.isConnected; tries++) {
      try {
        if (!shown.has(key)) shown.set(key, URL.createObjectURL(await smallOf(await load(key))));
        img.src = shown.get(key);
        return;
      } catch (error) {
        if (error.status === 404 || error.name === 'EncodingError') {
          shown.set(key, null);
          return hold(() => img.parentNode.replaceWith(make(chips.get(key))));
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(2000 * tries, 30_000)));
      }
    }
  }
  /** A picture as large as the screen lets it be. */
  document.addEventListener('click', async (e) => {
    const from = e.target.closest('[data-large]');
    if (!from) return;
    const { large: key, name } = from.dataset, dialog = make(`<dialog id="large" aria-label="${esc(name)}"><img alt="${esc(name)}"${shown.get(key) ? ` src="${shown.get(key)}"` : ''}><p role="status"></p><button type="button" class="icon" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg></button></dialog>`), img = dialog.querySelector('img');
    let url = null;
    dialog.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (url) URL.revokeObjectURL(url);
      ([...document.querySelectorAll('[data-large]')].find((one) => one.dataset.large === key && one.getClientRects().length) ?? from).focus({ preventScroll: true });
    });
    document.body.append(dialog);
    dialog.showModal();
    try {
      const blob = await load(key);
      if (!dialog.isConnected) return;
      img.src = url = URL.createObjectURL(blob);
      img.classList.add('loaded');
    } catch {
      dialog.querySelector('p').textContent = 'The picture can’t be loaded right now.';
    }
  });

  return {
    add, pump, draw, show, sentHTML, settled,
    has: (pid) => filesOf(pid).length > 0 || adding.has(pid),
    /** Something is being chosen or added, so the page must not be loaded again now. */
    busy: () => picking || adding.size > 0,
    /** Tries again what had failed. */
    again: () => { tries.clear(); for (const timer of later.values()) clearTimeout(timer); later.clear(); pump(); },
    /** T3 has a message's files no more. */
    lost: (pid) => { change(pid, (files) => files.map(({ up: _, ...file }) => file)); pump(); },
    /** T3 has the message. What its pictures look like is known already. The files in `still` are in another one too. */
    sent({ id: message, files = [] }, still = []) {
      own.set(message, files.map(({ id }) => smalls.get(id)));
      for (const { id } of files) { smalls.delete(id); if (!still.some((one) => one.id === id)) gone(id); }
    },
    /** Lets go of every file that waits to be sent. The words stay, and under which ID T3 may have them already. */
    async clear() {
      held.clear();
      for (const key of Object.keys(localStorage)) if (key.startsWith('draft:')) {
        const pid = key.slice(6), { text, about, id, posted, tried = [] } = drafts.of(pid), words = text.trim();
        halt(pid);
        for (const { id } of filesOf(pid)) gone(id);
        drafts.keep(pid, words ? { text, about, ...(posted ? { id, posted } : {}), tried: tried.filter((one) => one.text.trim() === words).map(({ id, text, about }) => ({ id, text, about })) } : { text: '' });
      }
      await Promise.race([inBase('readwrite', (files) => files.clear()).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1000))]);
    },
    tidy: (wanted) => tidy(wanted).catch(() => {}),
  };
}
