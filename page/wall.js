// A team's board: its threads in a list, and one of them as a conversation. It's read from the app only while it's on the screen, and again when the live data says there's more.
import { arrow } from './board.js';
import { esc } from './dom.js';

/** How many threads or posts come at once, and how many there can be on the page. */
const PART = 50, MOST = 300, AGAIN = 3000;
export const isWall = (view) => view === 'board' || view === 'topic';
export const BOARD = '<svg class="wallboard" viewBox="0 0 46 34" aria-hidden="true"><rect x="1.2" y="4" width="43.6" height="26" rx="3" fill="#1f2a44"/><path d="M7 10h9v7H7zM20 13h9v7h-9zM33 10h7v7h-7z" fill="#fff"/></svg>';
/** Its program is from before the user could write there from here. Everything else about it works. */
export const tooOld = (t) => t.power.is === 'up' && !t.old && t.board.writes === false;

/** `call` asks the app, `draw` shows what's new, and `settle` hears what has arrived of the user's own words. */
export function wall({ call, draw, settle, teams }) {
  const all = new Map();
  /** The board of a team, or a thread on it. For the page it's a conversation like any other. */
  function of(t, thread = null) {
    const id = `${t.id}/board${thread === null ? '' : `:${thread}`}`, had = all.get(id);
    if (had?.self === t.self) return had;
    const one = { id, team: t.id, wall: true, thread, self: t.self, title: '', line: '', rows: [], of: 0, items: new Map(), order: [], older: 0, hasOlder: false, most: PART, had: 0, posts: -1, loaded: false, asking: null, next: 0, problem: false, gone: false };
    // Its line on the board already says what it's about, so its title is there at once.
    const known = thread !== null && all.get(`${t.id}/board`)?.rows.find((row) => row.id === thread);
    if (known) Object.assign(one, { title: known.title, line: known.line.replace(/, [^,]*$/, '') });
    all.set(id, one);
    return one;
  }
  /** Gives the IDs of the posts that are new or read differently now. */
  function take(one, { of: count, threads, title, line, older, items }) {
    if (threads) {
      Object.assign(one, { of: count, rows: threads, order: threads.map(({ id, once }) => once ?? id) });
      return new Set();
    }
    const changed = items.filter((item) => JSON.stringify(one.items.get(item.id)) !== JSON.stringify(item));
    Object.assign(one, { title, line, older, order: items.map(({ id }) => id), items: new Map(items.map((item) => [item.id, changed.includes(item) ? item : one.items.get(item.id)])) });
    return new Set(changed.map(({ id }) => id));
  }
  function read(one) {
    return (one.asking ??= (async () => {
      const posts = teams().get(one.team)?.board.posts, { most, thread } = one;
      let changed = new Set();
      try {
        const query = new URLSearchParams({ most, ...(thread !== null && { thread }) });
        changed = take(one, await (await call(`/api/teams/${encodeURIComponent(one.team)}/board?${query}`)).json());
        Object.assign(one, { posts, had: most, loaded: true, problem: false, hasOlder: thread !== null && one.older > 0 && most < MOST });
      } catch ({ status }) {
        one.gone = status === 410 && thread !== null;
        Object.assign(one, { problem: true, next: performance.now() + AGAIN });
        setTimeout(draw, AGAIN + 50);
      }
      one.asking = null;
      settle(one);
      draw(changed);
    })());
  }
  return {
    of,
    /** One that wasn't there the last time may be there now. */
    open(thread, team) { if (all.get(`${team}/board:${thread}`)?.gone) all.delete(`${team}/board:${thread}`); },
    /** Is called with every drawing of it, and asks only if there's something it doesn't have. */
    look(t, one) {
      if (!one.asking && !one.gone && one.next <= performance.now() && (one.posts !== t.board.posts || one.had !== one.most)) read(one);
    },
    /** Reads it right now, after the user wrote there. */
    async now(one) {
      await one.asking;
      await read(one);
    },
    async more(one) {
      if (one.most >= MOST) return;
      one.most = Math.min(MOST, one.most + PART);
      await one.asking;
      await read(one);
    },
    /** Teams that aren't on the list any more. */
    forget() { for (const [id, one] of all) if (!teams().has(one.team)) all.delete(id); },
  };
}

const row = ({ id, title, line }) => `<li data-k="row-${esc(id)}"><button class="row link" data-topic="${esc(id)}"><span class="t">${esc(title)}<small>${esc(line)}</small></span>${arrow()}</button></li>`;
export function boardHTML(one) {
  const left = one.of - one.rows.length;
  return `<header><h1 tabindex="-1">The board</h1><p class="now quiet">What the agents ask, find out and decide while they work. You can join in.</p></header>${
    one.rows.length ? `<ul class="links" data-k="threads">${one.rows.map(row).join('')}</ul>` : one.loaded ? '<p class="quiet" data-k="empty">Nothing yet. It fills up once the team is at work.</p>' : ''}${
    left <= 0 ? '' : one.most < MOST ? '<button class="own" data-older-threads data-k="older">Older threads</button>' : `<p class="quiet" data-k="last">These are the latest ${MOST}.</p>`}`;
}
/** What stands above a thread. A thread that's too long for the page says so. */
export const topicHTML = (one) => (one.title ? `<header><p class="quiet">${esc(one.line)}</p><h1 tabindex="-1">${esc(one.title)}</h1></header>${one.older > 0 && !one.hasOlder && one.had >= MOST ? `<p class="quiet" data-k="last">These are the latest ${MOST} replies.</p>` : ''}` : '');
/** Something in it waits for the user, and only a button answers that. */
export const waitsHTML = (t, one) => (t.board.waits.includes(one.thread) ? '<p class="end" data-k="waits">What you write here answers and approves nothing. What waits for you is with the coordinator.</p>' : '');
