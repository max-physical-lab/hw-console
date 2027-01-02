// A machine's page inside the app shell (web/shell/shell.js): `?embed=1` in a frame. The shell owns the bar (which machine, which hub,
// the view, the state, who drives, Stop), so the page hides its own switcher and title and tells the shell what the bar shows.
// hwc's console, lease and power card report by themselves; a page built otherwise calls embed({stop}) and report().
//   page -> shell  {hwc:'shell', type:'report', state?, tone?, driver?, stop?}
//   shell -> page  {hwc:'shell', type:'stop' | 'show' | 'theme', on?, theme?}
import { setTheme } from '../shared/theme.js';

export const embedded = !!globalThis.window && window.parent !== window && new URLSearchParams(location.search).has('embed');

let visible = true;
/** @type {Record<string, unknown>} */
let said = {};
/** @type {(() => void) | null} */
let stopper = null;

const post = () => window.parent.postMessage({ hwc: 'shell', type: 'report', ...said }, '*'); // state words, nothing secret

/** Whether the shell shows this page now (true outside a shell): a page behind another holds no lease. */
export const shown = () => visible;

/** What the bar shows of this machine: any of {state, tone: fine|cool|hot|alarm, driver}. @param {Record<string, unknown>} part */
export function report(part) {
  if (!embedded || Object.entries(part).every(([k, v]) => said[k] === v)) return;
  said = { ...said, ...part };
  post();
}

/** This page's Stop, for the bar's button. @param {() => void} stop */
export function offerStop(stop) {
  stopper = stop;
  report({ stop: true });
}

/** A page's whole contract in one call, for one not built on hwc's console. null outside a shell.
 * @param {{ stop?: () => void }} [o] */
export function embed({ stop } = {}) {
  if (!embedded) return null;
  if (stop) offerStop(stop);
  return { report };
}

if (embedded) {
  document.documentElement.dataset.embed = '';
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.hwc !== 'shell') return;
    if (e.data.type === 'show') visible = !!e.data.on;
    else if (e.data.type === 'theme') setTheme(e.data.theme);
    else if (e.data.type === 'stop') stopper?.();
    if (e.data.type === 'show' && e.data.on) post(); // a frame the shell just (re)made listens from its load
  });
}
