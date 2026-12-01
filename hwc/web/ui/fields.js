// The labelled fields: a drop-down (select), a checkbox, a text box (textField). Each takes a label: a string (visible: the field's
// wrapper, label.field or label.check, with the text as its caption), or { text, hidden: true } (no visible label: the control is BARE,
// with no wrapper and no cell, so it sits in a caller's row as its own grid item; root is the input or select, and it carries
// aria-label = text, labelOf below). The bare control takes the caller's attrs and classes directly, and lock and retitle act on it.
// Each takes attrs (the control's: class, id, aria-*, data-*; the kit's own keys win; no on* listeners: checkAttrs). The number box
// (number.js) and the slider (slider.js) take the same label and attrs.
// select(label, list, value, onChange, opts): list is [[value, text]], onChange(value) on a pick, with the option's own value (get()
// gives the same). value (or set) null = none chosen; a value that is not one of the options throws, naming it and listing them. set()
// paints without firing. options(list, fallback) replaces the options, keeping the chosen value when it is still one of them, else the
// fallback (null: none). options() may change get() silently (no onChange fires): the caller owns that state. Two values that are the
// same text throw. A change with no option chosen (an empty list) fires nothing. opts: { attrs } (the select element).
// checkbox(label, checked, onChange, opts): onChange(checked) on each toggle (null or absent: none); set(v) paints without firing;
// checked and set(v) must be true or false. opts: { attrs } (the input element).
// textField({ label, value, placeholder, onInput, onChange, attrs, type: 'text' | 'search' }): a text box (type 'text' by default).
// onInput(text) on each input; onChange(text) on change, only when the text differs from the last committed one (the value given, set(),
// or the last onChange). set(text) paints and commits without firing (no fire); get() is the text. attrs: the input (the kit's
// placeholder and type win over attrs of the same name). lock(why) = native disabled; retitle(title) sets the own title.
import { el, checkAttrs, isPlain, ownAttrs } from './dom.js';
import { describe, fail } from './errors.js';
import { checkTitle, lockArg, lockNode, retitleNode } from './lock.js';
import { checkFn } from './value.js';

/** @typedef {{ text: string, hidden: boolean }} Label */

// a label as the fields take it: a string (visible) or { text, hidden }; anything else throws naming the field, with its fix
/** @param {string} who @param {unknown} label @returns {Label} */
export function labelOf(who, label) {
  if (typeof label === 'string') return { text: label, hidden: false };
  if (isPlain(label)) {
    const { text, hidden } = /** @type {{ text?: unknown, hidden?: unknown }} */ (label);
    if (typeof text === 'string' && text !== '' && typeof hidden === 'boolean') return { text, hidden };
  }
  throw fail(who, `label must be a string or { text, hidden }, got ${describe(label)}`, 'e.g. label: { text: "Speed", hidden: true }');
}

// the visible caption of a field: a span with the text, or none when the label is hidden (the bare control has no wrapper)
/** @param {Label} lab */
export const captionOf = (lab) => (lab.hidden ? null : el('span', {}, lab.text));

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

/**
 * @param {string | { text: string, hidden: boolean }} label
 * @param {Array<[string | number, string]>} list
 * @param {string | number | null} [value]
 * @param {((v: string | number) => void) | null} [onChange]
 * @param {{ attrs?: Record<string, any> } | null} [opts]
 * @returns {{ root: HTMLLabelElement | HTMLSelectElement, get: () => string | number | null, set: (v: string | number | null) => void,
 *   options: (next: Array<[string | number, string]>, fallback?: string | number | null) => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function select(label, list, value = null, onChange = null, opts = null) {
  const lab = labelOf('select()', label);
  const who = `select("${lab.text}")`;
  if (!Array.isArray(list) || !list.every(isPair)) {
    throw fail(who, `list must be an array of [value, text] pairs, got ${describe(list)}`, 'e.g. select("run", [["a", "Alpha"]])');
  }
  checkFn(who, 'onChange', onChange, 'e.g. select("run", [["a", "Alpha"]], "a", (name) => open(name))');
  if (opts != null && !isPlain(opts)) throw fail(who, `the fifth argument must be an options object, got ${describe(opts)}`, "e.g. { attrs: { class: 'mini' } }");
  const attrs = opts?.attrs ?? null;
  checkAttrs(who, attrs, 'onChange', 'attrs');
  let items = keyed(who, list); // the option's text value -> its own value
  const s = el('select', ownAttrs(attrs, {
    'aria-label': lab.hidden ? lab.text : null,
    onchange: () => {
      const v = items.get(s.value);
      if (v !== undefined) onChange?.(/** @type {string | number} */ (v));
    },
  }), ...options(list));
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
    root: lab.hidden ? s : el('label', { class: 'field' }, captionOf(lab), s),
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

/**
 * @param {string | { text: string, hidden: boolean }} label
 * @param {boolean} checked
 * @param {((checked: boolean) => void) | null} [onChange]
 * @param {{ attrs?: Record<string, any> } | null} [opts]
 */
export function checkbox(label, checked, onChange = null, opts = null) {
  const lab = labelOf('checkbox()', label);
  const who = `checkbox("${lab.text}")`;
  if (typeof checked !== 'boolean') throw fail(who, `checked must be true or false, got ${describe(checked)}`, `e.g. checkbox("${lab.text}", false)`);
  checkFn(who, 'onChange', onChange, `e.g. checkbox("${lab.text}", false, (on) => save(on))`);
  if (opts != null && !isPlain(opts)) throw fail(who, `the fourth argument must be an options object, got ${describe(opts)}`, "e.g. { attrs: { id: 'cb1' } }");
  const attrs = opts?.attrs ?? null;
  checkAttrs(who, attrs, 'onChange', 'attrs');
  const c = el('input', ownAttrs(attrs, { type: 'checkbox', 'aria-label': lab.hidden ? lab.text : null, onchange: () => onChange?.(c.checked) }));
  c.checked = checked;
  return {
    root: lab.hidden ? c : el('label', { class: 'check' }, c, lab.text),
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

/**
 * @param {{ label: string | { text: string, hidden: boolean }, value?: string, placeholder?: string | null, onInput?: ((text: string) => void) | null,
 *   onChange?: ((text: string) => void) | null, attrs?: Record<string, any> | null, type?: 'text' | 'search' }} o
 * @returns {{ root: HTMLLabelElement | HTMLInputElement, input: HTMLInputElement, get: () => string, set: (text: string) => void,
 *   lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function textField({ label, value = '', placeholder = null, onInput = null, onChange = null, attrs = null, type = 'text' }) {
  const lab = labelOf('textField()', label);
  const who = `textField("${lab.text}")`;
  if (typeof value !== 'string') throw fail(who, `value must be a string, got ${describe(value)}`, `e.g. textField({ label: "${lab.text}", value: "a1" })`);
  if (placeholder != null && typeof placeholder !== 'string') {
    throw fail(who, `placeholder must be a string or null, got ${describe(placeholder)}`, `e.g. placeholder: "run-2"`);
  }
  if (type !== 'text' && type !== 'search') throw fail(who, `type must be 'text' or 'search', got ${describe(type)}`, "e.g. type: 'search'");
  checkFn(who, 'onInput', onInput, `e.g. textField({ label: "${lab.text}", onInput: (t) => filter(t) })`);
  checkFn(who, 'onChange', onChange, `e.g. textField({ label: "${lab.text}", onChange: (t) => save(t) })`);
  if (attrs != null && !isPlain(attrs)) throw fail(who, `attrs must be an object, got ${describe(attrs)}`, "e.g. { attrs: { 'data-k': 'name' } }");
  checkAttrs(who, attrs, 'onInput or onChange', 'attrs');
  const input = el('input', ownAttrs(attrs, { type, placeholder, 'aria-label': lab.hidden ? lab.text : null }));
  input.value = value;
  let committed = value; // the last text the host heard as settled: the value given, set()'s, or onChange's
  input.addEventListener('input', () => onInput?.(input.value));
  input.addEventListener('change', () => {
    if (input.value !== committed) { committed = input.value; onChange?.(input.value); }
  });
  return {
    root: lab.hidden ? input : el('label', { class: 'field' }, captionOf(lab), input),
    input,
    get: () => input.value,
    /** @param {string} text */
    set(text) {
      if (typeof text !== 'string') throw fail(`${who}.set()`, `text must be a string, got ${describe(text)}`, "e.g. set('run 2')");
      input.value = text;
      committed = text;
    },
    /** @param {...any} args */
    lock(...args) { lockNode(input, lockArg(who, args), `${who}.lock()`); },
    /** @param {string} title */
    retitle(title) { checkTitle(`${who}.retitle()`, title); retitleNode(input, title, `${who}.retitle()`); },
  };
}
