// Playback of a recorded run (hwc.run/1, hwc/run.py): the state at any time by interpolating between the recorded samples, and a
// clock that runs at `speed` × real time while playing. onFrame(state) after every change:
//   { t, i,                       the time, and the sample before it
//     q,                          the joint vector (rad, robot.json joints order)
//     base,                       the base ({p, quat} | {pose}: blended per key; undefined for a fixed base; a pose's
//                                 roll, pitch, yaw (deg, indices 3-5) turn the shorter way round: 179 -> -179 passes 180, not 0)
//     extra: {name: value} }      the run's own per-frame arrays, each blended; {…, ended: true} once, at the last sample
// The page draws q and base with the tree FK; it solves nothing (no IK in a page). `interp` says how an extra array is
// blended: 'lin' (default: numbers, nested arrays, a null at either end gives null), 'quat' (a quaternion [w,x,y,z], the
// shorter way round, unit length) or 'step' (the sample before: labels, flags). Whatever the declared interp, a value that
// is not a number (a string, a boolean, an object) steps: there is nothing between "a" and "b" to blend.
// The clock moves at most MAX_GAP ms of wall time per frame: a hidden tab, or a page the browser held, does not jump the playhead.
// A pause, a play and a visibility change start the clock again.
// Failures (round 9, one owner): every frame that seek, play or the clock draws goes through one guard. A frame that throws stops
// playing, and the error goes to onError (or throws out, when there is none). seek(s) reports whether it drew; play() does not
// start while the last frame failed to draw (seek or load draws again). load(run) draws unguarded: the throw goes to its caller
// (a page's open rolls back on it). unload() leaves no run.
const MAX_GAP = 100;
const stepped = (x) => x !== null && x !== undefined && typeof x !== 'number' && typeof x !== 'object';
const lerp = (a, b, f) => {
  if (a === null || b === null || a === undefined || b === undefined) return null;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x, k) => lerp(x, b[k], f));
  return typeof a === 'number' && typeof b === 'number' ? a + f * (b - a) : f >= 1 ? b : a;
};
const turn = (a, b, f) => a + f * (((b - a + 180) % 360 + 360) % 360 - 180); // degrees, the shorter way round
export const nlerp = (a, b, f) => { // quaternions (w, x, y, z), the shorter way round
  if (!a || !b) return null;
  const s = a.reduce((d, x, k) => d + x * b[k], 0) < 0 ? -1 : 1;
  const q = a.map((x, k) => x + f * (s * b[k] - x)), n = Math.hypot(...q);
  return q.map((x) => x / n);
};

export function makePlayer(onFrame, { interp = {}, onError = null } = {}) {
  let run = null, now = 0, speed = 0.25, playing = false, raf = 0, wall = 0;
  let failed = false; // the last frame drawn by seek, play or the clock threw: play does not start over it
  // a visibility change: the next frame starts the clock again (where the browser held the page, nothing moves)
  globalThis.document?.addEventListener?.('visibilitychange', () => { wall = 0; });

  // the sample index i with t[i] <= s < t[i + 1], and the fraction between
  function locate(s) {
    const t = run.t;
    let lo = 0, hi = t.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= s) lo = m; else hi = m; }
    return [lo, hi > lo ? Math.min(1, Math.max(0, (s - t[lo]) / (t[hi] - t[lo]))) : 0, hi];
  }

  const blend = (how, a, b, f) => (stepped(a) || stepped(b) || how === 'step' ? (f >= 1 ? b : a) : how === 'quat' ? nlerp(a, b, f) : lerp(a, b, f));
  // a euler6 pose [x, y, z mm, roll, pitch, yaw deg]: the angles wrap, the position does not
  const pose = (a, b, f) => lerp(a, b, f)?.map((x, k) => (k >= 3 && a[k] != null && b[k] != null ? turn(a[k], b[k], f) : x));

  function state(s) {
    const [i, f, j] = locate(s);
    const out = { t: s, i, q: lerp(run.q[i], run.q[j], f), extra: {} };
    if (run.base) {
      out.base = Object.fromEntries(Object.keys(run.base[i]).map((k) =>
        [k, k === 'pose' ? pose(run.base[i][k], run.base[j][k], f) : blend(k === 'quat' ? 'quat' : 'lin', run.base[i][k], run.base[j][k], f)]));
    }
    for (const [key, rows] of Object.entries(run.extra ?? {})) out.extra[key] = blend(interp[key], rows[i], rows[j], f);
    return out;
  }

  const end = () => run.t[run.t.length - 1];
  // draws the frame at s (no guard: the callers' own)
  function at(s) {
    now = Math.min(end(), Math.max(run.t[0], s));
    onFrame(state(now));
  }
  // the one failure path: a frame that throws stops playing, then goes to onError (or throws out); true when fn drew
  function guarded(/** @type {() => void} */ fn) {
    try {
      fn();
      failed = false;
      return true;
    } catch (e) {
      playing = false;
      failed = true;
      if (!onError) throw e;
      onError(/** @type {Error} */ (e));
      return false;
    }
  }

  function tick(ms) {
    raf = 0;
    if (!playing) return;
    const dt = wall ? Math.min(ms - wall, MAX_GAP) / 1000 : 0;
    wall = ms;
    if (!guarded(() => at(now + dt * speed))) return;
    if (now >= end()) { guarded(() => { playing = false; onFrame({ ...state(now), ended: true }); }); return; }
    raf = requestAnimationFrame(tick);
  }

  return {
    load(r) { run = r; playing = false; failed = false; at(r.t[0]); },
    play() {
      if (!run || failed) return;
      if (now >= end() && !guarded(() => at(run.t[0]))) return;
      playing = true;
      wall = 0;
      raf ||= requestAnimationFrame(tick);
    },
    pause() { playing = false; wall = 0; },
    unload() { playing = false; run = null; now = 0; },
    playing: () => playing,
    /** draws the frame at s; false when there is no run or the frame threw (onError has it) */
    seek(s) { return run ? guarded(() => at(s)) : false; },
    speed: (k) => { speed = k; },
    now: () => now,
  };
}
