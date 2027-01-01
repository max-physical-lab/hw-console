// The desk plan made from a machine's registry (window/registry.js makeRegistry): which windows start in the left column, the right
// column and the bottom row, from each window's layout.column, in the table's order. What a window is sized and shrunk by is its own
// layout; the bottom row's fill and the narrow view's columns are the plan's. The machine gives its registry and its fill window.
/** @param {{ modes: { name: string }[] }} hello @returns {string[]} the mode names; idle: no mode (the host holds; the machine may be off) */
export const modeNames = (hello) => hello.modes.map((m) => m.name);

/** @param {{ columnOf: (c: string) => string[] }} registry @param {string} fill the bottom row's window that takes the room left */
export const makePlan = (registry, fill) => ({ left: registry.columnOf('left'), right: registry.columnOf('right'), bottom: registry.columnOf('bottom'),
  fill,
  // a narrow view (win/strip.js): the instruments are collapsed tiles along the bottom edge; the columns take the rest
  narrow: { right: [], bottom: [], fill: null } });

// the phone's sheet (win/phone.js): Control holds the desk's left column, Monitor its bottom row then its right column
/** @param {{ left: string[], bottom: string[], right: string[] }} plan @returns {{ Control: string[], Monitor: string[] }} */
export const phoneGroups = (plan) => ({ Control: plan.left, Monitor: [...plan.bottom, ...plan.right] });
