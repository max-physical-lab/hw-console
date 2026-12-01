// A segmented choice: one of a few options, the chosen one filled and aria-pressed. look: 'light' (.seg, the cards' choices),
// 'dark' (.seg.dark, an instrument's title), 'tabs' (.segbar with .seg-b, a tab-like bar). groups instead of options: one
// control with a caption per group (.segs > .grp > span.cap + div.seg; a group's flex-grow is its option count), one chosen
// value across all the groups (light or dark looks only). Options are checked before anything is built: options is a non-empty
// array; groups is a non-empty array; each option is { id, label, title?, attrs?, refire? } with a non-empty string id (unique
// across the groups), a label that is a string or a node, and refire true or false when given; the first bad one is named, as
// options[j] or groups[i].options[j], with an example. A group is { caption: string, options: a non-empty array }. Plain buttons
// in a role=group (with the optional label): no roving tabindex, no arrow keys, so no tab or radio roles. A press on the chosen
// option or on a locked one does nothing, except an option with refire: true, which fires onChange again ("ask again"); a locked
// option is refused by the same click guard as a button (lock.js clickGuard), before refire is looked at.
// set(id) paints without firing onChange. An option's title is o.title, else its attrs.title. An option's attrs (a plain object;
// a listener is refused: the press goes to onChange) go to its button (aria-label, data-*; class appended). lock(why): one
// argument: a reason (true, false, null, a non-empty string), or a function of the id (each option locked for its own reason).
// Ids are unique across the groups; a value or set(id) that is no option throws (null = none chosen), and so does retitle(id, title)
// for an id that is no option, or a title that is not a string. lock(fn) checks each reason fn returns before any option is locked,
// naming seg("…").lock(). A lock blocks the user's press only: set(id) from code still paints a locked option on, and fires nothing.
// attrs: the root (a page class like "tiles" is appended to the kit class; data-*, aria-*; no on* listeners). An option's label is a
// string, or a Node label (an icon and its text). onChange may be null or absent (no listener); anything else that is not a function throws.
// Locks and retitles: lock.js.
import { el, checkAttrs, isNode, isPlain } from './dom.js';
import { describe, fail } from './errors.js';
import { checkReason, clickGuard, lockArg, lockNode, retitleNode } from './lock.js';
import { checkFn } from './value.js';

/** @typedef {{ id: string, label: string | Node, title?: string, attrs?: Record<string, any>, refire?: boolean }} SegOption */
/** @typedef {{ caption: string, options: SegOption[] }} SegGroup */

const EG_OPT = 'e.g. options: [{ id: "a", label: "A" }]';
const EG = 'e.g. groups: [{ caption: "Speed", options: [{ id: "slow", label: "Slow" }] }]';

// one option, named by at ("options[1]", "groups[0].options[2]")
/** @param {string} who @param {unknown} o @param {string} at @param {string} eg */
function checkOption(who, o, at, eg) {
  if (!isPlain(o)) throw fail(who, `${at} must be { id, label }, got ${describe(o)}`, eg);
  const { id, label, refire } = /** @type {SegOption} */ (o);
  if (typeof id !== 'string' || id === '') throw fail(who, `${at}.id must be a non-empty string, got ${describe(id)}`, eg);
  if (!((typeof label === 'string' && label !== '') || isNode(label))) throw fail(who, `${at}.label must be a string or a node, got ${describe(label)}`, eg);
  if (refire != null && typeof refire !== 'boolean') throw fail(who, `${at}.refire must be true or false, got ${describe(refire)}`, eg);
  checkAttrs(who, /** @type {SegOption} */ (o).attrs, 'onChange', `${at}.attrs`);
}

// a non-empty list of options, each checked; at names the list in the error
/** @param {string} who @param {unknown} list @param {string} at @param {string} eg */
function checkList(who, list, at, eg) {
  if (!Array.isArray(list) || list.length === 0) {
    throw fail(who, `${at} must be a non-empty array, got ${Array.isArray(list) ? 'an empty array' : describe(list)}`, eg);
  }
  list.forEach((o, j) => checkOption(who, o, `${at}[${j}]`, eg));
}

// groups: a non-empty array of { caption: string, options: a non-empty array }; the first bad group or option is named, with an example
/** @param {string} who @param {unknown} groups */
function checkGroups(who, groups) {
  if (!Array.isArray(groups)) throw fail(who, `groups must be an array of { caption, options }, got ${describe(groups)}`, EG);
  if (groups.length === 0) throw fail(who, 'groups must be a non-empty array, got an empty array', EG);
  groups.forEach((g, i) => {
    const at = `groups[${i}]`;
    if (!isPlain(g)) throw fail(who, `${at} must be { caption, options }, got ${describe(g)}`, EG);
    if (typeof g.caption !== 'string') throw fail(who, `${at}.caption must be a string, got ${describe(g.caption)}`, EG);
    checkList(who, g.options, `${at}.options`, EG);
  });
}

// the root's attrs: the page's, with the kit's classes first and the page's class appended; the kit's role and label win over attrs
// of the same name (an empty label leaves the page's aria-label as it is)
/** @param {Record<string, any> | null} attrs @param {string} cls @param {string} label */
const rootAttrs = (attrs, cls, label) => ({ ...attrs, class: [cls, attrs?.class].filter(Boolean).join(' '), role: 'group', ...(label ? { 'aria-label': label } : {}) });

/**
 * @param {{ options?: SegOption[], groups?: SegGroup[], value?: string | null, onChange?: ((id: string) => void) | null, look?: 'light' | 'dark' | 'tabs',
 *   size?: '' | 'sm', label?: string, attrs?: Record<string, any> | null }} o
 * @returns {{ root: HTMLDivElement, get: () => string | null, set: (id: string | null) => void,
 *   lock: (...args: any[]) => void, retitle: (id: string, title: string) => void, button: (id: string) => HTMLButtonElement }}
 */
export function seg({ options, groups, value = null, onChange = null, look = 'light', size = '', label = '', attrs = null }) {
  const who = label ? `seg("${label}")` : 'seg';
  checkFn(who, 'onChange', onChange, 'e.g. seg({ options: [{ id: "a", label: "A" }], onChange: (id) => choose(id) })');
  checkAttrs(who, attrs, 'onChange', 'attrs');
  if ((options == null) === (groups == null)) {
    throw fail(who, `pass options or groups, got ${options && groups ? 'both' : 'neither'}`,
      'options: [{ id: "a", label: "A" }], or groups: [{ caption: "Speed", options: [{ id: "slow", label: "Slow" }] }]');
  }
  if (groups) checkGroups(who, groups);
  else checkList(who, options, 'options', EG_OPT);
  if (!['light', 'dark', 'tabs'].includes(look)) throw fail(who, `look must be 'light', 'dark' or 'tabs', got ${describe(look)}`, "e.g. look: 'tabs'");
  if (!['', 'sm'].includes(size)) throw fail(who, `size must be '' or 'sm', got ${describe(size)}`, "e.g. size: 'sm'");
  if (groups && look === 'tabs') throw fail(who, `look must be 'light' or 'dark' with groups, got 'tabs'`, "look: 'light', or options for tabs");
  const all = groups ? groups.flatMap((g) => g.options) : /** @type {SegOption[]} */ (options);
  const ids = all.map((o) => o.id);
  const dup = ids.findIndex((id, k) => ids.indexOf(id) !== k);
  if (dup >= 0) throw fail(who, `option id must be unique, got ${describe(ids[dup])} twice`, 'give each option its own id, e.g. id: "x2"');
  /** a chosen id is one of the options, or null (none): the call `at` names it in the error, the argument is `field` @param {string | null} id @param {string} at @param {string} field */
  const pick = (id, at, field) => {
    if (id !== null && !ids.includes(id)) {
      throw fail(at, `${field} must be one of the options (${ids.join(', ') || 'none'}), got ${describe(id)}`, 'pass one of those, or null for none');
    }
  };
  pick(value, who, 'value');
  const tabs = look === 'tabs';
  const dark = look === 'dark' ? 'dark' : '';
  let cur = value;
  /** @type {Map<string, HTMLButtonElement>} */
  const btns = new Map();
  for (const o of all) {
    const press = () => {
      if (o.id === cur && !o.refire) return;
      cur = o.id;
      paint();
      onChange?.(o.id);
    };
    const cls = [tabs ? 'seg-b' : '', o.attrs?.class].filter(Boolean).join(' ') || null;
    const b = el('button', { ...o.attrs, type: 'button', class: cls, title: o.title ?? o.attrs?.title ?? null }, o.label);
    b.addEventListener('click', clickGuard(b, press)); // the same guard as button(): a locked option's press does nothing
    btns.set(o.id, b);
  }
  const paint = () => {
    for (const [id, b] of btns) {
      const on = id === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  /** @param {SegOption[]} list */
  const buttonsOf = (list) => list.map((o) => /** @type {HTMLButtonElement} */ (btns.get(o.id)));
  let root;
  if (groups) {
    const grp = (/** @type {SegGroup} */ g) => el('div', { class: 'grp', style: `flex-grow: ${g.options.length}` },
      el('span', { class: 'cap' }, g.caption),
      el('div', { class: ['seg', dark, size].filter(Boolean).join(' '), role: 'group', 'aria-label': g.caption }, ...buttonsOf(g.options)));
    root = el('div', rootAttrs(attrs, ['segs', dark, size].filter(Boolean).join(' '), label), ...groups.map(grp));
  } else {
    const cls = [tabs ? 'segbar' : 'seg', dark, size].filter(Boolean).join(' ');
    root = el('div', rootAttrs(attrs, cls, label), ...buttonsOf(all));
  }
  paint();
  return {
    root,
    get: () => cur,
    /** @param {string | null} id */
    set(id) { pick(id, `${who}.set()`, 'id'); cur = id; paint(); },
    /** @param {...any} args */
    lock(...args) {
      const at = `${who}.lock()`;
      const why = lockArg(at, args, true);
      const reason = typeof why === 'function' ? why : () => why ?? null;
      const reasons = [...btns.keys()].map((id) => ({ id, why: /** @type {any} */ (checkReason(at, reason(id))) })); // all checked before any lock
      for (const { id, why } of reasons) lockNode(/** @type {HTMLButtonElement} */ (btns.get(id)), why, at);
    },
    /** @param {string} id @param {string} title */
    retitle(id, title) {
      if (!ids.includes(id)) throw fail(`${who}.retitle()`, `id must be one of the options (${ids.join(', ') || 'none'}), got ${describe(id)}`, 'pass one of those');
      retitleNode(/** @type {HTMLButtonElement} */ (btns.get(id)), title, `${who}.retitle()`);
    },
    /** @param {string} id */
    button(id) {
      const b = btns.get(id);
      if (!b) throw fail(`${who}.button()`, `id must be one of the options (${ids.join(', ') || 'none'}), got ${describe(id)}`, 'pass one of those');
      return /** @type {HTMLButtonElement} */ (b);
    },
  };
}
