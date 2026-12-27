// The characters, drawn the way agent-team draws them. From docs/look, without the scenes that the app doesn't use.
const calmly = matchMedia('(prefers-reduced-motion: reduce)');
/** What everything here draws on now. office.js draws whole rooms with the same parts. */
export let ctx;
export const drawOn = (canvas) => (ctx = canvas.getContext('2d'));
const style = getComputedStyle(document.documentElement);
export const C = Object.fromEntries(['k', 'chair', 'desk', 'paper', 'faint', 'grey', 't0', 't1', 't2', 'accent', 'work', 'alert'].map(k => [k, style.getPropertyValue('--c-' + k).trim()]));
export const TAU = Math.PI * 2, still = () => calmly.matches;
export const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
export const box = (x, y, w, h, r, fill, line = C.k, lw = 1.5) => { rr(x, y, w, h, r); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (line) { ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke(); } };
export const oval = (x, y, a, b) => { ctx.beginPath(); ctx.ellipse(x, y, a, b, 0, 0, TAU); };

// 12 columns on a 2px grid. k ink, T the robot's own colour, S skin, H hair, W white, V dark, A blue
const spr = (rows, p, oy) => rows.forEach((r, y) => { for (let x = 0; x < 12; x++) if (r[x] !== '.') { ctx.fillStyle = p[r[x]]; ctx.fillRect(-12 + x * 2, oy + y * 2, 2.1, 2.1); } });
const BODY = ['....kkkk....', '..kkkkkkkk..', '..kTTAATTk..', '..kTTTTTTk..', '..kkkkkkkk..'], HEADS = [
  { eyes: [-6, 3, 4, 3], t: 0, rows: ['.....AA.....', '.....kk.....', '.kkkkkkkkkk.', '.kTTTTTTTTk.', '.kVVVVVVVVk.', '.kVVVVVVVVk.', '.kTTTTTTTTk.', '.kkkkkkkkkk.'] },
  { eyes: [-5, 2, 4, 3], t: 2, rows: ['............', '............', '..kkkkkkkk..', 'kkkTTTTTTkkk', 'kAkVVVVVVkAk', 'kkkVVVVVVkkk', '..kTTkkTTk..', '..kkkkkkkk..'] },
  { eyes: [-6, 3, 4, 3], t: 0, rows: ['....kkkk....', '...kTTTTk...', '..kTTTTTTk..', '.kTTTTTTTTk.', '.kVVVVVVVVk.', '.kVVVVVVVVk.', '.kTTTAATTTk.', '.kkkkkkkkkk.'] }];
const YOU = { body: ['...kkkkkk...', '..kTWAAWTk..', '..kTTAATTk..', '..kTTAATTk..', '..kkkkkkkk..'], head: ['............', '..kkkkkkkk..', '.kHHHHHHHHk.', '.kHHSSSSHHk.', '.kSSSSSSSSk.', '.kSSSSSSSSk.', '.kSSSkkSSSk.', '..kkkkkkkk..'] };
// Each project gets its own head and colour, by its place in the list.
const FACES = [[0, 1], [2, 2], [1, 0], [2, 1], [0, 2], [1, 1], [2, 0], [1, 2], [0, 0]];
export function robot(i, now, o) {
  const [head, tone] = FACES[i % FACES.length], v = HEADS[head], ph = i * 1.7, quiet = still();
  let up = quiet ? 0 : o.walk ? Math.sin(now / 70) * 1.6 : o.asleep ? Math.sin(now / 1100 + ph) * .5 : Math.sin(now / 600 + ph) * .7;
  if (o.hop && !quiet) up -= Math.abs(Math.sin(now / 280)) * 2.4;
  ctx.save(); ctx.translate(o.x || 0, up + (o.y || 0));
  const on = o.type && !quiet && Math.sin(now / 90 + ph) > 0 ? 1 : 0, s = o.walk && !quiet && Math.sin(now / 90) > 0 ? 2 : 0, side = o.left ? -1 : 1;
  ctx.fillStyle = C.k; ctx.fillRect(-5, 6, 4, 8 - s); ctx.fillRect(1, 6, 4, 6 + s);
  if (!(o.wave && side < 0)) ctx.fillRect(-11, -3, 3, o.type ? 5 + on : 8); if (!(o.wave && side > 0)) ctx.fillRect(8, -3, 3, o.type ? 6 - on : 8);
  const pal = { k: C.k, T: C['t' + tone], V: C.k, A: C.accent }; spr(BODY, pal, -4); spr(v.rows, pal, -20);
  const [l, r, row, sz] = v.eyes, ey = -20 + row * 2, shut = o.asleep || (!quiet && (now + ph * 900) % 4200 < 120); ctx.fillStyle = '#fff';
  const gx = o.type ? 1 : o.gx || 0, gy = o.gy || 0;
  for (const x of [l, r]) if (shut) ctx.fillRect(x - .5, ey + sz / 2 - .7, sz + 1, 1.4); else ctx.fillRect(x + gx, ey + gy, sz, sz);
  // The headset: only a coordinator wears one.
  ctx.strokeStyle = ctx.fillStyle = C.k; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  if (o.headset) { ctx.beginPath(); ctx.arc(0, -13, 12.5, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); rr(-14.5, -15, 4, 7, 1.5); ctx.fill(); ctx.beginPath(); ctx.moveTo(-12.5, -8); ctx.quadraticCurveTo(-11, -4, -6, -5); ctx.stroke(); }
  if (o.wave) { ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(side * 9, 0); ctx.lineTo(side * (16 + (quiet ? 0 : Math.sin(now / 130 + ph) * 2.2)), -9); ctx.stroke(); }
  if (o.asleep && !o.dark) { const z = quiet ? .3 : (now / 2200 + ph) % 1; ctx.globalAlpha = 1 - z; ctx.fillStyle = C.grey; ctx.font = '700 11px "Bricolage Grotesque", sans-serif'; ctx.fillText('z', 13.5, -23 - z * 7); ctx.globalAlpha = 1; }
  ctx.restore();
  return -22 + v.t * 2 + up;
}
export function pin(x, y, r = 9) { // the red mark: this one needs you
  ctx.fillStyle = C.alert; ctx.beginPath(); ctx.moveTo(x - r * .45, y + r * .75); ctx.lineTo(x, y + r * 1.45); ctx.lineTo(x + r * .45, y + r * .75); ctx.fill(); oval(x, y, r, r); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillRect(x - r * .14, y - r * .55, r * .28, r * .65); ctx.fillRect(x - r * .14, y + r * .28, r * .28, r * .28);
}
/** A mark over someone's head, with a tick or a question mark. */
export function badge(x, y, color, sign, r = 9) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x - r * .45, y + r * .75); ctx.lineTo(x, y + r * 1.45); ctx.lineTo(x + r * .45, y + r * .75); ctx.fill(); oval(x, y, r, r); ctx.fill();
  if (sign === '?') { ctx.fillStyle = '#fff'; ctx.font = `700 ${r * 1.5}px "Bricolage Grotesque", sans-serif`; ctx.textAlign = 'center'; ctx.fillText('?', x, y + r * .52); ctx.textAlign = 'left'; }
  else { ctx.strokeStyle = '#fff'; ctx.lineWidth = r * .26; ctx.lineCap = ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x - r * .42, y + r * .04); ctx.lineTo(x - r * .1, y + r * .36); ctx.lineTo(x + r * .45, y - r * .34); ctx.stroke(); }
}
function laptop(now, i) { // small, but it says "at work"
  ctx.globalAlpha = still() ? .2 : .19 + .05 * Math.sin(now / 500 + i); ctx.fillStyle = C.work; oval(0, 5, 20, 9); ctx.fill(); ctx.globalAlpha = 1;
  box(-10.5, -1.5, 21, 12.5, 2, C.desk); const n = still() ? 2 : Math.floor(now / 420 + i) % 3; ctx.fillStyle = C.work; for (let j = 0; j < 3; j++) { ctx.globalAlpha = still() || j <= n ? 1 : .25; ctx.fillRect(-5.6 + j * 4.2, 3.4, 2.8, 2.8); } ctx.globalAlpha = 1;
  box(-14, 10.4, 28, 2.6, 1.2, C.k, null);
}
export const chair = () => box(-13, -15, 26, 30, 6, C.chair);
export function desk(on, now, i = 0, bare = false) {
  if (on) { ctx.globalAlpha = still() ? .14 : .13 + .04 * Math.sin(now / 500 + i); ctx.fillStyle = C.work; oval(29, -9, 22, 20); ctx.fill(); ctx.globalAlpha = 1; }
  box(-42, 3, 90, 20, 4, C.desk); box(-38, 18.5, 82, 2.6, 1.3, on ? C.work : C.faint, null);
  ctx.fillStyle = C.k; ctx.fillRect(27, 0, 4, 6); ctx.fillRect(21, 5, 16, 2.5); box(14, -22, 30, 22, 3, C.k);
  if (on) {
    ctx.save(); ctx.beginPath(); ctx.rect(16, -20, 26, 18); ctx.clip(); const sc = still() ? 0 : now / 520 + i * 10, base = Math.floor(sc);
    for (let j = 0; j < 6; j++) { const n = base + j, ind = (n * 7) % 3 * 3; ctx.fillStyle = n % 3 ? '#fff' : C.work; ctx.fillRect(17.5 + ind, -19 + (j - sc + base) * 3.6, Math.min(7 + (n * 13 + i * 5) % 5 * 3.4, 23 - ind), 1.8); }
    ctx.restore();
  } else { ctx.fillStyle = C.grey; ctx.fillRect(28, -12, 2, 2); }
  box(-13, 7, 26, 9, 2, C.paper, C.k, 1); const tick = Math.floor(now / 160);
  for (let x = 0; x < 7; x++) for (let y = 0; y < 2; y++) { ctx.fillStyle = on && !still() && (tick * (y + 2) + x * 3 + i) % 7 === 0 ? C.work : C.faint; ctx.fillRect(-11.2 + x * 3.3, 8.8 + y * 3.2, 2.4, 2.2); }
  if (bare) return;
  box(-36, 9, 10, 7, 2, C.paper, C.k, 1.2); ctx.strokeStyle = C.work; ctx.lineWidth = 1.6; // the plant
  for (const n of [-.7, 0, .7]) { ctx.beginPath(); ctx.moveTo(-31, 9); ctx.quadraticCurveTo(-31 + n * 5, 2, -31 + n * 9, -1 + Math.abs(n) * 3); ctx.stroke(); }
}
function emptyDesk() { // a free desk, waiting for a new project
  ctx.setLineDash([4, 3.5]); ctx.lineCap = 'butt'; const c = C.grey;
  box(-13, -15, 26, 18, [6, 6, 0, 0], null, c); box(-42, 3, 90, 20, 4, null, c); box(14, -22, 30, 22, 3, null, c); ctx.setLineDash([]);
  ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(0, -2); ctx.moveTo(-4.5, -6.5); ctx.lineTo(4.5, -6.5); ctx.stroke();
}
function person(now) {
  const q = still(), sip = !q && (now / 1000) % 9 > 7.4, tb = !q && Math.sin(now / 160) > 0 ? 1 : 0;
  ctx.save(); ctx.translate(0, 7 + (q ? 0 : Math.sin(now / 700) * .6)); ctx.fillStyle = C.k; ctx.fillRect(-11, -3, 3, 6 + tb);
  if (sip) { ctx.fillRect(8, -9, 3, 8); box(4, -15, 7, 6, 1.5, C.paper); } else ctx.fillRect(8, -3, 3, 7 - tb);
  const p = { k: C.k, T: C.accent, S: '#f2c9a0', H: '#5a3a22', W: '#fff', A: C.k }; spr(YOU.body, p, -4); spr(YOU.head, p, -20);
  ctx.fillStyle = '#2a1a10'; const b = !q && now % 3700 < 110; for (const e of [-6, 3]) ctx.fillRect(e, b ? -10.7 : -12, 3, b ? 1.4 : 3); ctx.restore();
}
export function yourDesk(now) {
  box(-13, -22, 26, 30, 7, C.chair); person(now); box(-40, 14, 80, 22, 5, C.desk); box(-12, 9, 24, 12, 2.5, C.k, null);
  ctx.fillStyle = '#fff'; for (const l of [0, 1]) ctx.fillRect(-9, 12 + l * 4, still() ? 12 : 6 + (Math.sin(now / 420 + l * 2) + 1) * 6, 1.6);
  box(22, 19, 8, 9, 2, C.paper); if (!still()) { ctx.strokeStyle = C.grey; ctx.lineWidth = 1.1; ctx.beginPath(); for (let k = 0; k <= 9; k += 1.5) ctx.lineTo(26 + Math.sin(now / 260 + k / 2) * 1.6, 17 - k); ctx.stroke(); }
  box(-36, 20, 24, 11, 2, C.accent, null); ctx.fillStyle = '#fff'; ctx.font = '700 7.5px "Bricolage Grotesque", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('YOU', -24, 28.4); ctx.textAlign = 'left';
}

const WORDS = { needs: 'needs you', working: 'working', resting: 'resting', hello: 'ready', setup: 'arriving', met: 'goal met', stopped: 'stopped', paused: 'paused', unsure: 'not known' };
const ease = (t) => 1 - (1 - t) ** 2;
let mouse = null;
addEventListener('pointermove', e => { mouse = e.pointerType === 'mouse' ? e : null; });
const VIEWS = { worker: [-21, -31, 42, 45], list: [-21, -34, 42, 48], team: [-21, -34, 42, 48], deskonly: [-46, -50, 98, 76], desk: [-46, -50, 98, 76], empty: [-46, -50, 98, 76], wide: [-96, -50, 194, 76], you: [-44, -24, 88, 63], me: [-17, -23, 34, 37], solo: [-17, -31, 34, 46], group: [-75, -50, 150, 76] };

/** A canvas for one character: `you`, `me`, a `worker`, or a coordinator in the `list` or at its `desk`, which is `wide` on a phone. `team` is a coordinator with two of its agents behind it, `group` more of a team, `empty` a free desk, and `deskonly` one whose owner is with you. */
export const cast = (scene, seat, mood, step) => `<canvas class="cast ${scene}" data-scene="${scene}" role="img" ${mood ? `data-seat="${seat}" data-mood="${mood}"${step === undefined ? '' : ` data-step="${step}"`} aria-label="${scene === 'worker' ? 'Worker' : 'Coordinator'}, ${WORDS[mood]}"` : scene === 'empty' || scene === 'deskonly' || scene === 'group' ? `data-seat="${seat ?? 0}" aria-hidden="true"` : 'aria-label="You"'}></canvas>`;

/** One coordinator, or the first five in a row, standing next to a text that's for them. */
export const solo = (seat) => `<canvas class="cast solo" data-scene="solo" data-seat="${seat}" aria-hidden="true"></canvas>`;
/** An agent without a headset, small, next to its name. */
export const agent = (seat) => `<canvas class="cast worker" data-scene="worker" data-seat="${seat}" aria-hidden="true"></canvas>`;
export const crowd = (seats) => `<canvas class="cast crowd n${Math.min(seats.length, 5)}" data-scene="crowd" data-seats="${seats.slice(0, 5)}" aria-hidden="true"></canvas>`;

/** What else is drawn with each picture. */
export const also = [];

export function paint(now = performance.now()) {
  for (const c of document.querySelectorAll('canvas.cast')) {
    const w = c.clientWidth; if (!w) continue;
    const r = c.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
    const { scene, mood: m, seat, seats } = c.dataset, row = seats?.split(',').map(Number), [x, y, vw, vh] = row ? [-17, -31, 31 * row.length + 3, 46] : VIEWS[scene], W = Math.round(w * (devicePixelRatio || 1)), k = W / vw, i = Number(seat ?? 0);
    if (c.width !== W) { c.width = W; c.height = Math.round(vh * k); }
    ctx = c.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.setTransform(k, 0, 0, k, -x * k, -y * k);
    let gx = 0, gy = 0;
    if (mouse && !still()) { const dx = mouse.clientX - r.x - r.width / 2, dy = mouse.clientY - r.y - r.height / 2, n = Math.hypot(dx, dy) || 1; gx = Math.round(dx / n); gy = Math.round(dy / n * .8); }
    const needs = m === 'needs', works = m === 'working', met = m === 'met', off = m === 'stopped' || m === 'unsure', talks = needs || met || m === 'hello', o = { gx, gy, asleep: ['resting', 'stopped', 'paused'].includes(m), dark: off, type: works, wave: talks, left: true, headset: scene !== 'worker' };
    const dim = off ? .42 : 1, over = (y, x = 0, r) => { ctx.globalAlpha = 1; if (needs) pin(x, y, r); if (met) badge(x, y, C.work, '✓', r); if (m === 'unsure') badge(x, y, C.grey, '?', r); };
    ctx.globalAlpha = dim;
    if (scene === 'empty') emptyDesk();
    else if (scene === 'deskonly') { chair(); desk(false, now, i); }
    else if (scene === 'you') yourDesk(now);
    else if (scene === 'me') person(now);
    else if (row) row.forEach((seat, j) => robot(seat, now, { gx, gy, x: j * 31, headset: true }));
    else if (scene === 'group') { // a coordinator and some of its team, for whoever chooses what to make
      const at = (dx, dy, size, seat, how) => { ctx.save(); ctx.translate(dx, dy); ctx.scale(size, size); robot(seat, now, how); ctx.restore(); };
      at(-49, -12, .86, 1, { gx: 1 }); at(49, -12, .86, 6, { gx: -1 }); at(-25, 2, .62, 5, { gx: 1 }); at(26, 2, .62, 3, { gx: -1 });
      robot(2, now, { gx, gy, headset: true, y: 3 });
    }
    else if (scene === 'solo') robot(i, now, { gx, gy, headset: true });
    else if (scene === 'list' || scene === 'worker' || scene === 'team') {
      if (scene === 'team') for (const [n, other] of [[-14.5, i + 1], [14.5, i + 5]]) { ctx.save(); ctx.translate(n, 1.5); ctx.scale(.6, .6); robot(other, now + 400, { asleep: o.asleep, dark: true }); ctx.restore(); ctx.globalAlpha = dim; }
      if (o.asleep || m === 'setup') { ctx.globalAlpha = .5 * dim; ctx.fillStyle = C.desk; oval(0, 12.4, 14, 2); ctx.fill(); ctx.globalAlpha = dim; }
      robot(i, now, { ...o, y: o.asleep ? 1.5 : 0 }); if (works) laptop(now, i); over(-23, 12, 7.5);
    } else if (m === 'setup') { // the desk arrives, the screen comes on, then its coordinator walks in and sits down
      const step = Number(c.dataset.step);
      if (step === 0) emptyDesk();
      else {
        c.came ??= now;
        const t = still() ? 1 : Math.min(1, (now - c.came) / 1000);
        chair(); if (step === 2) robot(i, now, { x: (x - 16) * (1 - ease(t)), walk: t < 1, gx: t < 1 ? 1 : 0, headset: true }); desk(true, now, i);
      }
    } else {
      chair(); const top = robot(i, now, { ...o, hop: talks && !met }); ctx.globalAlpha = dim; desk(works || m === 'hello', now, i); over(top - 14);
    }
  }
  for (const more of also) more(now);
}
let last = 0;
const loop = now => { if (now - last > 45 && !still() && !document.hidden) { last = now; paint(now); } requestAnimationFrame(loop); };
document.fonts.ready.then(() => paint());
requestAnimationFrame(loop);
