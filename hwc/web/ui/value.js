// The one value path of the number controls (slider.js, number.js) and the checks their arguments share. A value the user
// or a host gives is quantized to the step grid anchored at min (lo + k·step, to the decimals of step and lo), then clamped
// to [lo, top]: top is the largest grid point at or under hi (hi itself when there is no step or hi is infinite), so a
// value is always on the grid and never above hi. Without a step the value is only clamped to [lo, hi]. Errors name the
// field, the value and a fix (errors.js).
import { describe, fail } from './errors.js';

/** @param {number} step decimals of a step: '0.01' -> 2, '5' -> 0, '1e-7' -> 7 */
export const decimalsOf = (step) => { const [m, e] = String(step).split('e-'); return (m.split('.')[1] ?? '').length + (e ? +e : 0); };

/** @param {number} x @param {number} lo @param {number} hi */
export const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// the grid's anchor: min, or 0 when min is unbounded
const anchorOf = (/** @type {number} */ lo) => (Number.isFinite(lo) ? lo : 0);
// grid point k (k may be negative), at the decimals of step and the anchor
const at = (/** @type {number} */ lo, /** @type {number} */ step, /** @type {number} */ k) => {
  const d = Math.min(100, Math.max(decimalsOf(step), decimalsOf(anchorOf(lo))));
  return +(anchorOf(lo) + k * step).toFixed(d);
};

// x on the grid lo + k·step (the anchor is 0 when lo is unbounded); no step: x as it is
/** @param {number} x @param {number} lo @param {number | null | undefined} step */
export function quantize(x, lo, step) {
  if (step == null) return x;
  return at(lo, step, Math.round((x - anchorOf(lo)) / step));
}

// the largest grid point at or under hi; hi as it is without a step, or when hi is infinite. The floor's point can lie above
// hi by float error (hi = 0.29999999995 on a 0.1 grid is 3.0000000005 steps): then the point below it.
/** @param {number} lo @param {number} hi @param {number | null | undefined} step */
export function gridEnd(lo, hi, step) {
  if (step == null || !Number.isFinite(hi)) return hi;
  const k = Math.floor((hi - anchorOf(lo)) / step + 1e-9);
  const top = at(lo, step, k);
  return top > hi ? at(lo, step, k - 1) : top;
}

// the one path: quantize, then clamp to [lo, the grid's top]
/** @param {number} x @param {number} lo @param {number} hi @param {number | null | undefined} step */
export const fitTo = (x, lo, hi, step) => clampTo(quantize(x, lo, step), lo, gridEnd(lo, hi, step));

// z (a limit's result, already clamped into the ends) on the grid, rounded from x, the grid point limit was given: down when
// the limit lowered x (z < x), up when it raised x (z > x), to the nearest point when z === x. One step, no search: a limit
// is called once per user value. step is given; lo is finite (a slider's min).
/** @param {number} z @param {number} x @param {number} lo @param {number} step @returns {number} */
export function roundFrom(z, x, lo, step) {
  const k = (z - anchorOf(lo)) / step;
  return at(lo, step, z < x ? Math.floor(k + 1e-9) : z > x ? Math.ceil(k - 1e-9) : Math.round(k));
}

// a finite number, or a throw naming the field (who), what was given and a fix
/** @param {string} who @param {string} what @param {unknown} x @param {string} fix */
export function checkNumber(who, what, x, fix) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw fail(who, `${what} must be a finite number, got ${describe(x)}`, fix);
}

// a function, or absent (null or undefined): a callback option given as anything else names the field
/** @param {string} who @param {string} what @param {unknown} f @param {string} fix */
export function checkFn(who, what, f, fix) {
  if (f != null && typeof f !== 'function') throw fail(who, `${what} must be a function, got ${describe(f)}`, fix);
}

// min < max, both finite; names are the two fields' names (min/max, or lo/hi for span)
/** @param {string} who @param {number} a @param {number} b @param {[string, string]} names @param {string} fix */
export function checkEnds(who, a, b, names, fix) {
  checkNumber(who, names[0], a, fix);
  checkNumber(who, names[1], b, fix);
  if (!(a < b)) throw fail(who, `${names[0]} must be below ${names[1]}, got ${names[0]} ${a}, ${names[1]} ${b}`, fix);
}

// step: absent, or a number above 0
/** @param {string} who @param {unknown} step */
export function checkStep(who, step) {
  if (step != null && !(typeof step === 'number' && Number.isFinite(step) && step > 0)) {
    throw fail(who, `step must be a number above 0, got ${describe(step)}`, 'e.g. step: 0.1 (leave it out for a free value)');
  }
}
