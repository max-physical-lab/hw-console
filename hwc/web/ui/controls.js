// The form controls: a button (the .btn family, or the topbar's .opt pill), a row of buttons, a select, a checkbox, a number
// box and a range-plus-number slider. Each control takes lock(why) (lock.js): true = disabled with its own title kept,
// a string = disabled with that reason as its title, false/null = enabled.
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
    /** @param {boolean | string | null} why */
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
    /** @param {boolean | string | null} why */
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
    /** @param {boolean | string | null} why */
    lock: (why) => lockNode(input, why),
  };
}

// decimals of a step: '0.01' -> 2, '5' -> 0, '1e-7' -> 7
/** @param {number} step */
const decimalsOf = (step) => { const [m, e] = String(step).split('e-'); return (m.split('.')[1] ?? '').length + (e ? +e : 0); };

// A range and a number box kept in sync.
// - onInput(x) while dragging or typing; onChange(x) once the value settles (release, enter, blur); an emptied or invalid box
//   falls back to the value in effect.
// - Every value the user asks for is quantized to step (a multiple of step from 0, to step's decimals), clamped to
//   [min, max], then given to limit(x) -> x' (the host's own clamp; its result is taken as it is). onInput gets that value.
// - The range shows it at once (a limit's change moves the dragged thumb; a quantized value does not, so a drag never sticks);
//   a typed box keeps its text until the entry settles, then shows the value in effect (both inputs agree from then on).
// - scale: (lo, hi) => {to(x) -> 0..1, from(p) -> x}, a function of the ends: it is evaluated for min and max at construction
//   and again on span(lo, hi). With a scale the range is always 0..1000 through it (a log slider: the range's 1000 steps are the
//   grid, the value is never rounded by the range itself); the box shows the value.
// - span(lo, hi) sets the ends anew: the value kept inside them, both inputs repainted, nothing fired.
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
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement, set: (x: number) => void, get: () => number,
 *   span: (lo: number, hi: number) => void, lock: (why: boolean | string | null) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = () => {}, onChange = () => {}, limit = null, scale = null }) {
  let lo = min, hi = max;
  let map = scale ? scale(lo, hi) : null;
  let cur = +value;
  const quant = step != null && step > 0 ? (/** @type {number} */ x) => +(Math.round(x / step) * step).toFixed(decimalsOf(step)) : (/** @type {number} */ x) => x;
  const clampTo = (/** @type {number} */ x) => Math.min(hi, Math.max(lo, x));
  const pos = (/** @type {number} */ x) => String(map ? Math.min(1000, Math.max(0, Math.round(map.to(x) * 1000))) : x);
  const range = el('input', map
    ? { type: 'range', min: 0, max: 1000, step: 1, value: pos(cur), 'aria-label': label }
    : { type: 'range', min, max, step, value: pos(cur), 'aria-label': label });
  const num = el('input', { type: 'number', min, max, step, value: String(cur), title: unit, 'aria-label': `${label} value` });
  const paint = (/** @type {number} */ x) => { range.value = pos(x); num.value = String(x); };
  /** @param {number} x the raw value the user asked for @param {'range' | 'num'} from */
  const take = (x, from) => {
    const q = clampTo(quant(x));
    const y = limit ? limit(q) : q;
    cur = y;
    if (from === 'range') {
      num.value = String(y); // the box follows a dragged range; the range stays under the thumb unless limit moved it
      if (y !== q) range.value = pos(y);
    } else {
      range.value = pos(y); // a typed value: the range follows, the box keeps its text until it settles
    }
    onInput(y);
  };
  range.addEventListener('input', () => take(map ? map.from(+range.value / 1000) : +range.value, 'range'));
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
    /** @param {number} a @param {number} b */
    span(a, b) {
      lo = a;
      hi = b;
      if (scale) map = scale(lo, hi);
      else { range.setAttribute('min', String(lo)); range.setAttribute('max', String(hi)); }
      num.setAttribute('min', String(lo));
      num.setAttribute('max', String(hi));
      cur = clampTo(cur);
      paint(cur);
    },
    /** @param {boolean | string | null} why */
    lock(why) { lockNode(range, why); lockNode(num, why); },
  };
}
