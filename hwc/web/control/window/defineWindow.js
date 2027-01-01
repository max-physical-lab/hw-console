// The window contract (Phase 4). A window is bound once to its registry entry (window/registry.js makeRegistry) with the handlers the page calls:
//   gate    fn()                        applies the gate's reasons (why(kind), gate/gate.js) to the window's locks; every window has one
//   refused fn(text, action, type)      a refusal of a command it owns (routeIn): its words, where the operator sees them; every window has one
//   cancel  fn() | null                 Escape / a dropped draft (the router's cancel), where the window has one
//   status  {set(text, kind), clear()}  the window's one status slot (notice policy consumes it through this interface only)
// The bus steps (hello, frame) are declared by the page (its BUS list for bus.js busFrom) and wired by the page's steps: not members here.
// A binding that misses a member, or names one the contract does not have, throws: the page does not start with a window half-declared.
// A window is bound once: a second bind of its id throws (makeBinder keeps the set; the page has one binder).
const MEMBERS = Object.freeze(['gate', 'refused', 'cancel', 'status']);
/** @typedef {{ set: (text: string, kind?: string) => void, clear: () => void }} Status */
/** @typedef {{ gate: (...args: any[]) => unknown, refused: (...args: any[]) => unknown, cancel?: ((...args: any[]) => unknown) | null, status: Status }} Handlers */
const fn = (/** @type {unknown} */ f) => typeof f === 'function';

// the status slot for a test (a window's own status is its sink, a notice line): set(text, kind) and clear(); sink(text, kind) is required
/** @param {(text: string, kind?: string) => void} sink */
export function statusSlot(sink) {
  if (typeof sink !== 'function')
    throw new Error('statusSlot: a sink(text, kind) is required (a status with no sink is a no-op: nothing shows it)');
  let text = '', kind = /** @type {string | undefined} */ (undefined);
  /** @param {unknown} t @param {string} [k] */
  const set = (t, k) => {
    text = String(t ?? '');
    kind = k;
    sink(text, kind);
  };
  return { set, clear: () => set('', undefined), text: () => text };
}

// the optional members are a function or null (none: null)
/** @param {string} id @param {Handlers} handlers */
function optionalFns(id, handlers) {
  if (handlers.cancel != null && !fn(handlers.cancel))
    throw new Error(`defineWindow "${id}": cancel is a function or null`);
}

const isPrefix = (/** @type {string} */ k) => k.endsWith('.') || k.endsWith('-');
// an exact key and a prefix of it (x and x. / x-) are one window's, or two windows' clash
const related = (/** @type {string} */ a, /** @type {string} */ b) => b === `${a}.` || b === `${a}-` || a === `${b}.` || a === `${b}-` || (isPrefix(b) && a.startsWith(b)) || (isPrefix(a) && b.startsWith(a));

/**
 * The owner index of a registry (`windows`: {id: {owns}}): an exact key (type or type.action) → id; a prefix key (ends in `.` or `-`) → id,
 * longest first. A key two windows own is a bug, and so is an exact key next to another window's prefix of it: it throws. Pure.
 * @param {Record<string, { owns?: readonly string[] }>} windows
 */
export function ownerIndex(windows) {
  const all = Object.entries(windows).flatMap(([id, { owns }]) => /** @type {readonly string[]} */ (owns).map((key) => /** @type {[string, string]} */ ([key, id])));
  for (const [key, id] of all) {
    for (const [k2, o] of all) {
      if (o === id)
        continue;
      if (k2 === key)
        throw new Error(`window "${id}" owns "${key}", which "${o}" owns too`);
      if (related(key, k2))
        throw new Error(`window "${id}" owns "${key}", which "${o}" owns "${k2}": an exact key and its prefix are one window's`);
    }
  }
  const exact = /** @type {Map<string, string>} */ (new Map()), prefix = /** @type {[string, string][]} */ ([]);
  for (const [key, id] of all) {
    if (isPrefix(key))
    prefix.push([key, id]); else
    exact.set(key, id);
  }
  prefix.sort((a, b) => b[0].length - a[0].length);
  return { exact, prefix };
}

/** the registry id that answers a refusal of command type `re` (action, widget: the verb row's), by an owner index: null: the Machine window */
/** @param {ReturnType<typeof ownerIndex>} index @param {string | null | undefined} re @param {string | null} [action] @param {unknown} [widget] */
export function routeIn(index, re, action, widget) {
  if (re == null)
    return null;
  if (widget) {
    const w = String(widget);
    const hit = index.prefix.find(([k]) => w.startsWith(k));
    if (hit)
    return hit[1];
  }
  return (action != null && index.exact.get(`${re}.${action}`)) || index.exact.get(re) || null;
}
/**
 * The binder of a registry (`windows`, the page's is WINDOWS): `defineWindow(id, handlers)` and `bindAll(handlers)`, each id bound once.
 * @param {Record<string, { owns?: readonly string[] }>} windows
 */
export function makeBinder(windows) {
  if (!windows || typeof windows !== 'object')
    throw new TypeError('defineWindow: makeBinder(windows) needs the machine\'s windows table; fix: makeBinder(registry.WINDOWS)');
  const bound = /** @type {Set<string>} */ (new Set());
  /** @param {string} id @param {Handlers} handlers */
  function defineWindow(id, handlers) {
    if (!Object.hasOwn(windows, id))
      throw new Error(`defineWindow: "${id}" is not in the registry (window/registry.js)`);
    if (handlers == null || typeof handlers !== 'object')
      throw new Error(`defineWindow "${id}": handlers is an object of the contract's members (gate, refused, ...), not ${handlers}`);
    const extra = Object.keys(handlers).filter((k) => !MEMBERS.includes(k));
    if (extra.length)
      throw new Error(`defineWindow "${id}": not a contract member: ${extra.join(', ')}`);
    if (!fn(handlers.gate))
      throw new Error(`defineWindow "${id}": gate is missing (every window says why its controls wait: () => {} if none)`);
    if (!fn(handlers.refused))
      throw new Error(`defineWindow "${id}": refused is missing (a refusal of its commands must land somewhere)`);
    optionalFns(id, handlers);
    const status = handlers.status; // required: the window's one status line (notice/ inlineNote); no default sink
    if (!status || !fn(status.set) || !fn(status.clear))
      throw new Error(`defineWindow "${id}": status is {set, clear}: its sink (a notice line) is required`);
    if (bound.has(id))
      throw new Error(`defineWindow "${id}": bound twice (a window is bound once per page)`);
    bound.add(id);
    return Object.freeze({ id, owns: windows[id].owns, gate: handlers.gate, refused: handlers.refused, cancel: handlers.cancel ?? null, status });
  }
  /** binds every registry entry: `handlers` {id: members}; a missing or extra window throws. -> Map id → window, in registry order */
  /** @param {Record<string, Handlers>} handlers */
  function bindAll(handlers) {
    const missing = Object.keys(windows).filter((id) => !Object.hasOwn(handlers, id));
    const extra = Object.keys(handlers).filter((id) => !Object.hasOwn(windows, id));
    if (missing.length || extra.length)
      throw new Error(`bindAll: missing ${missing.join(', ') || '-'}; not in the registry ${extra.join(', ') || '-'}`);
    return new Map(Object.keys(windows).map((id) => [id, defineWindow(id, handlers[id])]));
  }
  return { defineWindow, bindAll };
}
