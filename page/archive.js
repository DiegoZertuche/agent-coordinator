// Archiving a project and bringing it back: what the menu says, Undo, and the group at the end of the list. The server stops a team first, and only then is it archived.
import { esc, fill } from './dom.js';
import { cast } from './robots.js';

const FAILED = 'That didn’t work. Try again.', CHANGED = 'This has changed. Look at it again.';
/** So long after the server took a tap, the page looks how it went, whatever it has heard until then. */
const LATE = 4000;
/** Whether the team has to be stopped, as far as the page knows. */
const runs = (t) => ['up', 'starting', 'stopping'].includes(t.power.is);
const first = (t) => (runs(t) && (t.power.sure || t.power.is !== 'up') ? 'Stops the team. Whoever is working finishes' : ['up', 'unsure'].includes(t.power.is) && !t.gone ? 'If the team is running, it’s stopped first' : '');
/** The app can't stop what a coordinator started in T3. */
const goesOn = (p) => (p.mood === 'working' || p.threads.some(({ state }) => state === 'working') ? 'Work that’s running goes on in T3' : '');

export function archive({ S, call, draw, note, offer, isPhone, isBare, open, focus }) {
  /** What this window archived and hasn't seen yet, what it can take back, and what it's bringing back. */
  let asked = null, offered = null, back = null, unfolded = false;
  const does = (one, what, body = {}) => call(`/api/${one.team ? 'teams' : 'projects'}/${encodeURIComponent(one.id)}/${what}`, body);
  const all = () => S.live?.archived ?? [], isThere = (id) => S.projects.has(id) || S.teams.has(id);

  async function away(id) {
    const t = S.teams.get(id), { name } = t ?? S.projects.get(id) ?? {};
    if (name === undefined) return note(CHANGED);
    const one = asked = { id, name, team: Boolean(t), self: t?.self, ran: Boolean(t) && ['up', 'starting'].includes(t.power.is), old: t?.power.problem, heard: false };
    if (t && first(t)) note(`${name} is archived as soon as it has stopped.`, 6000);
    try {
      await does(one, 'archive', { of: one.self });
      // Another tap can come so soon that no news ever says "stopping". By then whatever was on its way when the server took this one is here.
      setTimeout(() => { if (asked === one) { one.heard = true; if (S.live && !S.cut) news(); } }, LATE);
    } catch (error) {
      if (asked === one) asked = null;
      note(error.status === 410 && all().some((other) => other.id === id) ? `${name} is archived.` : error.status === 404 || error.status === 410 ? CHANGED : error.status === 400 && error.says ? error.says : FAILED, 6000);
    }
  }
  /** `undone`: it was a slip, so it's as before the tap, and a team that ran is started again. */
  async function bring(one, undone = false) {
    const mine = back = { ...one, undone, from: S.pid };
    try {
      await does(one, 'back', { undone });
    } catch (error) {
      if (back === mine) back = null;
      throw error;
    }
    if (undone && one.ran) await does(one, 'start', { of: one.self });
  }

  /** With each news. */
  function news() {
    if (offered && !all().some(({ id }) => id === offered.id)) { offered.end(); offered = null; }
    if (asked) {
      const one = asked, t = S.teams.get(one.id);
      if (all().some(({ id }) => id === one.id)) {
        asked = null;
        offered = { id: one.id, end: offer(`${one.name} is archived.`, () => bring(one, true)) };
        if (document.activeElement === document.body || document.activeElement.getClientRects().length === 0) focus(S.pid); // where it was is gone with the project
      } else if (t?.power.is === 'stopping') one.heard = true;
      else if (t?.power.problem && (one.heard || t.power.problem !== one.old)) { asked = null; note(t.power.problem, 8000); }
      else if (!isThere(one.id)) asked = null; // it was taken off the list
      // Another tap came in between, or the app itself ended. Right after that it still has to look.
      else if (one.heard && t?.power.is !== 'unsure') { asked = null; if (t) note(t.power.is === 'up' && !t.power.sure ? 'The team doesn’t answer, so it may still be running. Try again in a moment. It isn’t archived.' : `${one.name} ${t.power.is === 'stopped' ? 'has stopped, but it' : 'is running, so it'} isn’t archived.`, 8000); }
    }
    if (back && isThere(back.id)) {
      const { id, name, undone, from } = back;
      back = null;
      if (!undone) note(`${name} is back on the list.`);
      else if (!isPhone() && !isBare() && S.pid === from) open(id);
      focus(id);
    }
  }

  return {
    /** What the menu offers for the open project. */
    item(el, one) {
      el.dataset.of = one?.id ?? '';
      if (one) fill(el, `<span>${isPhone() ? 'Archive' : `Archive ${esc(one.name)}`}${((says) => says && `<small>${says}</small>`)(S.teams.has(one.id) ? first(one) : goesOn(one))}</span>`);
    },
    html() {
      if (all().length === 0) unfolded = false;
      return all().length === 0 ? '' : `<section class="archived" data-k="archived"><button class="fold" data-archived data-k="archived-fold" aria-expanded="${unfolded}">Archived</button>${unfolded ? `<ul>${all().map((one) => `<li data-k="a-${esc(one.id)}"><span aria-hidden="true">${cast(one.team ? 'team' : 'list', one.seat, one.team ? 'stopped' : 'resting')}</span><span class="card"><span class="name">${esc(one.name)}</span><span class="st"><span class="t">${esc(one.state)}</span></span></span><button class="btn second" data-back="${esc(one.id)}" data-k="back-${esc(one.id)}" aria-label="Bring back ${esc(one.name)}">Bring back</button></li>`).join('')}</ul>` : ''}</section>`;
    },
    /** The open project is gone from the list. Another window that archived it doesn't leave this one guessing. */
    gone(id) {
      const one = all().find((one) => one.id === id);
      if (one && asked?.id !== id) note(`${one.name} is archived.`, 6000);
    },
    /** True if it's archived, which is said then. An alert from before can still lead to it. */
    led(id) {
      const one = all().find((one) => one.id === id);
      if (one) note(`${one.name} is archived.`, 6000);
      return Boolean(one);
    },
    news,
    /** True if the tap was for this. */
    click(b) {
      const d = b.dataset;
      if (d.do === 'archive') { $dots(b)?.focus({ preventScroll: true }); if (d.of) away(d.of); }
      else if ('archived' in d) { unfolded = !unfolded; draw(); }
      else if (d.back) {
        const one = all().find(({ id }) => id === d.back);
        if (one) bring(one).catch((error) => note(error.status === 404 ? CHANGED : FAILED));
      } else return false;
      return true;
    },
  };
}
/** The button that the menu hangs on. */
const $dots = (item) => item.closest('#menu').previousElementSibling;
