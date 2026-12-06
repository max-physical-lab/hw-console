// The page's line to a host (hwc/1 /ws), shared by every page that draws a live session. It dials `url`, hands each hello on
// (a hello comes on every connect), and redials every RETRY_MS once a line is lost; commands sent while it is down are not queued
// (send returns false). Frames go to a pacer (`playout`, see blendedPacer): the pacer decides when each is drawn. The other messages
// go through the pacer's after(), so they run once the frames the host sent before them are drawn. A hidden tab has no animation
// frames: frames and messages are then handled as they come, and the pacer is flushed when the tab hides.
// The host's heartbeat finds a page that went away; this side finds a host that went silent (a laptop asleep, WiFi gone): SILENT_MS
// without a message drops the line. That counts only from the hello on (a host may take seconds to build its session before it),
// and only while frames are due (a paused host sends none: frame.paused). retarget(url) moves the line to another host (a page that
// switches machines without loading again): the old line is dropped, its messages with it, and the next is dialled at once.
import { makePlayout } from './playout.js';

const RETRY_MS = 1000;
const SILENT_MS = 4000;
const DELAY_MS = 40; // behind the host: two frames at 50 Hz; bursts and jitter make the playout keep further behind by itself (playout.js)

// The operator's pacer: each frame blended at DELAY_MS behind, drawn once per animation frame; a message runs at once.
// Pacer contract: push(frame), tick() -> whether more is due (the link asks again at the next animation frame), after(fn), flush(), reset().
export function blendedPacer(deliver) {
  const play = makePlayout({ delay: DELAY_MS });
  return {
    push: (f) => play.push(f, performance.now()),
    tick() { const now = performance.now(), f = play.at(now); if (f) deliver(f); return play.pending(now); },
    after: (fn) => fn(),
    flush() {},
    reset: () => play.reset(),
  };
}

const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export function makeLink({ url: first = wsUrl(), playout = blendedPacer, onHello = (..._a) => {}, onFrame = (..._a) => {}, onMessage = (..._a) => {},
  onState = (..._a) => {}, now = () => performance.now(), open = (u) => new WebSocket(u), raf = (fn) => requestAnimationFrame(fn),
  retryMs = RETRY_MS, silentMs = SILENT_MS } = {}) {
  // ws: the current line; up: it is open; ever: a line has been up (a failed redial is not "no host"); due: frames are expected
  let ws = null, up = false, ever = false, ticking = false, heard = 0, due = false, url = first, redial = null;
  const guard = (fn) => (m) => { try { fn(m); } catch (e) { console.error(e); } }; // a handler that throws costs its own message only
  const [hello, frame, other] = [onHello, onFrame, onMessage].map(guard);
  const pacer = playout(frame);
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const tick = () => {
    let more = false;
    try { more = pacer.tick(); } finally { ticking = more; if (more) raf(tick); } // a throw in a handler is guarded; this is the last resort
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) pacer.flush(); });
  const ordered = (m) => { if (hidden()) other(m); else pacer.after(() => other(m)); };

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
      } else if (m.type === 'hello') { due = true; pacer.reset(); hello(m); }
      else ordered(m);
    };
    s.onclose = () => { if (s === ws) lost(); };
  }
  function lost() { // this line is over (closed, or silent): what it sent is shown before "down" is, then another is dialled
    const s = ws;
    ws = null;
    up = false;
    s.onclose = null;
    if (s.readyState < 2) s.close(); // a silent line's close may never complete: it is not waited for
    pacer.flush();
    onState('down', ever);
    redial = setTimeout(connect, retryMs);
  }
  setInterval(() => { if (ws && up && due && now() - heard > silentMs) lost(); }, 1000);
  connect();

  return {
    up: () => up,
    send(msg) { if (!ws || !up) return false; ws.send(JSON.stringify(msg)); return true; },
    url: () => url,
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
