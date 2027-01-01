// A page's ordinary panels, one line each in its window table: panel(title, mount) is the table's entry (the registry's too),
// mountPanels builds every entry that has a mount, in the table's order. A panel is an ordinary function
// (body, context) -> whatever the page keeps of it; context is what the page gives plus this window's:
// title (the slot of its title row), isShown() (on the desk and not folded away or behind another tab).
import { el } from '../../ui/dom.js';

/** A window table entry. extra: kind ('panel' | 'card'), widths {s, m} px, library {group, rank, default},
 *  layout {column, size, ...} (window/registry.js), owns.
 *  @param {string} title @param {Function} mount @param {Record<string, unknown>} [extra] */
export const panel = (title, mount, extra = {}) => ({
  title, mount, owns: [], library: { group: 'Monitor', rank: 9 }, layout: { column: 'right', size: 's' }, ...extra,
});

/** @param {any} desk the library desk (control/library.js) @param {{ WINDOW_IDS: readonly string[], WINDOWS: Record<string, any> }} registry
 *  @param {object} [context] @returns {Record<string, any>} what each panel's mount returned, by id */
export function mountPanels(desk, registry, context = {}) {
  const made = /** @type {Record<string, any>} */ ({});
  for (const id of registry.WINDOW_IDS) {
    const { title, mount, kind = 'panel', widths = { s: 260, m: 340 } } = registry.WINDOWS[id];
    if (!mount) continue;
    const slot = el('span', { class: 'in-title', 'data-c': 'also' });
    const win = desk.add({ id, kind, title, sizes: ['s', 'm'], widths, end: [slot] });
    const isShown = () => desk.tabs.isShown(id) && win.body.checkVisibility({ visibilityProperty: true });
    made[id] = mount(win.body, { ...context, title: slot, isShown });
  }
  return made;
}
