// The order of the list on a computer. Whoever needs you comes first, but the list keeps still while the pointer or the keyboard is on it:
// the red mark shows at once, and the move waits until you've left. A phone's list always has them first.
import { still } from './robots.js';

const AFTER = 350, SLIDE = 320;

export function listOrder({ list, groups, draw, on }) {
  /** `order` has every row, `open` those that show what they need, and `tall` how high each has to stay. */
  let rows = null, hovering = false, sliding = 0, leaving;
  const busy = () => groups.offsetParent !== null && (hovering || groups.querySelector(':focus-visible') !== null);
  const left = () => {
    clearTimeout(leaving);
    leaving = setTimeout(() => { if (on() && rows?.held && !busy()) draw(); }, AFTER);
  };
  groups.addEventListener('pointerenter', () => { hovering = true; clearTimeout(leaving); });
  groups.addEventListener('pointerleave', () => { hovering = false; left(); });
  groups.addEventListener('focusout', left);
  const rowsNow = () => [...groups.querySelectorAll('.project')];

  return {
    /** Which rows there are now, in order. `asks` need you, and `keeps` stay with those for a moment. */
    arrange(all, asks, keeps = []) {
      const had = rows, first = all.filter((id) => asks.includes(id) || keeps.includes(id));
      if (had && busy()) {
        const tall = new Map(had.tall);
        for (const row of rowsNow()) if (!tall.has(row.dataset.project)) tall.set(row.dataset.project, row.getBoundingClientRect().height);
        rows = { order: [...had.order.filter((id) => all.includes(id)), ...all.filter((id) => !had.order.includes(id))], open: new Set([...had.open].filter((id) => asks.includes(id))), asks, calm: had.calm, tall, fresh: [], held: true };
      } else rows = { order: [...first, ...all.filter((id) => !first.includes(id))], open: new Set(asks), asks, calm: asks.length === 0, tall: new Map(), fresh: had ? asks.filter((id) => !had.open.has(id)) : [], held: false };
      return rows.order;
    },
    get open() { return rows?.open ?? new Set(); },
    /** Whether "Nothing needs you" has its place above the rows. */
    get calm() { return rows?.calm ?? false; },
    /** Whether more needs you than the rows show yet. */
    behind: () => rows !== null && rows.asks.some((id) => !rows.open.has(id)),
    /** Changes the list. If its order changed, every row slides from where it was. */
    put(change) {
      const parts = () => [...groups.children].filter((el) => el.offsetParent && el.dataset.k), top = (el) => el.getBoundingClientRect().top;
      const was = new Map(parts().map((el) => [el.dataset.k, top(el)])), then = rowsNow().map((row) => row.dataset.project);
      change();
      for (const row of rowsNow()) row.style.minHeight = rows.tall.has(row.dataset.project) ? `${rows.tall.get(row.dataset.project)}px` : '';
      const now = rowsNow().map((row) => row.dataset.project), common = now.filter((id) => then.includes(id));
      if (common.some((id, i) => then.filter((one) => now.includes(one))[i] !== id)) {
        sliding = performance.now() + SLIDE;
        if (now.some((id, i) => then.indexOf(id) > i && rows.fresh.includes(id))) list.scrollTop = 0;
      }
      const rest = sliding - performance.now();
      if (still() || rest <= 0) return;
      for (const el of parts()) {
        const from = was.get(el.dataset.k), by = from - top(el);
        if (from === undefined || Math.abs(by) <= 1) continue;
        for (const old of el.getAnimations()) if (old.id === 'slide') old.cancel();
        if (by > 60) el.classList.add('rising');
        const slide = el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { id: 'slide', duration: rest, easing: 'cubic-bezier(.3, .7, .3, 1)' });
        slide.finished.then(() => el.classList.remove('rising'), () => {});
      }
    },
    forget() { rows = null; sliding = 0; },
  };
}
