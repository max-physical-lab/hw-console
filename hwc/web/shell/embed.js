// A machine's page inside the app shell (web/shell/shell.js): `?embed=1` in a frame. The shell owns the bar (which machine, which hub,
// the view, the state, who drives, Stop), so the page hides its own switcher and title and tells the shell what the bar shows.
// hwc's console, lease and power card report by themselves; a page built otherwise calls embed({stop}) and report().
//   page -> shell  {hwc:'shell', type:'report', state?, tone?, driver?, both?}
//   shell -> page  {hwc:'shell', type:'stop' | 'show' | 'theme' | 'both', on?, theme?}
import { setTheme } from '../shared/theme.js';

export const embedded = !!globalThis.window && window.parent !== window && new URLSearchParams(location.search).has('embed');

let visible = true;
/** @type {Record<string, unknown>} */
let said = {};
/** @type {(() => void) | null} */
let stopper = null;
/** @type {((on: boolean) => void) | null} */
let boths = null;

const post = () => window.parent.postMessage({ hwc: 'shell', type: 'report', ...said }, '*'); // state words, nothing secret

/** Whether the shell shows this page now (true outside a shell): a page behind another holds no lease, moves nothing and draws nothing. */
export const shown = () => visible;

const showers = /** @type {(() => void)[]} */ ([]);
/** `fn` each time the page comes back on the stage. @param {() => void} fn */
export const onShow = (fn) => { showers.push(fn); };

/** What the bar shows of this machine: any of {state, tone: fine|cool|hot|alarm, driver}. @param {Record<string, unknown>} part */
export function report(part) {
  if (!embedded || Object.entries(part).every(([k, v]) => said[k] === v)) return;
  said = { ...said, ...part };
  post();
}

/** This page's Stop, for the bar's button. @param {() => void} stop */
export function offerStop(stop) {
  stopper = stop;
}

/** This page can show the other hub's machine beside its own (control/juxtapose/): the bar's BOTH. @param {(on: boolean) => void} set */
export function offerBoth(set) {
  boths = set;
  report({ both: false });
}

/** A page's whole contract in one call, for one not built on hwc's console. null outside a shell.
 * @param {{ stop?: () => void }} [o] */
export function embed({ stop } = {}) {
  if (!embedded) return null;
  if (stop) offerStop(stop);
  return { report };
}

/** A page behind another one draws next to nothing: its animation frames come once a second (not never: a model still loads and a page
 * started out of sight finishes starting). */
function throttleHidden() {
  const raf = window.requestAnimationFrame.bind(window);
  const waiting = /** @type {Map<number, FrameRequestCallback>} */ (new Map());
  let next = -1;
  window.requestAnimationFrame = (fn) => {
    if (visible) return raf(fn);
    const id = next--;
    waiting.set(id, fn);
    setTimeout(() => { const f = waiting.get(id); if (f && waiting.delete(id)) raf(f); }, 1000);
    return id;
  };
  const cancel = window.cancelAnimationFrame.bind(window);
  window.cancelAnimationFrame = (id) => { if (!waiting.delete(id)) cancel(id); };
}

/** What the pages of this address kept before the shell framed them by another one (frameUrl): handed in as the frame's name, written
 * once, never over what is here. Before any page code reads its store: this module's users evaluate after it. */
function takeOver() {
  if (!window.name.startsWith('hwc.carry:')) return;
  try {
    if (localStorage.getItem('hwc.carried') === null) {
      for (const [k, v] of Object.entries(JSON.parse(window.name.slice('hwc.carry:'.length)))) if (localStorage.getItem(k) === null) localStorage.setItem(k, String(v));
      localStorage.setItem('hwc.carried', '1');
    }
  } catch { /* a blocked or full store: the page starts fresh */ }
}

if (embedded) {
  takeOver();
  throttleHidden();
  document.documentElement.dataset.embed = '';
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.hwc !== 'shell') return;
    if (e.data.type === 'show') {
      // leaving the stage lets go of what a hand holds (keys, sticks: they end on blur), while the page may still say so
      if (visible && !e.data.on) window.dispatchEvent(new Event('blur'));
      visible = !!e.data.on;
      if (visible) for (const fn of showers) fn();
    }
    else if (e.data.type === 'theme') setTheme(e.data.theme);
    else if (e.data.type === 'stop') stopper?.();
    else if (e.data.type === 'both') boths?.(!!e.data.on);
    if (e.data.type === 'show' && e.data.on) post(); // a frame the shell just (re)made listens from its load
  });
}
