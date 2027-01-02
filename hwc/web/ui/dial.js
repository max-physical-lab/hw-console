// A dial: one reading on a 240° scale, read at a glance (components.css .dial). dial({ label, unit, max, min, warn, bad, digits, center }):
// warn and bad are the values from which the reading is a warning or a fault, drawn as coloured ends of the scale, and the arc takes
// their colour there; null: the scale has none. center: an SVG node (drawn in 100 × 84, about 50, 50) in place of the number, which moves under it.
// set(value, { old }): null or a non-finite value is unknown (—, an empty scale), never zero. old: the last reading, no longer live.
// role=meter, its text the number with its unit; unknown, it is role=img (a meter must have a value) named "label: no reading".
import { el, put, putAttr, svg } from './dom.js';
import { describe, fail } from './errors.js';

const R = 40, SPAN = 240, FROM = 150; // degrees clockwise from three o'clock
/** @param {number} f @param {number} r */
const at = (f, r) => {
  const a = ((FROM + SPAN * f) * Math.PI) / 180;
  return `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`;
};
/** @param {number} a @param {number} b @param {number} r */
const arc = (a, b, r) => `M ${at(a, r)} A ${r} ${r} 0 ${(b - a) * SPAN > 180 ? 1 : 0} 1 ${at(b, r)}`;

/** @param {{ label: string, unit?: string, min?: number, max: number, warn?: number | null, bad?: number | null, digits?: number, center?: SVGElement | null }} o
 *  @returns {{ root: HTMLDivElement, set: (value: number | null | undefined, o?: { old?: boolean, rest?: string }) => void }} */
export function dial({ label, unit = '', min = 0, max, warn = null, bad = null, digits = 0, center = null }) {
  if (typeof label !== 'string' || label === '') throw fail('dial()', `label must be a non-empty string, got ${describe(label)}`, "e.g. dial({ label: 'Temperature', unit: '°C', max: 90 })");
  if (!(Number.isFinite(max) && max > min)) throw fail(`dial("${label}")`, `max must be a number above min (${min}), got ${describe(max)}`, 'e.g. max: 90');
  /** @param {number} v */
  const part = (v) => Math.min(1, Math.max(0, (v - min) / (max - min)));
  const face = svg('svg', { viewBox: '0 0 100 84', 'aria-hidden': 'true' });
  const fill = svg('path', { class: 'dial-fill', d: arc(0, 1, R), pathLength: 100 });
  const number = svg('text', { class: 'dial-number', x: 50, y: center ? 79 : 56 }), words = svg('text', { class: 'dial-unit', x: 50, y: 70 });
  face.append(svg('path', { class: 'dial-track', d: arc(0, 1, R) }));
  if (warn !== null) face.append(svg('path', { class: 'dial-zone warn', d: arc(part(warn), bad === null ? 1 : part(bad), R + 6) }));
  if (bad !== null) face.append(svg('path', { class: 'dial-zone bad', d: arc(part(bad), 1, R + 6) }));
  face.append(fill, number);
  if (center) face.append(center);
  else if (unit) {
    words.textContent = unit;
    face.append(words);
  }
  const root = el('div', { class: center ? 'dial centered' : 'dial', role: 'meter', 'aria-label': label, 'aria-valuemin': String(min), 'aria-valuemax': String(max) },
    face, el('span', { class: 'dial-label', 'aria-hidden': 'true' }, label));
  /** `rest`: a word in place of the reading, grey: nothing is wrong and there is nothing to read.
   * @type {(value: number | null | undefined, o?: { old?: boolean, rest?: string }) => void} */
  const set = (value, { old = false, rest = '' } = {}) => {
    const known = !rest && typeof value === 'number' && Number.isFinite(value);
    const text = known ? value.toFixed(digits) : rest || '—', f = known ? part(value) : 0;
    words.toggleAttribute('hidden', !!rest);
    put(number, center && known ? `${text} ${unit}` : text);
    fill.setAttribute('stroke-dasharray', f > 0.004 ? `${(f * 100).toFixed(1)} 200` : '0 200');
    fill.toggleAttribute('hidden', f <= 0.004); // a round end would still draw a dot
    root.dataset.level = !known ? 'unknown' : bad !== null && value >= bad ? 'bad' : warn !== null && value >= warn ? 'warn' : '';
    root.classList.toggle('old', old);
    putAttr(root, 'aria-valuenow', known ? String(Math.min(max, Math.max(min, value))) : null);
    putAttr(root, 'aria-valuemin', known ? String(min) : null);
    putAttr(root, 'aria-valuemax', known ? String(max) : null);
    putAttr(root, 'aria-valuetext', known ? `${text} ${unit}`.trim() : null);
    putAttr(root, 'role', known ? 'meter' : 'img');
    putAttr(root, 'aria-label', known ? label : `${label}: ${rest || 'no reading'}`);
  };
  set(null);
  return { root, set };
}
