// Alerts for this browser: turning them on and off, telling the server what's being looked at, and taking away the ones that are dealt with.
/** Which page this is. It says so with what it has open too. */
export const ID = crypto.randomUUID();
/** On the Mac someone is here only with the window in front and a key or the mouse in this time. A phone in someone's hand is enough. */
const IDLE = 60_000;
/** How often the server hears that someone is still here, and how often old alerts are looked for. */
const EVERY = 30_000;

/** `at` gives what the page shows, or null while it isn't connected. */
export function alerts({ FAR, call, draw, note, at }) {
  const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const visible = () => document.visibilityState === 'visible', worker = async () => (can ? navigator.serviceWorker.getRegistration() : undefined);
  /** The address this browser gave the server last. Null while alerts are off here. */
  const told = { get: () => localStorage.getItem('alerts'), set: (sub) => (sub ? localStorage.setItem('alerts', sub.endpoint) : localStorage.removeItem('alerts')) };

  // ---------- who is looking ----------
  let touched = Date.now(), last = null, active = false, saidAt = 0;
  function report() {
    const now = Date.now(), what = at();
    // The app may have been started again since, and knows nothing of this page then.
    if (!what) return void (last = null);
    const is = visible() && (FAR || (document.hasFocus() && now - touched < IDLE)), said = JSON.stringify(what);
    if (is ? active && said === last && now - saidAt < EVERY : !active) return;
    [last, active, saidAt] = [said, is, now];
    call('/api/here', { page: ID, ...what, active: is }).catch(() => { last = null; });
  }
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(type, () => {
    touched = Date.now();
    if (!active) report();
  }, { passive: true, capture: true });
  addEventListener('blur', report);
  addEventListener('focus', () => { report(); draw(); }); // alerts may have been allowed in the browser's settings

  // ---------- what this browser has ----------
  /** The browser can change its address, and the user can take the permission away, without a word to this page. */
  async function check() {
    if (told.get() === null) return;
    const sub = can && Notification.permission === 'granted' ? await (await worker())?.pushManager.getSubscription() : null;
    if (sub && sub.endpoint === told.get()) return;
    try {
      await call(`/api/alerts/${sub ? 'on' : 'off'}`, sub ? { subscription: sub, again: true } : {});
    } catch (error) {
      if (error.status !== 409) throw error; // turned off meanwhile
    }
    told.set(sub);
  }
  let clearedAt = 0;
  /** Takes away what has been answered or read, here or elsewhere. */
  async function clear() {
    clearedAt = Date.now();
    // Asked for first, so one that arrives in between isn't taken for an old one.
    const shown = await (await worker())?.getNotifications() ?? [];
    if (shown.length === 0) return;
    const { open } = await (await call('/api/alerts')).json();
    for (const one of shown) if (!open.includes(one.tag)) one.close();
  }
  let fresh = true;
  setInterval(() => {
    report();
    if (at() && Date.now() - clearedAt >= EVERY) clear().catch(() => {});
  }, 5000);

  // ---------- on and off ----------
  let busy = false;
  async function turnOn(key) {
    // First of all, because a browser asks only right after a tap.
    if (await Notification.requestPermission() !== 'granted') return;
    await navigator.serviceWorker.register('/sw.js');
    const { pushManager } = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(no, 10_000))]);
    // A new one each time. The old one may be why they didn't get through.
    await (await pushManager.getSubscription())?.unsubscribe();
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const { sent } = await (await call('/api/alerts/on', { subscription: sub })).json();
    told.set(sent === 'gone' ? null : sub);
    if (sent === 'gone') throw new Error('gone');
  }
  async function turnOff() {
    await call('/api/alerts/off', {});
    told.set(null);
    await (await (await worker())?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
  }

  return {
    report,
    /** The page is connected, for the first time or again after it was away. */
    arrived() {
      if (!fresh) return;
      fresh = false;
      check().then(draw, () => { fresh = true; });
      clear().catch(() => {});
    },
    /** It was hidden, or is about to be. */
    turned() { fresh = true; report(); },
    /** `name` is what this device is called there, `state` what the server says about it. */
    html(name, state) {
      const text = (says, button = '') => `<div class="on"><div><h2>Alerts</h2><p class="hint" role="status">${says}</p></div>${button}</div>`;
      const press = (does, says, how = '') => `<button class="btn${how}" data-alerts="${does}" data-k="alerts" ${busy ? 'disabled' : ''}>${says}</button>`;
      if (!can) return text(`${name[0].toUpperCase()}${name.slice(1)} can’t show alerts.`);
      if (Notification.permission === 'denied') {
        return text(!FAR ? 'This browser is blocking them. To allow them, click the icon next to the address and allow notifications.'
          : /^this iP/.test(name) ? `iOS is blocking them on ${name}. To allow them, open Settings › Notifications › ${document.title}.`
            : `The browser is blocking them on ${name}. To allow them, open this page’s settings in the browser.`);
      }
      if (state === 'off' || Notification.permission !== 'granted') return text(`Off for ${name}`, press('on', 'Turn on'));
      return state === 'trouble' ? text(`Alerts can’t be sent to ${name}.`, press('on', 'Try again')) : text(`On for ${name}`, press('off', 'Turn off', ' second'));
    },
    async press(does, key) {
      if (busy) return;
      busy = true;
      draw();
      try {
        await (does === 'on' ? turnOn(key) : turnOff());
      } catch (error) {
        if (error?.status !== 401) note('That didn’t work. Try again.');
      }
      busy = false;
    },
  };
}
