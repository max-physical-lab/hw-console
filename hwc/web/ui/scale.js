// The value scales of a slider (slider.js). logScale(lo, hi) maps [lo, hi] onto the range's 0..1 logarithmically (lo > 0);
// mapOf checks what a scale returns: { to, from } functions whose positions at min and max are finite, else a throw naming it.
import { describe, fail } from './errors.js';

/** The log scale of [lo, hi] over the range's 0..1 (lo > 0, hi > lo). @param {number} lo @param {number} hi */
export function logScale(lo, hi) {
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > lo)) {
    throw fail(`logScale(${lo}, ${hi})`, `lo and hi must satisfy 0 < lo < hi, got lo ${lo}, hi ${hi}`, 'e.g. logScale(1, 100)');
  }
  const k = Math.log(hi / lo);
  return { to: (/** @type {number} */ x) => Math.log(x / lo) / k, from: (/** @type {number} */ p) => lo * Math.exp(p * k) };
}

/** @param {string} who @param {(lo: number, hi: number) => any} scale @param {number} lo @param {number} hi */
export function mapOf(who, scale, lo, hi) {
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
