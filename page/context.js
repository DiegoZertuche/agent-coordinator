// How full the coordinator's session is: a small ring with the percentage in the message box, and a bubble with the numbers. The server says both, as T3 said it last.
import { $, fill } from './dom.js';

export function context({ here, writes }) {
  const button = $('#context'), says = $('#contextsays'), arc = button.querySelector('circle:last-child'), share = button.querySelector('span');
  /** The project whose numbers are open. */
  let open = null;
  function show(p) {
    open = p?.id ?? null;
    button.setAttribute('aria-expanded', String(open !== null));
    fill(says, p ? p.context.says : ''); // it's said when words come into it
  }
  const close = (focus = false) => {
    if (open === null) return;
    show(null);
    if (focus) button.focus({ preventScroll: true });
  };
  // By keyboard it closes behind whoever leaves it.
  button.addEventListener('focusout', ({ relatedTarget }) => { if (relatedTarget) close(); });

  return {
    /** With each change of the page. */
    draw() {
      const p = writes() ? here() : undefined, now = p?.context;
      const had = p && button.matches(':focus-visible');
      button.hidden = !now;
      if (had && !now) $('#text').focus({ preventScroll: true }); // whoever is there by keyboard doesn't start at the top again
      if (now) {
        button.setAttribute('aria-label', `Context: ${now.percent}% in use`);
        arc.setAttribute('stroke-dasharray', `${now.percent} 100`);
        fill(share, `${now.percent}%`);
      }
      if (open !== null) show(now && open === p.id ? p : null);
    },
    /** True if the tap was for it. */
    click(b) {
      if (b !== button) return false;
      show(open === null ? here() : null);
      return true;
    },
    beside: (target) => { if (!target.closest('#context, #contextsays')) close(); },
    /** True if it was open. */
    shut() { const was = open !== null; close(true); return was; },
  };
}
