// The operator page's line to a host (hwc/1 /ws): hello on every connect, frames (the newest one is drawn, once per animation
// frame: a page behind in time skips, it does not queue), any other message to onMessage. A lost line is redialled every RETRY_MS;
// commands sent while it is down are dropped (send returns false). The host's heartbeat finds a page that went away; this side
// finds a host that went silent (a laptop asleep, WiFi gone): SILENT_MS without any message while frames are due drops the line.
const RETRY_MS = 1000;
const SILENT_MS = 4000;

export function makeLink({ onHello = (..._a) => {}, onFrame = (..._a) => {}, onMessage = (..._a) => {}, onState = (..._a) => {},
  url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` } = {}) {
  let ws = null, up = false, newest = null, heard = 0, due = true; // due: frames are expected (a paused host sends none)
  const guard = (fn) => (m) => { try { fn(m); } catch (e) { console.error(e); } };
  const [hello, frame, other] = [onHello, onFrame, onMessage].map(guard);
  const draw = () => { const m = newest; newest = null; if (m) frame(m); };

  function connect() {
    const s = ws = new WebSocket(url);
    s.onopen = () => { up = true; heard = performance.now(); onState('up'); };
    s.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      heard = performance.now();
      if (m.type === 'frame') {
        due = !m.paused;
        if (document.hidden) { frame(m); return; }
        if (!newest) requestAnimationFrame(draw);
        newest = m;
      } else if (m.type === 'hello') { due = true; newest = null; hello(m); } else other(m);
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
