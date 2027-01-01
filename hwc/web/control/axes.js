// The axes of the machine's target, in the order its vectors carry them: [name, unit]. The machine gives its table before the page's
// first use (setAxes); each name has its colour tokens --pose-<name> and --pose-<name>-ink.

/** @type {string[][]} */
export const AXES = [];
/** @type {string[]} */
export const AXIS_NAMES = [];
/** @type {string[]} */
export const AXIS_UNITS = [];
/** What drives the axes, as a routine's facts call it, and what a refused verdict counts by its numbers. */
export const words = { actuator: 'joint', limb: 'joint' };

/** @param {string[][]} table @param {{ actuator?: string, limb?: string }} [o] */
export function setAxes(table, { actuator = 'joint', limb = 'joint' } = {}) {
  AXES.splice(0, AXES.length, ...table);
  AXIS_NAMES.splice(0, AXIS_NAMES.length, ...table.map(([name]) => name));
  AXIS_UNITS.splice(0, AXIS_UNITS.length, ...table.map(([, unit]) => unit));
  words.actuator = actuator;
  words.limb = limb;
}

// a reach the tracks can take: two ends, each one finite number per axis (a missing or null entry is not one)
/** @param {unknown} r @returns {r is number[][]} */
export const usableReach = (r) => Array.isArray(r) && r.length === 2 && r.every((/** @type {unknown} */ v) => Array.isArray(v) && v.length === AXES.length && v.every(Number.isFinite));
