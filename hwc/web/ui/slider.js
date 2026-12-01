// The range and its readout, kept in sync (hwc/web/ui/slider.js). A value takes the one path (value.js): quantized to the
// step grid anchored at min, clamped to the grid's end under max. Every value that enters goes through it: the constructor's
// value, set(x), a drag, a typed box value, span(), relimit(). A user's value (a drag, a typed box value) then goes through
// limit(x) first: limit's result is clamped into [min, max] (±Infinity is an end; NaN or a non-number throws) and rounded to the
// grid from the value limit was given (down when limit lowered it, up when it raised it, the nearest point when it kept it; one
// call, no search), then clamped under the grid's end. So a wall is never crossed.
// - limit runs on user values only. relimit() is the only non-input path that runs it: it re-applies limit to get() when a
//   consumer's wall moved (it repaints and fires nothing). set(), span() and the constructor never run limit.
// - A refused value (limit moved it, or threw) leaves the slider showing the value in effect: the range and the box show
//   get(), then the error goes on (a throw), or the limit's result is what get() is.
// - onInput(x) on each drag or typed value. onChange(x) on change (enter, or leaving the box), and on a range release, only when the
//   committed value differs from the last committed one (the constructor's value, or the one set(), span() or relimit() gave, or
//   the last onChange's). blur only settles the box text.
// - While the user drags the range, the thumb stays where the user put it: paint does not rewrite range.value. A drag that
//   limit refused rewrites it (the wall shows). The range is rewritten on set, span, relimit, change, a typed box value, and
//   after a refused value.
// - aria-valuetext on the range is the shown text of get(): format() for readout 'output', the number otherwise. The <output>
//   is aria-live off.
// - readout 'number' (the default): the box shows get() at once, except while the user types in it: the typed text stays through
//   input, set() and span(), until the entry settles (change or blur), and then the box is rewritten to get().
// - readout 'output': an <output> shows format(get()) in place of the box (format defaults to String; null is String too);
//   nothing is typed. For a value shown, not typed: a log slider of physical quantities with units. format with any other
//   readout throws.
// - readout 'none': the range alone (num is null). For a value a host shows elsewhere.
// - scale: (lo, hi) => {to(x) -> 0..1, from(p) -> x}, evaluated for min and max at construction and again on span(lo, hi).
//   The range is then always 0..1000 (step 1) through it; logScale(lo, hi) is the log one (lo > 0). A scale whose positions
//   at the ends are not finite throws. The value is exact (get() and onInput give it, on the step grid); the thumb sits at
//   the nearest of the 1000 positions, so a step finer than the bar's resolution is not visible on the bar.
// - log -> linear (or back) without rebuilding: the scale reads a host state; change it and call span(lo, hi) (the ends
//   stay). span(lo, hi) sets the ends anew and keeps the value inside them; nothing fires.
// - lock(why): disables the range and the box (lock.js). A locked value cannot change (the user cannot type or drag; set()
//   still paints it). lock rewrites the box to get(); it does not undo values already applied via onInput, and fires nothing.
// - retitle(title): the own title of the range and of the box (lock.js); the box's unit title is replaced by it.
// - an exception from limit during a drag is not thrown to the page's event loop: the browser reports it on the console, and
//   the slider shows the last good value (both inputs), so the page keeps working.
import { el, put } from './dom.js';
import { describe, fail } from './errors.js';
import { checkTitle, lockArg, lockNode, retitleNode } from './lock.js';
import { checkEnds, checkFn, checkNumber, checkStep, clampTo, fitTo, gridEnd, roundFrom } from './value.js';

/** The log scale of [lo, hi] over the range's 0..1 (lo > 0, hi > lo). @param {number} lo @param {number} hi */
export function logScale(lo, hi) {
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > lo)) {
    throw fail(`logScale(${lo}, ${hi})`, `lo and hi must satisfy 0 < lo < hi, got lo ${lo}, hi ${hi}`, 'e.g. logScale(1, 100)');
  }
  const k = Math.log(hi / lo);
  return { to: (/** @type {number} */ x) => Math.log(x / lo) / k, from: (/** @type {number} */ p) => lo * Math.exp(p * k) };
}

/** @param {string} who @param {(lo: number, hi: number) => any} scale @param {number} lo @param {number} hi */
function mapOf(who, scale, lo, hi) {
  const m = scale(lo, hi);
  if (typeof m?.to !== 'function' || typeof m?.from !== 'function') {
    throw fail(who, `scale(${lo}, ${hi}) must return { to, from } functions, got ${describe(typeof m)}`, 'e.g. scale: logScale');
  }
  const ends = [m.to(lo), m.to(hi)];
  if (!ends.every(Number.isFinite)) {
    throw fail(who, `scale(${lo}, ${hi}) must put min and max at finite positions, got ${ends.join(' and ')}`, 'a log scale needs min above 0, e.g. logScale(1, 100)');
  }
  return m;
}

/**
 * @typedef {object} SliderOpts
 * @property {string} label
 * @property {string} [unit]
 * @property {number} min
 * @property {number} max
 * @property {number} [step]
 * @property {number} [value]
 * @property {(x: number) => void} [onInput]
 * @property {(x: number) => void} [onChange]
 * @property {((x: number) => number) | null} [limit]
 * @property {((lo: number, hi: number) => { to: (x: number) => number, from: (p: number) => number }) | null} [scale]
 * @property {'number' | 'output' | 'none'} [readout]
 * @property {((x: number) => string) | null} [format] shown by readout 'output' only; null: String
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement | HTMLOutputElement | null, set: (x: number) => void,
 *   get: () => number, span: (lo: number, hi: number) => void, relimit: () => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = () => {}, onChange = () => {}, limit = null, scale = null,
  readout = 'number', format = null }) {
  const who = `slider("${label}")`;
  checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 100');
  checkStep(who, step);
  if (readout !== 'number' && readout !== 'output' && readout !== 'none') {
    throw fail(who, `readout must be 'number', 'output' or 'none', got ${describe(readout)}`, "e.g. readout: 'output'");
  }
  if (format != null && readout !== 'output') {
    throw fail(who, `format is shown by readout 'output' only, got readout '${readout}'`, "readout: 'output', or leave format out");
  }
  if (format != null && typeof format !== 'function') {
    throw fail(who, `format must be a function or null, got ${describe(format)}`, "e.g. format: (x) => x.toFixed(2) + ' Hz'");
  }
  checkFn(who, 'limit', limit, 'e.g. limit: (x) => Math.min(x, 10)');
  checkFn(who, 'scale', scale, 'e.g. scale: logScale');
  checkNumber(who, 'value', value, 'e.g. value: 0');
  const fmt = format ?? String;
  let lo = min, hi = max;
  let map = scale ? mapOf(who, scale, lo, hi) : null;
  let cur = fitTo(value, lo, hi, step);
  let committed = cur; // the value the host last heard as settled: the constructor's, set()'s, span()'s, relimit()'s, or onChange's
  /** the one path for a user's value: the grid and the ends, then limit, whose result is rounded from the value it was given.
   *  [value, refused]: refused when limit moved the value (or the value stayed as the grid gave it, not refused) */
  const settle = (/** @type {number} */ x, /** @type {boolean} */ user) => {
    const y = fitTo(x, lo, hi, step);
    if (!user || !limit) return /** @type {const} */ ([y, false]);
    const z = limit(y);
    if (typeof z !== 'number' || Number.isNaN(z)) {
      throw fail(who, `the limit(x) result must be a number, got ${describe(z)}`, 'limit returns a number (Infinity is clamped to the ends), e.g. limit: (x) => Math.min(x, 10)');
    }
    const inEnds = clampTo(z, lo, hi);
    const v = clampTo(step == null ? inEnds : roundFrom(inEnds, y, lo, step), lo, gridEnd(lo, hi, step));
    return /** @type {const} */ ([v, v !== y]);
  };
  const plain = (/** @type {number} */ x) => settle(x, false)[0];
  const pos = (/** @type {number} */ x) => (map ? String(Math.min(1000, Math.max(0, Math.round(map.to(x) * 1000)))) : String(x));
  const shown = (/** @type {number} */ x) => (readout === 'output' ? String(fmt(x)) : String(x));
  const range = el('input', map
    ? { type: 'range', min: 0, max: 1000, step: 1, value: pos(cur), 'aria-label': label || null, 'aria-valuetext': shown(cur) }
    : { type: 'range', min, max, step: step ?? 'any', value: pos(cur), 'aria-label': label || null, 'aria-valuetext': shown(cur) });
  const box = readout === 'number'
    ? el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit || null, 'aria-label': label ? `${label} value` : null })
    : null;
  const out = readout === 'output'
    ? el('output', { title: unit || null, 'aria-label': label ? `${label} value` : null, 'aria-live': 'off' }, shown(cur))
    : null;
  const num = box ?? out;
  let typing = false; // the box holds text the user is typing: a repaint leaves it until the entry settles
  /** the box and the <output> show the value in effect; the range's text follows */
  const showNum = () => {
    if (box && !typing) box.value = String(cur);
    if (out) put(out, shown(cur));
    range.setAttribute('aria-valuetext', shown(cur));
  };
  const paintRange = () => { range.value = pos(cur); };
  const paint = () => { paintRange(); showNum(); };
  const commit = () => { if (cur !== committed) { committed = cur; onChange(cur); } };
  range.addEventListener('input', () => {
    typing = false;
    let settled = false;
    try {
      const [v, refused] = settle(map ? map.from(+range.value / 1000) : +range.value, true);
      cur = v;
      settled = !refused;
    } finally {
      if (!settled) paintRange(); // a refused value (limit moved it, or threw): the range shows the value in effect
      showNum();
    }
    onInput(cur);
  });
  range.addEventListener('change', () => { paintRange(); commit(); });
  if (box) {
    const settleBox = () => { typing = false; box.value = String(cur); };
    box.addEventListener('input', () => {
      typing = true;
      const raw = box.value.trim();
      const x = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(x)) return; // an empty or half-typed box is no value yet
      try {
        cur = settle(x, true)[0];
      } finally { paintRange(); } // the box keeps the text the user typed
      onInput(cur);
    });
    box.addEventListener('change', () => { settleBox(); paintRange(); commit(); });
    box.addEventListener('blur', settleBox);
  }
  return {
    root: el('div', { class: 'row' }, el('label', { title: unit || null }, label), range, num),
    range,
    num,
    /** @param {number} x */
    set(x) { checkNumber(who, 'set(value)', x, 'e.g. set(0.5)'); cur = plain(x); committed = cur; paint(); },
    get: () => cur,
    /** re-applies limit to the value in effect (a consumer's wall moved): repaints, fires nothing */
    relimit() { cur = settle(cur, true)[0]; committed = cur; paint(); },
    /** @param {number} a @param {number} b */
    span(a, b) {
      const w = `${who}.span`;
      checkEnds(w, a, b, ['lo', 'hi'], 'e.g. span(0, 100)');
      const next = scale ? mapOf(w, scale, a, b) : null; // computed before anything changes: a throw leaves the slider as it was
      lo = a;
      hi = b;
      map = next;
      if (!scale) { range.setAttribute('min', String(a)); range.setAttribute('max', String(b)); }
      if (box) { box.setAttribute('min', String(a)); box.setAttribute('max', String(b)); }
      cur = plain(cur);
      committed = cur;
      paint();
    },
    /** @param {...any} args */
    lock(...args) {
      const why = lockArg(who, args);
      typing = false; // a box typed in is rewritten with get(); a later repaint writes it too
      if (box) box.value = String(cur);
      lockNode(range, why);
      if (box) lockNode(box, why);
    },
    /** @param {string} title */
    retitle(title) {
      checkTitle(`${who}.retitle()`, title);
      retitleNode(range, title);
      if (box) retitleNode(box, title);
    },
  };
}
