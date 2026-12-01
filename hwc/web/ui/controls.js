// The form controls: a button (the .btn family, or the topbar's .opt pill), a row of buttons, a select, a checkbox, a number
// box and a range-plus-number slider. Each control with a lock(why) shows its own title unless locked (lock.js).
import { el } from './dom.js';
import { lockNode } from './lock.js';

// A button: .btn with a variant (primary, danger, quiet), or the topbar's pill (.opt, variant 'pill'); size 'sm' is the small one.
/**
 * @param {string} label
 * @param {(ev: Event) => void} onClick
 * @param {{ variant?: '' | 'primary' | 'danger' | 'quiet' | 'pill', size?: '' | 'sm', title?: string }} [o]
 * @returns {HTMLButtonElement}
 */
export function button(label, onClick, { variant = '', size = '', title = '' } = {}) {
  const cls = [variant === 'pill' ? 'opt' : 'btn', variant === 'pill' ? '' : variant, size].filter(Boolean).join(' ');
  return el('button', { type: 'button', class: cls, title, onclick: onClick }, label);
}

/** @param {...(Node | string)} bs @returns {HTMLDivElement} */
export const buttons = (...bs) => el('div', { class: 'buttons' }, ...bs);

/** @param {Array<[string | number, string]>} list */
const options = (list) => list.map(([v, text]) => el('option', { value: String(v) }, text));

// A drop-down: options [[value, text]]; onChange(value) on a pick. options(list, fallback) replaces them, keeping the chosen
// value when it is still one of them. set() paints without firing.
/**
 * @param {string} label
 * @param {Array<[string | number, string]>} list
 * @param {string | number} value
 * @param {(v: string) => void} onChange
 */
export function select(label, list, value, onChange = () => {}) {
  const s = el('select', { onchange: () => onChange(s.value) }, ...options(list));
  s.value = String(value);
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), s),
    get: () => s.value,
    set: (/** @type {string | number} */ v) => { s.value = String(v); },
    /** @param {Array<[string | number, string]>} next @param {string | number} fallback */
    options(next, fallback) {
      const keep = s.value;
      s.replaceChildren(...options(next));
      s.value = next.some(([v]) => String(v) === keep) ? keep : String(fallback);
    },
    /** @param {string | null} why */
    lock: (why) => lockNode(s, why),
  };
}

// A checkbox: onChange(checked) on each toggle; set() paints without firing
/**
 * @param {string} label
 * @param {boolean} checked
 * @param {(checked: boolean) => void} [onChange]
 */
export function checkbox(label, checked, onChange = () => {}) {
  const c = el('input', { type: 'checkbox', onchange: () => onChange(c.checked) });
  c.checked = checked;
  return {
    root: el('label', { class: 'check' }, c, label),
    get: () => c.checked,
    /** @param {boolean} v */
    set: (v) => { c.checked = v; },
    /** @param {string | null} why */
    lock: (why) => lockNode(c, why),
  };
}

// A number box. onChange(x) once a typed value is committed (enter, blur); an empty or invalid entry falls back to the value
// in effect. bounds(min, max) sets the ends (the value clamped into them, not fired).
/**
 * @param {{ label: string, unit?: string, min?: number, max?: number, step?: number, value?: number, onChange?: (x: number) => void }} o
 */
export function numberField({ label, unit = '', min, max, step, value = 0, onChange = () => {} }) {
  let cur = +value;
  let lo = min ?? -Infinity, hi = max ?? Infinity;
  const clampTo = (/** @type {number} */ x) => Math.min(hi, Math.max(lo, x));
  const input = el('input', { type: 'number', min, max, step, value: String(cur), title: unit });
  input.addEventListener('change', () => {
    const raw = input.value.trim();
    const x = raw === '' ? NaN : Number(raw);
    if (Number.isFinite(x)) cur = clampTo(x);
    input.value = String(cur);
    onChange(cur);
  });
  const attr = (/** @type {string} */ k, /** @type {number | undefined} */ v) => (v == null || !Number.isFinite(v) ? input.removeAttribute(k) : input.setAttribute(k, String(v)));
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), input),
    input,
    get: () => cur,
    /** @param {number} x */
    set(x) { cur = x; input.value = String(x); },
    /** @param {number | undefined} a @param {number | undefined} b */
    bounds(a, b) {
      lo = a ?? -Infinity;
      hi = b ?? Infinity;
      attr('min', a);
      attr('max', b);
      cur = clampTo(cur);
      input.value = String(cur);
    },
    /** @param {string | null} why */
    lock: (why) => lockNode(input, why),
  };
}

// A range and a number box kept in sync. onInput(x) while dragging or typing; onChange(x) once the value settles (release,
// enter, blur); an emptied or invalid box falls back to the value in effect. limit(x) -> x' clamps a value the user asked
// for, and a clamped value is written back to both. scale {to(x) -> 0..1, from(p) -> x}: the range then runs 0..1000 through
// it (a log slider); the number box always shows the value. span(lo, hi) sets the ends anew (the value kept inside them).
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
 * @property {{ to: (x: number) => number, from: (p: number) => number } | null} [scale]
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement, set: (x: number) => void, get: () => number,
 *   span: (lo: number, hi: number) => void, lock: (why: string | null) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = () => {}, onChange = () => {}, limit = null, scale = null }) {
  let cur = +value;
  const pos = (/** @type {number} */ x) => String(scale ? Math.round(scale.to(x) * 1000) : x);
  const range = el('input', scale
    ? { type: 'range', min: 0, max: 1000, step: 1, value: pos(cur) }
    : { type: 'range', min, max, step, value: pos(cur) });
  const num = el('input', { type: 'number', min, max, step, value: String(cur), title: unit });
  const paint = (/** @type {number} */ x) => { range.value = pos(x); num.value = String(x); };
  // a value the user asked for: clamped by limit (written back to both), else the box follows a dragged range, the range a typed box
  const take = (/** @type {number} */ x, /** @type {'range' | 'num'} */ from) => {
    const y = limit ? limit(x) : x;
    if (y !== x) paint(y);
    else if (from === 'range') num.value = String(y);
    else range.value = pos(y);
    cur = y;
    onInput(y);
  };
  range.addEventListener('input', () => take(scale ? scale.from(+range.value / 1000) : +range.value, 'range'));
  range.addEventListener('change', () => onChange(cur));
  num.addEventListener('input', () => {
    const raw = num.value.trim();
    const x = raw === '' ? NaN : Number(raw);
    if (Number.isFinite(x)) take(x, 'num');
  });
  num.addEventListener('change', () => { num.value = String(cur); onChange(cur); });
  return {
    root: el('div', { class: 'row' }, el('label', { title: unit }, label), range, num),
    range,
    num,
    /** @param {number} x */
    set(x) { cur = x; paint(x); },
    get: () => cur,
    /** @param {number} lo @param {number} hi */
    span(lo, hi) {
      if (!scale) { range.setAttribute('min', String(lo)); range.setAttribute('max', String(hi)); }
      num.setAttribute('min', String(lo));
      num.setAttribute('max', String(hi));
      cur = Math.min(hi, Math.max(lo, cur));
      paint(cur);
    },
    /** @param {string | null} why */
    lock(why) { lockNode(range, why); lockNode(num, why); },
  };
}
