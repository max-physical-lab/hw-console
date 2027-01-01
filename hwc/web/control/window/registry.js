// The page's windows, declared by the machine in one table (makeRegistry): each entry names a window, the commands a refusal of which it
// answers (`owns`), and its desk layout (`layout`; none: not a desk window, the top bar). `owns`: a key is a command type ('calrun'), a
// type and action ('sim.pause'), or a prefix of the verb row's widget (a key ending in `.` or `-`: 'power.' owns widget 'power.stop').
// A refusal's owner: its widget's prefix first, then type.action, then type (routeIn, window/defineWindow.js). No owner: the Machine window (the page's fallback).
//
// layout (win/desk.js lays the desk out from it; plan.js in hwc makes the columns from it):
//   column   'left' | 'right' | 'bottom': the plan's column the window starts in (its order in the column: the table's order)
//   size     the size it opens at (its sizes are the desk's: a card or panel's add())
//   min      the smallest size a fitted desk may give it (undefined: its first size)
//   shrink   the rank of the window in the shrink list (lower first; the cards first); undefined: not in it
//   strip    the rank of a window in the narrow view's instrument strip (win/strip.js): a collapsed tile along the bottom edge
//   safety   true: stays above every other window (its controls are never covered)
//   squeeze  px: the least a column may give a window whose body scrolls (win/geometry.js stack)
//   library  the component menu: group ('Control' | 'Monitor'), rank in the group, default (on a first visit's desk)
//   recorded true: it shows the frames a recording plays (the bus's view steps), so it stays while one does; every other window is the machine's now, and
//            steps aside (look/playback.css)
//   narrow   the narrow view's overrides (win/strip.js): min (its smallest size there), shrink (its rank there); absent: not listed there
/** @typedef {{ column?: string, size?: string, min?: string, shrink?: number, strip?: number, safety?: boolean, squeeze?: number,
 *  narrow?: { min?: string, shrink?: number }, recorded?: boolean }} Layout */
/** @typedef {{ owns?: readonly string[], layout?: Layout, library?: { group: string, rank: number, default?: boolean }, recorded?: boolean }} Entry */
/** @typedef {Record<string, Entry>} Windows */
/** @typedef {ReturnType<typeof makeRegistry>} Registry */
const GROUP_ORDER = Object.freeze(['Control', 'Monitor']);

/** the component menu's groups of a windows table, in their order: each a list of the ids its windows (library: { group, rank }) hold, by rank */
/** @param {Windows} windows @returns {Record<string, string[]>} */
export function groupsOf(windows) {
  if (!windows || typeof windows !== 'object')
    throw new TypeError('registry: groupsOf(windows) needs the machine\'s windows table; fix: makeRegistry(windows).groupsOf()');
  const out = /** @type {Record<string, { id: string, rank: number }[]>} */ (Object.fromEntries(GROUP_ORDER.map((g) => [g, []])));
  for (const id of Object.keys(windows)) {
    const lib = windows[id].library;
    if (!lib)
      continue;
    if (!(lib.group in out))
      throw new Error(`registry: ${id} is in no menu group ${lib.group}`);
    out[lib.group].push({ id, rank: lib.rank });
  }
  return Object.fromEntries(GROUP_ORDER.map((g) => [g, out[g].sort((a, b) => a.rank - b.rank).map((x) => x.id)]));
}

/** the windows of a table a first visit's desk shows (library.default), in the table's order */
/** @param {Windows} windows */
export function defaultOf(windows) {
  if (!windows || typeof windows !== 'object')
    throw new TypeError('registry: defaultOf(windows) needs the machine\'s windows table; fix: makeRegistry(windows).defaultOf()');
  return Object.keys(windows).filter((id) => windows[id].library?.default);
}

// frozen all the way down: an owns list or a layout is the registry's, never a window's to change
const deepFreeze = /** @type {<T extends object>(o: T) => T} */ ((o) => {
  for (const v of Object.values(o))
  if (v && typeof v === 'object')
  deepFreeze(v);
  return Object.freeze(o);
});

/**
 * The registry of one machine's windows table (frozen; the table's own objects are frozen).
 * -> {WINDOWS, WINDOW_IDS, layoutOf(id), columnOf(column), stripIds(), shrinkIds(narrow), squeezeIds(), groupsOf(), defaultOf()}
 * @param {Windows} windows
 */
export function makeRegistry(windows) {
  if (!windows || typeof windows !== 'object' || Array.isArray(windows))
    throw new TypeError('registry: makeRegistry(windows) needs the machine\'s windows table (an object of {id: {owns, library, layout}})');
  const WINDOWS = deepFreeze(windows);
  const WINDOW_IDS = Object.freeze(Object.keys(WINDOWS));
  const desk = () => WINDOW_IDS.filter((id) => WINDOWS[id].layout);
  const layoutOf = (/** @type {string} */ id) => WINDOWS[id]?.layout;
  const rank = (/** @type {string} */ id, /** @type {boolean} */ narrow) => (narrow ? /** @type {Layout} */ (WINDOWS[id].layout).narrow?.shrink : /** @type {Layout} */ (WINDOWS[id].layout).shrink);
  return Object.freeze({
    WINDOWS, WINDOW_IDS,
    /** the desk window's layout (undefined: none, the window is not on the desk) */
    layoutOf,
    /** the ids in a column, in the table's order */
    columnOf: (/** @type {string} */ column) => desk().filter((id) => /** @type {Layout} */ (WINDOWS[id].layout).column === column),
    /** the instrument strip's ids, in their rank order (the narrow view) */
    stripIds: () => desk().filter((id) => /** @type {Layout} */ (WINDOWS[id].layout).strip != null).sort((a, b) => /** @type {number} */ (/** @type {Layout} */ (WINDOWS[a].layout).strip) - /** @type {number} */ (/** @type {Layout} */ (WINDOWS[b].layout).strip)),
    /** the shrink list, in rank order: the desk's, or the narrow view's (narrow: a window is in it by its narrow rank) */
    shrinkIds: (narrow = false) => desk().filter((id) => rank(id, narrow) != null).sort((a, b) => /** @type {number} */ (rank(a, narrow)) - /** @type {number} */ (rank(b, narrow))),
    /** the windows with a squeeze (px) */
    squeezeIds: () => desk().filter((id) => /** @type {Layout} */ (WINDOWS[id].layout).squeeze != null),
    groupsOf: () => groupsOf(WINDOWS),
    defaultOf: () => defaultOf(WINDOWS),
  });
}
