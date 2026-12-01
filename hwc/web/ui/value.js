// The one value path of the number controls (slider.js, number.js) and the checks their arguments share. A value the
// user or a host gives is quantized to the step grid anchored at min (lo + k·step, to the decimals of step and lo),
// then clamped to [lo, hi]. Without a step the value is only clamped. Errors name the field, the value and a fix.
import { describe } from './dom.js';

/** @param {number} step decimals of a step: '0.01' -> 2, '5' -> 0, '1e-7' -> 7 */
export const decimalsOf = (step) => { const [m, e] = String(step).split('e-'); return (m.split('.')[1] ?? '').length + (e ? +e : 0); };

/** @param {number} x @param {number} lo @param {number} hi */
export const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// x on the grid lo + k·step (the anchor is 0 when lo is unbounded); no step: x as it is
/** @param {number} x @param {number} lo @param {number | null | undefined} step */
export function quantize(x, lo, step) {
  if (step == null) return x;
  const anchor = Number.isFinite(lo) ? lo : 0;
  const d = Math.min(100, Math.max(decimalsOf(step), decimalsOf(anchor)));
  return +(anchor + Math.round((x - anchor) / step) * step).toFixed(d);
}

// the one path: quantize, then clamp
/** @param {number} x @param {number} lo @param {number} hi @param {number | null | undefined} step */
export const fitTo = (x, lo, hi, step) => clampTo(quantize(x, lo, step), lo, hi);

// a finite number, or a throw naming the field (who), what was given and a fix
/** @param {string} who @param {string} what @param {unknown} x @param {string} fix */
export function checkNumber(who, what, x, fix) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${who}: ${what} must be a finite number, got ${describe(x)}. ${fix}`);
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
