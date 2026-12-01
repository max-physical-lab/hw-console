// The range and its readout, kept in sync (hwc/web/ui/slider.js). A value takes the one path (value.js): quantized to the
// step grid anchored at min, clamped to [min, max]. Every value that enters goes through it: the constructor's value,
// set(x), a drag, a typed box value, span(). A user's value (a drag, a typed box value) then goes through limit(x) first,
// and limit's result enters the path again. set(), span() and the constructor never run limit and never fire a callback.
// - onInput(x) on each drag or typed value; onChange(x) once the value settles (release, enter, blur).
// - After any input event the range shows get() at once. readout 'number' (the default): the box shows get() at once too,
//   except while the user types in it: the typed text stays until the entry settles, then the box is rewritten to get().
// - readout 'output': an <output> shows format(get()) (format defaults to String) in place of the box; nothing is typed.
//   For a value shown, not typed: a log slider of physical quantities with units.
// - scale: (lo, hi) => {to(x) -> 0..1, from(p) -> x}, evaluated for min and max at construction and again on span(lo, hi).
//   The range is then always 0..1000 (step 1) through it; logScale(lo, hi) is the log one (lo > 0). A scale whose positions
//   at the ends are not finite throws. The 1000 positions are the bar's resolution: a step finer than that is shown exactly,
//   a coarser one holds the thumb at its grid position.
// - log -> linear (or back) without rebuilding: the scale reads a host state; change it and call span(lo, hi) (the ends
//   stay). span(lo, hi) sets the ends anew and keeps the value inside them; nothing fires.
// - lock(why): disables the range and the box (lock.js). Both are the readout's controls; an output has none.
import { el, put, describe } from './dom.js';
import { lockNode } from './lock.js';
import { checkEnds, checkNumber, checkStep, fitTo } from './value.js';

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
 * @property {'number' | 'output'} [readout]
 * @property {((x: number) => string) | null} [format]
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement | HTMLOutputElement, set: (x: number) => void,
 *   get: () => number, span: (lo: number, hi: number) => void, lock: (why: boolean | string | null) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = () => {}, onChange = () => {}, limit = null, scale = null,
  readout = 'number', format = String }) {
  const who = `slider("${label}")`;
  checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 100');
  checkStep(who, step);
  if (readout !== 'number' && readout !== 'output') throw new Error(`${who}: readout is 'number' or 'output', not ${describe(readout)}`);
  if (typeof format !== 'function') throw new Error(`${who}: format is a function, e.g. format: (x) => x.toFixed(2) + ' Hz', not ${typeof format}`);
  checkNumber(who, 'value', value, 'e.g. value: 0');
  let lo = min, hi = max;
  let map = scale ? mapOf(who, scale, lo, hi) : null;
  let cur = fitTo(value, lo, hi, step);
  /** the one path for a user's value: the grid and the ends, then limit, then the grid and the ends again */
  const settle = (/** @type {number} */ x, /** @type {boolean} */ user) => {
    const y = fitTo(x, lo, hi, step);
    if (!user || !limit) return y;
    const z = limit(y);
    checkNumber(who, 'the limit(x) result', z, 'limit returns a number, e.g. limit: (x) => Math.min(x, 10)');
    return fitTo(z, lo, hi, step);
  };
  const pos = (/** @type {number} */ x) => (map ? String(Math.min(1000, Math.max(0, Math.round(map.to(x) * 1000)))) : String(x));
  const shown = (/** @type {number} */ x) => (readout === 'output' ? String(format(x)) : String(x));
  const range = el('input', map
    ? { type: 'range', min: 0, max: 1000, step: 1, value: pos(cur), 'aria-label': label }
    : { type: 'range', min, max, step: step ?? 'any', value: pos(cur), 'aria-label': label });
  const box = readout === 'number'
    ? el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit, 'aria-label': `${label} value` })
    : null;
  const out = readout === 'output'
    ? el('output', { title: unit, 'aria-label': `${label} value` }, shown(cur))
    : null;
  const num = /** @type {HTMLInputElement | HTMLOutputElement} */ (box ?? out);
  const paint = () => {
    range.value = pos(cur);
    if (box) box.value = String(cur);
    if (out) put(out, shown(cur));
  };
  range.addEventListener('input', () => {
    cur = settle(map ? map.from(+range.value / 1000) : +range.value, true);
    paint();
    onInput(cur);
  });
  range.addEventListener('change', () => onChange(cur));
  box?.addEventListener('input', () => {
    const raw = box.value.trim();
    const x = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(x)) return; // an empty or half-typed box is no value yet
    cur = settle(x, true);
    range.value = pos(cur); // the box keeps the text the user typed
    onInput(cur);
  });
  box?.addEventListener('change', () => { box.value = String(cur); onChange(cur); });
  return {
    root: el('div', { class: 'row' }, el('label', { title: unit }, label), range, num),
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
    /** @param {boolean | string | null} why */
    lock(why) { lockNode(range, why); if (box) lockNode(box, why); },
  };
}
