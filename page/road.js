// The way out of a dead connection. A phone that slept can be left with one that doesn't say so. The browser sends everything over it, also each new
// try, until it finds out by itself, which takes up to half a minute. Only a WebSocket gets a connection of its own. So if the usual way has no answer after a
// moment, the page asks on that one too, and goes back to the usual way as soon as anything gets through there again.
/** How long the usual way may stay without an answer. */
const BESIDE = 600;
/** Why the app ends a road whose sign-in it doesn't know, or no longer. src/road.ts says it. */
const NO = 4401;
const UNPACKS = 'DecompressionStream' in window;

/** A WebSocket that carries requests: `ask` works like `fetch`. src/road.ts has the other end. */
function second(token, page, closed) {
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/road`), asked = new Map(), waiting = [];
  let last = 0, leaves = false;
  const send = (what) => { const text = JSON.stringify(what); if (socket.readyState === WebSocket.OPEN) socket.send(text); else waiting.push(text); };
  const end = () => { if (leaves && asked.size === 0) socket.close(); };
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => { for (const text of waiting.splice(0)) socket.send(text); };
  socket.onclose = ({ code }) => { closed(code === NO); for (const one of [...asked.values()]) one.fail(new TypeError('the road ended')); };
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return void asked.get(new DataView(data).getUint32(0))?.body.enqueue(new Uint8Array(data, 4));
    const said = JSON.parse(data), one = asked.get(said.n);
    if (!one) return;
    if (said.status) one.answer(said);
    if (said.broken) one.fail(new TypeError('it ended early'));
    if (said.end) { one.over(); one.body.close(); }
  };
  send({ token, page });
  return {
    token,
    /** Ends once nothing is under way on it any more. */
    leave() { leaves = true; end(); },
    ask: (path, { body, signal }) => new Promise((done, no) => {
      const n = ++last;
      let into;
      const bytes = new ReadableStream({ start(one) { into = one; }, cancel: () => { send({ n, stop: true }); over(); } });
      const over = () => { asked.delete(n); signal.removeEventListener('abort', stop); end(); };
      const fail = (error) => { over(); no(error); try { into.error(error); } catch {} };
      const stop = () => { send({ n, stop: true }); fail(signal.reason); };
      if (signal.aborted) return no(signal.reason);
      asked.set(n, {
        body: into, over, fail,
        answer: ({ status, type, packs }) => done(new Response([204, 304].includes(status) ? null : packs ? bytes.pipeThrough(new DecompressionStream('gzip')) : bytes, { status, headers: { 'content-type': type } })),
      });
      signal.addEventListener('abort', stop);
      send({ n, path, body, packs: UNPACKS });
    }),
  };
}

/**
 * `who` gives the page's sign-in and ID, `ping` asks something small on the usual way, `back` is told when that works again after it didn't, and `refused` which sign-in the app says no to. Only a phone needs
 * a second way, so without `has` there's none.
 */
export function roads({ has, who, ping, back, refused }) {
  let other = null, feels = false, know = null, known = Promise.resolve();
  /** For how long the page stays on the second road before it goes back once more, after the news had no answer in time on the usual way although `ping` had. */
  let calm = 0;
  function drop() { const one = other; other = null; one?.leave(); }
  /** Finds out when the usual way works. It asks once and waits, because Safari notices that a connection is dead only while a request stays open there. */
  async function feel() {
    if (feels || !has) return;
    feels = true;
    for (let works = false; !works; ) {
      works = await ping(AbortSignal.timeout(60_000)).then(() => true, () => false);
      if (works && calm) await new Promise((go) => setTimeout(go, calm));
      if (!other) break;
      if (works) { calm = Math.min(Math.max(calm * 2, 5000), 300_000); drop(); back(); } else await new Promise((go) => setTimeout(go, 1000));
    }
    feels = false;
  }
  return {
    /** Waits until it's known which way answers. */
    found: (signal) => Promise.race([known, new Promise((_, no) => { if (signal.aborted) no(signal.reason); signal.addEventListener('abort', () => no(signal.reason)); })]),
    /** Nobody looks for one any more, so nothing waits for it. */
    rest() { know?.(); know = null; },
    /** Whether it's the second one. */
    get second() { return other !== null; },
    /** Asks on the way that works. A second road belongs to the sign-in it was opened with, so with another one it isn't asked. */
    ask: (path, how) => (other && other.token === who()[0] ? other.ask(path, how) : fetch(path, how)),
    /**
     * Asks for the live data, on the usual way and after a moment also on the second one. The first answer counts, and the other request ends. `ask` gets what
     * to ask with, and throws an error with a `status` for an answer that says no, which is an answer too.
     */
    find(ask, signal) {
      drop();
      if (!has) return ask(fetch, signal);
      feel();
      if (!know) known = new Promise((go) => { know = go; });
      const usual = new AbortController(), extra = new AbortController(), stop = () => { usual.abort(); extra.abort(); };
      signal.addEventListener('abort', stop);
      if (signal.aborted) stop();
      let timer, one = null;
      const answer = (from, asked) => asked.then((response) => ({ from, response }), (error) => { if (error.status) return { from, error }; throw error; });
      const found = (async () => {
        const first = answer(usual, ask(fetch, usual.signal)), beside = new Promise((go) => { timer = setTimeout(go, BESIDE); first.catch(go); });
        const next = beside.then(() => {
          if (extra.signal.aborted) throw extra.signal.reason;
          const [token, page] = who();
          one = second(token, page, (no) => { if (other === one) other = null; if (no) refused(token); });
          return answer(extra, ask(one.ask, extra.signal));
        });
        const { from, response, error } = await Promise.any([first, next]).finally(() => clearTimeout(timer));
        if (from === usual) { extra.abort(); if (!error) calm = 0; }
        else { usual.abort(); if (!error) { other = one; feel(); } }
        know?.();
        know = null;
        if (error) throw error;
        return response;
      })();
      const over = () => { if (other !== one) one?.leave(); };
      found.then(over, over);
      return found;
    },
  };
}
