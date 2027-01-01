// The office: your desk, a desk for each project with just a coordinator, and a room for each team. The rooms are drawn the way agent-team's own office draws them.
import { arrow, mark } from './board.js';
import { esc } from './dom.js';
import { C, also, badge, box, cast, chair, ctx, desk, drawOn, oval, pin, robot, rr, still, yourDesk } from './robots.js';
import { firstAsk, needy, stateHTML, worksHTML } from './teams.js';

// ---------- as HTML ----------
/** `desks` are the coordinators without a team: `{ id, name, seat, mood, state, says, picture }`. `says` is what one of them asks you. */
export function officeHTML({ desks, teams, phone }) {
  const callers = [...desks.filter((d) => d.says).map((d) => ({ ...d, picture: cast('list', d.seat, 'needs') })), ...teams.filter(needy).map((t) => ({ id: t.id, name: t.name, says: firstAsk(t).short, picture: cast('list', t.seat, 'needs') }))];
  const caller = (c) => `<button class="caller" data-project="${esc(c.id)}" data-k="c-${esc(c.id)}">${c.picture}<span class="bubble"><span class="name">${esc(c.name)}</span><span class="words">${esc(c.says)}</span></span></button>`;
  const seat = (d) => `<button class="seat" data-project="${esc(d.id)}" data-k="s-${esc(d.id)}">${d.says ? cast('deskonly', d.seat) : d.picture}<span class="name">${esc(d.name)}</span>${d.says ? '<span class="st">With you</span>' : `<span class="st ${d.mood}">${['working', 'needs', 'unsure'].includes(d.mood) ? mark(d.mood) : ''}<span class="t">${esc(d.state)}</span></span>`}</button>`;
  const room = (t) => `<button class="room ${t.off ? 'off' : ''}" data-room-of="${esc(t.id)}" data-k="r-${esc(t.id)}" data-live><canvas class="floor" data-room="${esc(t.id)}" data-plan="${phone ? 'floor' : 'wide'}" data-live aria-hidden="true"></canvas><span class="sign"><span class="name" data-live>${esc(t.name)}</span><span class="states" data-live>${stateHTML(t)}${worksHTML(t)}</span></span>${phone ? arrow() : ''}</button>`;
  return `<div class="building"><section class="front" aria-label="Front office" data-k="front">${phone ? '' : `<span class="youdesk" data-k="you">${cast('you')}</span>`}${
    callers.length ? `<div class="queue" data-k="queue">${callers.map(caller).join('')}</div>` : '<p class="nobody" data-k="nobody">Nobody needs you</p>'}${desks.length ? `<div class="desks" data-k="desks">${desks.map(seat).join('')}</div>` : ''}</section>
    <div class="rooms" data-k="rooms">${teams.map(room).join('')}<button class="room free" data-new data-k="new-room">${mark('add')}<span>New project</span></button></div></div>`;
}
/** Inside a room. The board on its wall opens. `on` is whoever's page is open beside it. */
export const hallHTML = (t, plan, on) => `<div class="hall ${t.off ? 'off' : ''}" data-k="hall" data-live>${plan === 'tall' ? `<div class="hallsign" data-k="sign">${stateHTML(t)}${worksHTML(t)}${t.goal ? `<p data-live>${esc(t.goal)}</p>` : ''}</div>` : ''}<canvas class="floor" data-room="${esc(t.id)}" data-plan="${plan}" data-inside="1" data-chosen="${esc(on ?? '')}" data-live data-k="floor" aria-hidden="true"></canvas><button class="spot" data-board data-k="w-board" data-live aria-label="The board"></button>${
  t.agents.map((a) => `<button class="who" data-agent="${esc(a.id)}" data-k="w-${esc(a.id)}" data-live ${on === a.id ? 'aria-current="true"' : ''}><b>${esc(a.name)}</b><small class="quiet">${esc(a.words)}</small></button>`).join('')}</div>`;
export const insideHTML = (t, on) => `<div class="inside" data-k="inside" data-live><header><button class="icon" data-leave data-k="leave" aria-label="Back to the office"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4.5L6.5 10l5.5 5.5"/></svg></button><div><span class="name">${esc(t.name)}</span><span class="st ${t.mood}">${t.mood === 'resting' ? '' : mark(t.mood)}<span class="t">${esc(t.state)}${t.goal ? `<span class="quiet">. ${esc(t.goal)}</span>` : ''}</span></span>${worksHTML(t)}</div><button class="flat-btn" data-set="settings" data-k="settings">Team settings</button></header>${hallHTML(t, 'wide', on)}</div>`;

// ---------- as a drawing ----------
const AMBER = '#a86a00', RING = { needs: C.alert, done: C.work, working: C.work, review: AMBER, asks: C.accent, next: '#8a93a8' };
const at = (x, y, draw) => { ctx.save(); ctx.translate(x, y); draw(); ctx.restore(); };
const small = () => { ctx.translate(0, 12); ctx.scale(.62, .62); ctx.translate(0, -12); };
function glass() { ctx.strokeStyle = C.k; ctx.lineWidth = 1.6; oval(15, 2, 4.5, 4.5); ctx.fillStyle = C.paper; ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(12, 6); ctx.lineTo(9, 10); ctx.stroke(); }
/** The same desk, with what its owner keeps on it. */
function crewDesk(on, now, { seat, role, job }) {
  desk(on, now, seat < 0 ? 0 : seat, role !== 'coordinator');
  if (role === 'coordinator') return;
  if (job === 'Researcher') for (const [n, c] of [C.t2, C.t1, C.paper].entries()) box(-37 + n, 13 - n * 3.4, 15, 3.4, .6, c, C.k, 1);
  else { box(-35, 7, 8, 9, 2, C.paper, C.k, 1.2); if (on && !still()) { ctx.strokeStyle = C.grey; ctx.lineWidth = 1.1; ctx.beginPath(); for (let q = 0; q <= 8; q += 1.5) ctx.lineTo(-31 + Math.sin(now / 200 + q / 2) * 1.8, 5 - q); ctx.stroke(); } }
}
/** Where things are in a room. `least` is how high it is with two rows of desks, and it grows with more. Above `sign` there's nothing but what the sign says, not even a mark over the coordinator's head. */
const PLANS = {
  // As the office shows it on a computer. Its first desk begins at `top`, with whoever sits there and the mark over their head.
  wide: { w: 585, top: 84, least: 384, gap: 122, you: [503, 46], lead: [72, 128], table: [491, 206], door: [363, 380], board: [216, 8, 176], coffee: [552, 268], lounge: [404, 250, 164, 126], across: 2, desk: (s) => [72 + (s % 3) * 122, 228 + Math.floor(s / 3) * 82],
    seat: (n) => [n % 2 ? 522 : 448, 290 + Math.floor(n / 2) * 70], met: [420, 72], asks: [[186, 146], [296, 146]], checks: [[552, 193], [474, 132]], checked: [[426, 193], [396, 140]] },
  // The same room for a phone: narrow, with the lounge below the desks.
  tall: { w: 390, sign: 106, gap: 130, you: [330, 50], lead: [66, 152], table: [195, 296], door: [196, 0], board: [16, 212, 358], coffee: [364, 0], lounge: null, across: 4, desk: (s) => [66 + (s % 3) * 130, 406 + Math.floor(s / 3) * 92],
    seat: (n, rows) => [58 + (n % 4) * 92, 420 + rows * 92 + Math.floor(n / 4) * 76], met: [330, 158], asks: [[196, 156]], checks: [[290, 292], [354, 292]], checked: [[100, 292], [36, 292]] },
  // One floor of the building, for the phone's office: the coordinator and the lounge above, whoever is busy below.
  floor: { w: 366, top: 44, gap: 122, lead: [58, 88], door: [360, 100], lounge: [130, 58, 226, 58], across: 5, desk: (s) => [58 + (s % 3) * 122, 172 + Math.floor(s / 3) * 82], seat: (n) => [156 + (n % 5) * 44, 88 + Math.floor(n / 5) * 46] },
};
/** Who is where. In the floor drawing everyone who isn't resting is at a desk. If a table has no place left, whoever comes later stays at the desk. */
function placed(t, plan, inside) {
  const P = PLANS[plan], low = plan === 'floor', used = {}, out = new Map();
  const free = (kind) => { const n = used[kind] ?? 0; if (n >= (P[kind]?.length ?? 0)) return null; used[kind] = n + 1; return P[kind][n]; };
  const rest = () => (used.seat = (used.seat ?? 0) + 1) - 1, workers = t.agents.filter((a) => a.role === 'worker'), busy = low ? workers.filter((a) => a.at !== 'rest') : workers;
  // A verifier has no desk. Only one that works and finds no place at the review table gets one for that time.
  const spare = t.agents.filter((a) => a.role === 'verifier' && a.at !== 'rest').slice(low ? 0 : P.checks.length), last = low ? busy.length - 1 : Math.max(-1, ...workers.map((a) => a.slot));
  const slot = (a) => (spare.includes(a) ? last + 1 + spare.indexOf(a) : low ? busy.indexOf(a) : a.slot), owners = [...busy, ...spare], rows = owners.length ? Math.floor(Math.max(...owners.map(slot)) / 3) + 1 : low ? 0 : 1, sits = [];
  for (const a of t.agents) {
    if (a.role === 'coordinator') out.set(a.id, a.at === 'you' ? (inside ? { at: P.met, stands: true } : { at: P.lead, away: true }) : a.at === 'met' ? (low ? (sits.push(a), null) : { at: P.met, stands: true }) : { at: P.lead });
    else if (a.at === 'rest') sits.push(a);
    else {
      const place = low ? null : a.at === 'asks' ? free('asks') : a.at === 'review' ? free(a.role === 'verifier' ? 'checks' : 'checked') : null;
      if (place) out.set(a.id, { at: place, stands: true });
      else out.set(a.id, { at: P.desk(slot(a)) });
    }
  }
  for (const a of sits) out.set(a.id, { at: P.seat(rest(), rows), stands: true });
  const desks = owners.map((a) => ({ a, at: P.desk(slot(a)) })), couches = Math.ceil((used.seat ?? 0) / P.across);
  // The lounge grows with whoever rests there.
  const more = low ? Math.max(0, couches - 1) * 46 : plan === 'wide' && couches > 1 ? couches * 70 - 96 : 0;
  if (low && more) { for (const d of desks) d.at = [d.at[0], d.at[1] + more]; for (const d of desks) if (!out.get(d.a.id).stands) out.set(d.a.id, { at: d.at }); }
  const h = low ? (rows ? 172 + more + (rows - 1) * 82 + 32 : 122 + more) : plan === 'tall' ? 420 + rows * 92 + Math.max(0, couches - 1) * 76 + 66 : P.least + Math.max((rows - 2) * 82, more, 0);
  return { P, out, desks, rows, h, more };
}

/** Where everyone was drawn last. Only a place that really changed makes someone walk, and only if the room was on the screen. */
const walks = new Map();
let teams = () => undefined, lastDraw = 0;
/** `find` gives the team of an ID. */
export function office(find) {
  teams = find;
  also.push(paintRooms);
}
function paintRooms(now) {
  for (const c of document.querySelectorAll('canvas.floor')) { const r = c.getBoundingClientRect(); if (r.width) room(c, now, r.bottom > -40 && r.top < innerHeight + 40); }
  lastDraw = now;
}

function actor(t, a, seat, x, y, now, moving, chosen) {
  const rest = a.mark === 'next', works = a.mark === 'working', lead = a.role === 'coordinator', calls = a.mark === 'needs', met = a.mark === 'done';
  if (chosen && !moving) at(x, y - 3, () => { ctx.lineWidth = 1.5; ctx.strokeStyle = C.k; ctx.setLineDash([3, 3]); oval(0, 0, 25, 25); ctx.stroke(); ctx.setLineDash([]); });
  at(x, y, () => {
    if (t.off) ctx.globalAlpha = .42;
    ctx.lineWidth = rest ? 1 : 2.4; ctx.strokeStyle = ctx.fillStyle = RING[a.mark];
    if (a.mark === 'review') ctx.setLineDash([4, 3]); oval(0, 15, 15, 5.5); if (met) ctx.fill(); else ctx.stroke(); ctx.setLineDash([]);
    robot(seat, now, { headset: lead, walk: moving, asleep: rest && !moving && t.mood !== 'unsure', dark: t.off, type: works && !moving && a.role !== 'verifier', wave: (calls || met) && !moving, left: true, hop: calls && !moving, gx: moving ? 1 : a.mark === 'asks' ? -1 : 0 });
    if (t.off) ctx.globalAlpha = .42; if (a.role === 'verifier') glass();
    const bob = still() ? 0 : Math.abs(Math.sin(now / 260 + seat)) * 3;
    if (calls) pin(0, -34 - bob); else if (met) badge(0, -34, C.work, '✓'); else if (a.mark === 'asks') badge(0, -34, C.accent, '?');
  });
}

/** Gives the goal on the sign as many lines as end above `most`, or none if not even one does. How high a line is depends on the browser's text size, so it's measured, and only after something about it changed. */
function trim(p, most) {
  const state = p.previousElementSibling, is = [state.offsetTop + state.offsetHeight, p.parentElement.clientWidth, most, p.textContent].join(' '); if (p.is === is) return;
  p.is = is;
  Object.assign(p.style, { display: '', webkitLineClamp: 1 });
  const { top, height } = p.getBoundingClientRect(), lines = Math.floor((most - top + p.closest('.hall').getBoundingClientRect().top) / height);
  Object.assign(p.style, lines > 0 ? { webkitLineClamp: lines } : { display: 'none' });
}
/** Those off the screen only get their height, so nothing moves under a finger once they come into view. */
function room(c, now, shown) {
  const t = teams(c.dataset.room); if (!t || (!shown && c.of === t && c.wide === c.clientWidth)) return;
  [c.of, c.wide] = [t, c.clientWidth];
  const plan = c.dataset.plan, inside = c.dataset.inside === '1', wide = plan === 'wide', { P, out, desks, rows, h, more } = placed(t, plan, inside), r = devicePixelRatio || 1, cw = c.clientWidth, seatOf = (a) => (a.role === 'coordinator' ? t.seat : a.seat);
  // In the office a room fits its place. Inside, one with many people is as high as it has to be, and the hall scrolls.
  // What the sign says there stands above the first desk. A narrow room, or one that's small because many are in it, is drawn a little lower for that.
  const sign = inside ? null : c.parentElement.querySelector('.sign'), low = sign ? sign.offsetTop + sign.offsetHeight : 0, under = (k) => (sign ? Math.max(0, low - P.top * k) : 0);
  const place = wide ? c.parentElement.clientHeight : 0, long = wide && inside && h > P.least, ch = wide ? (long ? Math.max(place, Math.round(h * Math.min(cw / P.w, 1.75))) : place) : Math.round(cw * h / P.w + under(cw / P.w));
  if (c.clientHeight !== ch) { c.style.height = `${ch}px`; if (inside && !wide) c.parentElement.style.minHeight = `${ch}px`; }
  if (!shown) return;
  const fits = wide ? Math.min(cw / P.w, ch / h, 1.75) : cw / P.w, k = wide && under(fits) ? Math.min(fits, (ch - low) / (h - P.top)) : fits, ox = wide ? (cw - P.w * k) / 2 : 0, oy = wide && inside ? Math.max(0, (ch - h * k) / 2.6) : under(k);
  if (c.width !== Math.round(cw * r) || c.height !== Math.round(ch * r)) { c.width = Math.round(cw * r); c.height = Math.round(ch * r); }
  drawOn(c); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.setTransform(k * r, 0, 0, k * r, ox * r, oy * r);
  const label = (text, x, y, al = 'left') => { if (!inside) return; ctx.font = '10.5px "IBM Plex Mono", monospace'; ctx.fillStyle = C.grey; ctx.textAlign = al; ctx.fillText(text, x, y); ctx.textAlign = 'left'; };
  // the lounge, the board and the review table
  const [lx, ly, lw, lh] = P.lounge ?? [10, 374 + rows * 92, 370, h - 384 - rows * 92];
  rr(lx, ly, lw, lh + more, 14); ctx.fillStyle = t.off ? '#c3cad9' : C.chair; ctx.fill();
  if (plan !== 'floor') {
    label('LOUNGE', lx + 12, ly + 15); const cx = P.coffee[0], cy = P.coffee[1] || ly + 18; box(cx - 11, cy - 14, 22, 26, 4, C.desk); box(cx - 6, cy - 9, 12, 7, 2, C.k, null); box(cx - 4, cy + 3, 8, 6, 1.5, C.paper);
    const [bx, by, bw] = P.board; box(bx, by, bw, 24, 4, C.k, C.accent, 1); ctx.fillStyle = '#fff'; for (let i = 0; i < Math.min(t.topics, Math.floor((bw - (wide ? 0 : 60)) / 24)); i++) ctx.fillRect(bx + 9 + i * 21, by + 5 + i % 2 * 4, 14, 10);
    if (wide) label('BOARD', bx + bw / 2, by + 37, 'center'); else { ctx.font = '10.5px "IBM Plex Mono", monospace'; ctx.fillStyle = '#b8c0d6'; ctx.textAlign = 'right'; ctx.fillText('BOARD', bx + bw - 10, by + 16); ctx.textAlign = 'left'; }
    const [tx, ty] = P.table; oval(tx, ty, 28, 17); ctx.fillStyle = C.desk; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.k; ctx.stroke(); if (t.briefs.some((b) => b.state === 'review')) box(tx - 5, ty - 9, 10, 12, .5, C.paper, C.k, 1); label('REVIEW', tx, ty + 30, 'center');
    at(...P.you, () => { if (inside) yourDesk(now); else { box(-13, -22, 26, 30, 7, C.chair); box(-40, 14, 80, 22, 5, C.desk); box(-12, 9, 24, 12, 2.5, C.k, null); box(-36, 20, 24, 11, 2, C.accent, null); ctx.fillStyle = '#fff'; ctx.font = '700 7.5px "Bricolage Grotesque", sans-serif'; ctx.fillText('YOU', -31.5, 28.4); } });
  }
  const spot = inside && c.parentElement.querySelector('.spot');
  if (spot) { const [x, y, w] = P.board; Object.assign(spot.style, { width: `${(w + 8) * k}px`, height: `${Math.max(44, 44 * k)}px`, transform: `translate(${ox + (x - 4) * k}px, ${oy + (y - 4) * k}px)` }); }
  const goal = plan === 'tall' && c.parentElement.querySelector('.hallsign p'); if (goal) trim(goal, P.sign * k);
  // On a computer the board hangs beside the name of its room, and beside the states too in a very large room or a very full one. Otherwise they end before your desk, or before whoever stands there.
  if (wide && sign) {
    const name = sign.querySelector('.name'), states = sign.querySelector('.states'), hangs = oy + (P.board[1] + 25) * k > sign.offsetTop + states.offsetTop + 2, met = [...out.values()].some(({ at }) => at === P.met);
    for (const [el, end] of [[name, P.board[0] - 1], [states, hangs ? P.board[0] - 1 : met ? P.met[0] - 22 : P.you[0] - 46]]) el.style.maxWidth = `${ox + end * k - sign.offsetLeft}px`;
  }
  // everyone, and their desks. Who stands further back is drawn first
  const dt = Math.min(.06, (now - lastDraw) / 1000), things = [], lead = t.agents.find((a) => a.role === 'coordinator'), seats = [...(lead ? [{ a: lead, at: P.lead }] : []), ...desks], key = `${plan} ${inside} ${t.id}`;
  const was = walks.get(key), here = was && now - was.at < 2000 ? was.who : null, who = new Map();
  walks.set(key, { at: now, who });
  for (const { at: [x, y] } of seats) at(x, y, () => box(-13, -15, 26, 30, 6, C.chair));
  for (const a of t.agents) {
    const spot = out.get(a.id), [tx, ty] = spot.at; if (spot.away) continue;
    // Who joins while you look comes in through the door. On the phone's floor the desks close up, which nobody walks for.
    const old = here?.get(a.id), w = !here || (old && plan === 'floor' && old.kind === a.at && !old.moving) ? { x: tx, y: ty } : old ?? { x: P.door[0], y: P.door[1] || h - 20 };
    const dx = tx - w.x, dy = ty - w.y, d = Math.hypot(dx, dy), step = 170 * dt, moving = d > step && !still(), now2 = moving ? { x: w.x + dx / d * step, y: w.y + dy / d * step } : { x: tx, y: ty };
    who.set(a.id, { ...now2, kind: a.at, moving });
    things.push([now2.y, () => actor(t, a, seatOf(a), now2.x, now2.y, now, moving, inside && c.dataset.chosen === a.id)]);
    const el = inside && c.parentElement.querySelector(`[data-agent="${CSS.escape(a.id)}"]`);
    if (el) { const under = spot.stands || moving ? 24 : 26, near = Math.min(P.gap, 2 * tx + 4, 2 * (P.w - tx) + 4, a.at === 'rest' ? (wide ? 74 : 92) : P.gap, ...[...out.values()].filter((other) => other !== spot && Math.abs(other.at[1] - ty) < 30).map((other) => Math.abs(other.at[0] - tx))); el.style.maxWidth = `${(near - 4) * k}px`; el.style.paddingTop = `${(24 + under) * k}px`; el.style.transform = `translate(calc(${ox + now2.x * k}px - 50%), ${oy + (now2.y - 24) * k}px)`; }
  }
  for (const s of seats) {
    const spot = out.get(s.a.id), on = !spot.stands && !spot.away && s.a.mark === 'working';
    // The small one at a desk is the checker of whoever sits there.
    if (plan !== 'floor' && s.a.checker) things.push([s.at[1] - 5, () => at(s.at[0] - 31, s.at[1] - 5, () => { if (t.off) ctx.globalAlpha = .42; small(); robot(s.a.checker.seat, now + 700, { asleep: !s.a.checker.busy, dark: t.off, gx: 1 }); })]);
    things.push([s.at[1] + .5, () => at(...s.at, () => crewDesk(on, now, { ...s.a, seat: seatOf(s.a) }))]);
  }
  things.sort((a, b) => a[0] - b[0]).forEach(([, draw]) => draw());
}
