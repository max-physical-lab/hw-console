// Fixed-width numbers for the live readouts and the words that quote a value: a value that changes every frame is printed at
// one length whatever it is (fixed decimals, "-0.00" printed as 0.00, an unknown value as a dash), padded on the left to w
// characters. In the page's monospace font (shown with white-space: pre) nothing beside it moves. Pure: no DOM. The layout's
// half is in look/components.css (stable readouts). Signs use the true minus (U+2212), not a hyphen.

export const UNKNOWN = '–';
const MINUS = '−';
const unknown = (v) => v == null || !Number.isFinite(v);

// v: number | null | undefined; d: decimals; w: total characters (0: no padding, for right-aligned cells). A value longer
// than w is not cut: a wrong number is worse than a moved one.
/** @param {number | null | undefined} v @param {number} [d] @param {number} [w] @returns {string} */
export function num(v, d = 0, w = 0) {
  if (unknown(v)) return UNKNOWN.padStart(w);
  const s = /** @type {number} */ (v).toFixed(d);
  return (Number(s) === 0 ? s.replace('-', '') : s).padStart(w);
}

// a signed value: '+1.23', '−1.23', and '0.00' (a value that rounds to zero carries no sign); unknown: a dash
/** @param {number | null | undefined} v @param {number} [d] @returns {string} */
export function signed(v, d = 0) {
  if (unknown(v)) return UNKNOWN;
  const r = Number(/** @type {number} */ (v).toFixed(d));
  const s = Math.abs(r).toFixed(d);
  return r > 0 ? `+${s}` : r < 0 ? `${MINUS}${s}` : s;
}

// a whole number, rounded, with the true minus; unknown: a dash
/** @param {number | null | undefined} v @returns {string} */
export function int(v) {
  if (unknown(v)) return UNKNOWN;
  return String(Math.round(/** @type {number} */ (v))).replace('-', MINUS);
}

// a length in millimetres as mm below a metre ('12 mm'), else metres ('1.25 m', one decimal from 10 m); unknown: a dash
/** @param {number | null | undefined} mm @returns {string} */
export function length(mm) {
  if (unknown(mm)) return UNKNOWN;
  const v = /** @type {number} */ (mm);
  if (v < 1000) return `${int(v)} mm`;
  return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} m`;
}

// a host's value for a sentence: '–' for null or undefined; else its text, or fixed to digits decimals when given
/** @param {unknown} x @param {number} [digits] @returns {string} */
export function show(x, digits) {
  if (x == null) return UNKNOWN;
  if (digits == null) return `${x}`;
  return /** @type {number} */ (x).toFixed(digits);
}
