// The form controls: a button (the .btn family, or the topbar's pill: .opt), a toggle (a button with aria-pressed), a row of buttons,
// a drop-down, a checkbox. The number box (number.js) and the slider (slider.js) are re-exported here: one module for a page's controls.
// The API shape (index.js): a simple builder is positional, label first (button, select, checkbox); button's third argument is its
// options object; toggle takes one options object. Each control takes lock(why) (lock.js, exactly one argument) and retitle(title)
// (a string): lock true = locked with its own title kept, a string = locked with that reason (its title, and for a button the
// reason aria-describedby names, a node outside the control: lock.js), false/null = unlocked. A button returns the bare node (no lock or retitle method): lock
// it with lockNode(node, why) and retitle it with retitle(node, title), which the kit exports. A button locked is aria-disabled and
// still focusable; its click is swallowed (lock.js). A listener (onClick, onChange) may be null or absent (no listener); anything else
// must be a function.
import { el, isNode, isPlain, checkAttrs } from './dom.js';
import { describe, fail } from './errors.js';
import { checkTitle, clickGuard, lockArg, lockNode, retitleNode } from './lock.js';
import { checkFn } from './value.js';

export { numberField } from './number.js';
export { slider, logScale } from './slider.js';

const VARIANTS = ['', 'primary', 'danger', 'quiet'];
const SHAPES = ['btn', 'pill'];
const SIZES = ['', 'sm'];

// A button: .btn with a variant ('' | 'primary' | 'danger' | 'quiet') and size ('' | 'sm'); shape 'pill' is the topbar's .opt,
// which takes variant '' or 'danger'. opts (an object, or none): title (a string, or null; or attrs.title); attrs, passed to the
// element (aria-label, data-*; its class is appended to the kit's; the kit's type wins). label: a non-empty string, or a node (an
// icon and its text). onClick(ev), or null for no listener; a locked button does not call it.
/**
 * @param {string | Node} label
 * @param {((ev: Event) => void) | null} onClick
 * @param {{ variant?: '' | 'primary' | 'danger' | 'quiet', shape?: 'btn' | 'pill', size?: '' | 'sm', title?: string | null, attrs?: Record<string, any> } | null} [opts]
 * @returns {HTMLButtonElement}
 */
export function button(label, onClick, opts) {
  const who = typeof label === 'string' ? `button("${label}")` : 'button';
  if (!(typeof label === 'string' ? label !== '' : isNode(label))) {
    throw fail(who, `label must be a non-empty string or a node, got ${describe(label)}`, 'e.g. button("Go", () => save())');
  }
  if (opts != null && !isPlain(opts)) {
    throw fail(who, `the third argument must be an options object, got ${describe(opts)}`, "e.g. { variant: 'primary' }");
  }
  const { variant = '', shape = 'btn', size = '', title = '', attrs = null } = opts ?? {};
  if (!SIZES.includes(size)) throw fail(who, `size must be '' or 'sm', got ${describe(size)}`, "e.g. { size: 'sm' }");
  if (title !== null && typeof title !== 'string') throw fail(who, `title must be a string or null, got ${describe(title)}`, "e.g. { title: 'Save the run' }");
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
  const node = el('button', { ...attrs, type: 'button', class: cls, title: title || attrs?.title || null }, label);
  // the one click path: a locked button (aria-disabled) swallows its click, which is also what a keyboard press makes
  if (onClick) node.addEventListener('click', clickGuard(node, onClick));
  return node;
}

/** @param {...(Node | string)} bs @returns {HTMLDivElement} */
export const buttons = (...bs) => el('div', { class: 'buttons' }, ...bs);

// A toggle: a button with aria-pressed (the .btn[aria-pressed] / .opt[aria-pressed] look). A click flips it and calls onChange(pressed)
// with the new state; set(pressed) paints without firing. label is a non-empty string or a node; the other options are button's.
/**
 * @param {{ label: string | Node, pressed?: boolean, onChange?: ((pressed: boolean) => void) | null, variant?: '' | 'primary' | 'danger' | 'quiet',
 *   shape?: 'btn' | 'pill', size?: '' | 'sm', title?: string | null, attrs?: Record<string, any> }} o
 * @returns {{ root: HTMLButtonElement, get: () => boolean, set: (pressed: boolean) => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function toggle({ label, pressed = false, onChange = null, variant, shape, size, title, attrs }) {
  const who = typeof label === 'string' ? `toggle("${label}")` : 'toggle';
  if (!(typeof label === 'string' ? label !== '' : isNode(label))) {
    throw fail(who, `label must be a non-empty string or a node, got ${describe(label)}`, 'e.g. toggle({ label: "Hold" })');
  }
  if (typeof pressed !== 'boolean') throw fail(who, `pressed must be true or false, got ${describe(pressed)}`, 'e.g. toggle({ label: "Hold", pressed: false })');
  checkFn(who, 'onChange', onChange, 'e.g. toggle({ label: "Hold", onChange: (on) => save(on) })');
  let on = pressed;
  const paint = () => node.setAttribute('aria-pressed', String(on));
  const node = button(/** @type {string} */ (label), () => { on = !on; paint(); onChange?.(on); }, { variant, shape, size, title, attrs });
  paint();
  return {
    root: node,
    get: () => on,
    /** @param {boolean} v */
    set(v) {
      if (typeof v !== 'boolean') throw fail(`${who}.set()`, `pressed must be true or false, got ${describe(v)}`, 'e.g. set(true)');
      on = v;
      paint();
    },
    /** @param {...any} args */
    lock(...args) { lockNode(node, lockArg(who, args), `${who}.lock()`); },
    /** @param {string} t */
    retitle(t) { checkTitle(`${who}.retitle()`, t); retitleNode(node, t, `${who}.retitle()`); },
  };
}

// a pair of an option: [value, text], the value a string or a number, the text a string
/** @param {unknown} p */
const isPair = (p) => Array.isArray(p) && p.length === 2 && (typeof p[0] === 'string' || typeof p[0] === 'number') && typeof p[1] === 'string';

/** @param {Array<[string | number, string]>} list */
const options = (list) => list.map(([v, text]) => el('option', { value: String(v) }, text));

// the option values as text -> the value. Two values that are the same text (1 and "1") are one option in the DOM: refused, naming it.
/** @param {string} who @param {Array<[string | number, string]>} list */
const keyed = (who, list) => {
  const items = new Map();
  for (const [v] of list) {
    if (items.has(String(v))) throw fail(who, `option value ${describe(String(v))} is listed twice`, 'give each option its own value, e.g. [["a", "Alpha"], ["b", "Beta"]]');
    items.set(String(v), v);
  }
  return items;
};

// A drop-down: options [[value, text]]; onChange(value) on a pick, with the option's own value (get() gives the same). value (or
// set) null = none chosen; a value that is not one of the options throws, naming it and listing them. get() gives the option's own
// value (a number stays a number). set() paints without firing. options(list, fallback) replaces the options, keeping the chosen
// value when it is still one of them, else the fallback (null: none). options() may change get() silently (no onChange fires): the
// caller owns that state, and the fallback is what it gets when the choice is gone. Two values that are the same text throw. A change
// with no option chosen (an empty list) fires nothing.
/**
 * @param {string} label
 * @param {Array<[string | number, string]>} list
 * @param {string | number | null} [value]
 * @param {((v: string | number) => void) | null} [onChange]
 * @returns {{ root: HTMLLabelElement, get: () => string | number | null, set: (v: string | number | null) => void,
 *   options: (next: Array<[string | number, string]>, fallback?: string | number | null) => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function select(label, list, value = null, onChange = null) {
  const who = `select("${label}")`;
  if (!Array.isArray(list) || !list.every(isPair)) {
    throw fail(who, `list must be an array of [value, text] pairs, got ${describe(list)}`, 'e.g. select("run", [["a", "Alpha"]])');
  }
  checkFn(who, 'onChange', onChange, 'e.g. select("run", [["a", "Alpha"]], "a", (name) => open(name))');
  let items = keyed(who, list); // the option's text value -> its own value
  const s = el('select', {
    onchange: () => {
      const v = items.get(s.value);
      if (v !== undefined) onChange?.(/** @type {string | number} */ (v));
    },
  }, ...options(list));
  /** @param {string | number | null} v @param {string} at */
  const choose = (v, at) => {
    if (v == null) { s.selectedIndex = -1; return; }
    if (!items.has(String(v))) {
      throw fail(at, `value must be one of the options (${[...items.keys()].join(', ') || 'none'}), got ${describe(v)}`, 'pass one of those, or null for none');
    }
    s.value = String(v);
  };
  choose(value, who);
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), s),
    get: () => (s.selectedIndex < 0 ? null : /** @type {string | number} */ (items.get(s.value))),
    /** @param {string | number | null} v */
    set: (v) => choose(v, `${who}.set()`),
    /** @param {Array<[string | number, string]>} next @param {string | number | null} [fallback] */
    options(next, fallback = null) {
      if (!Array.isArray(next) || !next.every(isPair)) {
        throw fail(`${who}.options()`, `list must be an array of [value, text] pairs, got ${describe(next)}`, 'e.g. options([["a", "Alpha"]])');
      }
      const nextItems = keyed(`${who}.options()`, next);
      if (fallback != null && !nextItems.has(String(fallback))) {
        throw fail(`${who}.options()`, `fallback must be one of the new options (${[...nextItems.keys()].join(', ') || 'none'}), got ${describe(fallback)}`,
          'pass one of those, or null for none');
      }
      const keep = s.selectedIndex < 0 ? null : s.value;
      items = nextItems;
      s.replaceChildren(...options(next));
      if (keep != null && items.has(keep)) s.value = keep;
      else choose(fallback, `${who}.options()`);
    },
    /** @param {...any} args */
    lock(...args) { lockNode(s, lockArg(who, args), `${who}.lock()`); },
    /** @param {string} title */
    retitle(title) { retitleNode(s, title, `${who}.retitle()`); },
  };
}

// A checkbox: onChange(checked) on each toggle (null or absent: none); set() paints without firing. checked and set(v) must be
// true or false.
/**
 * @param {string} label
 * @param {boolean} checked
 * @param {((checked: boolean) => void) | null} [onChange]
 */
export function checkbox(label, checked, onChange = null) {
  const who = `checkbox("${label}")`;
  if (typeof checked !== 'boolean') throw fail(who, `checked must be true or false, got ${describe(checked)}`, `e.g. checkbox("${label}", false)`);
  checkFn(who, 'onChange', onChange, `e.g. checkbox("${label}", false, (on) => save(on))`);
  const c = el('input', { type: 'checkbox', onchange: () => onChange?.(c.checked) });
  c.checked = checked;
  return {
    root: el('label', { class: 'check' }, c, label),
    get: () => c.checked,
    /** @param {boolean} v */
    set(v) {
      if (typeof v !== 'boolean') throw fail(`${who}.set()`, `value must be true or false, got ${describe(v)}`, 'e.g. set(true)');
      c.checked = v;
    },
    /** @param {...any} args */
    lock(...args) { lockNode(c, lockArg(who, args), `${who}.lock()`); },
    /** @param {string} title */
    retitle(title) { retitleNode(c, title, `${who}.retitle()`); },
  };
}
