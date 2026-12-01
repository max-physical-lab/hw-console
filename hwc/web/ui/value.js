// The one value path of the number controls (slider.js, number.js) and the checks their arguments share. A value the user
// or a host gives is quantized to the step grid anchored at min (lo + k·step, to the decimals of step and lo), then clamped
// to [lo, top]: top is the largest grid point at or under hi, within the float tolerance (hi itself when there is no step or hi is
// infinite), so a value is always on the grid and never above hi by more than that tolerance: gridEnd(0, 999.999999999999, 0.0001)
// is 1000, a hair above hi. Without a step the value is only clamped to [lo, hi]. Grid rounding of an exact half is away from zero (a binary tie, like 2.675, is decided by its exact
// value, as toFixed decides it). A slider with overflow keeps a value beyond the track: quantize alone (the grid still applies).
// Errors name the field, the value and a fix (errors.js).
// Limits: the grid is built with toFixed, which keeps 100 decimals, so a step below 1e-100 cannot be represented; and a
// step under about 8·EPS of the values' magnitude is below their own float grid (grid points round to the same float). Values from
// 1e21 up are not printed (format.js).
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

// Float tolerance of a grid point: z is on grid point g when |z − g| ≤ tol, tol = 8·EPS·max(1, |z|, |step·k|), capped at an
// eighth of a step. Computing z and g costs about one EPS of their magnitude each, so eight ulps of the larger one covers the
// arithmetic, and at step 1e-4 near x = 1000 that is 1.8e-12 against a step of 1e-4. Past about 2^52 steps the eight ulps reach
// half a step, and a point a step away would count as on the grid (gridEnd could then pass hi): the cap stops that. The cap is an
// eighth, not a quarter: at 1e15 with step 1, hi = 1e15 + 0.8 is 0.25 under the point 1e15 + 1, which is a real gap (gridEnd is
// 1e15), while hi = 0.3 - 4·EPS is float error under 0.3 (gridEnd is 0.3).
const tolOf = (/** @type {number} */ z, /** @type {number} */ step, /** @type {number} */ k) =>
  Math.min(8 * Number.EPSILON * Math.max(1, Math.abs(z), Math.abs(step * k)), step / 8);

// the index of the grid point within float error of z, or null when z is between grid points
const snapK = (/** @type {number} */ z, /** @type {number} */ lo, /** @type {number} */ step) => {
  const k = Math.round((z - anchorOf(lo)) / step);
  return Math.abs(z - (anchorOf(lo) + k * step)) <= tolOf(z, step, k) ? k : null;
};

// half away from zero (the rule of an exact half, as format.js rounds it): -2.5 -> -3, 2.5 -> 3
const halfAway = (/** @type {number} */ v) => Math.sign(v) * Math.round(Math.abs(v));

// x on the grid lo + k·step (the anchor is 0 when lo is unbounded); no step: x as it is
/** @param {number} x @param {number} lo @param {number | null | undefined} step */
export function quantize(x, lo, step) {
  if (step == null) return x;
  return at(lo, step, snapK(x, lo, step) ?? halfAway((x - anchorOf(lo)) / step));
}

// the largest grid point at or under hi; hi as it is without a step, or when hi is infinite. A hi within float error of a
// grid point is that point. Otherwise the floor's point is taken, and the one below it when float error puts the floor's point
// above hi (hi = 0.29999999995 on a 0.1 grid is 3.0000000005 steps, a real gap: the point under 0.3 is 0.2).
/** @param {number} lo @param {number} hi @param {number | null | undefined} step */
export function gridEnd(lo, hi, step) {
  if (step == null || !Number.isFinite(hi)) return hi;
  // the snapped point (or the floor's): taken unless it is above hi by a whole tolerance (1e15 + 1 is 0.125 above 1e15 + 0.875, the
  // step/8 gap, so the point under it; 0.3 is 9e-16 above 0.3 - 4·EPS, float error, so 0.3)
  const near = snapK(hi, lo, step);
  const k = near ?? Math.floor((hi - anchorOf(lo)) / step);
  const top = at(lo, step, k);
  return top - hi >= tolOf(hi, step, k) ? at(lo, step, k - 1) : top;
}

// the one path: quantize, then clamp to [lo, the grid's top]
/** @param {number} x @param {number} lo @param {number} hi @param {number | null | undefined} step */
export const fitTo = (x, lo, hi, step) => clampTo(quantize(x, lo, step), lo, gridEnd(lo, hi, step));

// z (a limit's result, already clamped into the ends) on the grid, rounded from x, the grid point limit was given: down when the
// limit lowered x (z < x), up when it raised x (z > x), to the nearest point when z is x (within the same float tolerance). One
// step, no search: a limit is called once per user value. step is given; lo is finite (a slider's min).
/** @param {number} z @param {number} x @param {number} lo @param {number} step @returns {number} */
export function roundFrom(z, x, lo, step) {
  const near = snapK(z, lo, step);
  if (near !== null) return at(lo, step, near);
  const k = (z - anchorOf(lo)) / step;
  if (Math.abs(z - x) <= tolOf(z, step, Math.round(k))) return at(lo, step, halfAway(k));
  return at(lo, step, z < x ? Math.floor(k) : Math.ceil(k));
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

// min < max, both finite (min <= max when same: a slider's zero-width track); names are the two fields' names (min/max, or
// lo/hi for span)
/** @param {string} who @param {number} a @param {number} b @param {[string, string]} names @param {string} fix @param {boolean} [same] */
export function checkEnds(who, a, b, names, fix, same = false) {
  checkNumber(who, names[0], a, fix);
  checkNumber(who, names[1], b, fix);
  if (same ? !(a <= b) : !(a < b)) {
    throw fail(who, `${names[0]} must be ${same ? 'at most' : 'below'} ${names[1]}, got ${names[0]} ${a}, ${names[1]} ${b}`, fix);
  }
}

// step: absent, or a number above 0
/** @param {string} who @param {unknown} step */
export function checkStep(who, step) {
  if (step != null && !(typeof step === 'number' && Number.isFinite(step) && step > 0)) {
    throw fail(who, `step must be a number above 0, got ${describe(step)}`, 'e.g. step: 0.1 (leave it out for a free value)');
  }
}
