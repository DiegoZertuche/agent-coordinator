// The page. The server sends what changed, and each message is updated in place, so nothing being read or selected moves.
import { $, anchor, esc, fill, make, morph } from './dom.js';
import { ID, alerts } from './alerts.js';
import { archive } from './archive.js';
import { DOTS, arrow, baseOf, firstOf, homeHTML, inChat, inT3, mark, options, panelHTML, tabsHTML, taskHTML, threadEndHTML, threadHTML, titleOf, waitingHTML } from './board.js';
import { devices, showDigits, showSteps } from './devices.js';
import { attachments } from './files.js';
import { models } from './model.js';
import { context } from './context.js';
import { hallHTML, insideHTML, office, officeHTML } from './office.js';
import { agent as small, cast, paint, solo, still as calmly } from './robots.js';
import { listOrder } from './order.js';
import { roads } from './road.js';
import { inRules, instructions } from './rules.js';
import { atDesk, newProject, showAway, showSetup } from './setup.js';
import { aboveOf, canStart, t3Line, t3Tells, teamSettings } from './team-set.js';
import { TABS, agentHTML, agentOf, briefHTML, briefOf, deaf, endHTML, endsIn, firstAsk, foldGoal, metHTML, needHTML, needy, stateHTML, teamPanelHTML, typing, worksHTML } from './teams.js';
import { BOARD, boardHTML, isWall, tooOld, topicHTML, waitsHTML, wall as onWall } from './wall.js';

/** This page was opened on a phone, through Tailscale. */
const { door, build: BUILD } = document.documentElement.dataset, FAR = door === 'phone';
/** An iPhone's or iPad's browser, where this isn't an app on the home screen yet. */
const BROWSER = FAR && !('Notification' in window) && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const app = $('#app'), middle = $('#view'), text = $('#text'), log = make('<div class="log" role="log"></div>'), tail = make('<div class="tail"></div>');
const S = {
  token: localStorage.getItem('token'),
  signedOut: false,
  cut: false, // the app's own server doesn't answer
  past: false, // what's here is from before the connection that is being made now
  late: false, // and the user has to know, because an alert led here or it takes longer than a moment
  live: null, // { build, status, versionNote, builtFor }
  projects: new Map(),
  teams: new Map(), // the projects that have a team
  talks: new Map(), // the conversations with their agents, by `<team>/<agent>`, and with linked threads, by `<project>:<thread>`
  words: null, // what the user's own words are for, if they aren't just a message: `{ on, about }`, a conversation and a card there or its next goal. On a thread's page `about` is 'coordinator' while the box writes to that one
  setups: new Map(), // projects that are being made
  making: null, // one the server has taken a moment ago, before the live data shows it
  folder: '', // where the next project's folder goes
  pid: localStorage.getItem('project'),
  main: 'projects', // or office
  inRoom: false, // the office shows the room of the open team, on a computer
  view: 'home', // a team has chat (with its coordinator), list, room (on a phone), agent, brief, and its board with a topic for one thread there. A phone's Office tab is office. The others are home, chat, list (a phone's Tasks or Threads tab), task, thread, new or setup (a project that is being made), devices, add (a phone), model (which one the coordinator runs on), newmodel (the same for a new project), or one of the Instructions: rules, doc, versions, version. A computer shows the chat for home and list
  open: null, // the open task or thread
  trail: [], // the way back
  doc: null, // the page of instructions that is open
  ver: null, // and the earlier version of it
  edit: false, // it's being written
  tab: 'tasks', // what the panel shows
  crew: 'briefs', // and for a team
  panel: localStorage.getItem('panel') !== 'off', // the panel beside the chat, on a wide screen
  over: false, // the panel over the chat, on a narrower one
  unfold: new Set(), // the finished lists that are open
  shown: null, // the project whose chat is on the page
  item: null, // the task or thread that is on the page
  place: null, // what was being read in the chat before a task or thread was opened. Each thread has its own in `places`
  goTop: null, // where to scroll once the next screen is drawn
  sending: new Set(),
  lost: new Set(), // the messages whose files went a second time, because T3 had them no more
  pressed: new Map(), // when the user pressed Send for the message of a project, and the last news that was here then
  due: new Map(), // the message of a project that goes out as soon as its files are there
  failed: new Map(), // why the last message of a project wasn't sent, or a file not added
  strayed: null, // the thread that went away while words for it were in the box
  refused: new Set(), // where it's about a file, which a message that arrives doesn't change
  toEnd: null, // a message just sent, which scrolls into view when it arrives
};
/** The open project, if it has just a coordinator. */
const here = () => S.projects.get(S.pid);
const team = () => S.teams.get(S.pid);
/** A coordinator's face goes by its place among all projects, so archiving one doesn't change the others'. */
const seatOf = (id) => S.live.order.indexOf(id);
/** The conversation with an agent of a team. It's empty until something is known of it. */
const talkWith = (t, agent) => S.talks.get(`${t.id}/${agent}`) ?? { id: `${t.id}/${agent}`, team: t.id, agent, loaded: false, items: new Map(), order: [] };
/** The conversation with a linked thread, in the same way. */
const talkTo = (p, thread) => S.talks.get(`${p.id}:${thread}`) ?? { id: `${p.id}:${thread}`, project: p.id, thread, loaded: false, items: new Map(), order: [] };
/** The conversation on the screen: a coordinator's, one with a thread of its project, or one with an agent of a team. */
function talkNow() {
  const t = team(), view = viewNow(), p = here();
  // Also while the thread is gone for a moment, so that what's typed for it never goes to the coordinator.
  return !t ? (p && view === 'thread' && S.open !== null ? talkTo(p, S.open) : p) : isWall(view) ? wall.of(t, view === 'topic' ? S.open : null) : view === 'chat' ? talkWith(t, leadOf(t)?.id ?? 'coordinator') : view === 'agent' && agentOf(t, S.open) ? talkWith(t, S.open) : undefined;
}
/** What the box writes for. Each has a draft of its own, so words for one thing never go out as another. */
function boxNow() {
  const talk = talkNow(), t = team();
  if (!t) return talk?.thread && S.words?.on === talk.id ? talk.project : talk?.id;
  if (!talk) return;
  return S.words?.on === talk.id ? `${talk.id}#${S.words.about}` : plainBox(t, talk);
}
/** What it writes for when nothing else was picked: a message, or the first goal in a team whose program takes none with a plan. */
const plainBox = (t, { id, agent, wall }) => (!wall && t.first && agentOf(t, agent)?.role !== 'worker' ? `${id}#goal:${t.goalId}` : id);
/** The box is for the coordinator of the open project. */
const toCoordinator = () => Boolean(here()) && boxNow() === here().id;
const aboutOf = (key) => key.split('#')[1] ?? null;
function viewNow() {
  // Before a phone is in: how to put this on the home screen, the digits to type, or that the Mac can't be reached.
  if (BROWSER) return 'steps';
  if (FAR && S.signedOut) return 'digits';
  if (FAR && S.cut && !S.live) return 'away';
  if (inRules(S.view) || PAGES.includes(S.view)) return S.view;
  if (isPhone() ? S.view === 'office' : S.main === 'office' && !(S.inRoom && team())) return 'office';
  if (S.setups.has(S.pid) && !(isPhone() && S.view === 'home')) return 'setup';
  if (here()?.refused === 'unread' && S.view === 'list') return 'chat'; // it has no tasks to list, and says why
  if (team() ? ['task', 'thread', 'model'].includes(S.view) : ['room', 'agent', 'brief', 'set', 'board', 'topic'].includes(S.view)) return 'chat';
  if (S.view === 'model' && (!here() || here().refused)) return 'chat';
  if (!isPhone() && S.live && S.projects.size + S.setups.size + S.teams.size === 0 && (S.live.status === 'connected' || $('#newform'))) return 'new';
  return !isPhone() && ['home', 'office', 'list', 'room'].includes(S.view) ? 'chat' : S.view;
}
/** Whether a screen of its own stands where the open project would. Those are in the Projects tab, also when they were opened from the office. */
const isBare = (view) => inRules(view) || PAGES.includes(view) || view === 'setup' || OUTSIDE.includes(view);
const mainNow = () => (!isPhone() && isBare(viewNow()) ? 'projects' : S.main);
/** In a team's room on a computer, with its page beside it. */
const inRoom = () => !isPhone() && mainNow() === 'office' && S.inRoom && Boolean(team());
/** Screens of their own, beside those of a project. */
const PAGES = ['new', 'newmodel', 'devices', 'add'], TITLES = { new: 'New project', newmodel: 'New project', devices: 'Devices and alerts', add: 'Add a phone' }, OUTSIDE = ['steps', 'digits', 'away'];
const crewOf = (t, id) => (S.view === 'set' || S.view === 'board' ? { id } : S.view === 'topic' ? (wall.of(t, id).gone ? undefined : { id }) : S.view === 'agent' ? agentOf(t, id) : S.view === 'brief' ? briefOf(t, id) : undefined);
const itemOf = (p, id) => p && [...p.tasks, ...p.threads].find((entry) => entry.id === id);
/** The server puts its own words before the ID a message was sent with. */
const arrived = (p, id) => Boolean(id) && p.order.some((shown) => shown.endsWith(id));

// ---------- the screen ----------
let form = '';
const isPhone = () => form === 'phone';
function measure() {
  // Only while someone types, because an iPhone can go on reporting the smaller size after its keyboard has closed.
  const vv = document.activeElement?.matches('input, textarea') ? window.visualViewport : null, h = Math.round(vv ? vv.height : innerHeight), w = innerWidth, root = document.documentElement, c = root.classList;
  form = w <= 760 || (h <= 500 && w <= 960) ? 'phone' : w < 1180 ? 'mid' : 'wide';
  for (const f of ['wide', 'mid', 'phone']) c.toggle(f, f === form);
  c.toggle('flat', isPhone() && w >= 560 && h <= 500); // a phone on its side
  c.toggle('short', isPhone() && h <= 660);
  c.toggle('low', !isPhone() && h <= 700);
  c.toggle('keys', innerHeight - h > 120); // the keyboard is open
  root.style.setProperty('--h', `${h}px`);
  root.style.setProperty('--y', `${vv ? Math.round(vv.offsetTop) : 0}px`);
}
/** The window changed size, or the keyboard opened or closed. */
function fit() {
  const was = form;
  hold(measure);
  if (form !== was) {
    menu();
    S.over = false;
    if (isPhone() && S.pid) {
      const { open, view } = S, way = ['rules', 'doc', 'versions', 'version'], office = S.main === 'office', inside = !office || (S.inRoom && team());
      Object.assign(S, { view: office ? 'office' : 'home', inRoom: false, open: null, trail: [] });
      if (inside) visit({ view: 'chat' });
      else history.replaceState(stateNow(), '');
      if (view === 'topic' && inside) visit({ view: 'board', open: 'board' });
      if (open && inside) visit({ view: team() ? view : kindOf(open), open });
      if (view === 'model' && inside && here()) visit({ view });
      if (view === 'newmodel') visit({ view: 'new' });
      if (PAGES.includes(view)) visit({ view });
      if (inRules(view)) for (const next of way.slice(0, way.indexOf(view) + 1)) visit({ view: next });
    } else if (S.main === 'office' && !['home', 'office'].includes(S.view)) {
      // What was open on the phone stays open: a team in its room, another project in the list.
      S.inRoom = Boolean(team());
      if (!S.inRoom && !isBare(S.view)) S.main = 'projects';
    }
    draw();
  }
  foldGoal($('#lists'));
  size();
  paint();
}

// ---------- signing in and the live data ----------
const road = roads({ has: FAR, who: () => [S.token, ID], ping: (signal) => call('/api/alerts', undefined, signal, fetch), back: () => listen(true), refused: (token) => { if (token === S.token) signedOut(); } });
/** Asks the app. While the page looks for a way there, it waits until one answers, for as long as `signal` lets it, unless it's told which (`ask`). What it says while it's being hidden can't wait. */
async function call(path, body, signal = AbortSignal.timeout(20_000), ask = path === '/api/signin' || !visible() ? fetch : null) {
  if (!ask) await road.found(signal);
  const { token } = S, response = await (ask ?? road.ask)(path, { method: body ? 'POST' : 'GET', headers: { 'x-page-token': token, 'x-page': ID }, body: body && JSON.stringify(body), signal, keepalive: path === '/api/here' }); // also while the page is being hidden
  if (response.status === 401 && path !== '/api/signin') {
    if (token !== S.token) throw new Error(path); // it's about the sign-in that this was asked with, and the page has another one by now, so it's as if no answer came
    if (!BROWSER) signedOut();
  }
  if (!response.ok) throw Object.assign(new Error(path), { status: response.status, ...await response.json().then(({ error, field }) => ({ says: error, field }), () => ({})) });
  return response;
}
const act = (pid, action, body = {}) => call(`/api/${S.teams.has(pid) ? 'teams' : 'projects'}/${encodeURIComponent(pid)}/${action}`, body);

/** A project and a card to open. An alert leads to one. `at` is where the user is until the news say the rest, and `went` whether it has led there. */
let wanted = null;
/** What this page could still sign in with. The address and a cookie are the two ways a code gets from Safari to the app on the home screen. */
let codes = [];
const COOKIE = '; Path=/; Secure; SameSite=Strict';
/** With the port, because a browser gives cookies to every port of an address, and another copy of the app can be at one of them. */
const CODE = `code${location.port}`;
/** Takes what follows the # in the address: a code that works once, or `open=<project>.<card>`. */
function arrival() {
  const code = location.hash.slice(1);
  if (BROWSER) {
    if (/^[\w-]+$/.test(code)) document.cookie = `${CODE}=${code}; Max-Age=600${COOKIE}`;
    return;
  }
  const kept = FAR && new RegExp(`(?:^|; )${CODE}=([\\w-]+)`).exec(document.cookie)?.[1];
  if (kept) codes.push(kept);
  if (!code) return;
  history.replaceState(history.state ?? (isPhone() ? stateNow() : null), '', '/');
  if (code.startsWith('open=')) {
    const [, project, card] = /^open=(.*?)(?:\.([^.]*))?$/.exec(code);
    try {
      wanted = { project: decodeURIComponent(project), card: decodeURIComponent(card ?? '') };
    } catch {} // nothing this app made
    return;
  }
  codes = [code, ...codes.filter((other) => other !== code)];
}
/**
 * The page makes the token it will have and sends it along. If the answer gets lost, the app has let that token in and answers it again,
 * and the code is no use to anyone else. It's kept until the page is in, because a phone may end the app before that.
 */
async function signIn(given, signal) {
  const coming = localStorage.getItem('coming') ?? [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem('coming', coming);
  const { token } = await (await call('/api/signin', { ...given, token: coming }, signal)).json();
  S.token = token;
  S.signedOut = false;
  localStorage.setItem('token', token);
  localStorage.removeItem('coming');
}
/** Tries the codes, one after the other. One that's used up changes nothing. Without the app's own answer they stay for the next try. */
async function enter(signal) {
  while (codes.length) {
    try {
      await signIn({ code: codes[0] }, signal);
      codes = [];
    } catch (error) {
      if (error.status !== 401) throw error;
      codes.shift();
    }
  }
  if (FAR) document.cookie = `${CODE}=; Max-Age=0${COOKIE}`;
}

function signedOut() {
  stream.abort();
  if (FAR) {
    if (localStorage.getItem('token') === S.token) localStorage.removeItem('token'); // another tab may be in again, and this one hears of it a moment later
    places.forget();
    // Nothing of what it showed stays on a phone that was signed out, and no file that waited to be sent.
    const cleared = attach.clear();
    if (S.live) return void cleared.then(() => location.reload());
    S.token = null;
  }
  if (codes.length) return void listen(); // it's still coming in, and the app may know only its new token by now
  S.signedOut = true;
  draw();
}
/** Signed out from this very page. */
function left() {
  stream.abort();
  localStorage.removeItem('token');
  places.forget();
  attach.clear().then(() => location.reload());
}
/** What was typed on a phone. Gives back what went wrong. */
async function enterDigits(digits) {
  try {
    await signIn({ digits });
  } catch (error) {
    return error.status === 401 ? 'That code didn’t work. Check it, or get a new one on your Mac.' : 'Can’t reach your Mac. Try again.';
  }
  listen();
}

const visible = () => document.visibilityState === 'visible';
let stream = new AbortController();
/** The server says something every 15 seconds. A phone's connection can go silent without ending. */
const SILENCE = 35_000, FIRST = 6_000, AGAIN = 10_000;
/** For how long a new connection may take without a word about it. */
const SLOW = 800;
/** When the page last began to connect. What asks for a new connection right after that has one. */
let begunAt = 0;
const hasBegun = () => S.past && !stream.signal.aborted && Date.now() - begunAt < 1000;
/**
 * Reads the live stream, and starts it again whenever it ends. Only while the page is visible, because a browser
 * allows few connections at once, and a handful of forgotten tabs would use them all.
 */
async function listen(quietly = false) {
  stream.abort();
  S.past = true;
  S.late = false;
  if (!visible() || BROWSER) return road.rest();
  const mine = (stream = new AbortController());
  begunAt = Date.now();
  const late = () => { if (S.past && S.live && stream === mine) { S.late = true; draw(); } };
  if (wanted && !quietly) late();
  for (let tries = 0; !mine.signal.aborted; tries++) {
    const one = new AbortController();
    let silence, slow, reads = false;
    const heard = (ms) => { clearTimeout(silence); silence = setTimeout(() => one.abort(), ms); };
    mine.signal.addEventListener('abort', () => one.abort(), { signal: one.signal });
    try {
      heard(tries ? AGAIN : FIRST);
      // The home screen starts the app with its first code every time, so a phone that is in doesn't ask with it again.
      if (codes.length && !(FAR && S.token)) await enter(one.signal);
      if (!S.token) return signedOut();
      slow = setTimeout(late, SLOW);
      const response = await road.find((ask, signal) => call('/api/live', undefined, signal, ask), one.signal);
      // It may have started again since, or have forgotten this page.
      feeds++;
      if (told !== null) told = undefined;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = '', part; !(part = await reader.read()).done;) {
        const lines = (rest + part.value).split('\n');
        rest = lines.pop();
        reads = true;
        for (const line of lines) if (line) take(JSON.parse(line));
        reads = false;
        heard(S.past || S.cut ? AGAIN : SILENCE); // while its first line is still coming, there's always more
        tries = 0;
      }
    } catch {
      // This version can't show what came, and the new files are there. A tap may have led past them.
      if (reads && newer && !leaving && !unsaved() && await caches.has(`page-${newer}`).catch(() => false)) return reload();
    }
    clearTimeout(silence);
    clearTimeout(slow);
    one.abort(); // also if this page couldn't read what came, so the connection isn't kept
    if (mine.signal.aborted) return;
    S.cut = true;
    watched = null;
    draw();
    await wait(Math.min(500 * 2 ** tries, 5000));
  }
}

// ---------- a newer version of this page ----------
/** Gets the new files. They are loaded when the page next comes to the front, so never while someone reads or types. */
let newer = null, later = null;
function renew(build) {
  if (!FAR || build === BUILD || build === newer) return;
  newer = build;
  clearTimeout(later);
  later = null;
  // The phone keeps all files or none, and says that it has none only by giving the worker up.
  const failed = () => { if (newer === build) later ??= setTimeout(retry, 30_000); };
  navigator.serviceWorker?.getRegistration().then((worker) => worker?.update()).then(async (worker) => {
    if (!worker) return; // it keeps no files at all
    const coming = worker.installing;
    if (coming) coming.addEventListener('statechange', () => { if (coming.state === 'redundant') failed(); });
    else if (!(await caches.has(`page-${build}`))) failed();
  }).catch(failed);
}
/** The Mac may have been out of reach for a moment. */
function retry() {
  clearTimeout(later);
  newer = later = null;
  if (S.live) renew(S.live.build);
}
/** What's typed for a new project or a new task is kept nowhere else. */
const unsaved = () => ['new', 'newmodel'].includes(S.view) || attach.busy() || [...adding.values()].some((title) => title.trim());
async function front() {
  bell.turned();
  if (visible() && later !== null) retry();
  if (!visible()) led = null;
  timed();
  // Whoever tapped an alert gets there first. The new files can wait for the next time.
  if (visible() && newer && !led && !unsaved() && await caches.has(`page-${newer}`).catch(() => false) && !led) return reload();
  if (!visible() || !hasBegun()) listen();
}
/** Where an alert has led since the page came to the front, and whether the page is on its way out for its new files. */
let led = null, leaving = false;
/** When the page came back to the front and was put away, and for how long it was there without any news. The app's log keeps only these times. */
let backAt = null, gone = null, vain = null;
function timed(news = false) {
  const now = Date.now();
  if (news && backAt !== null) {
    call('/api/back', { away: backAt - gone, took: now - backAt, vain, second: road.second }).catch(() => {});
    backAt = vain = null;
  } else if (!news && visible()) backAt ??= gone && now;
  else if (!news) {
    if (backAt !== null) vain = now - backAt;
    backAt = null;
    gone = now;
  }
}
/** Goes where the address says: to what an alert is about, as far as what's here leads there, while a new connection brings the rest. Or it signs in with a code. */
function follow() {
  const connected = !S.past && !S.cut, begun = hasBegun();
  S.past = true; // before it goes anywhere, so that nothing there counts as seen yet
  arrival();
  lead();
  // Also if it seems to be connected, because that may have ended without a word. Then it says so only if it takes long.
  if (codes.length || !visible() || !begun) listen(connected);
  else if (wanted && S.live) { S.late = true; draw(); }
}
/** Takes along where an alert was about to lead. Its tap brings the page to the front too, and may be told only then. */
function reload() {
  leaving = true;
  if (led) history.replaceState(history.state, '', led);
  location.reload();
}

/** Everything is made, but the coordinator hasn't said hello yet. Its last step goes on until then, for a minute at most. */
function awaitHello(before) {
  // One that was made quickly may be there before this page has heard of its setup.
  const made = S.projects.get(S.making);
  for (const setup of [...before.values(), ...(made && !before.has(made.id) ? [{ id: made.id, name: made.name }] : [])]) {
    const p = S.projects.get(setup.id);
    if (!p || S.setups.has(p.id) || p.items.size) continue;
    const { since = Date.now(), worked = false } = setup;
    if ((worked && p.mood !== 'working') || Date.now() - since >= 60_000) continue;
    if (setup.since === undefined) setTimeout(() => { if (S.setups.get(p.id)?.since === since) { S.setups.delete(p.id); setupDone(); draw(); } }, 60_000);
    S.setups.set(p.id, { ...setup, step: 'coordinator', problem: null, since, worked: worked || p.mood === 'working' });
  }
}
/** What was being set up is there now. */
function setupDone() {
  if (isKnown(S.making)) S.making = null;
  if (S.view === 'setup' && (S.projects.has(S.pid) || S.teams.has(S.pid)) && !S.setups.has(S.pid)) opened();
}

function take({ projects, list, teams = [], teamList = [], talks = [], talkList = [], pages, setups, folder, ...live }) {
  renew(live.build); // first, in case this version can't show the rest
  if (wanted?.at && wanted.at !== placeKey()) wanted = null; // the user has gone on by themselves
  if (FAR) timed(true);
  const before = S.setups;
  Object.assign(S, { live, cut: false, past: false, late: false, signedOut: false, folder, setups: new Map(setups.map((setup) => [setup.id, setup])) });
  const known = new Map([...S.teams, ...teams.map((one) => [one.id, one])]);
  S.teams = new Map(teamList.filter((id) => known.has(id)).map((id) => [id, known.get(id)]));
  for (const id of S.talks.keys()) if (!talkList.includes(id)) {
    // After a new start the app doesn't know yet what this page has open. What's being read stays, and the page says it again.
    if (id !== S.shown || !ofThread(id)) S.talks.delete(id);
  }
  wall.forget();
  const changed = new Set();
  for (const [all, { items, order, ...about }] of [...projects.map((one) => [S.projects, one]), ...talks.map((one) => [S.talks, one])]) {
    const p = all.get(about.id) ?? { items: new Map(), order: [] };
    all.set(about.id, Object.assign(p, about));
    for (const item of items) {
      // The first line of a new stream has everything, also what the page already shows.
      if (JSON.stringify(p.items.get(item.id)) === JSON.stringify(item)) continue;
      p.items.set(item.id, item);
      if (about.id === S.pid || about.id === S.shown) changed.add(item.id);
    }
    // While a thread isn't loaded, nothing says that what was in it is gone.
    if (order && !(p.thread && !p.loaded && order.length === 0)) {
      p.order = [...earlier(p, order), ...order];
      const has = new Set(p.order);
      for (const id of p.items.keys()) if (!has.has(id)) p.items.delete(id);
    }
    if (all === S.talks) { settleTalk(p); continue; }
    const draft = draftOf(p.id);
    if (arrived(p, draft.id)) delivered(p.id, draft);
    settle(p);
  }
  S.projects = new Map(list.filter((id) => S.projects.has(id)).map((id) => [id, S.projects.get(id)])); // one that's back has its place from before
  for (const t of S.teams.values()) endWords(t);
  awaitHello(before);
  setupDone();
  if (!isKnown(S.pid) && (S.pid === null || S.pid !== S.making)) elsewhere();
  rules.take(pages);
  if (inRules(S.view) && S.view !== 'rules' && !rules.has(S.doc)) S.view = 'rules';
  draw(changed);
  settings.news();
  away.news();
  lead(true);
  bell.arrived();
  attach.pump();
}
/** After a new start the app has only the recent part of a thread again. What the page has from before that stays, so that nobody loses what they read. */
function earlier(p, order) {
  if (!p.thread || !p.hasOlder || !p.order.length || !order.length) return [];
  const at = p.order.indexOf(order[0]);
  if (at >= 0) return p.order.slice(0, at);
  const has = new Set(order);
  if (p.order.some((id) => has.has(id))) return []; // an older part has come
  // So much came meanwhile that something is missing in between. It's opened anew then, and looks for the place where the user was.
  if (S.shown === p.id) leaveChat();
  return [];
}
const isKnown = (pid) => [S.projects, S.setups, S.teams].some((all) => all.has(pid));
/** The box is about to write for someone else, and not because the user went there. So whoever is typing has to pick it again. */
const letGo = () => { if (text.dataset.p !== boxNow()) text.blur(); };
/** The open project isn't on the list any more. A phone shows the list then, unless a page of its own is open. */
function elsewhere() {
  const inside = !inRules(S.view) && !PAGES.includes(S.view) && (isPhone() ? !['home', 'office'].includes(S.view) : S.main === 'projects' || S.inRoom), was = S.pid;
  Object.assign(S, { pid: [...S.projects.keys(), ...S.teams.keys()][0] ?? null, inRoom: false, open: null, view: S.open || ['room', 'model'].includes(S.view) ? 'chat' : S.view === 'setup' ? 'home' : S.view });
  letGo();
  if (was === null || !S.live.archived.some(({ id }) => id === was)) return;
  if (S.pid === null) localStorage.removeItem('project');
  else localStorage.setItem('project', S.pid);
  if (isPhone() && inside) {
    Object.assign(S, { view: S.main === 'office' ? 'office' : 'home', trail: [], goTop: 0 });
    history.replaceState(stateNow(), '');
  }
  if (inside) away.gone(was);
}
const placeKey = () => JSON.stringify([S.main, S.inRoom, S.view, S.pid, S.open]);
/**
 * Goes to what an alert is about: its card, in the chat or under its task, the page of instructions that was changed, or the teams' access to T3. If that's
 * settled, the chat is where it was, and if the project was archived, the list. Right after the tap it goes as far as what's here leads, and with
 * the first news (`now`) the rest of the way, unless the user has done something since.
 */
function lead(now = false) {
  if (!wanted || !S.live) return;
  const { project: to, card, went } = wanted, project = card === 't3' && !S.teams.has(to) ? [...S.teams.keys()][0] ?? to : to; // the access to T3 is the same for every team
  if (now) wanted = null;
  if (!isKnown(project)) {
    if (now && away.led(project) && (isPhone() ? S.view !== 'home' : S.main !== 'projects')) pickMain('projects');
    if (!now) wanted.at = placeKey();
    return;
  }
  const toT3 = card === 't3' && S.teams.has(project), p = S.projects.get(project), open = toT3 ? 'set-t3' : itemOf(p, card) ? card : p?.cards.find((one) => one.id === card && one.away)?.task ?? null;
  if (open === null || S.pid !== project || S.open !== open) go();
  if (!now) Object.assign(wanted, { at: placeKey(), went: true });
  function go() {
    if (toT3) return openItem(open, project, 'set');
    if (went && inRules(S.view)) return; // it's there already
    places.toNew(`${project}:${card}`);
    // What stood under a task before is in the chat again, or settled.
    if (went && S.open !== null && open === null) return back((from) => from.view === 'chat' && from.pid === project);
    if (S.pid !== project || (!went && !['chat', 'setup'].includes(viewNow()))) openProject(project);
    if (/^o\d+$/.test(card) && rules.changed(Number(card.slice(1)))) return;
    if (open !== null) return openItem(open, project);
    if (S.teams.get(project)?.asks.some((ask) => ask.id === card && ask.away)) return toBriefs(card);
    const found = card && visibly(`#view .ask[data-slot="${CSS.escape(baseOf(card))}"]`);
    if (found) middle.scrollTop = startOf(found);
  }
}
// Whoever reads or types by now isn't taken anywhere else.
for (const type of ['wheel', 'touchmove', 'keydown', 'input']) addEventListener(type, () => { if (wanted?.at) wanted = null; }, { passive: true, capture: true });

// ---------- drawing ----------
/** Who the box writes to. The title is in quotes, because it often reads like an instruction. Without room for all of it, only the title is cut. */
const toHTML = (to, before, item) => `<span class="t to">${to && `<span>${to}</span>`}${item ? `<span class="of"><span>${before}“</span><span class="cut">${esc(item.title)}</span><span>”</span></span>` : ''}</span>`;
function lineNow() {
  if (S.signedOut) return 'This page isn’t signed in. Run npm start for a new link.';
  const { status, versionNote, builtFor } = S.live ?? { status: 'connecting' };
  if (S.cut) return FAR ? 'Can’t reach your Mac. Trying again.' : 'Not connected. Reconnecting.';
  if (S.late) return 'Not connected. Reconnecting.';
  const t = team(), talk = t && ['chat', 'agent'].includes(viewNow()) ? talkNow() : undefined, key = boxNow();
  if (S.failed.has(key) && (t || status === 'connected') && (!isPhone() || talking())) return S.failed.get(key);
  if (t && key && draftOf(key).back && (!isPhone() || talking())) return GONE;
  if (t && isWall(viewNow())) return talkNow().problem ? 'The board can’t be read right now. Trying again.' : ''; // T3 has nothing to do with it
  if (status !== 'connected') {
    return `${{
      offline: 'T3 isn’t running. Trying again.',
      'signed-out': 'T3 signed this page out. Run npm run pair.',
      'not-paired': 'Not connected to T3 yet. Run npm run pair.',
      refused: 'T3 has changed too much for this page. Use T3 for now.',
    }[status] ?? 'Not connected. Reconnecting.'}${talk && !deaf(t) ? ' Until then no new answers show here, but what you send still gets there.' : ''}`;
  }
  if (talk?.lost) return `T3 can’t show this conversation right now. Trying again.${deaf(t) ? '' : ' What you send still gets there.'}`;
  return versionNote ? `T3 is ${versionNote} now. This page was made for ${builtFor}.` : '';
}

const talking = () => ['chat', 'task', 'thread', 'agent', 'brief', 'board', 'topic'].includes(viewNow());
/** The project that was being set up opens by itself. */
function opened() {
  Object.assign(S, { view: 'chat', tab: 'tasks', main: isPhone() ? S.main : 'projects' });
  if (isPhone()) history.replaceState(stateNow(), '');
  else setTimeout(() => text.focus({ preventScroll: true }));
}
/** A coordinator that has only said hello waves. */
const moodOf = (p) => (p.mood === 'resting' && p.items.size === 1 && [...p.items.values()][0].who === 'them' ? 'hello' : p.mood);
const doing = (p) => ({ working: 'Working', unsure: 'Can’t be read' })[p.mood] ?? 'Resting';
function draw(changed = new Set()) {
  const line = lineNow(), view = viewNow(), talk = talking(), main = mainNow(), room = inRoom();
  const p = view === 'office' ? undefined : here(), t = view === 'office' ? undefined : team(), setup = S.setups.get(S.pid), teams = [...S.teams.values()].filter((t) => !S.setups.has(t.id)), making = [...S.setups.values()], all = [...S.projects.values()].filter((p) => !S.setups.has(p.id));
  // Who is being set up sits after the others, and keeps that seat.
  const seats = [...new Set([...(S.live?.order ?? []), ...[...S.setups.values()].filter((s) => !s.team).map((s) => s.id)])], seat = (p) => (p.team ? p.seat : seats.indexOf(p.id));
  const item = S.open === null ? null : t ? crewOf(t, S.open) : itemOf(p, S.open), outside = OUTSIDE.includes(view), bare = isBare(view), side = Boolean(p ?? t) && p?.refused !== 'unread' && !bare && !room && view !== 'set' && (isPhone() ? view === 'list' : form === 'mid' ? S.over : S.panel);
  const focused = document.activeElement?.closest('[data-k]')?.dataset.k, on = !bare && view !== 'office' ? talkNow() : undefined;
  if (S.words && S.words.on !== on?.id && view !== 'model') S.words = null; // from there the user comes back to the same box
  // Before anything else changes the page, or what was being read is measured wrong.
  if (S.shown !== null && (S.shown !== on?.id || (p && !['chat', 'thread'].includes(view)))) leaveChat();
  if (!inRules(view)) rules.leave();
  gear.leave();
  if (view === 'home') S.place = null;
  Object.assign(app.dataset, { view, main, room: room ? 'on' : 'off', side: side ? 'on' : 'off', down: t?.off && !bare ? 'yes' : 'no' });
  const onBoard = isWall(view) && Boolean(t), down = t && on && (t.old || (onBoard && tooOld(t)) || ['stopped', 'starting', 'stopping'].includes(t.power.is));

  // the list
  const calls = all.filter((p) => p.mood === 'needs'), called = teams.filter(needy), quiet = !(calls.length || called.length || making.length || rules.told());
  $('#title').textContent = view === 'office' ? 'Office' : !quiet ? 'Projects' : all.length || teams.length ? 'Nothing needs you' : '';
  fill($('#me'), cast(isPhone() ? 'you' : 'me'));
  const homeline = line ? `<p class="homeline" role="status">${options(line)}</p>` : '';
  const row = (p) => `<button class="project" data-project="${esc(p.id)}" data-k="p-${esc(p.id)}" ${!isPhone() && !bare && p === here() ? 'aria-current="true"' : ''}>${cast('list', seat(p), moodOf(p))}<span class="card"><span class="name">${esc(p.name)}</span>${
    p.mood === 'unsure' ? stateHTML({ mood: p.mood, state: doing(p) }) : isPhone() ? `<span class="st">${p.mood === 'working' ? mark('working') : ''}${doing(p)}</span>` : p.cards.length && order.open.has(p.id) ? `<span class="says">${esc(firstOf(p).question)}</span>` : ''}</span>${isPhone() ? arrow() : ''}</button>`;
  const teamRow = (t) => `<button class="project" data-project="${esc(t.id)}" data-k="p-${esc(t.id)}" ${!isPhone() && !bare && t === team() ? 'aria-current="true"' : ''}>${cast('team', t.seat, t.mood)}<span class="card"><span class="name">${esc(t.name)}</span>${
    !isPhone() && needy(t) && order.open.has(t.id) ? `<span class="says">${esc(firstAsk(t).short)}</span>` : stateHTML(t, !isPhone())}${worksHTML(t)}</span>${isPhone() ? arrow() : ''}</button>`;
  const arriving = (setup) => `<button class="project" data-project="${esc(setup.id)}" data-k="p-${esc(setup.id)}" ${!isPhone() && view === 'setup' && setup.id === S.pid ? 'aria-current="true"' : ''}>${cast(setup.team ? 'team' : 'list', seat(setup), setup.problem === null ? 'setup' : 'needs')}<span class="card"><span class="name">${esc(setup.name)}</span>${
    isPhone() ? `<span class="st">${setup.problem === null ? `${mark('working')}Setting up` : `${mark('needs')}Not finished`}</span>` : setup.problem === null ? '' : `<span class="says">${esc(setup.problem)}</span>`}</span>${isPhone() ? arrow() : ''}</button>`;
  // Nothing renews it but the user, so it stays until they have looked at it.
  const t3Row = teams.length && t3Tells(S.live?.t3) ? `<button class="reminds" data-t3-of="${esc((t ?? teams[0]).id)}" data-k="t3-ends">${esc(t3Line(S.live.t3))}. <span>Connect again</span></button>` : '';
  const more = making.map(arriving).join('') + t3Row + (S.live ? `<button class="fresh" data-new data-k="new" ${!isPhone() && ['new', 'newmodel'].includes(view) ? 'aria-current="true"' : ''}>${mark('add')}<span>New project</span></button>` : '') + away.html();
  const floors = () => {
    const desks = [...all.map((p) => ({ id: p.id, name: p.name, seat: seat(p), mood: p.mood, state: doing(p), says: firstOf(p)?.question, picture: cast('desk', seat(p), moodOf(p)) })),
      ...making.map((s) => ({ id: s.id, name: s.name, seat: seat(s), mood: s.problem === null ? 'working' : 'needs', state: 'Setting up', says: s.problem, picture: atDesk('desk', s, seat(s)) }))];
    return homeline + officeHTML({ desks, teams, phone: isPhone() });
  };
  if (isPhone()) {
    order.forget();
    still($('#list'), '.need, .settled, .project, .caller, .desks, .room', () => morph($('#groups'), view === 'office' ? floors() : `${homeline}<div class="first">${all.map((p) => homeHTML(p, seat(p))).join('')}${teams.map(needHTML).join('')}</div><div class="rest">${
      all.filter((p) => !calls.includes(p)).map(row).join('')}${teams.filter((t) => !called.includes(t)).map(teamRow).join('')}${more}</div>`));
  } else {
    const rows = new Map([...all.map((p) => [p.id, () => row(p)]), ...teams.map((t) => [t.id, () => teamRow(t)])]);
    // Someone you just answered keeps the place while you can take it back.
    const ids = order.arrange([...rows.keys()], [...calls, ...called].map(({ id }) => id), [...all, ...teams].filter((p) => p.settled.some(({ undo }) => undo)).map(({ id }) => id));
    order.put(() => still($('#list'), '.project', () => morph($('#groups'), `${order.calm && (all.length || teams.length) && !making.length && !rules.told() ? `<p class="calm${quiet ? '' : ' off'}" data-k="calm">Nothing needs you</p>` : ''}${ids.map((id) => rows.get(id)()).join('')}${more}`)));
  }
  const tabs = isPhone() ? $('#dock') : $('#maintabs'), tab = (id, name, inner) => `<button role="tab" data-main="${id}" data-k="main-${id}" aria-selected="${main === id}">${inner}${name}</button>`;
  morph(isPhone() ? $('#maintabs') : $('#dock'), '');
  morph(tabs, tab('projects', 'Projects', isPhone() ? ICONS.projects : main === 'projects' && order.behind() ? '<i class="dot" role="img" aria-label="more needs you"></i>' : '') + tab('office', 'Office', isPhone() ? ICONS.office : ''));
  morph($('#office'), isPhone() || main !== 'office' ? '' : room ? insideHTML(t, view === 'agent' ? S.open : view === 'chat' ? leadOf(t)?.id : null) : floors());

  // the middle
  $('#head').hidden = (!p && !t && !bare) || outside;
  const key = boxNow(), about = t && key ? aboutOf(key) : null;
  // A team that's stopped hears nobody. What was typed for it stays to be seen.
  $('#box').hidden = t ? !on || ((deaf(t) || (onBoard && tooOld(t))) && !draftOf(key).text) : !p || p.refused || !talk;
  $('#down').hidden = !down;
  if (down) morph($('#down'), `<span role="status">${{ up: t.old ? 'The team can’t hear you yet.' : 'To write here, start the team again. Its program is from an earlier version.', stopped: t.state === 'Stopped' ? 'The team is stopped.' : 'The team stopped by itself.', starting: 'Starting…', stopping: 'Stopping…' }[t.power.is]}</span><button class="btn" data-power="start" data-k="down-up" ${canStart(t) || tooOld(t) ? '' : 'disabled'}>Start again</button>`);
  $('#tochat').hidden = isPhone() || !(item && !bare || ['devices', 'add', 'model', 'newmodel'].includes(view));
  $('#tochat span').textContent = (view === 'set' && aboveOf(S.open)) || (view === 'topic' ? 'All threads' : view === 'newmodel' ? 'Back to New project' : backTo());
  $('#toroom').hidden = $('#toset').hidden = isPhone() || !t || room || bare;
  $('#toggle').hidden = isPhone() || side || p?.refused === 'unread' || !(p ?? t) || room || bare || view === 'set';
  $('#toggle span').textContent = t ? 'Briefs' : 'Tasks';
  $('#toggle .dot').hidden = !(t && needy(t) ? t.asks : p?.cards)?.some((card) => card.away);
  $('#side').setAttribute('aria-label', t ? 'Briefs and agents' : 'Tasks and threads');
  $('#listdots').hidden = !S.live;
  $('#headdots').hidden = !isPhone() || !(p ?? t) || bare;
  if (!$('#menu').hidden && $('#menu').dataset.on !== String(S.pid)) { // it was opened on someone who isn't open any more, and a tap in it would be for the next one
    const held = $('#menu').contains(document.activeElement);
    menu();
    if (held) middle.focus({ preventScroll: true }); // or the keyboard would be nowhere
  }
  away.item($('#menu [data-do=archive]'), bare || setup ? undefined : p ?? t);
  runsOn.item($('#menu [data-do=model]'), bare || setup ? undefined : p);
  for (const dots of document.querySelectorAll('.dots, #menu [data-do=rules]')) dots.classList.toggle('told', rules.told() && !(t && dots.id === 'headdots')); // a team's own menu has no Instructions
  const t3 = t3Now();
  if (t3) $('#open-t3').href = t3;
  hold(() => {
    $('#line').textContent = ((p ?? t) && talk) || PAGES.includes(view) || ['setup', 'model'].includes(view) ? line : '';
    const what = t && S.words ? wordsFor(t, about) : null, thread = p && on?.thread;
    $('#about').hidden = t ? !what : !item && !thread;
    $('#about').classList.toggle('mode', Boolean(what || thread));
    if (thread) fill($('#about'), S.words ? `${toHTML('To the coordinator', ', about ', item)}<button type="button" data-unword>Write to the thread</button>` : `${toHTML(item ? '' : 'To this thread', 'To ', item)}<button type="button" data-to-coordinator>Write to the coordinator</button>`);
    else if (what) fill($('#about'), `<span class="t">${esc(what.title)}</span><button type="button" data-unword>Cancel</button>`);
    else if (t) fill($('#about'), '');
    else $('#about').was = undefined, $('#about').textContent = item && p ? `About ${item.title}` : '';
  });
  $('#where').textContent = inRules(view) ? 'Instructions' : TITLES[view] ? TITLES[view] : view === 'setup' ? (isPhone() || !setup ? '' : `Setting up ${setup.name}`) : room ? (view === 'agent' && item ? item.name : view === 'brief' ? 'Brief' : onBoard ? 'The board' : view === 'set' ? 'Settings' : 'Coordinator') : (p ?? t)?.name ?? '';
  fill($('#host'), !bare ? t ? onBoard && room ? BOARD : (view === 'agent' && item && room ? cast('worker', item.seat, t.off ? 'stopped' : 'working') : cast(isPhone() ? 'team' : room ? 'list' : 'desk', t.seat, t.mood)) : p ? cast(isPhone() ? 'list' : 'desk', seat(p), moodOf(p)) : '' : isPhone() ? '' : inRules(view) || view === 'devices' || view === 'add' ? cast('you') : ['new', 'newmodel'].includes(view) ? cast('empty') : setup ? atDesk('desk', setup, seat(setup)) : '');
  if (p || on) {
    if (text.dataset.p !== key) {
      text.dataset.p = key;
      text.value = draftOf(key).text;
    }
    const who = t && view === 'agent' ? item.name : t && room ? 'the coordinator' : (p ?? t).name;
    const write = view === 'board' ? 'Write on the board' : view === 'topic' ? 'Reply on the board' : null;
    text.placeholder = write ?? (about ? wordsFor(t, about).place : p && key !== p.id ? 'Message this thread' : `Message ${who}`);
    text.setAttribute('aria-label', write ?? (about ? wordsFor(t, about).title : t && view === 'agent' ? `Message ${who}` : p && key !== p.id ? `Message the thread${item ? ` ${item.title}` : ''}` : `Message the ${(p ?? t).name} coordinator`));
    text.readOnly = S.sending.has(key);
    $('#box').classList.toggle('sending', S.sending.has(key));
    $('#box').classList.toggle('plain', key !== p?.id);
    if (key === p?.id) attach.draw(p.id, S.due.has(p.id));
    else $('#added').hidden = $('#going').hidden = true;
    size();
  }
  $('#tabs').hidden = !isPhone() || !(p ?? t) || p?.refused === 'unread' || !['chat', 'list', 'room'].includes(view);
  if (p) morph($('#tabs'), tabsHTML(p, [['chat', 'Chat'], ['tasks', 'Tasks'], ['threads', 'Threads']], view === 'chat' ? 'chat' : S.tab, true));
  if (t) morph($('#tabs'), tabsHTML({ cards: needy(t) ? t.asks : [] }, [['chat', 'Chat'], ['briefs', 'Briefs'], ['room', 'Room']], view === 'list' ? 'briefs' : view, true));
  if (S.open !== null && !item && !bare && (p ?? t)) lost();
  if (bare) {
    S.item = null;
    if (inRules(view)) rules.show(view);
    else if (view === 'new') maker.show(middle);
    else if (view === 'newmodel') drawModel('new', maker.models());
    else if (view === 'away') showAway(middle);
    else if (view === 'steps') showSteps(middle);
    else if (view === 'digits') showDigits(middle, enterDigits);
    else if (PAGES.includes(view)) gear.show(view);
    else if (setup) showSetup(middle, setup, seat(setup), isPhone());
    else middle.replaceChildren();
  } else if (t) drawTeam(t, view, item, changed);
  else if (view === 'model') drawModel(p.id, runsOn.html(p));
  else if (item && view === 'thread') drawThread(p, item, changed);
  else if (item) drawItemPage(p, item);
  else if (S.open === null && view === 'chat' && p?.loaded && !p.refused) drawChat(p, changed);
  else if (S.open === null) {
    leaveChat();
    S.item = null;
    const alone = !p ? line : p.refused === 'gone' ? `This thread is gone in T3. To take it off the list: npm run remove -- --name '${p.name}'` : p.refused === 'trouble' ? 'T3 can’t show this thread right now. Trying again.' : p.refused === 'unread' ? 'This project can’t be read right now. Trying again.' : p.refused ? 'This thread has moved in T3. Open it there.' : '';
    middle.replaceChildren(...(alone ? [make(`<p class="alone quiet">${options(alone)}</p>`)] : []));
  }

  $('#back').hidden = view === 'new' ? S.trail.length === 0 && !isPhone() : !isPhone() || rules.editing();
  middle.setAttribute('aria-label', inRules(view) ? 'Instructions' : TITLES[view] ?? (view === 'setup' ? 'New project' : outside ? 'Coordinators' : t ? 'Team' : 'Conversation'));
  app.dataset.edit = inRules(view) && rules.editing() ? 'on' : 'off';
  rules.bars(view);

  // the panel
  $('#side').hidden = !side;
  if (side) {
    const crew = isPhone() ? 'briefs' : S.crew;
    morph($('#sidetabs'), t ? tabsHTML({ cards: needy(t) ? t.asks : [] }, TABS, crew, true) : tabsHTML(p, [['tasks', 'Tasks'], ['threads', 'Threads']], S.tab, false));
    const lists = $('#lists'), box = $('#addbox');
    // A goal unfolds downwards, and folds up to its button.
    still(lists, 'h2, .goal.short, li, .fold', () => { morph(lists, t ? teamPanelHTML(t, { tab: crew, open: S.open, unfold: S.unfold }) : panelHTML(p, S)); foldGoal(lists); });
    if (p && $('#addbox') && $('#addbox') !== box) $('#addbox').value = adding.get(p.id) ?? '';
  }

  if (S.goTop !== null) (view === 'list' ? $('#lists') : ['home', 'office'].includes(view) ? $('#list') : ['chat', 'agent', 'topic', 'thread'].includes(view) ? {} : middle).scrollTop = S.goTop;
  S.goTop = null;
  runsOn.draw();
  fullness.draw();
  keepFocus(focused);
  paint();
  see();
  tell();
  bell.report();
}
const ICONS = {
  projects: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6.5h11M9.5 12h11M9.5 17.5h11"/><path d="M4 5h3v3H4zM4 10.5h3v3H4zM4 16h3v3H4z"/></svg>',
  office: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15.5h18M5 15.5v4.5M19 15.5v4.5M12 12.5v3M7.5 4.5h9v8h-9z"/></svg>',
};
/** A list that is at its top stays there, so what comes in above is seen. */
const still = (list, parts, change) => (list.scrollTop > 0 ? anchor(list, parts, change) : change());
const visibly = (q) => [...document.querySelectorAll(q)].find((el) => el.getClientRects().length > 0);
const byKey = (key) => visibly(`[data-k="${CSS.escape(key)}"]`);

/** After an answer the focus goes to Undo, and after Undo back to the answers. */
let refocus = null;
function keepFocus(focused) {
  const at = refocus && visibly(`[data-slot="${CSS.escape(refocus.slot)}"]`);
  if (refocus && !at) refocus = null;
  if (at && at.matches('.settled') === refocus.settled) {
    refocus = null;
    at.querySelector('[data-undo], [data-card]')?.focus({ preventScroll: true });
  } else if (focused && document.activeElement === document.body) {
    const el = byKey(focused);
    (el?.matches('button, input') ? el : el?.querySelector('button, input'))?.focus({ preventScroll: true });
  }
}

/** An open task or thread isn't there any more. After a new start of the app it can take a moment until T3 confirms a thread. */
let losing = null;
function lost() {
  losing ??= setTimeout(() => {
    losing = null;
    if (S.open === null || (team() ? crewOf(team(), S.open) : itemOf(here(), S.open))) return;
    if ((S.live?.status !== 'connected' && !team()) || S.cut || S.past) return lost();
    // Words for it stay here until the user leaves by themselves. In the next box they would be for someone else.
    if (!team() && viewNow() === 'thread' && !toCoordinator() && draftOf(boxNow()).text.trim()) {
      if (S.strayed !== boxNow()) failed(S.strayed = boxNow(), S.failed.get(boxNow()) === REFUSED.team ? REFUSED.team : NO_THREAD), strayed(), draw();
      return;
    }
    Object.assign(S, { view: 'chat', open: null });
    if (isPhone()) history.replaceState(stateNow(), '');
    letGo();
    draw();
  }, 3000);
}

/** What was written in a thread that left the project isn't shown any more, only its title and what's in the box. */
function strayed() {
  S.talks.delete(S.shown);
  for (const el of rows.values()) el.remove();
  rows.clear();
  tail.replaceChildren();
  Object.assign(tail, { was: null, hidden: true });
  landing = S.shown;
  middle.scrollTop = 0;
}

// ---------- a task or a thread ----------
/** What a thread is about, and under it all that was written there. */
function drawThread(p, item, changed) {
  const talk = talkNow(), mine = arrived(p, S.toEnd);
  if (S.strayed === talk.id) failed(talk.id, S.strayed = null), $('#line').textContent = lineNow(); // it was only gone for a while
  drawChat(talk, changed, { top: () => threadHTML(p, item, sentOf, talk), end: () => threadEndHTML(p, item, talk) });
  // What was just written to the coordinator from here stands above that.
  if (mine) {
    S.toEnd = null;
    [...article.querySelectorAll('.log .msg.me')].at(-1)?.scrollIntoView({ block: 'nearest' });
  }
}
/** Which linked thread the app has as the one on this page: its ID, null for none, and undefined while that isn't sure. */
let told = null, telling = false, feeds = 0;
/** Tells the app which linked thread is on the screen, so that it sends that one and no other. One call after the other, so it never takes an earlier one for the one that's open now. */
async function tell() {
  const on = () => (ofThread(S.shown ?? '') ? S.shown : null), open = on(), at = feeds;
  if (telling || told === open || S.cut || S.past || !S.live || (open !== null && (S.live.status !== 'connected' || !itemOf(here(), S.open)))) return;
  telling = true;
  let done = true;
  try { await (open === null ? call('/api/leave', {}) : act(here().id, 'open', { thread: S.open })); } catch { done = false; }
  telling = false;
  told = done && at === feeds ? open : undefined;
  // What failed for the same thread over the same connection waits a little.
  if (done || at !== feeds || on() !== open) tell();
  else setTimeout(tell, 3000);
}
/** Where the user left each thread: the row at the top of the screen, if it wasn't the end, and the last one there was. The latest ones stand last. */
const places = {
  all: () => { try { return Object.entries(JSON.parse(localStorage.getItem('places')) ?? {}); } catch { return []; } },
  of: (id) => places.all().find(([one]) => one === id)?.[1],
  keep: (id, place) => localStorage.setItem('places', JSON.stringify(Object.fromEntries([...places.all().filter(([one]) => one !== id), [id, place]].slice(-60)))),
  /** An alert leads to what's new, wherever the user was. */
  toNew: (id) => { const place = places.of(id); if (place) places.keep(id, { last: place.last }); },
  forget: () => localStorage.removeItem('places'),
};
const PARTS = 'h1, .now, h2, .end, .plan li, .newrole, .planfoot, .metcard, .ask, .settled, .steps li, .answers, section > p, .links li, .msg.me, .rich > *, .btn';
let article = null, watched = null;
function drawItemPage(p, item) {
  const key = `${p.id} ${item.id}`, fresh = S.item !== key;
  if (fresh) {
    leaveChat();
    S.item = key;
    article = make(`<article class="task enter"></article>`);
    middle.replaceChildren(article);
  }
  const mine = arrived(p, S.toEnd);
  const change = () => {
    morph(article, taskHTML(p, item, sentOf));
    showPictures(p.id, article);
    attach.show(article);
  };
  if (fresh || mine) change();
  else anchor(middle, PARTS, change);
  if (mine) {
    S.toEnd = null;
    article.querySelector('.log .msg.me:last-of-type, .log > :last-child')?.scrollIntoView({ block: 'nearest' });
  }
}
/** Which model a coordinator runs on, on a page of its own. */
function drawModel(of, html) {
  const key = `${of} model`, fresh = S.item !== key || !article?.isConnected;
  if (fresh) {
    leaveChat();
    S.item = key;
    article = make('<div class="enter"></div>');
    middle.replaceChildren(article);
    middle.scrollTop = 0;
  }
  const change = () => morph(article, html);
  fresh ? change() : anchor(middle, PARTS, change);
}
// ---------- a team ----------
/** The chat with its coordinator, an agent with its own, a brief, or the room on a phone. */
function drawTeam(t, view, item, changed) {
  if (S.open !== null && !item) return; // it may only be gone for a moment
  if (view === 'chat' || view === 'agent') {
    const talk = talkNow();
    drawChat(talk, changed, { t, top: view === 'agent' ? () => agentHTML(t, item, talk.t3) : null, end: () => (view === 'agent' ? typing(talk) : endHTML(t, talk, S.unfold)) });
    if (view === 'agent' && watched !== talk.id && !S.cut) {
      watched = talk.id;
      act(t.id, 'open', { agent: item.id }).catch(() => { watched = null; });
    }
    return;
  }
  if (isWall(view)) wall.look(t, talkNow());
  if (view === 'topic') {
    const topic = talkNow();
    return drawChat(topic, changed, { t, kind: 'board', top: () => topicHTML(topic), end: () => waitsHTML(t, topic) });
  }
  if (!['brief', 'room', 'set', 'board'].includes(view)) {
    // On a phone its lists and the home stand in place of this.
    leaveChat();
    S.item = null;
    return void middle.replaceChildren();
  }
  const key = `${t.id} ${view} ${S.open ?? ''}`, fresh = S.item !== key;
  if (fresh) {
    leaveChat();
    S.item = key;
    article = view === 'room' ? middle : make(view === 'set' ? '<div class="enter"></div>' : `<article class="${view === 'board' ? 'board' : 'task'} enter"></article>`);
    article.was = null;
    middle.replaceChildren(...(view === 'room' ? [] : [article]));
    middle.scrollTop = 0;
  }
  const change = () => morph(article, view === 'room' ? hallHTML(t, 'tall') : view === 'set' ? settings.html(t, S.open, S.unfold) : view === 'board' ? boardHTML(talkNow()) : briefHTML(t, item));
  fresh || view === 'room' ? change() : still(middle, PARTS, change);
}
const leadOf = (t) => t.agents.find((agent) => agent.role === 'coordinator');
/** Where the button above an open page leads. */
const backTo = () => (!isPhone() && S.main === 'office' && !S.inRoom ? 'Back to the office' : S.inRoom && team() ? 'Back to the coordinator' : 'Back to chat');
/** Where T3 has what's open. A team's is its coordinator's thread. */
const t3Now = () => { const t = team(); return t ? talkWith(t, leadOf(t)?.id ?? 'coordinator').t3 : here()?.t3; };
/** Shows each picture once. On a card and in a thread's reply they have no message of their own. */
function showPictures(pid, el) {
  for (const img of el.querySelectorAll('img[data-picture]:not([src])')) {
    if (img.asked === img.dataset.picture) continue;
    img.asked = img.dataset.picture;
    show(pid, img.closest('[data-k]')?.dataset.k ?? '', img);
  }
}
const ofThread = (id) => /:h\d+$/.test(id);
/** A thread's page without anything written there is something to read, and stays where it is. */
const onlyReads = () => rows.size === 0 && ofThread(S.shown);
/** Remembers what was being read in the chat or a thread, for the way back. */
function leaveChat() {
  if (S.shown === null) return;
  const place = placeNow();
  if (ofThread(S.shown)) keepPlace(place);
  else S.place = place && { pid: S.shown, ...place }; // the coordinator's chat is what the user goes back to
  S.shown = null;
}
function placeNow() {
  const first = atEnd() ? null : [...log.children].find((el) => el.item && topOf(el) + el.getBoundingClientRect().height > 0);
  return first ? { id: first.item.id, top: topOf(first) } : null;
}
/** Nothing to keep while its messages are still coming. */
function keepPlace(place = placeNow()) {
  const last = [...log.children].findLast((el) => el.item)?.item.id;
  if (ofThread(S.shown) && last && landing !== S.shown) places.keep(S.shown, { ...place, last });
}

// ---------- the chat ----------
/** The coordinator at its desk, under its first words on a phone. */
let desk;
/** Element per message, by its ID. */
let rows = new Map();
/** Earlier text that is open, with whether the page keeps it open only until it leaves the screen. */
const unfolded = new Map();

/** A conversation whose beginning nobody has seen yet, because it was still coming when its page opened. */
let landing = null;
/** Until when an opened thread's older parts are looked through for the place where the user left it. */
let seeking = 0;
/** The thread on the screen has a beginning that isn't loaded, so what stands above it isn't what comes before its first row. */
let climbing = false;
/** `crew` is for one with an agent of a team, on its board or with a linked thread: the team, what stands above the conversation, and what stands at its end. */
function drawChat(p, changed, crew) {
  const fresh = S.shown !== p.id;
  if (fresh) {
    S.shown = p.id;
    S.item = null;
    rows = new Map();
    unfolded.clear();
    log.replaceChildren(tail);
    desk = undefined;
    tail.was = null;
    article = crew?.top ? make(`<article class="${crew.kind ?? 'thread'} enter"></article>`) : null;
    log.classList.toggle('under-page', article !== null);
    middle.replaceChildren(...(article ? [article] : []), log);
    middle.scrollTop = 0;
    landing = p.order.length ? null : p.id;
    seeking = 0;
    climbing = false;
    room = middle.clientHeight;
  }
  const lands = !fresh && landing === p.id && p.order.length > 0 && middle.scrollTop === 0, following = !fresh && ((atEnd() && !onlyReads()) || lands);
  // A thread on the board opens with what it's about, however much was said since. One that isn't all there opens at its end.
  const opens = p.wall && (fresh || lands) && !p.hasOlder;
  const left = p.thread && (fresh || lands) ? places.of(p.id) : undefined, goal = left?.id ?? left?.last;
  if (goal && p.order.length && !p.items.has(goal) && p.hasOlder) {
    if (!seeking) { seeking = Date.now() + SEEK; setTimeout(draw, SEEK + 50); }
  } else seeking = 0;
  const seeks = seeking > Date.now();
  if (seeks) landing = p.id;
  else if (p.order.length || (p.thread && p.loaded)) landing = null;
  // A reply can take the page to its beginning if it's new at the end, or if its beginning is on the screen.
  const last = p.order.findLastIndex((id) => rows.has(id)), begins = last >= 0 && topOf(rows.get(p.order[last])) >= 0;
  const leads = (id, i) => last >= 0 && (i > last || (i === last && begins)) && changed.has(id) && p.items.get(id).who === 'them' && !p.items.get(id).earlier && !p.items.get(id).behind;
  /** The first thing a new coordinator says, before anything else was said. */
  const isHello = (id) => !crew && p.order.length === 1 && p.items.get(id).who === 'them';
  let tall;
  const theEnd = () => (tall ? startOf(tall) : middle.scrollHeight);
  const update = () => {
    if (article) {
      morph(article, crew.top());
      if (p.thread) showPictures(p.project, article), attach.show(article);
    }
    log.classList.toggle('coming', Boolean(p.thread) && (seeks || !p.order.length));
    article?.classList.toggle('coming', Boolean(p.thread) && (seeks || (!p.order.length && !p.loaded)));
    // The remarks of a turn that has just ended stay as long as they're on the screen.
    if (!fresh && !document.hidden) for (const [id, el] of rows) { const work = p.items.get(id)?.behind; if (work && !el.item.behind && onScreen(el)) unfolded.set(work, true); }
    for (const [id, el] of rows) if (!p.items.has(id)) { el.remove(); rows.delete(id); }
    let next = log.firstElementChild;
    for (const id of p.order) {
      let el = rows.get(id);
      if (!el) {
        el = document.createElement('div');
        rows.set(id, el);
      }
      const item = p.items.get(id);
      // The robot of another project changes when the list does.
      if (item.who !== 'report' && (el.item !== item || item.who === 'from')) drawItem(p, el, item, fresh);
      if (item.who === 'report') { el.className = 'metcard'; el.item = item; morph(el, metHTML(crew.t, item, endsIn(crew.t, p, id))); }
      if (el === next) next = next.nextElementSibling;
      else log.insertBefore(el, next);
    }
    // Only once it's on the page it's known whether anything of it is cut off.
    const brief = rows.get(p.order[0]), given = brief?.item.brief && brief.querySelector('.said');
    if (brief?.item.brief) brief.querySelector('.fold').hidden = !given || (given.matches('.brief') && given.scrollHeight <= given.clientHeight + 1);
    const asks = !crew && p.cards.some((card) => card.thread === null && card.kind !== 'ask' && card.kind !== 'change');
    const had = new Set([...tail.children].map((el) => el.dataset.slot));
    morph(tail, crew ? crew.end() : waitingHTML(p, inChat(p), true, { seat: seatOf(p.id), crowd: rules.everyone() }) + (p.replying && !asks ? `<div class="typing">${DOTS}${p.runId ? `<button data-stop="${esc(p.runId)}">Stop</button>` : ''}</div>` : ''));
    showPictures(p.project ?? p.id, tail);
    tail.hidden = tail.was === '';
    // The first thing a new coordinator says stands in a bubble. If it says more than a few words, they're text to read.
    const hello = p.order.some(isHello);
    log.classList.toggle('hello', hello);
    log.classList.toggle('long', hello && rows.get(p.order[0]).textContent.length > 160);
    desk = hello && isPhone() ? desk ?? log.appendChild(make('<div class="desk"></div>')) : void desk?.remove();
    if (desk) fill(desk, cast('wide', seatOf(p.id), moodOf(p)));
    // A card that doesn't fit with what follows it shows from its beginning, as a reply does.
    const ends = log.getBoundingClientRect().bottom;
    tall = [...tail.children].find((el) => el.matches('.ask') && !had.has(el.dataset.slot) && ends - el.getBoundingClientRect().top > middle.clientHeight);
  };
  if (p.thread && (fresh || lands) && p.order.length && !arrived(p, S.toEnd)) {
    update();
    if (seeks) middle.scrollTop = 0; // which loads the next part
    else landAt(p, left);
  } else if (fresh) {
    update();
    const place = S.place?.pid === p.id && rows.get(S.place.id);
    const unread = p.order.length === 1 ? p.order.find(isHello) : p.seenAt && p.order.find((id) => p.items.get(id).who === 'them' && p.items.get(id).at > p.seenAt);
    if (place) middle.scrollTop += topOf(place) - S.place.top;
    else middle.scrollTop = unread ? startOf(rows.get(unread)) : opens || (article && !p.order.length) ? 0 : theEnd();
    if (!p.thread) S.place = null;
  } else if (following || arrived(p, S.toEnd)) {
    // A reply longer than the screen stays at its beginning.
    update();
    if (opens && !arrived(p, S.toEnd)) return;
    const reply = arrived(p, S.toEnd) || lands ? null : p.order.find((id, i) => leads(id, i) || isHello(id));
    middle.scrollTop = reply ? Math.min(middle.scrollHeight, startOf(rows.get(reply))) : theEnd();
    if (arrived(p, S.toEnd)) S.toEnd = null;
  } else hold(update);
  climbing = Boolean(p.thread && p.hasOlder);
  if (middle.scrollTop < 400) older();
}
const SEEK = 4000;
/** Opens a thread where the user left it, else at the first message that has come since, else at its end. */
function landAt(p, left) {
  const shows = (id) => { const { behind } = p.items.get(id); return behind && !unfolded.has(behind) ? behind : id; }, place = left?.id && p.items.has(left.id) ? rows.get(shows(left.id)) : null;
  const since = p.items.has(left?.last) ? p.order.slice(p.order.indexOf(left.last) + 1).find((id) => p.items.get(id).who !== 'me' && !p.items.get(id).behind) : undefined;
  if (place) middle.scrollTop += topOf(place) - left.top;
  else middle.scrollTop = since && !left.id ? startOf(rows.get(since)) : middle.scrollHeight;
}

function drawItem(p, el, item, fresh) {
  const was = el.item;
  el.item = item;
  el.className = item.who === 'note' ? 'end' : item.who === 'work' ? 'end work' : `msg ${item.who}`;
  if (item.who === 'note') return void (el.textContent = item.text);
  if (item.who === 'work') return morph(el, item.folds ? `<button class="fold" data-k="work" aria-expanded="${unfolded.has(item.id)}">${esc(item.text)}</button>` : esc(item.text));
  // What was said on the way isn't even made until someone opens it.
  el.hidden = Boolean(item.behind) && !unfolded.has(item.behind);
  if (el.hidden) return;
  if (item.who === 'from') return drawFrom(p, el, item);
  const under = [
    item.waiting && `<span>${item.waiting === 'unread' ? 'Waiting to be read' : 'Waiting'}</span>`,
    item.waiting === 'held' && !p.thread && '<button data-resume>Send now</button>',
  ].filter(Boolean).join('');
  if (item.who === 'me') {
    fill(el, `${item.label ? `<span class="quiet for">${esc(item.label)}</span>` : ''}${item.about ? `<button class="quiet about" data-open="${item.about}">${esc(titleOf(p, item.about) ?? '')}</button>` : ''}${sentOf(p, item)}${item.text ? `<p>${esc(item.text)}</p>` : ''}${under ? `<div class="under">${under}</div>` : ''}`);
    return attach.show(el);
  }

  el.rich ??= el.appendChild(make('<div class="rich"></div>'));
  if (el.html !== item.html) blocks(p, el, item);
  el.html = item.html;
  // Several agents talk on the board, so each message says whose it is.
  if (item.name) {
    if (!el.by) el.prepend(el.by = make('<div class="by"></div>'));
    fill(el.by, `${item.seat === undefined ? '' : item.seat < 0 ? solo(team()?.seat ?? 0) : small(item.seat)}<b>${esc(item.name)}</b>`);
  }
  if (item.earlier && !el.fold) {
    el.fold = make('<button class="fold">Earlier in this reply</button>');
    el.prepend(el.fold);
    // Text that was on the screen a moment ago stays until it has left it.
    if (was && !fresh && !document.hidden && onScreen(el)) unfolded.set(item.id, true);
  } else if (!item.earlier && el.fold) {
    el.fold.remove();
    el.fold = null;
  }
  if (el.fold) el.fold.setAttribute('aria-expanded', String(unfolded.has(item.id)));
  el.rich.hidden = Boolean(el.fold) && !unfolded.has(item.id);
  if (item.files) {
    el.sent ??= el.appendChild(document.createElement('div'));
    fill(el.sent, sentOf(p, item));
    attach.show(el.sent);
  }
  el.under ??= el.appendChild(make('<div class="under"></div>'));
  fill(el.under, under);
  el.under.hidden = !under;
}

/** What another project's coordinator said, or who else wrote in a thread. A long one opens with a tap on who it's from, and what a thread was given to do with a button below. */
function drawFrom(p, el, item) {
  const { id, from, project, text: said, brief, waiting } = item, seat = seatOf(project), long = !brief && (said.length > 400 || said.split('\n').length > 4), open = unfolded.has(id);
  const by = `From ${seat < 0 ? '' : solo(seat)}<b>${esc(from)}</b>`, under = `${item.files ? sentOf(p, item) : ''}${waiting ? '<div class="under"><span>Waiting</span></div>' : ''}`;
  const words = (short) => (said === '' ? '' : `<p class="said${open ? '' : short}">${esc(said)}</p>`);
  // Not `fill`: the button that was tapped stays the same one.
  if (brief) morph(el, `<p class="by">${by}</p>${words(' brief')}<button class="fold" data-k="all" aria-expanded="${open}">Read all of it</button>${under}`);
  else morph(el, `${long ? `<button class="fold by" data-k="by" aria-expanded="${open}">${by}</button>` : `<p class="by">${by}</p>`}${words(long ? ' short' : '')}${under}`);
  attach.show(el);
}

/** Replaces only the paragraphs that differ, so a growing reply keeps the ones being read. */
function blocks(p, { rich }, { id, html }) {
  const next = document.createElement('template');
  next.innerHTML = html;
  const fresh = [...next.content.childNodes].filter((node) => node.nodeType === 1 || node.data.trim());
  const now = [...rich.childNodes];
  let same = 0;
  const source = fresh.map((node) => node.outerHTML ?? node.data);
  while (same < fresh.length && same < now.length && rich.source[same] === source[same]) same++;
  for (const node of now.slice(same)) node.remove();
  rich.append(...fresh.slice(same));
  rich.source = source;
  for (const node of fresh.slice(same)) if (node.nodeType === 1) for (const img of [...(node.matches('img') ? [node] : []), ...node.querySelectorAll('img[data-picture]')]) show(p.project ?? p.id, id, img);
}

/** Pictures need the page's token, so they can't be plain addresses. Kept per message, because a later one can show a newer version of the same file. */
const pictures = new Map();
async function show(pid, message, img) {
  const path = img.dataset.picture, key = `${pid} ${message} ${path}`;
  for (let tries = 0; ; tries++) {
    try {
      if (!pictures.has(key)) pictures.set(key, load(pid, path));
      const src = await pictures.get(key), ready = new Image();
      ready.src = src;
      await ready.decode();
      return hold(() => { img.src = src; });
    } catch (error) {
      pictures.delete(key);
      if (error.status !== 502 && error.status !== undefined || tries === 5) {
        const file = make('<button type="button" class="file"></button>');
        file.dataset.copy = path;
        file.textContent = path.split('/').at(-1);
        return hold(() => img.replaceWith(file));
      }
      await wait(2000 * (tries + 1));
      if (!img.isConnected) return;
    }
  }
}
const load = async (pid, path) => URL.createObjectURL(await (await call(`/api/projects/${encodeURIComponent(pid)}/picture?path=${encodeURIComponent(path)}`)).blob());

// ---------- what is being read ----------
const atEnd = () => middle.scrollHeight - middle.scrollTop - middle.clientHeight < 40;
const topOf = (el) => el.getBoundingClientRect().top - middle.getBoundingClientRect().top;
const startOf = (el) => middle.scrollTop + topOf(el) - 24;
/** The remarks that stand behind a line of work. */
const behind = (id) => [...rows.values()].filter((el) => el.item.behind === id);
/** Opens or closes what's folded, and what stands behind it. */
function turn(id, open) {
  open ? unfolded.set(id, false) : unfolded.delete(id);
  for (const el of [rows.get(id), ...behind(id)]) drawItem(talkNow(), el, el.item);
}
const onScreen = (el) => { const r = el.getBoundingClientRect(), v = middle.getBoundingClientRect(); return r.height > 0 && r.bottom > v.top && r.top < v.bottom; };

/** Makes a change without moving what is on the screen: the end if the page is there, else the first paragraph in view. */
function hold(change) {
  const had = middle.clientHeight;
  inPlace(change);
  room += middle.clientHeight - had;
}
/** How high the chat's part of the screen is, as far as `hold` has seen to it. */
let room = 0;
// A phone can take some of it without saying so first, for its keyboard or its own edges. The end of the chat goes along, so nothing slips behind the box.
new ResizeObserver(() => {
  const less = room - middle.clientHeight;
  room = middle.clientHeight;
  if (S.shown !== null && less > 0 && middle.scrollHeight - middle.scrollTop - room - less < 40) middle.scrollTop += less;
}).observe(middle);
function inPlace(change) {
  if (S.shown === null || onlyReads()) return S.item === null && S.shown === null ? change() : anchor(middle, PARTS, change);
  if (atEnd()) {
    const gap = middle.scrollHeight - middle.scrollTop - middle.clientHeight;
    change();
    middle.scrollTop = middle.scrollHeight - middle.clientHeight - gap;
    return;
  }
  const inView = (el) => el.getBoundingClientRect().height > 0 && topOf(el) + el.getBoundingClientRect().height > 0;
  const above = article?.isConnected ? [...article.querySelectorAll(PARTS)] : [], below = (el) => inView(el) && topOf(el) < middle.clientHeight;
  // Older parts come in between, and whoever scrolls up reads on from the first row that's there.
  const row = (climbing && !above.some((el) => el.closest('[data-k=with-coordinator]') && below(el)) && [...log.children].find(below)) || [...above, ...log.children].find(inView);
  const first = (row?.rich && [...row.rich.children].find(inView)) || (row === tail && [...tail.querySelectorAll('li, .planfoot, .answers, .settled, .rich > *, p')].find(inView)) || row, was = first && topOf(first);
  change();
  const still = first?.isConnected ? first : row;
  if (still?.isConnected && still.getBoundingClientRect().height > 0) middle.scrollTop += topOf(still) - was;
}

/** The conversations whose older parts are on their way. */
const loading = new Set();
async function older() {
  const p = talkNow(), id = p?.id;
  if (S.shown !== id || loading.has(id) || !p.hasOlder || (S.live?.status !== 'connected' && !p.wall)) return;
  loading.add(id);
  try {
    if (p.wall) await wall.more(p);
    else await (p.team ? act(p.team, 'older', { agent: p.agent }) : act(p.project ?? p.id, 'older', p.thread ? { thread: p.thread } : {}));
    await wait(100); // the messages come over the live stream
  } catch {
    await wait(3000);
  }
  loading.delete(id);
  if (S.shown === id && middle.scrollTop < 400) older();
}

/** Tells T3 that this has been seen, once for each change, and only while the page is in view. */
const seen = new Map();
async function see() {
  const p = here();
  if (!p || S.shown !== p.id || !visible() || S.cut || S.past || S.live?.status !== 'connected') return;
  const key = `${p.order.at(-1)} ${p.runId} ${p.mood}`;
  if (seen.get(p.id) === key) return;
  seen.set(p.id, key);
  try {
    await act(p.id, 'seen', { at: new Date().toISOString() });
  } catch {
    seen.delete(p.id);
  }
}

// ---------- writing ----------
const draftOf = (pid) => JSON.parse(localStorage.getItem(`draft:${pid}`)) ?? { text: '' };
/** A draft keeps the ID it was first sent with, so trying again can't post it twice. */
function keep(pid, draft) {
  if (draft.text || draft.files?.length || draft.id) localStorage.setItem(`draft:${pid}`, JSON.stringify(draft));
  else localStorage.removeItem(`draft:${pid}`);
}
const NOT_SENT = 'Not sent. Your message is still here.', NO_THREAD = 'This thread isn’t in the project any more, so nothing was sent. Your words are still here.';
/** Why a thread got nothing, as the server says it. */
const REFUSED = {
  asks: 'This thread waits for an answer. Answer it above first, then send this.',
  archived: 'This thread is archived in T3. Bring it back there, then send this.',
  own: 'This is a coordinator’s own thread. Write to it in its chat.',
  team: 'This is an agent of a team. Write to it on the team’s page.',
};
/** What the line says about a project's message, or null. */
function failed(pid, line, refused = false) {
  if (line) S.failed.set(pid, line);
  else S.failed.delete(pid);
  refused ? S.refused.add(pid) : S.refused.delete(pid);
}
/** Two tries are the same message if they say the same about the same thing, with the same files. */
const same = (a, b) => a.text.trim() === b.text.trim() && (a.about ?? null) === (b.about ?? null) && JSON.stringify((a.files ?? []).map(({ id }) => id)) === JSON.stringify((b.files ?? []).map(({ id }) => id));
/** Other words or files are another message, and that one waits for its own Send. If T3 may have the one before, it's remembered. */
function edited(pid) {
  const { text, about, files, id, posted, tried = [] } = draftOf(pid);
  keep(pid, { text, about, files, tried: posted ? [...tried, { id, text, about, files }].slice(-20) : tried });
  if (!S.due.delete(pid) || !posted) return;
  failed(pid, NOT_SENT); // it was about to go once more
  draw();
}
/** T3 did have an earlier one, whose answer got lost. What it held isn't left to send, unless it was sent again about something else. */
function settle(p) {
  const pid = p.id, now = draftOf(pid), there = (now.tried ?? []).filter(({ id }) => arrived(p, id));
  if (!there.length || S.sending.has(pid)) return;
  const had = there.filter((one) => now.about === undefined || now.about === (one.about ?? null));
  const has = ({ id }) => had.some(({ files = [] }) => files.some((file) => file.id === id)), said = now.text.trim() !== '' && had.some((one) => one.text.trim() === now.text.trim());
  const due = S.due.has(pid), again = now.posted && (said || (now.files ?? []).some(has));
  // T3 may have this one too, so it's remembered as it was. What's left of it is another message.
  if (again) {
    S.due.delete(pid);
    edited(pid);
  }
  const draft = draftOf(pid), left = { ...draft, text: said ? '' : draft.text, files: (draft.files ?? []).filter((file) => !has(file)), tried: draft.tried.filter(({ id }) => !there.some((one) => one.id === id)) };
  const some = left.text.trim() || left.files.length;
  // The user has tapped Send for it already, and that still counts.
  if (due && again && some) S.due.set(pid, left.id = crypto.randomUUID());
  if (!some) delete left.id;
  keep(pid, left);
  for (const one of there) attach.sent(one, left.files);
  if (!some && !attach.has(pid)) {
    S.due.delete(pid);
    calm(pid);
  }
  if (said && text.dataset.p === pid) text.value = '';
}
/** Nothing is left that wasn't sent. */
const calm = (pid) => { if (!S.refused.has(pid)) failed(pid, null); };
function delivered(pid, draft) {
  if (draftOf(pid).id !== draft.id) return;
  attach.sent(draft);
  keep(pid, { text: '' });
  calm(pid);
  S.due.delete(pid);
  if (text.dataset.p === pid) text.value = '';
}
const attach = attachments({
  drafts: { of: draftOf, keep }, projects: () => S.projects.keys(), here: () => (toCoordinator() ? here().id : undefined), sending: (pid) => S.sending.has(pid), token: () => S.token, ask: (path, signal) => road.found(signal).then(() => road.ask(path, { signal, headers: { 'x-page-token': S.token } })), signedOut, edited, hold,
  online: () => Boolean(S.token) && !S.cut && S.live?.status === 'connected',
  drop: (pid, file) => act(pid, 'drop', { file }).catch(() => {}), // T3 clears it away by itself after a day
  halt: (pid) => S.due.delete(pid),
  changed(pid) {
    if (text.dataset.p !== pid) return;
    attach.draw(pid, S.due.has(pid));
    size();
  },
  ready(pid) {
    const { id, text, files = [] } = draftOf(pid);
    if (!S.due.has(pid) || S.sending.has(pid)) return;
    // Another tab may have sent it by now, or nothing of it could be added.
    if (S.due.get(pid) === id && (text.trim() || files.length)) return void post(pid);
    S.due.delete(pid);
    draw();
  },
  say(pid, line, refused) {
    failed(pid, line, refused);
    draw();
  },
});
/** A file by its name. The way to see it is T3. */
const sentOf = (p, item) => attach.sentHTML(p, item, (name) => inT3(p.t3, esc(name), 'class="file"'));
/** What the user's own words are for: the line above them, and what the empty box says. */
function wordsFor(t, about) {
  const card = t.asks.find(({ id }) => id === about);
  if (about.startsWith('goal:')) return t.goal === null ? { title: 'The first goal', place: 'What do you want done?' } : { title: 'The next goal', place: 'What do you want next?' };
  return card?.words === 'changes' ? { title: card.kind === 'plan' ? 'Changes to the plan' : 'What should be different', place: 'What should be different?' } : { title: `Answer to: ${card?.q ?? ''}`, place: 'Your answer' };
}
/** The next words answer a card, or are the next goal. */
function openWords(about, pid) {
  if (S.pid !== pid || viewNow() !== 'chat') openProject(pid);
  const t = team(), talk = talkNow();
  S.words = { on: talk.id, about: about === 'goal' ? `goal:${t.goalId}` : about };
  draw();
  text.focus({ preventScroll: true });
  text.setSelectionRange(text.value.length, text.value.length);
}
/** On a thread's page the box writes to the thread, or to the coordinator about it. Only the user turns it. */
function turnBox(words) {
  S.words = words;
  draw();
  text.focus({ preventScroll: true });
  text.setSelectionRange(text.value.length, text.value.length);
}
function closeWords() {
  if (!team()) return turnBox(null);
  const slot = S.words?.about;
  S.words = null;
  draw();
  visibly(`[data-words="${CSS.escape(slot?.startsWith('goal:') ? 'goal' : slot ?? '')}"]`)?.focus({ preventScroll: true });
}
const GONE = 'This was dealt with elsewhere, so nothing was sent. Your words are still here.';
/**
 * Words for a card or a goal that's gone go back to the box, also those of another page or window. They stay as they are and go nowhere by themselves.
 * While a tap on the card is on its way, they stay with it.
 */
function endWords(t) {
  if (t.goalId.endsWith('-')) return; // nothing was read of it yet, so nobody knows what's gone
  const open = (about) => about === `goal:${t.goalId}` || t.asks.some(({ id }) => id === about);
  if (S.words?.on.startsWith(`${t.id}/`) && !S.sending.has(`${S.words.on}#${S.words.about}`) && !open(S.words.about)) S.words = null;
  for (const key of draftsOf(t.id)) {
    const [on, about = null] = key.split('#'), box = plainBox(t, { id: on, agent: on.split('/')[1] }), { text: words, id, posted, tried = [] } = draftOf(key);
    if (about === null || open(about) || t.settled.some(({ card }) => card === about) || S.sending.has(key) || S.sending.has(box)) continue;
    keep(key, { text: '' });
    S.failed.delete(key);
    if (!words.trim()) continue;
    if (draftOf(box).posted) edited(box);
    const now = draftOf(box);
    // The team may have had them after all, and then they aren't left to send. `back` shows the line, in every window. The first goal of a team that was started over is still that.
    keep(box, { ...now, text: now.text.trim() ? `${now.text.trimEnd()}\n\n${words}` : words, tried: [...(now.tried ?? []), ...tried, ...(posted ? [{ id, text: words, about }] : [])], ...(about.startsWith('goal:0-') && aboutOf(box) ? {} : { back: true }) });
    S.failed.delete(box);
    if (text.dataset.p === box) {
      const { selectionStart, selectionEnd } = text;
      text.value = draftOf(box).text;
      if (document.activeElement === text) text.setSelectionRange(selectionStart, selectionEnd); // the user may be typing there
    }
  }
}
/** Drafts for a conversation, or for all of a team: messages, and words for cards. */
const draftsOf = (id) => Object.keys(localStorage).filter((key) => key === `draft:${id}` || key.startsWith(`draft:${id}#`) || key.startsWith(`draft:${id}/`)).map((key) => key.slice('draft:'.length));
/** What the team has isn't left to send, also if its answer got lost. */
function settleTalk(talk) {
  for (const key of draftsOf(talk.id)) {
    const draft = draftOf(key), there = (draft.tried ?? []).filter(({ id }) => arrived(talk, id));
    if (arrived(talk, draft.id) || (!S.sending.has(key) && there.some((one) => one.text.trim() === draft.text.trim()))) wrote(key, draft);
    else if (there.length && !S.sending.has(key)) keep(key, { ...draft, tried: draft.tried.filter((one) => !there.includes(one)) });
  }
}
function wrote(key, draft) {
  delivered(key, draft);
  if (S.words && key === `${S.words.on}#${S.words.about}`) S.words = null;
}
/** Sends the user's words to a team, or to a linked thread. The same words for the same thing are the same message, so they're taken once. */
async function say(key) {
  const [talk, about = null] = key.split('#'), thread = ofThread(talk) ? talk.slice(talk.lastIndexOf(':') + 1) : null, [pid, agent] = thread ? [talk.slice(0, talk.lastIndexOf(':'))] : talk.split('/');
  if (draftOf(key).posted) edited(key);
  const { tried = [] } = draftOf(key), now = { text: text.value, about }, before = tried.find((one) => same(one, now)), draft = { ...now, id: before?.id ?? crypto.randomUUID(), posted: true, tried: tried.filter((one) => one !== before) };
  keep(key, draft);
  failed(key, null);
  S.sending.add(key);
  S.toEnd = draft.id;
  draw();
  const [, onBoard, topic = null] = /^(board)(?::(.*))?$/.exec(agent ?? '') ?? [];
  let made = null;
  try {
    if (onBoard) {
      made = (await (await act(pid, 'post', { id: draft.id, thread: topic, text: draft.text.trim() })).json()).thread;
      await wall.now(wall.of(S.teams.get(pid), topic)).catch(() => {});
    } else if (thread) await act(pid, 'write', { id: draft.id, thread, text: draft.text.trim(), saw: S.live?.at });
    else await act(pid, 'say', { id: draft.id, agent, text: draft.text.trim(), about, saw: S.live?.at });
    S.sending.delete(key);
    wrote(key, draft);
  } catch ({ status, says }) {
    S.sending.delete(key);
    if (thread && draftOf(key).id === draft.id) failed(key, status === 410 && says === 'archived' ? NOT_SENT : status === 404 || status === 410 ? NO_THREAD : status === 413 ? 'Too long for T3. Shorten it, or send it in parts.' : (status === 409 && REFUSED[says]) || NOT_SENT);
    else if (draftOf(key).id === draft.id) failed(key, status === 410 && says === 'archived' ? NOT_SENT : status === 410 ? (onBoard ? 'This isn’t there any more, so nothing was sent. Your words are still here.' : GONE) : status === 413 ? 'Too long for the team. Shorten it, or send it in parts.'
      : says === 'stopped' ? 'The team isn’t running, so nothing was sent. Your words are still here.' : says === 'old' ? 'The team has to be started again first, so nothing was sent. Your words are still here.' : status === 409 ? 'The team didn’t take it. Your words are still here.' : NOT_SENT);
  }
  if (S.teams.has(pid)) endWords(S.teams.get(pid));
  // What starts a thread goes on in it, if the user is still there.
  if (onBoard && topic === null && made !== null && S.pid === pid && viewNow() === 'board') {
    const typing = document.activeElement === text;
    S.toEnd = null;
    openItem(made, pid, 'topic');
    if (typing) text.focus({ preventScroll: true });
    return;
  }
  draw();
}
function send() {
  if (team() || !toCoordinator()) {
    const key = boxNow();
    return void (key && key === text.dataset.p && !S.sending.has(key) && text.value.trim() && say(key));
  }
  const p = here();
  if (!p || text.dataset.p !== p.id || S.sending.has(p.id) || !(text.value.trim() || attach.has(p.id))) return;
  // Files can still join it, so only `post` sees if it's one that was tried before.
  if (draftOf(p.id).posted) edited(p.id);
  const { files, tried } = draftOf(p.id), id = crypto.randomUUID();
  keep(p.id, { text: text.value, files, about: S.open, id, tried });
  S.pressed.set(p.id, { on: Date.now(), saw: S.live?.at });
  failed(p.id, null);
  if (attach.settled(p.id)) return void post(p.id);
  S.due.set(p.id, id);
  draw();
  attach.again();
}
/** Sends a project's draft as it was kept, also while another project is on the page. */
async function post(pid) {
  const { tried = [], ...now } = draftOf(pid), before = tried.find((one) => same(one, now)), files = now.files ?? [];
  // The same as before is the same message, so it keeps its ID and T3 takes it once.
  const draft = { ...now, id: before?.id ?? now.id, posted: true, tried: tried.filter((one) => one !== before) };
  keep(pid, draft);
  S.due.delete(pid);
  S.sending.add(pid);
  if (S.pid === pid) S.toEnd = draft.id;
  draw();
  let gone = false, again = false;
  const { on, saw } = S.pressed.get(pid);
  try {
    await act(pid, 'send', { id: draft.id, text: draft.text.trim(), about: draft.about, files: files.map((file) => file.id), waited: Math.max(0, Date.now() - on), saw });
    delivered(pid, draft);
  } catch (error) {
    gone = error.status === 409 && draftOf(pid).id === draft.id;
    // T3 or the app has let go of the files. They're still here, so they go once more, for the same message.
    again = gone && !S.lost.delete(draft.id);
    if (!again && draftOf(pid).id === draft.id) failed(pid, error.status === 413 ? 'Too long for T3. Shorten it, or send it in parts.' : NOT_SENT);
  }
  S.sending.delete(pid);
  if (again) {
    S.lost.add(draft.id);
    S.due.set(pid, draft.id);
  }
  if (gone) attach.lost(pid);
  if (S.projects.has(pid)) settle(S.projects.get(pid)); // one from before may have turned up meanwhile
  draw();
}
function size() {
  hold(() => {
    text.style.height = 'auto';
    text.style.height = `${Math.min(text.scrollHeight, isPhone() ? 112 : 160)}px`;
  });
  $('#box').classList.toggle('ready', text.value.trim() !== '' || (toCoordinator() && attach.has(here().id)));
}

// ---------- moving around ----------
const kindOf = (id) => (id.startsWith('h') ? 'thread' : 'task');
const spot = () => ({ main: S.main, inRoom: S.inRoom, view: S.view, pid: S.pid, open: S.open, tab: S.tab, doc: S.doc, ver: S.ver, top: (S.view === 'list' ? $('#lists') : isPhone() && ['home', 'office'].includes(S.view) ? $('#list') : middle).scrollTop });
const stateNow = () => ({ main: S.main, inRoom: S.inRoom, view: S.view, pid: S.pid, open: S.open, tab: S.tab, doc: S.doc, ver: S.ver, trail: S.trail });
/** One screen further. A phone's own back button goes the same way back. */
function visit(to) {
  const from = spot();
  if (isPhone()) history.replaceState({ ...stateNow(), top: from.top }, '');
  S.trail = [...S.trail, from];
  Object.assign(S, { over: false, goTop: 0 }, to);
  if (isPhone()) history.pushState(stateNow(), '');
}
function back(to = () => true) {
  const at = S.trail.findLastIndex(to);
  if (isPhone() && at >= 0) return history.go(at - S.trail.length);
  arrive(S.trail[at] ?? { view: !isPhone() ? 'chat' : S.main === 'office' ? 'office' : 'home' }, S.trail.slice(0, Math.max(0, at)));
}
/** Shows a screen from before, as it was. */
function arrive({ main = S.main, inRoom = S.inRoom, view, pid = S.pid, open = null, tab = S.tab, doc = null, ver = null, top = 0 }, trail) {
  // It was archived or taken off the list since.
  if (S.live && pid !== null && pid !== S.making && !isKnown(pid)) {
    if (!inRules(view) && !PAGES.includes(view)) view = !isPhone() ? 'chat' : main === 'office' ? 'office' : 'home';
    [pid, open, inRoom] = [S.pid, null, false];
  }
  const left = { doc: `doc-${S.doc}`, versions: 'versions', version: `v-${S.ver}`, new: 'new', devices: 'gear', add: 'gear', model: 'model', newmodel: 'n-model' }[S.view] ?? (S.open ? `row-${S.open}` : `p-${S.pid}`), from = S.open;
  Object.assign(S, { main, inRoom, view: view === 'setup' && !S.setups.has(pid) ? 'chat' : view, pid, open, tab, doc, ver, trail, over: false, goTop: top });
  draw();
  if (left === 'gear') return visibly('.dots')?.focus({ preventScroll: true });
  (byKey(left)?.querySelector('button') ?? byKey(left) ?? byKey(`go-${from}`)?.querySelector('button') ?? byKey(`w-${from}`) ?? byKey(`r-${S.pid}`))?.focus({ preventScroll: true });
}
/** `view` is where a team opens on a phone. */
function openProject(pid, view = S.setups.has(pid) ? 'setup' : 'chat') {
  const office = mainNow() === 'office';
  localStorage.setItem('project', pid);
  if (S.pid !== pid) Object.assign(S, { toEnd: null, place: null, unfold: new Set() });
  // On a computer the office shows a team in its room. A project with just a coordinator has none, so it opens in the list.
  if (isPhone()) visit({ view, pid, open: null, tab: 'tasks' });
  else Object.assign(S, { view, pid, open: null, trail: [], over: false, main: office && S.teams.has(pid) ? 'office' : 'projects', inRoom: office && S.teams.has(pid) });
  draw();
  if (isPhone()) middle.focus({ preventScroll: true });
}
/** Goes from a room on the floor into the room itself and back, so you see which one it is. */
function zoom(change, from, to) {
  if (!document.startViewTransition || calmly() || document.hidden) return change();
  const name = (q, value) => { const el = q && $(q); if (el) el.style.viewTransitionName = value; };
  name(from, 'room');
  const moving = document.startViewTransition(() => { name(from, ''); change(); name(to, 'room'); });
  moving.ready.catch(() => {}); // it was too slow, or another came
  moving.finished.finally(() => name(to, '')).catch(() => {});
}
const enterRoom = (id) => zoom(() => openProject(id, isPhone() ? 'room' : 'chat'), `[data-room-of="${CSS.escape(id)}"]`, isPhone() ? null : '.inside');
const leaveRoom = () => zoom(() => {
  const { pid } = S;
  Object.assign(S, { inRoom: false, view: 'chat', open: null, trail: [] });
  draw();
  byKey(`r-${pid}`)?.focus({ preventScroll: true });
}, '.inside', `[data-room-of="${CSS.escape(S.pid)}"]`);
/** One of the two tabs. */
function pickMain(id) {
  Object.assign(S, { main: id, inRoom: false, view: isPhone() ? (id === 'office' ? 'office' : 'home') : 'chat', open: null, trail: [], over: false, goTop: 0 });
  if (isPhone()) history.replaceState(stateNow(), '');
  draw();
}
/** The coordinator's own page is the chat. */
function openAgent(id) {
  if (agentOf(team(), id)?.role !== 'coordinator') return S.open === id ? toChat() : openItem(id, S.pid, 'agent');
  if (isPhone() && S.view !== 'room') return back((from) => ['chat', 'room'].includes(from.view));
  if (isPhone()) return pickTab('chat');
  toChat();
}
function openNew() {
  if (S.view !== 'new') visit({ view: 'new', open: null });
  draw();
  maker.focus();
}
function openNewModel() {
  call('/api/models', {}).catch(() => {}); // what's new comes with the live data
  visit({ view: 'newmodel', open: null });
  draw();
  $('#view h1')?.focus({ preventScroll: true });
}
function openPage(view) {
  if (S.view === view) return;
  // From one of the two to the other the way back stays the same.
  if (view !== 'new' && ['devices', 'add'].includes(S.view)) { S.view = view; if (isPhone()) history.replaceState(stateNow(), ''); }
  else visit({ view, open: null });
  draw();
  middle.focus({ preventScroll: true });
}
/** The coordinator's model, from the box or the menu. What was open is where the way back leads. */
function openModel() {
  if (viewNow() === 'model') return;
  visit({ view: 'model', open: null });
  draw();
  $('#view h1')?.focus({ preventScroll: true });
}
/** The server has it. From here on it goes on by itself, whatever the page shows. */
function openSetup(pid) {
  localStorage.setItem('project', pid);
  Object.assign(S, { pid, making: pid, view: 'setup', open: null, toEnd: null, place: null, unfold: new Set() });
  if (isPhone()) history.replaceState(stateNow(), '');
  else Object.assign(S, { trail: [], main: 'projects' });
  // This answer may come after the live data has shown all of it.
  awaitHello(S.setups);
  setupDone();
  draw();
  middle.focus({ preventScroll: true });
}
function openItem(id, pid = S.pid, view = kindOf(id)) {
  const been = S.trail.findIndex((from) => from.open === id && from.pid === pid && from.view === view);
  if (been >= 0) {
    if (isPhone()) return history.go(been - S.trail.length);
    return arrive(S.trail[been], S.trail.slice(0, been));
  }
  if (S.pid !== pid) Object.assign(S, { toEnd: null, place: null, unfold: new Set() });
  localStorage.setItem('project', pid);
  if (view === 'topic') wall.open(id, pid);
  visit({ view, open: id, pid });
  draw();
  $('#view h1')?.focus({ preventScroll: true });
}
function toChat() {
  Object.assign(S, { view: 'chat', open: null, trail: [] });
  draw();
  middle.focus({ preventScroll: true });
}
function pickTab(id) {
  if (team()) isPhone() || (S.crew = id);
  else if (id !== 'chat') S.tab = id;
  if (isPhone()) {
    Object.assign(S, { view: ['chat', 'room'].includes(id) ? id : 'list', goTop: 0 });
    history.replaceState(stateNow(), '');
  }
  draw();
}
/** Where a team's question waits that has left the chat. A room on a computer has no briefs beside it, so there it opens in the list. */
function toBriefs(card) {
  if (!isPhone()) Object.assign(S, { main: 'projects', inRoom: false });
  pickTab('briefs');
  if (!isPhone()) panel(true);
  visibly(`#lists .ask[data-slot="${CSS.escape(card)}"]`)?.scrollIntoView({ block: 'nearest' });
}
function panel(show) {
  if (form === 'mid') S.over = show;
  else localStorage.setItem('panel', (S.panel = show) ? 'on' : 'off');
  draw();
  visibly(show ? '#sidetabs [aria-selected=true]' : '#toggle')?.focus({ preventScroll: true });
}
addEventListener('popstate', () => {
  const { trail = [], ...to } = history.state ?? { view: 'home' };
  arrive(to, trail);
});

function menu(button) {
  const m = $('#menu'), opens = button && (m.hidden || m.previousElementSibling !== button);
  for (const dots of document.querySelectorAll('.dots')) dots.setAttribute('aria-expanded', String(dots === button && opens));
  m.hidden = !opens;
  if (opens) {
    button.after(m);
    m.dataset.on = String(S.pid);
    const t = button.id === 'headdots' ? team() : undefined, up = t && !['stopped', 'stopping', 'unsure'].includes(t.power.is);
    for (const el of m.children) el.hidden = 'ofTeam' in el.dataset ? !t || (el.dataset.power === 'stop' && !up) || (el.dataset.power === 'start' && !canStart(t)) : Boolean(t);
    if (!t) m.querySelector('[data-go=add]').hidden = FAR;
    for (const one of m.querySelectorAll('[data-do=archive], [data-do=model]')) one.hidden = !one.dataset.of || (isPhone() && button.id !== 'headdots');
    $('#open-t3').hidden = !t3Now() || (isPhone() && button.id !== 'headdots');
    [...m.children].find((el) => !el.hidden).focus({ preventScroll: true });
  }
}
let noting;
function note(message, stays = 2500) {
  const el = $('#note');
  if (el.contains(document.activeElement)) middle.focus({ preventScroll: true });
  el.textContent = message;
  el.classList.remove('takes');
  el.hidden = false;
  clearTimeout(noting);
  noting = setTimeout(unnote, stays);
}
function unnote() {
  if ($('#note').contains(document.activeElement)) middle.focus({ preventScroll: true });
  $('#note').hidden = true;
}
/** Says what was done, with a button that takes it back. Gives a way to end that, for when it was taken back elsewhere. */
function offer(message, takeBack, label = 'Undo') {
  note('', 8000);
  const button = make('<button type="button"></button>');
  button.textContent = label;
  button.onclick = async () => {
    unnote();
    try {
      await takeBack();
    } catch {
      note('That didn’t work. Try again.');
    }
  };
  $('#note').append(make(`<span>${esc(message)}</span>`), button);
  $('#note').classList.add('takes');
  return () => { if (button.isConnected) unnote(); };
}

office((id) => S.teams.get(id));
const settings = teamSettings({ act, call, draw: () => draw(), note, offer, S });
const wall = onWall({ call, draw: (changed) => draw(changed), settle: (one) => settleTalk(one), teams: () => S.teams });
const order = listOrder({ list: $('#list'), groups: $('#groups'), draw: () => draw(), on: () => !isPhone() });
const away = archive({ S, call, draw: () => draw(), note, offer, isPhone, isBare: () => isBare(viewNow()), open: (pid) => openProject(pid), focus: (pid) => (byKey(`p-${pid}`) ?? visibly('#groups button'))?.focus({ preventScroll: true }) });
const runsOn = models({ S, act, call, draw: () => draw(), note, here, writes: toCoordinator, isPhone, isPage: () => viewNow() === 'model', openPage: openModel });
const fullness = context({ here, writes: toCoordinator });
const maker = newProject({ call, starts: () => S.folder, offers: () => S.live?.offers ?? null, made: openSetup, note });
/** What an alert would be about is on the screen. Nothing is known without a connection. */
/** The questions that aren't in their chat but can be read on the screen now: under their task, or where a project shows one or all. */
const readable = (view) => [...S.projects.values()].flatMap((p) => p.cards.filter((card) => card.away && (
  (p === here() && ['task', 'thread'].includes(view) && [card.task, ...p.threads.filter((thread) => thread.task === card.task).map(({ id }) => id)].includes(S.open))
  || shortly(view, p, card === firstOf(p))
)).map((card) => `${p.id} ${card.id}`)).concat([...S.teams.values()].filter(needy).flatMap((t) => t.asks.filter((ask) => ask.away && (
  (t === team() && !$('#side').hidden && (isPhone() || S.crew === 'briefs')) || shortly(view, t, ask === firstAsk(t))
)).map((ask) => `${t.id} ${ask.id}`)));
/** In the list and the office, where there's room for the first one. A phone's home has all of them. */
const shortly = (view, { id }, isFirst) => (isPhone() ? view === 'home' : mainNow() === 'projects' && order.open.has(id) && isFirst) || (view === 'office' && isFirst);
const bell = alerts({
  FAR, call, draw: () => { if (S.view === 'devices') draw(); }, note,
  at: () => { const view = viewNow(); return S.live && !S.cut && !(S.past && visible()) && !S.signedOut ? { view, project: [S.projects, S.setups, S.teams].some((all) => all.has(S.pid)) && !PAGES.includes(view) && !inRules(view) && !['home', 'office'].includes(view) ? S.pid : null, asks: readable(view), open: view === 'thread' ? S.open : null } : null; },
});
/** "Devices and alerts" and "Add a phone". */
const gear = devices({ bell, S, FAR, middle, call, draw: () => draw(), note, left, added: () => openPage('devices') });
async function again(button) {
  button.disabled = true;
  try {
    await call('/api/new/again', { id: button.dataset.again });
  } catch {
    note('That didn’t work. Try again.');
  }
  button.disabled = false;
}
async function takeOff(button) {
  const { off } = button.dataset, name = S.setups.get(off)?.name;
  button.disabled = true;
  try {
    await call('/api/new/off', { id: off });
    note(`${name} is off the list. Nothing was deleted.`);
  } catch (error) {
    note(error.status === 410 ? 'This has changed. Look at it again.' : 'That didn’t work. Try again.');
  }
  button.disabled = false;
}
/** Only one that isn't there any more. */
async function offTeam(button) {
  const { name } = S.teams.get(button.dataset.offTeam);
  button.disabled = true;
  try {
    await act(button.dataset.offTeam, 'off');
    note(`${name} is off the list. Nothing was deleted.`);
  } catch {
    note('That didn’t work. Try again.');
  }
  button.disabled = false;
}
const rules = instructions({
  S, middle, isPhone, call, draw: () => draw(), visit, back, note, offer,
  bars: { top: $('#docbar'), head: $('#headact'), low: $('#lowbar') },
  home: () => { const open = S.trail.at(-1)?.open, t = team(); return (open && (t ? (agentOf(t, open)?.name ?? briefOf(t, open)?.title) : here() && titleOf(here(), open))) || backTo(); },
});

/** How many taps this page has sent. */
let taps = 0;
/** A button that waits for its answer, so a second click can't do it again. */
async function press(button, action, body, pid = S.pid) {
  const all = button.closest('.answers')?.querySelectorAll('button') ?? [button];
  for (const el of all) el.disabled = true;
  try {
    await act(pid, action, { ...body, once: crypto.randomUUID(), nth: ++taps }); // it can get there twice, and after a later one
    return true;
  } catch (error) {
    refocus = null;
    note(body.card?.startsWith('s') && error.status === 410 ? 'This has changed. Look at it again.' : error.says === 'stopped' ? 'The team isn’t running. Nothing was sent.' : error.says === 'old' ? 'The team has to be started again first. Nothing was sent.' : error.status === 409 ? 'Already answered.' : error.status !== 410 ? 'That didn’t work. Try again.' : action === 'undo' ? 'Too late. It’s been sent.' : 'This has changed. Nothing was sent.');
  } finally {
    for (const el of all) el.disabled = false;
  }
}
/** Two buttons that take the place of each other: a card's answers and Undo. */
function swap(button, action, body) {
  const { slot } = button.closest('[data-slot]').dataset;
  refocus = { slot, settled: action === 'answer' };
  press(button, action, { ...body, about: slot, saw: S.live?.at }, button.dataset.of);
}

// A tap counts only for the button that was under the finger. A reply that grows above a card pushes its buttons along.
const CAREFUL = '[data-card], [data-undo], [data-start], [data-keep]', MOMENT = 400;
const spots = new WeakMap();
function settledIn(button, now = performance.now()) {
  const { x, y } = button.getBoundingClientRect(), was = spots.get(button);
  if (!was || Math.abs(was.x - x) > 1 || Math.abs(was.y - y) > 1) spots.set(button, { x, y, since: now });
  return now - spots.get(button).since >= MOMENT;
}
(function look() {
  for (const button of document.querySelectorAll(CAREFUL)) settledIn(button);
  requestAnimationFrame(look);
})();
let pressed = null;
document.addEventListener('pointerdown', (e) => {
  const button = e.target.closest(CAREFUL);
  pressed = button && settledIn(button) ? button : null;
}, true);

/** What the user is adding to each project's tasks. It keeps its key until the app has it, so trying again can't add it twice. */
const adding = new Map(), addKeys = new Map();
async function add() {
  const box = $('#addbox'), pid = S.pid, title = box.value.trim();
  if (!title || box.readOnly) return;
  if (addKeys.get(pid)?.title !== title) addKeys.set(pid, { title, key: crypto.randomUUID() });
  box.readOnly = true;
  try {
    await act(pid, 'task', addKeys.get(pid));
    addKeys.delete(pid);
    adding.delete(pid);
    box.value = '';
    box.scrollIntoView({ block: 'nearest' });
  } catch (error) {
    note(error.status === 400 && error.says ? error.says : 'That didn’t work. Try again.');
  }
  box.readOnly = false;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button, a');
  if (!$('#menu').hidden && (b?.closest('#menu') || !e.target.closest('#menu, .dots'))) menu();
  runsOn.beside(e.target);
  fullness.beside(e.target);
  if (S.over && document.contains(e.target) && !e.target.closest('#side, #toggle')) {
    S.over = false;
    draw();
  }
  if (!b) return;
  const d = b.dataset;
  // A click by the keyboard or a screen reader has no place on the screen.
  if (b.matches(CAREFUL) && e.detail > 0 && b !== pressed) return;
  pressed = null;
  if (b.matches('.dots')) menu(b);
  else if (rules.click(b) || gear.click(b) || away.click(b) || runsOn.click(b) || fullness.click(b)) return;
  else if (d.go) openPage(d.go);
  else if (b.id === 'back') back();
  else if (b.id === 'tochat' && viewNow() === 'topic') openItem('board', S.pid, 'board');
  else if (b.id === 'tochat' && viewNow() === 'newmodel') back();
  else if (b.id === 'n-model') openNewModel();
  else if (b.id === 'tochat') S.view === 'set' && aboveOf(S.open) ? back() : toChat();
  else if (viewNow() === 'new' && maker.click(b, middle)) return;
  else if (viewNow() === 'newmodel' && b.dataset.provider !== undefined) { maker.pick(b); draw(); }
  else if (d.t3Of) openItem('set-t3', d.t3Of, 'set');
  else if (d.set) S.open === d.set && S.view === 'set' ? toChat() : openItem(d.set, S.pid, 'set');
  else if (d.offTeam) offTeam(b);
  else if (team() && settings.click(b, team())) return;
  else if (b.id === 'toggle') panel(true);
  else if (b.id === 'shut') panel(false);
  else if (b.id === 'toroom') {
    S.main = 'office';
    openProject(S.pid);
  }
  else if (d.main) pickMain(d.main);
  else if (d.roomOf) enterRoom(d.roomOf);
  else if ('leave' in d) leaveRoom();
  else if ('board' in d) viewNow() !== 'board' ? openItem('board', S.pid, 'board') : isPhone() || toChat();
  else if (d.topic) openItem(d.topic, S.pid, 'topic');
  else if ('olderThreads' in d) wall.more(talkNow());
  else if (d.agent) openAgent(d.agent);
  else if (d.brief) S.open === d.brief ? toChat() : openItem(d.brief, S.pid, 'brief');
  else if (d.tab) pickTab(d.tab);
  else if (d.open) S.open === d.open ? toChat() : openItem(d.open, d.of);
  else if (d.card) swap(b, 'answer', { card: d.card, pick: Number(d.pick), says: d.says });
  else if (d.undo) swap(b, 'undo', { id: d.undo });
  else if (d.words) openWords(d.words, d.of ?? S.pid);
  else if ('unword' in d) closeWords();
  else if ('toCoordinator' in d) turnBox({ on: talkNow().id, about: 'coordinator' });
  else if (d.start) press(b, 'start', { task: d.start, revision: Number(d.revision) });
  else if ('new' in d) openNew();
  else if (d.again) again(b);
  else if (d.off) takeOff(b);
  else if (d.fold) {
    S.unfold.delete(d.fold) || S.unfold.add(d.fold);
    draw();
  }
  else if (b.dataset.project) {
    openProject(b.dataset.project);
    const ask = b.matches('.caller') && team() && firstAsk(team());
    if (ask?.away) toBriefs(ask.id);
  }
  else if (b.dataset.stop) press(b, 'stop', { runId: b.dataset.stop });
  else if ('resume' in b.dataset) press(b, 'resume');
  else if (b.dataset.copy) navigator.clipboard.writeText(b.dataset.copy).then(() => note('Path copied'), () => note('Couldn’t copy the path'));
  else if (b.matches('.fold')) {
    const { item } = b.parentElement;
    const was = topOf(b);
    turn(item.id, !unfolded.has(item.id));
    middle.scrollTop += topOf(b) - was;
  }
});
document.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'addform') add(); else if (e.target.id === 'box') send(); });
document.addEventListener('input', (e) => { if (e.target.id === 'addbox') adding.set(S.pid, e.target.value); });
text.addEventListener('input', () => {
  const key = text.dataset.p, { back } = draftOf(key);
  edited(key);
  keep(key, { ...draftOf(key), text: text.value });
  if (toCoordinator()) attach.draw(key, false);
  if (S.failed.has(key) || back) {
    failed(key, null);
    draw();
  }
  size();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('dialog[open]')) {
    if (!$('#menu').hidden) {
      const button = $('#menu').previousElementSibling;
      menu();
      button.focus();
    } else if (runsOn.shut() || fullness.shut()) return;
    else if (S.over) panel(false);
    else if (S.words) closeWords();
    else if (S.open !== null || (inRules(S.view) && !rules.editing()) || PAGES.includes(S.view) || S.view === 'model') back();
    else if (inRoom()) leaveRoom();
  }
  // Holding Enter on an answer would press the Undo that takes its place.
  if (e.repeat && e.target.matches(CAREFUL)) e.preventDefault();
  if (/^Arrow(Left|Right)$/.test(e.key) && e.target.matches('[role=tab]')) {
    const all = [...e.target.parentNode.children], next = all[(all.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length].dataset.k;
    byKey(next).click();
    byKey(next)?.focus();
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && e.target === text) {
    e.preventDefault();
    send();
  }
});
middle.addEventListener('scroll', () => {
  if (S.shown === null) return;
  if (calmly()) paint(); // nothing else paints a robot that comes into view then
  if (middle.scrollTop < 400) older();
  const gone = [...unfolded].filter(([id, auto]) => auto && rows.has(id) && ![rows.get(id), ...behind(id)].some(onScreen));
  if (gone.length) hold(() => { for (const [id] of gone) turn(id, false); });
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (!visible()) keepPlace(); front(); });
addEventListener('pagehide', () => keepPlace());
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#open=')) led = location.hash;
  if (leaving) return reload();
  follow();
});
// An alert was tapped while this page was open.
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (!data?.lead) return;
  led = data.lead;
  if (leaving) return reload();
  history.replaceState(history.state, '', data.lead); // not a step of its own on the way back
  follow();
});
// Another tab signed in, or changed a draft that this one shows too.
addEventListener('storage', (e) => {
  if (e.key === 'token' && e.newValue) {
    S.token = e.newValue;
    listen();
  }
  if (e.key === `draft:${text.dataset.p}`) {
    // What's typed here is kept at once, so the draft is always right, also if this tab was too slow for one of its steps.
    const now = draftOf(text.dataset.p).text;
    if (text.value !== now) text.value = now;
    if (toCoordinator()) attach.draw(text.dataset.p, S.due.has(text.dataset.p));
    else draw();
    size();
  }
  if (e.key?.startsWith('draft:')) attach.pump();
});
addEventListener('resize', fit);
document.addEventListener('focusin', fit);
// A little later, so a button that was tapped while typing is still under the finger.
document.addEventListener('focusout', () => setTimeout(fit, 100));
window.visualViewport?.addEventListener('resize', fit);
window.visualViewport?.addEventListener('scroll', measure);
document.fonts.addEventListener('loadingdone', () => foldGoal($('#lists'))); // the lines of a goal are others then

measure();
if (isPhone() && history.state?.view) Object.assign(S, history.state);
text.value = '';
if (FAR && !BROWSER) navigator.serviceWorker?.register('/sw.js').catch(() => {}); // without it, only a start without the Mac doesn't work
arrival();
if (localStorage.getItem('coming')) codes.push(''); // it was loaded again before its answer came, and the app may know its token without a code
if (BROWSER) draw();
listen();
attach.tidy(() => new Set(Object.keys(localStorage).filter((key) => key.startsWith('draft:')).flatMap((key) => (JSON.parse(localStorage.getItem(key)).files ?? []).map((file) => file.id))));
if (!isPhone()) text.focus({ preventScroll: true });
