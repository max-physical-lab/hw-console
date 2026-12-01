// The form controls: a button (the .btn family, or the topbar's pill: .opt), a row of buttons, a drop-down, a checkbox.
// The number box (number.js) and the slider (slider.js) are re-exported here: one module for a page's controls.
// Each control takes lock(why, hint) (lock.js): true = disabled with its own title kept, a string = disabled with that reason
// as its title (and written into hint, when given), false/null = enabled. A button returns the bare node (no lock method):
// lock it with lockNode(node, why, hint), which the kit exports.
import { el, describe, isPlain, checkAttrs } from './dom.js';
import { lockNode } from './lock.js';

export { numberField } from './number.js';
export { slider, logScale } from './slider.js';

const VARIANTS = ['', 'primary', 'danger', 'quiet'];
const SHAPES = ['btn', 'pill'];

// A button: .btn with a variant ('' | 'primary' | 'danger' | 'quiet') and size ('' | 'sm'); shape 'pill' is the topbar's .opt,
// which takes variant '' or 'danger'. opts (an object, or none): title (or attrs.title); attrs, passed to the element (aria-label,
// data-*; its class is appended to the kit's; the kit's type wins). label: text, or a node (an icon and its text). onClick(ev),
// or null for no listener.
/**
 * @param {string | Node} label
 * @param {((ev: Event) => void) | null} onClick
 * @param {{ variant?: '' | 'primary' | 'danger' | 'quiet', shape?: 'btn' | 'pill', size?: '' | 'sm', title?: string, attrs?: Record<string, any> } | null} [opts]
 * @returns {HTMLButtonElement}
 */
export function button(label, onClick, opts) {
  const who = typeof label === 'string' ? `button("${label}")` : 'button(node)';
  if (opts != null && !isPlain(opts)) {
    throw new Error(`${who}: the third argument is an options object, e.g. { variant: 'primary' }, not ${describe(opts)}`);
  }
  const { variant = '', shape = 'btn', size = '', title = '', attrs = null } = opts ?? {};
  if (variant === /** @type {string} */ ('pill')) throw new Error(`${who}: variant "pill" is now shape "pill"; fix: { shape: "pill" }`);
  if (!VARIANTS.includes(variant)) throw new Error(`${who}: variant must be '', 'primary', 'danger' or 'quiet', not ${describe(variant)}`);
  if (!SHAPES.includes(shape)) throw new Error(`${who}: shape must be 'btn' or 'pill', not ${describe(shape)}`);
  if (shape === 'pill' && variant !== '' && variant !== 'danger') {
    throw new Error(`${who}: shape "pill" takes variant "" or "danger", not "${variant}"; fix: use shape "btn" for a ${variant} button`);
  }
  if (onClick != null && typeof onClick !== 'function') {
    throw new Error(`${who}: onClick must be a function or null, got ${describe(onClick)}. e.g. button("Go", () => save())`);
  }
  checkAttrs(who, attrs, 'the onClick argument');
  const own = [shape === 'pill' ? 'opt' : 'btn', variant, size].filter(Boolean).join(' ');
  const cls = [own, attrs?.class].filter(Boolean).join(' ');
  return el('button', { ...attrs, type: 'button', class: cls, title: title || attrs?.title || null, onclick: onClick }, label);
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
    /** @param {boolean | string | null} why @param {HTMLElement | null} [hint] */
    lock: (why, hint = null) => lockNode(s, why, hint),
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
    /** @param {boolean | string | null} why @param {HTMLElement | null} [hint] */
    lock: (why, hint = null) => lockNode(c, why, hint),
  };
}
