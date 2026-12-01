// The one value path of the number controls (slider.js, number.js) and the checks their arguments share. A value the user
// or a host gives is quantized to the step grid anchored at min (lo + k·step, to the decimals of step and lo), then clamped
// to [lo, top]: top is the largest grid point at or under hi (hi itself when there is no step or hi is off the grid), so a
// value is always on the grid and never above hi. Without a step the value is only clamped to [lo, hi]. Errors name the
// field, the value and a fix.
import { describe } from './dom.js';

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

// the largest grid point at or under hi; hi as it is without a step, or when hi is unbounded
/** @param {number} lo @param {number} hi @param {number | null | undefined} step */
export function gridEnd(lo, hi, step) {
  if (step == null || !Number.isFinite(hi)) return hi;
  return at(lo, step, Math.floor((hi - anchorOf(lo)) / step + 1e-9));
}

// the one path: quantize, then clamp to [lo, the grid's top]
/** @param {number} x @param {number} lo @param {number} hi @param {number | null | undefined} step */
export const fitTo = (x, lo, hi, step) => clampTo(quantize(x, lo, step), lo, gridEnd(lo, hi, step));

// the grid points either side of z (the floor and the ceiling; one point when z is on the grid), clamped into the range:
// the candidates a limit's result settles on. Without a step there is no grid: z itself, clamped.
/** @param {number} z @param {number} lo @param {number} hi @param {number | null | undefined} step @returns {number[]} */
export function gridNeighbours(z, lo, hi, step) {
  const top = gridEnd(lo, hi, step);
  if (step == null) return [clampTo(z, lo, top)];
  const pos = (z - anchorOf(lo)) / step;
  const under = Math.floor(pos + 1e-9);
  const onGrid = Math.abs(pos - Math.round(pos)) < 1e-9;
  const ks = onGrid ? [Math.round(pos)] : [under, under + 1];
  return [...new Set(ks.map((k) => clampTo(at(lo, step, k), lo, top)))];
}

// a finite number, or a throw naming the field (who), what was given and a fix
/** @param {string} who @param {string} what @param {unknown} x @param {string} fix */
export function checkNumber(who, what, x, fix) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${who}: ${what} must be a finite number, got ${describe(x)}. ${fix}`);
}

// a function, or absent (null or undefined): a callback option given as anything else names the field
/** @param {string} who @param {string} what @param {unknown} f @param {string} fix */
export function checkFn(who, what, f, fix) {
  if (f != null && typeof f !== 'function') throw new Error(`${who}: ${what} must be a function, got ${describe(f)}. ${fix}`);
}

// min < max, both finite; names are the two fields' names (min/max, or lo/hi for span)
/** @param {string} who @param {number} a @param {number} b @param {[string, string]} names @param {string} fix */
export function checkEnds(who, a, b, names, fix) {
  checkNumber(who, names[0], a, fix);
  checkNumber(who, names[1], b, fix);
  if (!(a < b)) throw new Error(`${who}: ${names[0]} must be below ${names[1]}, got ${names[0]} ${a}, ${names[1]} ${b}. ${fix}`);
}

// step: absent, or a number above 0
/** @param {string} who @param {unknown} step */
export function checkStep(who, step) {
  if (step != null && !(typeof step === 'number' && Number.isFinite(step) && step > 0)) {
    throw new Error(`${who}: step must be a number above 0, got ${describe(step)}. e.g. step: 0.1 (leave it out for a free value)`);
  }
}
