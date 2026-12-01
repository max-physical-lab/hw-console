// The run list (index.json, written by hwc.run.write_index): an array of { name, label }. listOf checks its shape: an entry that is
// not an object with a non-empty name and a label is skipped and counted (problem names the first one); a list that is not an
// array is no list (problem says so). The page shows the problem in its status line.
import { describe, fail } from '../ui/errors.js';

/** @param {unknown} e */
const isEntry = (e) => e !== null && typeof e === 'object' && !Array.isArray(e)
  && typeof (/** @type {any} */ (e)).name === 'string' && /** @type {any} */ (e).name !== '' && typeof (/** @type {any} */ (e)).label === 'string';

/** @param {unknown} raw @returns {{ list: any[], problem: string | null }} */
export function listOf(raw) {
  if (!Array.isArray(raw)) {
    return { list: [], problem: fail('run list', `index.json must be an array of { name, label }, got ${describe(raw)}`,
      'serve the index as [{ "name": "a", "label": "A" }]').message };
  }
  const bad = /** @type {number[]} */ ([]);
  const list = raw.filter((e, k) => { if (isEntry(e)) return true; bad.push(k); return false; });
  const problem = bad.length
    ? `${bad.length} run list entr${bad.length === 1 ? 'y' : 'ies'} skipped (each needs { name, label }): entry ${bad[0]} is ${describe(raw[bad[0]])}`
    : null;
  return { list, problem };
}
