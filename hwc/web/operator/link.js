// The operator page's line to a host (hwc/1 /ws): hello on every connect, frames (played out by playout.js: drawn blended, 40 ms behind or more,
// once per animation frame), any other message to onMessage. A lost line is redialled every RETRY_MS;
// commands sent while it is down are dropped (send returns false). The host's heartbeat finds a page that went away; this side
// finds a host that went silent (a laptop asleep, WiFi gone): SILENT_MS without any message while frames are due drops the line.
import { makePlayout } from './playout.js';

const RETRY_MS = 1000;
const SILENT_MS = 4000;
const DELAY_MS = 40; // behind the host: two frames at 50 Hz; bursts and jitter make the playout keep further behind by itself (playout.js)

export function makeLink({ onHello = (..._a) => {}, onFrame = (..._a) => {}, onMessage = (..._a) => {}, onState = (..._a) => {},
  url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` } = {}) {
  let ws = null, up = false, ticking = false, heard = 0, due = true; // due: frames are expected (a paused host sends none)
  const play = makePlayout({ delay: DELAY_MS });
  const guard = (fn) => (m) => { try { fn(m); } catch (e) { console.error(e); } };
  const [hello, frame, other] = [onHello, onFrame, onMessage].map(guard);
  const tick = () => {
    const now = performance.now(), f = play.at(now);
    if (f) frame(f);
    if (play.pending(now)) requestAnimationFrame(tick); else ticking = false; // the last one drawn is the newest: nothing more to show until another comes
  };

  function connect() {
    const s = ws = new WebSocket(url);
    s.onopen = () => { up = true; heard = performance.now(); onState('up'); };
    s.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      heard = performance.now();
      if (m.type === 'frame') {
        due = !m.paused;
        if (document.hidden) { frame(m); return; } // no animation frames in a hidden tab: draw as they come
        play.push(m, performance.now());
        if (!ticking) { ticking = true; requestAnimationFrame(tick); }
      } else if (m.type === 'hello') { due = true; play.reset(); hello(m); } else other(m);
    };
    s.onclose = () => { if (s === ws) lost(); };
  }
  function lost() {
    const s = ws;
    ws = null;
    up = false;
    onState('down');
    s?.close();
    setTimeout(connect, RETRY_MS);
  }
  setInterval(() => { if (ws && up && due && performance.now() - heard > SILENT_MS) lost(); }, 1000);
  connect();

  return { up: () => up, send(msg) { if (!ws || !up) return false; ws.send(JSON.stringify(msg)); return true; } };
}
