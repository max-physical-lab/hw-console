// the user's saved layout (which windows they moved or sized, and where, in this browser).
// It holds no state: desk.js keeps the value and passes the windows in; savePlan returns the new value and persists it.
import { store } from '../../ui/store.js';
import { valid } from './layout.js';

// a null value removes the key (the default layout comes back)
export const persist = (/** @type {string} */ k, /** @type {unknown} */ v) => (v == null ? store.remove(k) : store.set(k, v));
// the saved layout at key, checked: {id: {a: anchor, s: size}} | null
export const loadPlan = (/** @type {string} */ key) => valid(store.get(key));
// the user's windows: the one just moved or sized (id) and those already theirs (their anchor and size follow); the plan's others stay
// the plan's. Gone windows (not in wins) are forgotten; none left: null (the plan's again). Returns the new value and persists it.
/** @param {string} key @param {import('./layout.js').Saved | null} saved @param {Map<string, import('./addopts.js').Win>} wins
 * @param {import('./addopts.js').Win[]} shown @param {string | null} [id] */
export function savePlan(key, saved, wins, shown, id = null) {
  const next = Object.fromEntries(Object.entries(saved ?? {}).filter(([k]) => wins.has(k)));
  for (const w of shown)
    if (w.id === id || next[w.id])
    next[w.id] = { a: /** @type {import('./geometry.js').Anchor} */ (w.anchor), s: w.size };
  const out = Object.keys(next).length ? next : null;
  persist(key, out);
  return out;
}
