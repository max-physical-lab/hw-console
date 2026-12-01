// The form controls: a button (the .btn family, or the topbar's pill: .opt), a row of buttons, a drop-down, a checkbox.
// The number box (number.js) and the slider (slider.js) are re-exported here: one module for a page's controls.
// Each control takes lock(why) (lock.js): true = disabled with its own title kept, a string = disabled with that reason as
// its title, false/null = enabled.
import { el, describe, isPlain } from './dom.js';
import { lockNode } from './lock.js';

export { numberField } from './number.js';
export { slider, logScale } from './slider.js';

// A button: .btn with a variant (primary, danger, quiet), or the topbar's pill (.opt, variant 'pill'); size 'sm' is the small one.
// opts (an object, or none): title; attrs, passed to the element (aria-label, data-*); the kit's own type and class win.
/**
 * @param {string} label
 * @param {(ev: Event) => void} onClick
 * @param {{ variant?: '' | 'primary' | 'danger' | 'quiet' | 'pill', size?: '' | 'sm', title?: string, attrs?: Record<string, any> } | null} [opts]
 * @returns {HTMLButtonElement}
 */
export function button(label, onClick, opts) {
  if (opts != null && !isPlain(opts)) {
    throw new Error(`button("${label}"): the third argument is an options object, e.g. { variant: 'primary' }, not ${describe(opts)}`);
  }
  const { variant = '', size = '', title = '', attrs = null } = opts ?? {};
  if (attrs != null && !isPlain(attrs)) {
    throw new Error(`button("${label}"): attrs is an object like { 'aria-label': 'Close' }, not ${describe(attrs)}`);
  }
  const cls = [variant === 'pill' ? 'opt' : 'btn', variant === 'pill' ? '' : variant, size].filter(Boolean).join(' ');
  return el('button', { ...attrs, type: 'button', class: cls, title: title || attrs?.title || '', onclick: onClick }, label);
}

/** @param {...(Node | string)} bs @returns {HTMLDivElement} */
export const buttons = (...bs) => el('div', { class: 'buttons' }, ...bs);

/** @param {Array<[string | number, string]>} list */
const options = (list) => list.map(([v, text]) => el('option', { value: String(v) }, text));

// A drop-down: options [[value, text]]; onChange(value) on a pick. value (or set) null = none chosen; a value that is not
// one of the options throws, naming it and listing them. options(list, fallback) replaces them, keeping the chosen value
// when it is still one of them, else the fallback (null: none). set() paints without firing.
/**
 * @param {string} label
 * @param {Array<[string | number, string]>} list
 * @param {string | number | null} [value]
 * @param {(v: string) => void} [onChange]
 */
export function select(label, list, value = null, onChange = () => {}) {
  const who = `select("${label}")`;
  const s = el('select', { onchange: () => onChange(s.value) }, ...options(list));
  let ids = list.map(([v]) => String(v));
  /** @param {string | number | null} v @param {string} at */
  const choose = (v, at) => {
    if (v == null) { s.selectedIndex = -1; return; }
    if (!ids.includes(String(v))) {
      throw new Error(`${at}: value ${describe(String(v))} is not one of the options (${ids.join(', ') || 'none'}); pass one of those, or null for none`);
    }
    s.value = String(v);
  };
  choose(value, who);
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), s),
    get: () => (s.selectedIndex < 0 ? null : s.value),
    /** @param {string | number | null} v */
    set: (v) => choose(v, `${who}.set()`),
    /** @param {Array<[string | number, string]>} next @param {string | number | null} [fallback] */
    options(next, fallback = null) {
      const nextIds = next.map(([v]) => String(v));
      if (fallback != null && !nextIds.includes(String(fallback))) {
        throw new Error(`${who}.options(): fallback ${describe(String(fallback))} is not in the new list (${nextIds.join(', ') || 'none'}); pass one of those, or null for none`);
      }
      const keep = s.selectedIndex < 0 ? null : s.value;
      ids = nextIds;
      s.replaceChildren(...options(next));
      if (keep != null && nextIds.includes(keep)) s.value = keep;
      else choose(fallback, `${who}.options()`);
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
