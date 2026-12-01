// A segmented choice: one of a few options, the chosen one filled and aria-pressed. look: 'light' (.seg, the cards' choices),
// 'dark' (.seg.dark, an instrument's title), 'tabs' (.segbar with .seg-b, a tab-like bar). Plain buttons in a role=group (with
// the optional label): no roving tabindex, no arrow keys, so no tab or radio roles. A press on the chosen option or on a
// locked one does nothing; set(id) paints without firing onChange. Locks and retitles: lock.js. Each option may carry attrs
// (passed to its button: aria-label, data-*). Ids are unique; a value or set(id) that is no option throws (null = none chosen).
import { el } from './dom.js';
import { lockNode, retitleNode } from './lock.js';

/** @typedef {{ id: string, label: string, title?: string, attrs?: Record<string, any> }} SegOption */

/**
 * @param {{ options: SegOption[], value?: string | null, onChange?: (id: string) => void, look?: 'light' | 'dark' | 'tabs',
 *   size?: '' | 'sm', label?: string }} o
 * @returns {{ root: HTMLDivElement, get: () => string | null, set: (id: string | null) => void,
 *   lock: (why: boolean | string | null | ((id: string) => boolean | string | null)) => void, retitle: (id: string, title: string) => void,
 *   button: (id: string) => HTMLButtonElement }}
 */
export function seg({ options, value = null, onChange = () => {}, look = 'light', size = '', label = '' }) {
  const who = label ? `seg("${label}")` : 'seg';
  const ids = options.map((o) => o.id);
  const dup = ids.findIndex((id, k) => ids.indexOf(id) !== k);
  if (dup >= 0) throw new Error(`${who}: duplicate option id "${ids[dup]}"; the ids are ${ids.map((id) => `"${id}"`).join(', ')}. Give each option its own id`);
  const check = (/** @type {string | null} */ id, /** @type {string} */ at) => {
    if (id !== null && !ids.includes(id)) throw new Error(`${who}: ${at} "${id}" is not an option; the options are ${ids.join(', ') || 'none'}. Pass one of those, or null for none`);
  };
  check(value, 'value');
  const tabs = look === 'tabs';
  let cur = value;
  /** @type {Map<string, HTMLButtonElement>} */
  const btns = new Map();
  for (const o of options) {
    const press = () => {
      const b = btns.get(o.id);
      if (o.id === cur || !b || b.disabled) return;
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
  const cls = [tabs ? 'segbar' : 'seg', look === 'dark' ? 'dark' : '', size].filter(Boolean).join(' ');
  const root = el('div', { class: cls, role: 'group', 'aria-label': label || null }, ...btns.values());
  paint();
  return {
    root,
    get: () => cur,
    /** @param {string | null} id */
    set(id) { check(id, 'set()'); cur = id; paint(); },
    /** @param {boolean | string | null | ((id: string) => boolean | string | null)} why */
    lock(why) {
      const reason = typeof why === 'function' ? why : () => why ?? null;
      for (const [id, b] of btns) lockNode(b, reason(id));
    },
    /** @param {string} id @param {string} title */
    retitle(id, title) { const b = btns.get(id); if (b) retitleNode(b, title); },
    /** @param {string} id */
    button: (id) => /** @type {HTMLButtonElement} */ (btns.get(id)),
  };
}
