// The ui kit's one error format: "<who>: <what>; fix: <example>", where who names the builder and its label or id
// (slider("x"), seg("mode").set(), table), and what reads "<field> <problem>, got <value>" (min must be a finite number,
// got NaN). A value in what is shown with describe: a string in JSON quotes, anything else as String gives it. Every throw in
// ui/ goes through fail, so a page's error names the argument, the value it got and the change that fixes it.

/** @param {unknown} x @returns {string} */
export const describe = (x) => (typeof x === 'string' ? JSON.stringify(x) : String(x));

/** @param {string} who @param {string} what @param {string} fix @returns {Error} */
export const fail = (who, what, fix) => new Error(`${who}: ${what}; fix: ${fix}`);
