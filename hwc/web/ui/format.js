// Fixed-width numbers for the live readouts and the words that quote a value: a value that changes every frame is printed at
// one length whatever it is (fixed decimals, "-0.00" printed as 0.00, an unknown value as a dash), padded on the left to w
// characters. In the page's monospace font (shown with white-space: pre) nothing beside it moves. Pure: no DOM. The layout's
// half is in look/components.css (stable readouts).
// Rounding is one rule everywhere: toFixed; round(v, d) gives it as a number and sig(v, n) as n significant digits (both at the end of
// this file). An exact half rounds away from zero; a binary tie (2.675, which is 2.67499…) is decided
// by its exact value, as toFixed decides it. A value that rounds to zero carries no sign.
// Signs: num keeps the ASCII hyphen-minus (fixed-width readouts; existing consumers rely on it); signed, int and length use the
// true minus (U+2212). A value is a number or null/undefined (the dash); anything else throws, naming the function, the field and
// a fix. Decimals (d, digits) are an integer from 0 to 20; num's width (w) is a non-negative integer. show(x, digits): a non-finite number is the dash, with or without digits, as num is.
// Supported magnitude: |v| below 1e21 for num, signed, int and length, which print it in full with no exponent (their widths hold it);
// from 1e21 up they show the dash (num keeps its width). sig is the one place an exponent appears: a magnitude of 1e21 and up is
// written as toExponential ('1.5e+21'), and so is a magnitude below 1e-6 ('1.5e-7'). show() passes a host's text through as it is.
import { describe, fail } from './errors.js';

export const UNKNOWN = '–';
const MINUS = '−';
// a magnitude of 1e21 or more is unknown too: toFixed would write it with an exponent, which no readout width holds
const unknown = (/** @type {number | null | undefined} */ v) => v == null || !Number.isFinite(v) || Math.abs(v) >= 1e21;

// v.toFixed(d) with a sign only when the rounded value is not zero (the ASCII minus, as toFixed writes it)
/** @param {number} v @param {number} d @returns {string} */
const fixed = (v, d) => { const s = v.toFixed(d); return Number(s) === 0 ? s.replace('-', '') : s; };
/** @param {string} s @returns {string} */
const trueminus = (s) => (s[0] === '-' ? MINUS + s.slice(1) : s);

/** a number or null/undefined: the one check of every value argument @param {string} who @param {string} field @param {unknown} v @param {string} fix */
const checkV = (who, field, v, fix) => {
  if (v != null && typeof v !== 'number') throw fail(who, `${field} must be a number or null, got ${describe(v)}`, fix);
};
/** an integer from 0 to 20 @param {string} who @param {string} field @param {unknown} d @param {string} fix */
const checkDigits = (who, field, d, fix) => {
  if (!(Number.isInteger(d) && /** @type {number} */ (d) >= 0 && /** @type {number} */ (d) <= 20)) {
    throw fail(who, `${field} must be an integer from 0 to 20, got ${describe(d)}`, fix);
  }
};

// v: number | null | undefined; d: decimals; w: total characters (0: no padding, for right-aligned cells). A value longer
// than w is not cut: a wrong number is worse than a moved one.
/** @param {number | null | undefined} v @param {number} [d] @param {number} [w] @returns {string} */
export function num(v, d = 0, w = 0) {
  checkV('num()', 'v', v, 'num(Number(s), 2)');
  checkDigits('num()', 'd', d, 'num(v, 2)');
  if (!Number.isInteger(w) || w < 0) throw fail('num()', `w must be a non-negative integer, got ${describe(w)}`, 'num(v, 2, 8)');
  if (unknown(v)) return UNKNOWN.padStart(w);
  return fixed(/** @type {number} */ (v), d).padStart(w);
}

// a signed value: '+1.23', '−1.23', and '0.00' (a value that rounds to zero carries no sign); unknown: a dash
/** @param {number | null | undefined} v @param {number} [d] @returns {string} */
export function signed(v, d = 0) {
  checkV('signed()', 'v', v, 'signed(Number(s), 2)');
  checkDigits('signed()', 'd', d, 'signed(v, 2)');
  if (unknown(v)) return UNKNOWN;
  const s = fixed(/** @type {number} */ (v), d);
  return Number(s) === 0 || s[0] === '-' ? trueminus(s) : `+${s}`;
}

// a whole number, rounded as signed(v, 0) rounds it, with the true minus; unknown: a dash
/** @param {number | null | undefined} v @returns {string} */
export function int(v) {
  checkV('int()', 'v', v, 'int(Number(s))');
  if (unknown(v)) return UNKNOWN;
  return trueminus(fixed(/** @type {number} */ (v), 0));
}

// a length in millimetres: rounded to the mm first, then mm below 1000 ('12 mm', '999 mm'), else metres, rounded to the
// centimetre first, with two decimals ('1.00 m', '1.25 m') and one from 10 m ('12.3 m'; a value that rounds to 10.00 m is
// '10.0 m'). The sign is applied separately ('−1.25 m'); 0 carries none. Unknown: a dash.
/** @param {number | null | undefined} mm @returns {string} */
export function length(mm) {
  checkV('length()', 'mm', mm, 'length(Number(s))');
  if (unknown(mm)) return UNKNOWN;
  const v = /** @type {number} */ (mm);
  const whole = Number(fixed(Math.abs(v), 0)); // a non-negative whole mm
  const sign = v < 0 && whole > 0 ? MINUS : '';
  if (whole < 1000) return `${sign}${whole} mm`;
  const m = whole / 1000;
  const cm = Number(m.toFixed(2)); // the rounded metres pick the decimals
  return `${sign}${(cm >= 10 ? m.toFixed(1) : m.toFixed(2))} m`;
}

// a host's value for a sentence: '–' for null or undefined; else its text as it is, or, with digits, the number fixed to
// digits decimals (the value must be a number then; a non-finite one is the dash)
/** @param {unknown} x @param {number} [digits] @returns {string} */
export function show(x, digits) {
  if (digits != null) checkDigits('show()', 'digits', digits, 'show(x, 2)');
  if (x == null) return UNKNOWN;
  if (typeof x === 'number' && !Number.isFinite(x)) return UNKNOWN; // a non-finite number is the dash in both forms
  if (digits == null) return `${x}`;
  if (typeof x !== 'number') throw fail('show()', `x must be a number when digits are given, got ${describe(x)}`, 'show(Number(s), 2)');
  return fixed(x, digits);
}

// round(v, d): v rounded to d decimals as a NUMBER, Number(v.toFixed(d)) (the rounding is toFixed's, as above). v must be a number
// (anything else throws, naming the function); a non-finite v is returned as it is (NaN stays NaN, Infinity stays Infinity). d is an
// integer from 0 to 20. The value a slider's precision gives (slider.js).
/** @param {number} v @param {number} d @returns {number} */
export function round(v, d) {
  if (typeof v !== 'number') throw fail('round()', `v must be a number, got ${describe(v)}`, 'round(Number(s), 2)');
  checkDigits('round()', 'd', d, 'round(v, 2)');
  if (!Number.isFinite(v)) return v;
  const r = Number(v.toFixed(d));
  return r === 0 ? 0 : r; // -0.0001 to 2 decimals is -0: a value that rounds to zero carries no sign, here too
}

// sig(v, n): v to n significant digits (an integer from 1 to 100), as a STRING with the kit's rules: the true minus; the dash (UNKNOWN)
// for a non-finite value only. A rounded magnitude of 1e21 and up takes the exponent (toExponential: sig(1.5e21, 2) is '1.5e+21',
// sig(9.9e20, 1) is '1e+21'); that is the file's one exponent for a large value, num and its kin still show the dash there. From 1e-6
// up to 1e21 there is no exponent: a value of 10^n and up is written in full
// (sig(12345, 3) is '12300'). Below 1e-6 it keeps toPrecision's exponent form (sig(1.5e-7, 2) is '1.5e-7'), a value that small having
// no fixed-width reading. v is a number or null/undefined (the dash); anything else throws.
/** @param {number | null | undefined} v @param {number} n @returns {string} */
export function sig(v, n) {
  checkV('sig()', 'v', v, 'sig(Number(s), 3)');
  if (!Number.isInteger(n) || n < 1 || n > 100) throw fail('sig()', `n must be an integer from 1 to 100, got ${describe(n)}`, 'sig(v, 3)');
  if (v == null || !Number.isFinite(v)) return UNKNOWN;
  const p = v.toPrecision(n);
  const x = Number(p); // the rounded value picks the form: 9.9e20 to one digit is 1e21, so it takes the exponent too
  if (Math.abs(x) >= 1e21) return trueminus(v.toExponential(n - 1)); // the one place a magnitude of 1e21 and up is written: 1.5e+21
  if (!p.includes('e')) return trueminus(p);
  // an exponent from toPrecision: large values (|v| >= 10^n) are written in full, tiny ones keep the form
  return Math.abs(x) >= 1e-6 ? trueminus(x.toFixed(0)) : trueminus(p);
}
