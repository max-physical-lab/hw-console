// The page's one shared state (Phase 5): what the windows read and the gate decides on. A window's own state stays in its
// module; a value every window reads lives here, and nothing else is shared between modules (no `let` closure variables in hwc/web/control/main.js).
//
// Fields (FIELDS): mode (the mode the page shows, null before the hello), power ('on' | 'off' | 'stopped' | …: hello.power, then the
// frame's host.power), lease (who else drives: lease.js view().lead, null when this page may), paused (the simulation as the page
// shows it: pause.js), link (the line is up: hwc/web/control/link.js), ready (hello.readiness, then the readiness pushes), hello (the last hello),
// session (the count of hellos: a subscriber on it hears every session, equal or not), playback (the run being played back in place, or null: the gate
// locks everything but a stop and the data verbs while it is set), calibrating (the host's calibration job runs), held (why the host refuses every motion, in the page's words, or null).
//
// Writers are the named setters below, one field each; subscribe(select, cb) calls cb(value, previous) when select(state)
// changes (Object.is per field for an object value; no call on a set that leaves the value as it was). No DOM, no timers.
// The gate (hwc/web/control/main.js) is the first subscriber: its locks are re-applied when a fact it reads changes, not on every frame.

export const FIELDS = Object.freeze(['mode', 'power', 'lease', 'paused', 'link', 'ready', 'hello', 'session', 'playback', 'calibrating', 'held']);

// two selected values are the same when they are the same value, or objects with the same fields (Object.is each)
/** @param {any} a @param {any} b */
const same = (a, b) => {
  if (Object.is(a, b))
    return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && Object.is(a[k], b[k]));
};

/** @param {Partial<Record<(typeof FIELDS)[number], any>>} init */
export function createPageState(init = {}) {
  let state = /** @type {Record<(typeof FIELDS)[number], any>} */ ({ mode: null, power: 'unknown', lease: null, paused: false, link: false, ready: null, hello: null, session: 0, playback: null, calibrating: false, held: null, ...init });
  const subs = /** @type {{ check: () => void }[]} */ ([]);
  // set(patch): the fields that change; the subscribers whose selected value changed are called after the write
  const set = (/** @type {Partial<Record<(typeof FIELDS)[number], any>>} */ patch) => {
    const next = { ...state, ...patch };
    if (FIELDS.every((k) => Object.is(next[k], state[k])))
      return;
    state = next;
    for (const sub of [...subs])
      sub.check();
  };
  return {
    get: () => state,
    set,
    /** select(state) → value; cb(value, previous) when it changes. -> unsubscribe
     * @template T @param {(state: any) => T} select @param {(value: T, previous: T) => void} cb */
    subscribe(select, cb) {
      let last = select(state);
      const sub = { check() {
        const v = select(state);
        if (same(v, last))
        return;
        const prev = last;
        last = v;
        cb(v, prev);
      } };
      subs.push(sub);
      return () => {
        subs.splice(subs.indexOf(sub), 1);
      };
    },
    // the named setters: one field each
    setMode: (/** @type {string | null} */ mode) => set({ mode }),
    setPower: (/** @type {string} */ power) => set({ power }),
    setLease: (/** @type {string | null} */ lease) => set({ lease }),
    setPaused: (/** @type {boolean} */ paused) => set({ paused }),
    setLink: (/** @type {boolean} */ link) => set({ link }),
    setPlayback: (/** @type {string | null} */ playback) => set({ playback }), // the run being played back in place (its name), or null
    setCalibrating: (/** @type {boolean} */ calibrating) => set({ calibrating }),
    setHeld: (/** @type {string | null} */ held) => set({ held }),
    setReady: (/** @type {any} */ ready) => set({ ready }),
    // a session's hello: its message, and the count of sessions (a session is a change even when its message equals the last)
    setHello: (/** @type {any} */ hello) => set({ hello, session: state.session + 1 }),
  };
}
