// The page's line to a host (hwc/1 /ws), shared by every page that draws a live session. It dials `url`, hands each hello on
// (a hello comes on every connect), and redials every RETRY_MS once a line is lost; commands sent while it is down are not queued
// (send returns false). Frames go to a pacer (`playout`, see blendedPacer): the pacer decides when each is drawn. The other messages
// go through the pacer's after(), so they run once the frames the host sent before them are drawn. A hidden tab has no animation
// frames: frames and messages are then handled as they come, and the pacer is flushed when the tab hides.
// The host's heartbeat finds a page that went away; this side finds a host that went silent (a laptop asleep, WiFi gone): SILENT_MS
// without a message drops the line. That counts only from the hello on (a host may take seconds to build its session before it),
// and only while frames are due (a paused host sends none: frame.paused). A hello may name a longer silence (`silentMs`: a
// simulated machine on a loaded computer, where nothing is at risk). retarget(url) moves the line to another host (a page that
// switches machines without loading again): the old line is dropped, its messages with it, and the next is dialled at once.
// A page the app shell has behind another one sends nothing that moves the machine (hello.verbs `drives`; a stop goes).
import { makePlayout } from './playout.js';
import { shown } from '../shell/embed.js';

const RETRY_MS = 1000;
const SILENT_MS = 4000;
const DELAY_MS = 40; // behind the host: two frames at 50 Hz; bursts and jitter make the playout keep further behind by itself (playout.js)

/** @typedef {{ push: (frame: any) => void, tick: () => boolean, after: (fn: () => void) => void, flush: () => void, reset: () => void }} Pacer */
// The operator's pacer: each frame blended at DELAY_MS behind, drawn once per animation frame; a message runs at once.
// Pacer contract: push(frame), tick() -> whether more is due (the link asks again at the next animation frame), after(fn), flush(), reset().
/** @param {(frame: any) => void} deliver @returns {Pacer} */
export function blendedPacer(deliver) {
  const play = makePlayout({ delay: DELAY_MS });
  return {
    push: (/** @type {any} */ f) => play.push(f, performance.now()),
    tick() { const now = performance.now(), f = play.at(now); if (f) deliver(f); return play.pending(now); },
    after: (/** @type {() => void} */ fn) => fn(),
    flush() {},
    reset: () => play.reset(),
  };
}

const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

/** @param {{ url?: string, playout?: (deliver: (frame: any) => void) => Pacer, onHello?: (m: any) => void, onFrame?: (m: any) => void, onMessage?: (m: any) => void,
 *   onState?: (state: 'up' | 'down' | 'moving', ever: boolean) => void, now?: () => number, open?: (url: string) => WebSocket, raf?: (fn: () => void) => unknown,
 *   retryMs?: number, silentMs?: number }} [o] */
export function makeLink({ url: first = wsUrl(), playout = blendedPacer, onHello = (..._a) => {}, onFrame = (..._a) => {}, onMessage = (..._a) => {},
  onState = (..._a) => {}, now = () => performance.now(), open = (u) => new WebSocket(u), raf = (fn) => requestAnimationFrame(fn),
  retryMs = RETRY_MS, silentMs = SILENT_MS } = {}) {
  // ws: the current line; up: it is open; ever: a line has been up (a failed redial is not "no host"); due: frames are expected
  let ws = /** @type {WebSocket | null} */ (null), up = false, ever = false, ticking = false, heard = 0, due = false, silent = silentMs, url = first, redial = /** @type {any} */ (null);
  let verbs = /** @type {any[]} */ ([]); // hello.verbs: which commands move the machine
  const moves = (/** @type {any} */ msg) => verbs.some((v) => v.drives && !v.stop && v.type === msg.type && (v.action ?? null) === (msg.action ?? null));
  const guard = (/** @type {(m: any) => void} */ fn) => (/** @type {any} */ m) => { try { fn(m); } catch (e) { console.error(e); } }; // a handler that throws costs its own message only
  const [hello, frame, other] = [onHello, onFrame, onMessage].map(guard);
  const pacer = playout(frame);
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const tick = () => {
    let more = false;
    try { more = pacer.tick(); } finally { ticking = more; if (more) raf(tick); } // a throw in a handler is guarded; this is the last resort
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) pacer.flush(); });
  const ordered = (/** @type {any} */ m) => { if (hidden()) other(m); else pacer.after(() => other(m)); };

  function connect() {
    const s = ws = open(url);
    s.onopen = () => { up = ever = true; due = false; heard = now(); onState('up', ever); }; // no watchdog until the hello
    s.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      heard = now();
      if (m.type === 'frame') {
        due = !m.paused;
        if (hidden()) { frame(m); return; }
        pacer.push(m);
        if (!ticking) { ticking = true; raf(tick); }
      } else if (m.type === 'hello') { due = true; verbs = m.verbs ?? []; silent = m.silentMs ?? silentMs; pacer.reset(); hello(m); }
      else ordered(m);
    };
    s.onclose = () => { if (s === ws) lost(); };
  }
  function lost() { // this line is over (closed, or silent): what it sent is shown before "down" is, then another is dialled
    const s = /** @type {WebSocket} */ (ws);
    ws = null;
    up = false;
    s.onclose = null;
    if (s.readyState < 2) s.close(); // a silent line's close may never complete: it is not waited for
    pacer.flush();
    onState('down', ever);
    redial = setTimeout(connect, retryMs);
  }
  setInterval(() => { if (ws && up && due && now() - heard > silent) lost(); }, 1000);
  connect();

  return {
    up: () => up,
    send(/** @type {unknown} */ msg) { if (!ws || !up || (!shown() && moves(msg))) return false; ws.send(JSON.stringify(msg)); return true; },
    url: () => url,
    /** @param {string} next */
    retarget(next) { // state 'moving' (not 'down': the page chose it); nothing of the old line is handed on after this
      const s = ws;
      url = next; ws = null; up = false; due = false;
      clearTimeout(redial);
      if (s) { s.onclose = s.onmessage = s.onopen = null; if (s.readyState < 2) s.close(); }
      pacer.reset();
      onState('moving', ever);
      connect();
    },
  };
}
