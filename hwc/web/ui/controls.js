// The button family: a button (the .btn family, or the topbar's pill: .opt), a toggle (a button that holds a state: toggle({ state: 'pressed' | 'checked' | 'expanded', controls, … }), i.e. aria-pressed,
// aria-checked on a menuitemcheckbox, or aria-expanded on a disclosure; state 'checked' is valid only inside a role=menu, so the page puts
// that toggle in one: the kit cannot enforce it on a detached node), a row of buttons. The fields (select, checkbox, textField: fields.js) and the number box (number.js) and the slider
// (slider.js) are re-exported here: one module for a page's controls.
// The API shape (index.js): a simple builder is positional, label first (button, select, checkbox); button's third argument is its
// options object; toggle takes one options object. Each control takes lock(why) (lock.js, exactly one argument) and retitle(title)
// (a string): lock true = locked with its own title kept, a string = locked with that reason (its title, and for a button the
// reason aria-describedby names, a node outside the control: lock.js), false/null = unlocked. A button returns the bare node (no lock or
// retitle method): lock it with lockNode(node, why) and retitle it with retitle(node, title), which the kit exports. A button locked is
// aria-disabled and still focusable; its click is swallowed (lock.js). A listener (onClick, onChange) may be null or absent (no
// listener); anything else must be a function.
import { el, isNode, isPlain, checkAttrs, ownAttrs } from './dom.js';
import { describe, fail } from './errors.js';
import { checkTitle, clickGuard, lockArg, lockNode, retitleNode } from './lock.js';
import { checkFn } from './value.js';

export { numberField } from './number.js';
export { slider, logScale } from './slider.js';
export { select, checkbox, textField } from './fields.js';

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

// A toggle: a button that holds a state, painted by the look of the .btn[aria-pressed] / .opt[aria-pressed] family. state:
// 'pressed' (the default: aria-pressed), 'checked' (a menu item: role="menuitemcheckbox" with aria-checked; its parent must be a
// role=menu, which the page builds), or 'expanded' (a disclosure button: aria-expanded, and aria-controls = controls when given).
// A click flips the state and calls onChange(on) with the new state; set(on) paints without firing. label is a non-empty string or
// a node; the other options are button's (attrs: the page's own, no on* listeners; its class is appended).
/**
 * @param {{ label: string | Node, pressed?: boolean, onChange?: ((pressed: boolean) => void) | null, variant?: '' | 'primary' | 'danger' | 'quiet',
 *   shape?: 'btn' | 'pill', size?: '' | 'sm', title?: string | null, attrs?: Record<string, any>,
 *   state?: 'pressed' | 'checked' | 'expanded', controls?: string | null }} o
 * @returns {{ root: HTMLButtonElement, get: () => boolean, set: (pressed: boolean) => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function toggle({ label, pressed = false, onChange = null, variant, shape, size, title, attrs, state = 'pressed', controls = null }) {
  const who = typeof label === 'string' ? `toggle("${label}")` : 'toggle';
  if (!(typeof label === 'string' ? label !== '' : isNode(label))) {
    throw fail(who, `label must be a non-empty string or a node, got ${describe(label)}`, 'e.g. toggle({ label: "Hold" })');
  }
  if (typeof pressed !== 'boolean') throw fail(who, `pressed must be true or false, got ${describe(pressed)}`, 'e.g. toggle({ label: "Hold", pressed: false })');
  if (!['pressed', 'checked', 'expanded'].includes(state)) {
    throw fail(who, `state must be 'pressed', 'checked' or 'expanded', got ${describe(state)}`, "e.g. toggle({ label: 'Grid', state: 'checked' })");
  }
  if (controls != null && state !== 'expanded') {
    throw fail(who, `controls is for state 'expanded' only, got state '${state}'`, "state: 'expanded', or leave controls out");
  }
  if (controls != null && (typeof controls !== 'string' || controls === '')) {
    throw fail(who, `controls must be a non-empty id string, got ${describe(controls)}`, "e.g. controls: 'details-panel'");
  }
  checkFn(who, 'onChange', onChange, 'e.g. toggle({ label: "Hold", onChange: (on) => save(on) })');
  let on = pressed;
  // the state's attribute: aria-pressed, aria-checked or aria-expanded
  const attr = state === 'pressed' ? 'aria-pressed' : state === 'checked' ? 'aria-checked' : 'aria-expanded';
  const paint = () => node.setAttribute(attr, String(on));
  const kit = { role: state === 'checked' ? 'menuitemcheckbox' : null, 'aria-controls': controls };
  const node = button(/** @type {string} */ (label), () => { on = !on; paint(); onChange?.(on); },
    { variant, shape, size, title, attrs: ownAttrs(attrs, kit) });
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
