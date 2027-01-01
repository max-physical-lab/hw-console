// A JSON store in localStorage (not DOM).
import { describe, fail } from './errors.js';

// localStorage with values kept as JSON. A private window or a blocked store is a miss (get: null); a write the store refuses
// for its quota or its security is dropped, and any other error is a bug, so it is thrown. set(key, undefined) removes the key
// (undefined has no JSON). A top-level value JSON cannot represent (a function, a symbol, a bigint) throws, naming the key. remove()
// never throws: a blocked store has nothing to remove.
const DROPPED = ['QuotaExceededError', 'SecurityError'];
/** @param {string} key */
const removeKey = (key) => { try { localStorage.removeItem(key); } catch { /* a blocked store: nothing to remove */ } };
// the JSON of a value to store, or a throw naming the key and what it was given
/** @param {string} key @param {unknown} value @returns {string} */
const jsonOf = (key, value) => {
  let json; // a cycle or a BigInt inside makes JSON.stringify throw: that is the same refusal, named
  try {
    json = typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' ? undefined : JSON.stringify(value);
  } catch {
    json = undefined;
  }
  if (json === undefined) {
    throw fail(`store.set(${JSON.stringify(key)})`, `value must be JSON (a plain object, array, string, number, boolean or null), got ${describe(value)}`,
      `store plain data, e.g. store.set(${JSON.stringify(key)}, { run: 'a' })`);
  }
  return json;
};
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(/** @type {string} */ (localStorage.getItem(key))); } catch { return null; } },
  /** @param {string} key @param {unknown} value */
  set(key, value) {
    if (value === undefined) { removeKey(key); return; }
    try {
      localStorage.setItem(key, jsonOf(key, value));
    } catch (e) {
      if (!DROPPED.includes(/** @type {Error} */ (e)?.name)) throw e;
    }
  },
  /** @param {string} key */
  remove: removeKey,
};
