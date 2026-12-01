// The form controls: a button (the .btn family, or the topbar's pill: .opt), a row of buttons, a drop-down, a checkbox. The
// number box (number.js) and the slider (slider.js) are re-exported here: one module for a page's controls.
// The API shape (index.js): a simple builder is positional, label first (button, select, checkbox); button's third argument
// is its options object. Each control takes lock(why) (lock.js): true = disabled with its own title kept, a string = disabled
// with that reason as its title, false/null = enabled. A button returns the bare node (no lock method): lock it with
// lockNode(node, why), which the kit exports.
import { el, isPlain, checkAttrs } from './dom.js';
import { describe, fail } from './errors.js';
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
    throw fail(who, `the third argument must be an options object, got ${describe(opts)}`, "e.g. { variant: 'primary' }");
  }
  const { variant = '', shape = 'btn', size = '', title = '', attrs = null } = opts ?? {};
  if (variant === /** @type {string} */ ('pill')) {
    throw fail(who, `variant must be '', 'primary', 'danger' or 'quiet', got "pill"`, 'the pill is a shape now: { shape: "pill" }');
  }
  if (!VARIANTS.includes(variant)) throw fail(who, `variant must be '', 'primary', 'danger' or 'quiet', got ${describe(variant)}`, "e.g. { variant: 'primary' }");
  if (!SHAPES.includes(shape)) throw fail(who, `shape must be 'btn' or 'pill', got ${describe(shape)}`, "e.g. { shape: 'pill' }");
  if (shape === 'pill' && variant !== '' && variant !== 'danger') {
    throw fail(who, `shape "pill" takes variant "" or "danger", got "${variant}"`, `shape "btn" for a ${variant} button`);
  }
  if (onClick != null && typeof onClick !== 'function') {
    throw fail(who, `onClick must be a function or null, got ${describe(onClick)}`, 'e.g. button("Go", () => save())');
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
// one of the options throws, naming it and listing them. set() paints without firing. options(list, fallback) replaces the
// options, keeping the chosen value when it is still one of them, else the fallback (null: none). options() may change get()
// silently (no onChange fires): the caller owns that state, and the fallback is what it gets when the choice is gone.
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
      throw fail(at, `value must be one of the options (${ids.join(', ') || 'none'}), got ${describe(v)}`, 'pass one of those, or null for none');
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
        throw fail(`${who}.options()`, `fallback must be one of the new options (${nextIds.join(', ') || 'none'}), got ${describe(fallback)}`,
          'pass one of those, or null for none');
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

// A checkbox: onChange(checked) on each toggle; set() paints without firing. checked and set(v) must be true or false.
/**
 * @param {string} label
 * @param {boolean} checked
 * @param {(checked: boolean) => void} [onChange]
 */
export function checkbox(label, checked, onChange = () => {}) {
  const who = `checkbox("${label}")`;
  if (typeof checked !== 'boolean') throw fail(who, `checked must be true or false, got ${describe(checked)}`, `e.g. checkbox("${label}", false)`);
  const c = el('input', { type: 'checkbox', onchange: () => onChange(c.checked) });
  c.checked = checked;
  return {
    root: el('label', { class: 'check' }, c, label),
    get: () => c.checked,
    /** @param {boolean} v */
    set(v) {
      if (typeof v !== 'boolean') throw fail(`${who}.set()`, `value must be true or false, got ${describe(v)}`, 'e.g. set(true)');
      c.checked = v;
    },
    /** @param {boolean | string | null} why */
    lock: (why) => lockNode(c, why),
  };
}
