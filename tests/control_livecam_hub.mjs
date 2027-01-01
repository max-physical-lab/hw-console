// The fake hub and page of the Camera panel's live picture tests (control_livecam*.test.mjs).
import { install } from '../hwc/web/test-dom.mjs';

install();
globalThis.MutationObserver ??= class { observe() {} }; // hwc's token() watches the theme
export const drawn = [];
export const proto = document.createElement('canvas').constructor.prototype;
proto.getContext = function getContext() { return new Proxy({}, { get: (_, k) => (k === 'drawImage' ? (...a) => drawn.push(a) : () => {}), set: () => true }); };
export const { liveCam } = await import('../hwc/web/control/panels/livecam.js');
export const { policy } = await import('../hwc/web/control/policy.js');

export const enc = new TextEncoder();
export const part = (payload) => { // one multipart part as camd writes it
  const head = enc.encode(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${payload.length}\r\n\r\n`);
  return Uint8Array.from([...head, ...payload, 13, 10]);
};
export const tick = () => new Promise((r) => setImmediate(r));
export const closed = []; // the decoded pictures that were closed (an ImageBitmap holds memory until it is)
export const decode = async (blob) => { const pic = { blob, close() { closed.push(pic); } }; return pic; };

// the hub: /api/camera/stream answers per `stream` (a status code, or 'live' for a body the test feeds), /api/camera/status says `camera`:
// ok is 200; camd down is the hub's 503 {"camera":"down"} and camd dead is camd's 503 {"camera":"dead"} passed through,
// so down/dead arrive as a non-2xx answer carrying the diagnosis.
// setTimeout is recorded, not run: the test fires the timers it means to.
export function hub({ stream = 'live', camera = 'ok' } = {}) {
  const h = { asked: [], timers: [], signal: null, push: null, end: null };
  globalThis.fetch = async (url, init) => {
    h.asked.push(url);
    if (url === '/api/camera/status') { if (camera === 'throw') throw new Error('offline'); if (camera === 'hang') return new Promise(() => {}); const ok = camera === 'ok'; return { ok, status: ok ? 200 : 503, json: async () => (camera === 'down' ? { camera, msg: 'camd is not answering' } : { camera }) }; }
    if (stream !== 'live') return { ok: false, status: stream, body: null };
    h.signal = init.signal;
    const body = new ReadableStream({ start(c) {
      h.push = (bytes) => c.enqueue(bytes); h.end = () => c.close();
      init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
    } });
    return { ok: true, status: 200, body };
  };
  globalThis.setTimeout = (fn, ms) => { h.timers.push({ fn, ms }); return h.timers.length; };
  globalThis.clearTimeout = (id) => { if (h.timers[id - 1]) h.timers[id - 1].fn = null; };
  h.fire = (ms) => { const t = [...h.timers].reverse().find((x) => x.ms === ms && x.fn); const f = t.fn; t.fn = null; f(); };
  return h;
}
export const note = (cam) => cam.node.querySelector('.livecam-note').textContent;
export const off = (cam) => cam.node.classList.contains('off');

const realTimers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, fetch: globalThis.fetch };
// the recorded timers and the fake hub do not outlive their test
export const restore = () => Object.assign(globalThis, realTimers);
