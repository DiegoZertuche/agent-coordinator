// How a phone gets in, and which devices are in.
import { esc, make, morph } from './dom.js';
import { whenOf } from './rules.js';

const SHARE = '<svg class="glyph" viewBox="0 0 20 20" role="img" aria-label="(a square with an arrow up)"><path d="M10 12V2.5M6.8 5.4L10 2.2l3.2 3.2M7 8.5H4.5v9h11v-9H13"/></svg>';
/** Why phones can't get here, and what to do about it. */
const WHY = {
  missing: () => 'Your phone reaches this Mac through Tailscale. Install it on both and sign in, then try again.',
  stopped: () => 'Tailscale is off on this Mac. Turn it on, then try again.',
  'no-https': () => 'Tailscale needs HTTPS Certificates for this. Turn them on in Tailscale’s admin console, under DNS, then try again.',
  gone: () => 'The app’s entry in Tailscale is gone. “Add a phone” brings it back.',
  taken: () => 'Something else has taken the app’s address in Tailscale. “Add a phone” gets a new one.',
  public: () => 'The app’s address in Tailscale is open to the whole internet, so nobody gets in there. Turn Funnel off for it, then try again.',
  'others-changed': () => 'Another entry in Tailscale changed at the same moment. Check your entries with tailscale serve status, then try again.',
  port: (port) => `Another program on this Mac uses port ${port}, which the app needs for phones. Quit it, then try again.`,
};
const whyOf = (why, port) => (WHY[why] ?? (() => 'Tailscale didn’t answer as expected. Try again in a moment.'))(port);
const pairs = (digits) => `${digits.slice(0, 4)} ${digits.slice(4)}`;

/** An iPhone's Safari can't have alerts, only the app on the home screen can. So the code isn't used there: it's left where that app finds it. */
export function showSteps(middle) {
  if (middle.querySelector('.steps4')) return;
  middle.replaceChildren(make(`<div class="page steps4 enter"><h1>Put it on your home screen</h1><ol>${[
    `Tap <b>⋯</b> next to the address, then <b class="whole">Share ${SHARE}</b>`, 'Tap <b>Add to Home Screen</b>', 'Leave <b>Open as Web App</b> on, and tap <b>Add</b>', 'Open <b>Coordinators</b> from your home screen',
  ].map((step, i) => `<li><span class="n" aria-hidden="true">${i + 1}</span><span>${step}</span></li>`).join('')}</ol></div>`));
}

/** For a phone that came without a code that works. `enter` takes the digits and gives back what went wrong, or nothing. */
export function showDigits(middle, enter) {
  if (middle.querySelector('#digits')) return;
  const form = make(`<form class="page enter" id="digits" novalidate><h1 id="d-title">Type the code from your Mac</h1><p class="hint" id="d-hint">It’s under the QR code. For a new one, choose “Add a phone” there.</p>
    <input class="code" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="1234 5678" enterkeyhint="go" aria-labelledby="d-title" aria-describedby="d-hint"><button class="btn">Continue</button></form>`);
  const input = form.querySelector('input'), go = form.querySelector('.btn');
  const typed = () => input.value.replace(/\D/g, ''), ready = () => { go.disabled = typed().length !== 8; };
  const unsay = () => { form.querySelector('.wrong')?.remove(); input.removeAttribute('aria-invalid'); };
  input.addEventListener('input', () => { unsay(); ready(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    const problem = await enter(typed());
    if (!form.isConnected || !problem) return;
    unsay();
    input.after(make(`<p class="wrong" role="alert">${esc(problem)}</p>`));
    input.setAttribute('aria-invalid', 'true');
    ready();
  });
  ready();
  middle.replaceChildren(form);
}

/** The Mac's "Add a phone", and the list of devices on both. */
export function devices({ S, FAR, middle, call, draw, note, added, left, bell }) {
  let code = null, asking = false, list = null, seen = null, timer = null;
  const post = async (path) => call(path, {});

  async function begin() {
    if (asking) return;
    asking = true;
    try {
      code = await (await post('/api/phone')).json();
    } catch {
      code = { why: 'failed' };
    }
    asking = false;
    if (S.view !== 'add') code = null;
    draw();
  }
  async function load() {
    seen = S.live?.devices;
    clearTimeout(timer);
    try {
      const next = await (await call('/api/devices')).json();
      list = next;
      // The code was used, or it ran out. Only if one more phone came in with a code, it's on the list now.
      if (S.view === 'add' && code?.squares && !next.adding) {
        if (next.came > code.came) return added();
        code = { ended: true };
      }
    } catch {
      seen = null;
    }
    if (S.view !== 'add' && S.view !== 'devices') return;
    // Who is in use right now changes without a word.
    timer = setTimeout(load, 15_000);
    draw();
  }

  const nameHere = (device) => (FAR ? `This ${/^iP/.test(device?.name) ? device.name : 'phone'}` : 'This browser');
  const deviceHTML = (device) => {
    const name = device.here ? nameHere(device) : device.name, when = device.live || device.here ? 'In use now' : whenOf(device.usedAt);
    return `<div class="device" data-k="d-${esc(device.id)}"><span>${esc(name)}<small>${device.here && !FAR ? `${esc(device.name)}. ` : ''}${esc(when)}</small></span>${!FAR || device.here ? `<button data-out="${esc(device.id)}" data-k="out-${esc(device.id)}" aria-label="Sign out ${esc(device.here ? name.toLowerCase().replace('ip', 'iP') : name)}">Sign out</button>` : ''}</div>`;
  };
  const trouble = () => (list && !FAR && !['on', 'off', undefined].includes(list.reach) ? `<div><h2>Phones can’t reach this Mac</h2><p class="hint">${esc(whyOf(list.reach, list.port))}</p></div>` : '');
  const alertsHTML = () => bell.html(nameHere(list.devices.find((device) => device.here)).replace('This', 'this'), list.alerts);
  const listHTML = () => (list ? `${trouble()}${alertsHTML()}<div><h2>Devices</h2><div class="links">${list.devices.map(deviceHTML).join('')}</div></div>${FAR ? '' : '<button class="all" data-out="" data-k="all">Sign out all</button>'}` : '');
  const addHTML = () => {
    if (!code) return '<p class="hint" role="status">Getting a code…</p>';
    if (code.ended) return '<p role="status">This code has ended.</p><button class="btn" data-code data-k="code">New code</button>';
    if (code.why) return `<p role="alert">${esc(whyOf(code.why, code.port))}</p><button class="btn" data-code data-k="code">Try again</button>`;
    const n = code.squares.length, dark = code.squares.map((row, y) => [...row].map((square, x) => (square === '1' ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
    return `<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="QR code" shape-rendering="crispEdges"><path d="${dark}"/></svg><p>Scan this with the phone’s camera.</p><p class="hint">If the phone asks for a code:</p><p class="digits">${pairs(code.digits)}</p>${code.moved ? '<p class="hint">This Mac has a new address. Add your other phones again too.</p>' : ''}`;
  };

  async function out(button) {
    const id = button.dataset.out, here = !id || list.devices.some((device) => device.id === id && device.here);
    button.disabled = true;
    try {
      await post(id ? `/api/devices/${id}/out` : '/api/devices/out');
      if (here) return left();
      await load();
    } catch (error) {
      if (error.status !== 401) note('That didn’t work. Try again.');
    }
    button.disabled = false;
  }

  async function alert(does) {
    await bell.press(does, list.pushKey);
    if (S.view === 'devices') await load();
  }

  return {
    show(view) {
      let el = middle.firstElementChild;
      if (el?.dataset.screen !== view) {
        el = make(`<div class="${view === 'add' ? 'adding' : 'devices'} enter" data-screen="${view}"></div>`);
        middle.replaceChildren(el);
        if (view === 'add' && !code) begin();
        seen = null;
      }
      if (S.live && seen !== S.live.devices) load();
      morph(el, view === 'add' ? addHTML() : listHTML());
    },
    /** Another screen is open. A code that was shown stays good until it's used or ends. */
    leave() {
      if (S.view === 'add') return;
      code = null;
      if (S.view !== 'devices') { clearTimeout(timer); list = null; }
    },
    click(button) {
      if ('out' in button.dataset) out(button);
      else if ('alerts' in button.dataset) alert(button.dataset.alerts);
      else if ('code' in button.dataset) { code = null; draw(); begin(); }
      else return false;
      return true;
    },
  };
}
