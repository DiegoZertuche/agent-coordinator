// The settings of a team as HTML, and what a tap there does. What is set is decided by the user alone, and only the server knows when it's done.
import { arrow, mark } from './board.js';
import { esc } from './dom.js';

const row = (to, title, now, told = '') => `<li data-k="go-${esc(to)}"><button class="row link" data-set="${esc(to)}"><span class="t">${esc(title)}<small${told && ` class="${told}"`}>${esc(now)}</small></span>${arrow()}</button></li>`;
const DAY = 86_400_000;
/** Access that ends in this many days is said to end soon. */
const SOON = 7;
const daysOf = ({ until }) => Math.max(0, Math.ceil((until - Date.now()) / DAY));
const inDays = (t3) => { const n = daysOf(t3); return n <= 1 ? 'in less than a day' : `in ${n} days`; };
/** Whether the user has to do something, or their teams lose T3 or have lost it. */
export const t3Tells = (t3) => Boolean(t3) && !t3.doing && (t3.is === 'ended' || (t3.is === 'on' && daysOf(t3) <= SOON));
export const t3Line = (t3) => (t3.is === 'ended' ? 'Your teams’ access to T3 has ended' : `Your teams’ access to T3 ends ${inDays(t3)}`);

// ---------- models ----------
const HARD = { minimal: 'Hardly', low: 'A little', medium: 'Normal', high: 'A lot', xhigh: 'Even more', max: 'As much as it can' };
const hard = (effort) => HARD[effort] ?? effort;
const labelOf = (set, name) => set.models.find((model) => model.name === name)?.label ?? name;
const said = (set, on, more = true) => `${labelOf(set, on.model)}${more && on.effort ? `, thinks ${hard(on.effort).toLowerCase()}` : ''}`;
const pickOf = (set, { role, by, on }) => (by === 'you' ? `Your pick: ${said(set, on)}` : by === 'coordinator' ? `Coordinator’s pick: ${said(set, on)}` : by === 'usual' ? `Your usual model: ${said(set, on)}` : role === 'coordinator' ? 'Your usual model in T3' : 'Not picked yet');
const mayOf = (set) => set.models.filter(({ old, name }) => !old || set.may?.includes(name));

// ---------- limits ----------
/** What a limit is called, what it does, how far one tap goes, and the least that makes sense on this page. */
const LIMITS = {
  max_working: ['At work at once', 'More work waits until someone is free', 5, 5], max_agents: ['Everyone together', 'With checkers and verifiers', 5, 5], hours_per_goal: ['Hours for one goal', 'Then the team pauses and asks you', 4, 4],
  review_attempts: ['Failed checks', 'Then whoever asked for the work decides', 1, 1], replies_without_you: ['Messages without you', 'Then a talk on the board rests, and you hear about it', 10, 10], steps_per_look: ['Steps between two looks', 'How often a checker looks along', 1, 1],
};
const step = (d) => `<svg class="mark" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;

const broken = '<p class="wrong" role="alert" data-k="broken">The team’s settings file, .team/config.json, has a mistake in it, so nothing can be changed here. The team goes on with what it had.</p>';
const head = (title, text = '') => `<header><h1 tabindex="-1">${title}</h1>${text ? `<p>${text}</p>` : ''}</header>`;

/** Whether one tap starts it: it's stopped, or its program is from an earlier version and has to be started again. */
export const canStart = ({ old, power: { is } }) => is === 'stopped' || (old && is === 'up');

/** `kept` are the changes on their way, and `hub` is what GitHub needs, once that's known. */
const SCREENS = {
  settings(t, { t3, kept }) {
    const { is, paused, problem } = t.power, up = is === 'up', deaf = up && t.old, set = t.set, waits = (what) => (kept.has(`${t.id} ${what}`) ? 'disabled' : ''), mine = set?.roles.filter(({ by }) => by === 'you').length;
    const now = { stopped: 'Stopped', starting: 'Starting', stopping: 'Stopping', unsure: t.state }[is] ?? (paused ? 'Paused' : 'Running');
    const hint = { stopped: 'Nothing is lost. The team goes on where it was.', starting: 'That can take a minute.', stopping: 'It writes down where everyone was.', unsure: t.line }[is] ?? (deaf ? t.line : paused ? 'Everyone rests until you let them go on.' : 'The team goes on when this app is closed. If you stop it, whoever is in the middle of something finishes that first.');
    return `<article class="set" data-k="settings">${head('Team settings')}<section data-k="power"><div role="status"><h2>${esc(now)}</h2></div><p class="hint">${esc(hint)}</p>${problem ? `<p class="wrong" role="alert">${esc(problem)}</p>` : ''}<div class="answers">${
      canStart(t) ? '<button class="btn" data-power="start" data-k="start">Start again</button>' : ''}${
      up ? `${deaf ? '' : paused ? `<button class="btn" data-power="resume" data-k="pause" ${waits('pause')}>Go on</button>` : `<button class="btn second" data-power="pause" data-k="pause" ${waits('pause')}>Pause</button>`}<button class="btn second" data-power="stop" data-k="stop">Stop the team</button>` : ''}</div></section>
      <ul class="links" data-k="links">${row('set-t3', 'T3', !t3 ? 'Looking…' : t3.doing ? 'One moment…' : t3.is === 'on' ? (t3Tells(t3) ? `Ends ${inDays(t3)}` : 'Connected') : t3.is === 'ended' ? 'The access has ended' : 'Not connected', t3Tells(t3) ? 'red' : '')}${
      set ? `${row('set-limits', 'Upper limits', `${set.limits.max_working} at work, ${set.limits.hours_per_goal} hours a goal`)}${row('set-models', 'Models', mine ? `${mine} picked by you` : 'Picked by the coordinator')}${row('set-prs', 'Pull requests', set.prs ? 'On' : 'Off')}` : ''}</ul></article>`;
  },

  'set-t3'(t, { t3 }) {
    if (!t3) return `<article class="set" data-k="t3">${head('T3', 'Looking…')}</article>`;
    const on = t3.is === 'on', button = (does, name, second) => `<button class="btn${second ? ' second' : ''}" data-t3="${does}" data-k="t3-${does}">${name}</button>`;
    const about = on ? 'Connected. T3 only lists the coordinators of your teams, and alerts you only when one needs or answers you.' : t3.is === 'ended' ? 'The access has ended. T3 lists every agent again, and alerts you each time one of them pauses.' : 'Your teams work without this. But T3 then lists every agent, and alerts you each time one of them pauses.';
    const wrong = `${t3.problem ? `<p class="wrong" role="alert" data-k="wrong">${esc(t3.problem)}</p>` : ''}${t3.half && !t3.doing ? '<p class="wrong" data-k="half">Something broke off here, so T3 may still have an access that nobody uses. Connect or disconnect once more, and that one ends too.</p>' : ''}`;
    const means = `<p class="hint">Your teams can then see, start, write in and archive threads in your T3. The agents they start work in its auto mode at most. T3 can’t limit this to your teams’ own projects. It lasts 30 days, and you can end it here at any time.</p>`;
    return `<article class="set" data-k="t3">${head('T3', about)}${
      t3.doing ? `<p class="linkup" role="status" data-k="doing">${mark('working')}<span>${t3.doing === 'connecting' ? 'Connecting…' : 'Asking T3 to end it…'}</span></p>`
      : t3.is === 'no-t3' ? `<section data-k="none"><h2>There’s no T3 here</h2><p class="hint">Nobody has said which T3 this app and its teams should use, or that one never ran. It’s named when the app is started: COORDINATOR_T3_HOME=&lt;its data folder&gt; npm start</p></section>`
      : on ? `${wrong}<section data-k="on"><h2>For all your teams</h2><p class="hint">It ends by itself ${inDays(t3)}. ${t3Tells(t3) ? 'Nothing renews it but you.' : 'This app reminds you before that.'}</p>${t3Tells(t3) ? means : ''}<div class="answers">${t3Tells(t3) ? button('connect', 'Connect again') : ''}${button('disconnect', 'Disconnect', true)}</div></section>`
      : `${wrong}<section data-k="off"><h2>Let your teams tidy up in T3</h2>${means}<p class="hint">You do this once, for all your teams.</p><div class="answers">${button('connect', t3.is === 'ended' ? 'Connect again' : 'Connect to T3')}${t3.half ? button('disconnect', 'Disconnect', true) : ''}</div></section>`}</article>`;
  },

  'set-limits'(t, { kept, unfold }) {
    const { set } = t, num = (name) => {
      const [title, what, by, least] = LIMITS[name], mine = kept.get(`${t.id} ${name}`), value = mine ?? set.limits[name], button = (sign, d, word) => `<button data-num="${name}" data-by="${sign * by}" data-least="${least}" data-k="${name}${sign}" aria-label="${title}: ${word}" ${(sign < 0 && value <= least) || set.broken ? 'disabled' : ''}>${step(d)}</button>`;
      return `<div class="num" data-k="${name}"><span>${title}<small>${what}</small></span><div class="stepper">${button(-1, 'M5 10h10', 'less')}<output aria-live="polite" ${mine === undefined ? '' : 'class="waits"'}>${value}</output>${button(1, 'M5 10h10M10 5v10', 'more')}</div></div>`;
    };
    return `<article class="set" data-k="limits">${head('Upper limits', 'The coordinator decides with you how many agents the work needs. It never goes above these.')}${set.broken ? broken : ''}<div data-k="all">${['max_working', 'max_agents', 'hours_per_goal'].map(num).join('')}
      <button class="fold" data-fold="limits" data-k="morelimits" aria-expanded="${unfold.has('limits')}">More limits</button>${unfold.has('limits') ? ['review_attempts', 'replies_without_you', 'steps_per_look'].map(num).join('') : ''}</div>${
      set.fits < set.limits.max_working ? `<p class="hint" data-k="fits">With ${set.limits.max_agents} together, only ${set.fits} can be at work at once.</p>` : ''}<p class="hint" data-k="hint">If you lower a limit, nobody at work is stopped.</p></article>`;
  },

  'set-models'(t, { kept }) {
    const { set } = t, waits = kept.has(`${t.id} may`);
    return `<article class="set" data-k="models">${head('Models', 'The coordinator picks a model for each kind of work. If you pick one yourself, yours wins.')}${set.broken ? broken : ''}<ul class="links" data-k="roles">${set.roles.map((one) => row(`set-model:${one.role}`, one.name, pickOf(set, one))).join('')}</ul>${
      set.models.length ? `<section data-k="may"><h2>What the coordinator may pick</h2><div role="group">${mayOf(set).map(({ name, label }) => `<button class="pickrow" role="switch" aria-checked="${!set.may || set.may.includes(name)}" data-may="${esc(name)}" data-k="may-${esc(name)}" ${waits || set.broken ? 'disabled' : ''}><span class="t">${esc(label)}</span><span class="switch"></span></button>`).join('')}</div></section>` : '<p class="hint" data-k="none">The team hasn’t run yet, so it’s not known which models there are.</p>'}</article>`;
  },
  'set-model'(t, { kept }, role) {
    const { set } = t, one = set.roles.find((entry) => entry.role === role);
    if (!one) return `<article class="set" data-k="gone">${head('Models', 'This kind of agent isn’t there any more.')}</article>`;
    const mine = one.by === 'you' ? one.on : null, waits = kept.has(`${t.id} model`) || set.broken ? 'disabled' : '', of = set.models.find((model) => model.name === mine?.model), hardNow = mine?.effort ?? of?.usual;
    const pick = (value, on, title, small) => `<button class="pickrow" role="radio" aria-checked="${on}" data-model="${esc(value)}" data-role="${esc(role)}" data-k="m-${esc(value)}" ${waits}><span class="radio"></span><span class="t">${esc(title)}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`;
    return `<article class="set" data-k="model">${head(esc(one.name))}${set.broken ? broken : ''}<div role="radiogroup" aria-label="Model" data-k="which">${pick('', !mine, role === 'coordinator' ? 'My usual model' : 'Let the coordinator pick', one.else ? `Now ${said(set, one.else)}` : '')}${
      set.models.filter(({ old, name }) => !old || name === mine?.model).map(({ name, label }) => pick(name, mine?.model === name, label)).join('')}</div>${
      mine && of?.efforts.length ? `<section data-k="hard"><h2>How much it thinks</h2><div class="chips" role="radiogroup" aria-label="How much it thinks">${of.efforts.map((effort) => `<button role="radio" aria-checked="${effort === hardNow}" data-hard="${esc(effort)}" data-role="${esc(role)}" data-of-model="${esc(mine.model)}" data-k="h-${esc(effort)}" ${waits}>${esc(hard(effort))}</button>`).join('')}</div></section>` : ''}<p class="hint" data-k="hint">Whoever is here now finishes on the model they started with.</p></article>`;
  },

  'set-prs'(t, { kept, hub }) {
    const { set } = t, then = 'Then open this page again.';
    const needs = !hub ? '' : hub.gh === 'missing' ? `GitHub’s own command isn’t installed on this Mac. In Terminal: brew install gh && gh auth login. ${then}` : hub.gh === 'signed-out' ? `GitHub’s own command isn’t signed in on this Mac. In Terminal: gh auth login. ${then}` : hub.key ? `This app was started with a GitHub key in ${hub.key.name}, and nothing says which address it’s for. ${hub.key.host ? `If it’s for ${hub.key.host}, start this app again with GH_HOST=${hub.key.host}. If not, start it again without the key.` : 'To go on, start this app again without it.'}` : !hub.account ? 'Your GitHub account couldn’t be looked up. Open this page again to try once more.'
      : set.prs && !hub.remote ? 'This folder has no address online yet, such as one at GitHub. Until it has one, there’s nowhere to open a pull request.' : '';
    // Whoever allows them has to know the account first. Taking it back always works.
    const as = !hub ? 'Looking up your GitHub account' : hub.account ? `Signed in to GitHub as ${hub.account}. They come from this account.` : '', off = kept.has(`${t.id} prs`) || set.broken || (!set.prs && !hub?.account);
    return `<article class="set" data-k="prs">${head('Pull requests', 'How you get the work is something you agree on with the coordinator. This only says whether pull requests are allowed.')}${set.broken ? broken : ''}<div data-k="allow"><button class="pickrow" role="switch" aria-checked="${set.prs}" data-prs="${!set.prs}" data-k="prs" ${off ? 'disabled' : ''}><span class="t">The team may open pull requests${as ? `<small>${esc(as)}</small>` : ''}</span><span class="switch"></span></button></div>${
      needs ? `<p class="wrong" data-k="needs">${esc(needs)}</p>` : ''}<p class="hint" data-k="hint">The team can put only its own branches online. It never merges. Only you do.</p></article>`;
  },
};
/** Where the button above one of these screens leads. */
export const aboveOf = (open) => (open.startsWith('set-model:') ? 'Models' : open.startsWith('set-') ? 'Team settings' : null);

export function teamSettings({ act, call, draw, note, offer, S }) {
  /** Changes on their way, by team and what is changed. A number is what the page shows until then. */
  const kept = new Map(), timers = new Map();
  /** What pull requests need, for the team whose page is open. */
  let hub = null, asked = null;
  /** The team that this page stopped, for Undo once it's done. */
  let stopping = null, offered = null;
  const says = (error) => note(error.status === 400 && error.says ? error.says : error.status === 404 || error.status === 410 ? 'This has changed. Look at it again.' : 'That didn’t work. Try again.', 6000);

  /** Who waits until the page has heard what a change did. The answer to a tap can be here before that, and nothing should jump back meanwhile. */
  const waiting = new Set();
  const heard = (id, isIt) => new Promise((done) => {
    const look = () => { if (!S.teams.has(id) || isIt(S.teams.get(id))) end(); }, end = () => { waiting.delete(look); clearTimeout(timer); done(); }, timer = setTimeout(end, 3000);
    waiting.add(look);
    look();
  });
  const stateOf = (t) => JSON.stringify([t.set, t.power.paused]);
  const changes = (t) => { const was = stateOf(t); return () => heard(t.id, (now) => stateOf(now) !== was); };

  async function set(t, what, body) {
    const key = `${t.id} ${what}`, shown = changes(t);
    if (kept.has(key)) return;
    kept.set(key, true);
    draw();
    try { await act(t.id, 'set', { ...body, of: t.self }); await shown(); } catch (error) { says(error); }
    kept.delete(key);
    draw();
  }
  /** Taps in a row are one change. The last number goes out, and the next one waits for it. */
  function count(t, name, by, least) {
    const key = `${t.id} ${name}`, now = kept.get(key) ?? t.set.limits[name];
    kept.set(key, Math.max(least, now + by));
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(async () => {
      const value = kept.get(key);
      try { await act(t.id, 'set', { limit: name, value, of: t.self }); await heard(t.id, (now) => now.set?.limits[name] === value); } catch (error) { says(error); if (kept.get(key) !== value) return; }
      if (kept.get(key) !== value) return; // more taps came meanwhile
      kept.delete(key);
      draw();
    }, 500));
    draw();
  }
  async function power(t, does) {
    if (does === 'stop') stopping = t.id;
    const key = `${t.id} pause`, pauses = does === 'pause' || does === 'resume', shown = changes(t);
    if (pauses) { if (kept.has(key)) return; kept.set(key, true); draw(); }
    try { await act(t.id, does, { of: t.self }); if (pauses) await shown(); } catch (error) { if (does === 'stop') stopping = null; says(error); }
    if (pauses) { kept.delete(key); draw(); }
  }
  return {
    html(t, open, unfold) {
      const [which, role] = open.split(/:(.*)/s);
      if (!t.set && which !== 'settings' && which !== 'set-t3') return `<article class="set" data-k="away">${head('Team settings', 'The team’s settings can’t be read right now.')}</article>`;
      if (which === 'set-prs' && asked?.id !== t.id) {
        const one = asked = { id: t.id }, has = (found) => { if (asked === one) { hub = found; draw(); } }; // the account can be another one by now, so each visit looks again
        hub = null;
        call(`/api/teams/${encodeURIComponent(t.id)}/github`, {}).then((response) => response.json()).then(has, () => has({}));
      } else if (which !== 'set-prs') asked = null;
      return (SCREENS[which] ?? SCREENS.settings)(t, { t3: S.live?.t3 ?? null, kept, unfold, hub }, role);
    },
    /** With each news. What this page stopped can be taken back as soon as it's stopped. */
    news() {
      for (const look of [...waiting]) look();
      if (offered && S.teams.get(offered.id)?.power.is !== 'stopped') { offered.end(); offered = null; }
      const t = stopping && S.teams.get(stopping);
      if (!t || t.power.is === 'stopping' || t.power.is === 'up' && !t.power.problem) return;
      stopping = null;
      if (t.power.is === 'stopped') offered = { id: t.id, end: offer(`${t.name} is stopped.`, () => act(t.id, 'start', { of: t.self })) };
      else if (t.power.problem) note(t.power.problem, 8000);
    },
    power,
    /** True if the tap was for one of these screens. */
    click(b, t) {
      const d = b.dataset;
      if (d.power) power(t, d.power);
      else if (d.num) count(t, d.num, Number(d.by), Number(d.least));
      else if (d.t3) call(`/api/t3/${d.t3}`, {}).catch(says);
      else if (d.prs) set(t, 'prs', { prs: d.prs === 'true' });
      else if (d.hard) set(t, 'model', { role: d.role, model: d.ofModel, effort: d.hard });
      else if (d.model !== undefined) set(t, 'model', { role: d.role, model: d.model || null });
      else if (d.may) {
        const all = mayOf(t.set).map(({ name }) => name), now = t.set.may ?? all, next = now.includes(d.may) ? now.filter((name) => name !== d.may) : [...now, d.may];
        if (next.length === 0) note('The coordinator needs at least one.');
        else set(t, 'may', { models: all.every((name) => next.includes(name)) ? null : next });
      }
      else return false;
      return true;
    },
  };
}
