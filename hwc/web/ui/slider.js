// The range and its readout, kept in sync (hwc/web/ui/slider.js). A value takes the one path (value.js): quantized to the
// step grid anchored at min, clamped to the grid's end under max. Every value that enters goes through it: the constructor's
// value, set(x), a drag, a typed box value, span(). A user's value (a drag, a typed box value) then goes through limit(x)
// first: limit's result settles on the grid point nearest it that limit accepts (limit(g) === g, checked on its floor and
// ceiling), and throws when neither does. set(), span() and the constructor never run limit and never fire a callback.
// - onInput(x) on each drag or typed value; onChange(x) once the value settles (release, enter, blur).
// - After any input event the range shows get() at once. readout 'number' (the default): the box shows get() at once too,
//   except while the user types in it: the typed text stays through input, set() and span(), until the entry settles
//   (change or blur), and then the box is rewritten to get().
// - readout 'output': an <output> shows format(get()) (format defaults to String) in place of the box; nothing is typed.
//   For a value shown, not typed: a log slider of physical quantities with units.
// - readout 'none': the range alone (num is null). For a value a host shows elsewhere.
// - scale: (lo, hi) => {to(x) -> 0..1, from(p) -> x}, evaluated for min and max at construction and again on span(lo, hi).
//   The range is then always 0..1000 (step 1) through it; logScale(lo, hi) is the log one (lo > 0). A scale whose positions
//   at the ends are not finite throws. The value is exact (get() and onInput give it, on the step grid); the thumb sits at
//   the nearest of the 1000 positions, so a step finer than the bar's resolution is not visible on the bar.
// - log -> linear (or back) without rebuilding: the scale reads a host state; change it and call span(lo, hi) (the ends
//   stay). span(lo, hi) sets the ends anew and keeps the value inside them; nothing fires.
// - lock(why, hint): disables the range and the box (lock.js). Both are the readout's controls; an output has none.
import { el, put, describe } from './dom.js';
import { lockNode } from './lock.js';
import { checkEnds, checkFn, checkNumber, checkStep, fitTo, gridNeighbours } from './value.js';

/** The log scale of [lo, hi] over the range's 0..1 (lo > 0, hi > lo). @param {number} lo @param {number} hi */
export function logScale(lo, hi) {
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > lo)) {
    throw new Error(`logScale(${lo}, ${hi}): a log scale needs 0 < lo < hi, e.g. logScale(1, 100)`);
  }
  const k = Math.log(hi / lo);
  return { to: (/** @type {number} */ x) => Math.log(x / lo) / k, from: (/** @type {number} */ p) => lo * Math.exp(p * k) };
}

/** @param {string} who @param {(lo: number, hi: number) => any} scale @param {number} lo @param {number} hi */
function mapOf(who, scale, lo, hi) {
  const m = scale(lo, hi);
  if (typeof m?.to !== 'function' || typeof m?.from !== 'function') {
    throw new Error(`${who}: scale(${lo}, ${hi}) must return { to, from } functions, got ${describe(typeof m)}`);
  }
  const ends = [m.to(lo), m.to(hi)];
  if (!ends.every(Number.isFinite)) {
    throw new Error(`${who}: scale(${lo}, ${hi}) puts min and max at ${ends.join(' and ')}, not finite positions: a log scale needs min above 0, e.g. logScale(1, 100)`);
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
 * @property {((x: number) => string) | null} [format]
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement | HTMLOutputElement | null, set: (x: number) => void,
 *   get: () => number, span: (lo: number, hi: number) => void, lock: (why: boolean | string | null, hint?: HTMLElement | null) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = () => {}, onChange = () => {}, limit = null, scale = null,
  readout = 'number', format = String }) {
  const who = `slider("${label}")`;
  checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 100');
  checkStep(who, step);
  if (readout !== 'number' && readout !== 'output' && readout !== 'none') {
    throw new Error(`${who}: readout is 'number', 'output' or 'none', not ${describe(readout)}`);
  }
  if (typeof format !== 'function') throw new Error(`${who}: format must be a function, got ${describe(format)}. e.g. format: (x) => x.toFixed(2) + ' Hz'`);
  checkFn(who, 'limit', limit, 'e.g. limit: (x) => Math.min(x, 10)');
  checkFn(who, 'scale', scale, 'e.g. scale: logScale');
  checkNumber(who, 'value', value, 'e.g. value: 0');
  let lo = min, hi = max;
  let map = scale ? mapOf(who, scale, lo, hi) : null;
  let cur = fitTo(value, lo, hi, step);
  /** the one path for a user's value: the grid and the ends, then limit, whose result settles on a grid point it accepts */
  const settle = (/** @type {number} */ x, /** @type {boolean} */ user) => {
    const y = fitTo(x, lo, hi, step);
    if (!user || !limit) return y;
    const z = limit(y);
    checkNumber(who, 'the limit(x) result', z, 'limit returns a number, e.g. limit: (x) => Math.min(x, 10)');
    if (step == null) return fitTo(z, lo, hi, step);
    const ok = gridNeighbours(z, lo, hi, step).filter((g) => limit(g) === g);
    if (!ok.length) {
      throw new Error(`slider "${label}": limit(${y}) returned ${z}, which has no grid point it accepts; fix: make limit return grid values or widen step`);
    }
    return ok.reduce((best, g) => (Math.abs(g - z) < Math.abs(best - z) ? g : best));
  };
  const pos = (/** @type {number} */ x) => (map ? String(Math.min(1000, Math.max(0, Math.round(map.to(x) * 1000)))) : String(x));
  const shown = (/** @type {number} */ x) => (readout === 'output' ? String(format(x)) : String(x));
  const range = el('input', map
    ? { type: 'range', min: 0, max: 1000, step: 1, value: pos(cur), 'aria-label': label || null }
    : { type: 'range', min, max, step: step ?? 'any', value: pos(cur), 'aria-label': label || null });
  const box = readout === 'number'
    ? el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit || null, 'aria-label': label ? `${label} value` : null })
    : null;
  const out = readout === 'output'
    ? el('output', { title: unit || null, 'aria-label': label ? `${label} value` : null }, shown(cur))
    : null;
  const num = box ?? out;
  let typing = false; // the box holds text the user is typing: a repaint leaves it until the entry settles
  const paint = () => {
    range.value = pos(cur);
    if (box && !typing) box.value = String(cur);
    if (out) put(out, shown(cur));
  };
  range.addEventListener('input', () => {
    typing = false;
    cur = settle(map ? map.from(+range.value / 1000) : +range.value, true);
    paint();
    onInput(cur);
  });
  range.addEventListener('change', () => onChange(cur));
  if (box) {
    const settleBox = () => { typing = false; box.value = String(cur); };
    box.addEventListener('input', () => {
      typing = true;
      const raw = box.value.trim();
      const x = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(x)) return; // an empty or half-typed box is no value yet
      cur = settle(x, true);
      range.value = pos(cur); // the box keeps the text the user typed
      onInput(cur);
    });
    box.addEventListener('change', () => { settleBox(); onChange(cur); });
    box.addEventListener('blur', settleBox);
  }
  return {
    root: el('div', { class: 'row' }, el('label', { title: unit || null }, label), range, num),
    range,
    num,
    /** @param {number} x */
    set(x) { checkNumber(who, 'set(value)', x, 'e.g. set(0.5)'); cur = settle(x, false); paint(); },
    get: () => cur,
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
      cur = settle(cur, false);
      paint();
    },
    /** @param {boolean | string | null} why @param {HTMLElement | null} [hint] */
    lock(why, hint = null) { lockNode(range, why, hint); if (box) lockNode(box, why, hint); },
  };
}
