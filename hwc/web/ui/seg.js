// A segmented choice: one of a few options, the chosen one filled and aria-pressed. look: 'light' (.seg, the cards' choices),
// 'dark' (.seg.dark, an instrument's title), 'tabs' (.segbar with .seg-b, a tab-like bar). groups instead of options: one
// control with a caption per group (.segs > .grp > span.cap + div.seg; a group's flex-grow is its option count), one chosen
// value across all the groups (light or dark looks only). A group is { caption: string, options: a non-empty array }, checked
// (the first bad one is named, with an example). Plain buttons in a role=group (with the optional label): no roving tabindex,
// no arrow keys, so no tab or radio roles. A press on the chosen option or on a locked one does nothing, except an option with
// refire: true, which fires onChange again ("ask again"). set(id) paints without firing onChange. An option's label is text or
// a node; its attrs (a plain object, checked; a listener is refused: the press goes to onChange) go to its button (aria-label,
// data-*; class appended). Locks and retitles: lock.js. Ids are unique across the groups; a value or set(id) that is no option
// throws (null = none chosen), and so does retitle(id) for an id that is no option.
import { el, checkAttrs, describe, isPlain } from './dom.js';
import { lockNode, retitleNode } from './lock.js';

/** @typedef {{ id: string, label: string | Node, title?: string, attrs?: Record<string, any>, refire?: boolean }} SegOption */
/** @typedef {{ caption: string, options: SegOption[] }} SegGroup */

const EG = 'e.g. groups: [{ caption: "Speed", options: [{ id: "slow", label: "Slow" }] }]';

// groups: an array of { caption: string, options: a non-empty array }; the first bad group is named, with an example
/** @param {string} who @param {unknown} groups */
function checkGroups(who, groups) {
  if (!Array.isArray(groups)) throw new Error(`${who}: groups must be an array of { caption, options }, got ${describe(groups)}. ${EG}`);
  groups.forEach((g, i) => {
    const at = `groups[${i}]`;
    if (!isPlain(g)) throw new Error(`${who}: ${at} must be { caption, options }, got ${describe(g)}. ${EG}`);
    if (typeof g.caption !== 'string') throw new Error(`${who}: ${at}.caption must be a string, got ${describe(g.caption)}. ${EG}`);
    if (!Array.isArray(g.options) || g.options.length === 0) {
      throw new Error(`${who}: ${at}.options must be a non-empty array, got ${Array.isArray(g.options) ? 'an empty array' : describe(g.options)}. ${EG}`);
    }
  });
}

/**
 * @param {{ options?: SegOption[], groups?: SegGroup[], value?: string | null, onChange?: (id: string) => void, look?: 'light' | 'dark' | 'tabs',
 *   size?: '' | 'sm', label?: string }} o
 * @returns {{ root: HTMLDivElement, get: () => string | null, set: (id: string | null) => void,
 *   lock: (why: boolean | string | null | ((id: string) => boolean | string | null), hint?: HTMLElement | null) => void,
 *   retitle: (id: string, title: string) => void, button: (id: string) => HTMLButtonElement }}
 */
export function seg({ options, groups, value = null, onChange = () => {}, look = 'light', size = '', label = '' }) {
  const who = label ? `seg("${label}")` : 'seg';
  if ((options == null) === (groups == null)) {
    throw new Error(`${who}: pass options or groups, ${options && groups ? 'not both' : 'e.g. groups: [{ caption: "Speed", options: [{ id: "slow", label: "Slow" }] }]'}`);
  }
  if (groups) checkGroups(who, groups);
  if (groups && look === 'tabs') throw new Error(`${who}: groups take look 'light' or 'dark', not 'tabs'`);
  const all = groups ? groups.flatMap((g) => g.options) : options ?? [];
  const ids = all.map((o) => o.id);
  const dup = ids.findIndex((id, k) => ids.indexOf(id) !== k);
  if (dup >= 0) throw new Error(`${who}: duplicate option id "${ids[dup]}"; the ids are ${ids.map((id) => `"${id}"`).join(', ')}. Give each option its own id`);
  const check = (/** @type {string | null} */ id, /** @type {string} */ at) => {
    if (id !== null && !ids.includes(id)) throw new Error(`${who}: ${at} "${id}" is not an option; the options are ${ids.join(', ') || 'none'}. Pass one of those, or null for none`);
  };
  check(value, 'value');
  const tabs = look === 'tabs';
  const dark = look === 'dark' ? 'dark' : '';
  let cur = value;
  /** @type {Map<string, HTMLButtonElement>} */
  const btns = new Map();
  for (const o of all) {
    checkAttrs(`${who} option "${o.id}"`, o.attrs, 'onChange');
    const press = () => {
      const b = btns.get(o.id);
      if (!b || b.disabled || (o.id === cur && !o.refire)) return;
      cur = o.id;
      paint();
      onChange(o.id);
    };
    const cls = [tabs ? 'seg-b' : '', o.attrs?.class].filter(Boolean).join(' ') || null;
    btns.set(o.id, el('button', { ...o.attrs, type: 'button', class: cls, title: o.title, onclick: press }, o.label));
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
    root = el('div', { class: ['segs', dark, size].filter(Boolean).join(' '), role: 'group', 'aria-label': label || null }, ...groups.map(grp));
  } else {
    const cls = [tabs ? 'segbar' : 'seg', dark, size].filter(Boolean).join(' ');
    root = el('div', { class: cls, role: 'group', 'aria-label': label || null }, ...buttonsOf(all));
  }
  paint();
  return {
    root,
    get: () => cur,
    /** @param {string | null} id */
    set(id) { check(id, 'set()'); cur = id; paint(); },
    /** @param {boolean | string | null | ((id: string) => boolean | string | null)} why @param {HTMLElement | null} [hint] */
    lock(why, hint = null) {
      const reason = typeof why === 'function' ? why : () => why ?? null;
      for (const [id, b] of btns) lockNode(b, reason(id), hint);
    },
    /** @param {string} id @param {string} title */
    retitle(id, title) {
      if (!ids.includes(id)) throw new Error(`${who}: retitle() "${id}" is not an option; the options are ${ids.join(', ') || 'none'}. Pass one of those`);
      const b = btns.get(id);
      if (b) retitleNode(b, title);
    },
    /** @param {string} id */
    button: (id) => /** @type {HTMLButtonElement} */ (btns.get(id)),
  };
}
