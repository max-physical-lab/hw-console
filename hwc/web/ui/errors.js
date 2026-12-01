// The ui kit's one error format: "<who>: <what>; fix: <example>", where who names the builder and its label or id
// (slider("x"), seg("mode").set(), table), and what reads "<field> <problem>, got <value>" (min must be a finite number,
// got NaN). A value in what is shown with describe: a string in JSON quotes, a function as "a function", a plain object or an
// array as short JSON (about 60 characters), anything else as String gives it. describe never throws (a null-prototype object,
// a cycle, a symbol all read). Every throw in ui/ goes through fail, so a page's error names the argument, the value it got and
// the change that fixes it. describe itself never throws (the last fallback is 'an object').

const MAX = 60;
const isPlainObject = (/** @type {object} */ x) => { const p = Object.getPrototypeOf(x); return p === Object.prototype || p === null; };

/** @param {unknown} x @returns {string} */
export function describe(x) {
  try {
    if (typeof x === 'string') return JSON.stringify(x);
    if (typeof x === 'function') return 'a function';
    if (x !== null && typeof x === 'object' && (Array.isArray(x) || isPlainObject(x))) {
      const json = JSON.stringify(x);
      return json.length > MAX ? `${json.slice(0, MAX - 3)}...` : json;
    }
    return String(x);
  } catch {
    try {
      return Object.prototype.toString.call(x); // a cycle, or an object String cannot read
    } catch {
      return 'an object'; // a revoked Proxy: every read of it throws
    }
  }
}

/** @param {string} who @param {string} what @param {string} fix @returns {Error} */
export const fail = (who, what, fix) => new Error(`${who}: ${what}; fix: ${fix}`);
