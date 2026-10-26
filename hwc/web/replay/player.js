// Playback of a recorded run (hwc.run/1, hwc/run.py): the state at any time by interpolating between the recorded
// samples, and a clock that runs at `speed` × real time while playing. onFrame(state) after every change:
//   { t, i,                       the time, and the sample before it
//     q,                          the joint vector (rad, robot.json joints order)
//     base,                       the base ({p, quat} | {pose}: blended per key; undefined for a fixed base)
//     extra: {name: value} }      the run's own per-frame arrays, each blended; {…, ended: true} once, at the last sample
// The page draws q and base with the tree FK; it solves nothing (no IK in a page). `interp` says how an extra array is
// blended: 'lin' (default: numbers, nested arrays, a null at either end gives null), 'quat' (a quaternion [w,x,y,z], the
// shorter way round, unit length) or 'step' (the sample before: labels, flags).
const lerp = (a, b, f) => (Array.isArray(a) ? a.map((x, k) => lerp(x, b[k], f))
  : a === null || b === null || a === undefined || b === undefined ? null : a + f * (b - a));
export const nlerp = (a, b, f) => { // quaternions (w, x, y, z), the shorter way round
  if (!a || !b) return null;
  const s = a.reduce((d, x, k) => d + x * b[k], 0) < 0 ? -1 : 1;
  const q = a.map((x, k) => x + f * (s * b[k] - x)), n = Math.hypot(...q);
  return q.map((x) => x / n);
};

export function makePlayer(onFrame, { interp = {} } = {}) {
  let run = null, now = 0, speed = 0.25, playing = false, raf = 0, wall = 0;

  // the sample index i with t[i] <= s < t[i + 1], and the fraction between
  function locate(s) {
    const t = run.t;
    let lo = 0, hi = t.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= s) lo = m; else hi = m; }
    return [lo, hi > lo ? Math.min(1, Math.max(0, (s - t[lo]) / (t[hi] - t[lo]))) : 0, hi];
  }

  const blend = (how, a, b, f) => (how === 'quat' ? nlerp(a, b, f) : how === 'step' ? a : lerp(a, b, f));

  function state(s) {
    const [i, f, j] = locate(s);
    const out = { t: s, i, q: lerp(run.q[i], run.q[j], f), extra: {} };
    if (run.base) {
      out.base = Object.fromEntries(Object.keys(run.base[i]).map((k) =>
        [k, blend(k === 'quat' ? 'quat' : 'lin', run.base[i][k], run.base[j][k], f)]));
    }
    for (const [key, rows] of Object.entries(run.extra ?? {})) out.extra[key] = blend(interp[key], rows[i], rows[j], f);
    return out;
  }

  const end = () => run.t[run.t.length - 1];
  function seek(s) {
    if (!run) return;
    now = Math.min(end(), Math.max(run.t[0], s));
    onFrame(state(now));
  }

  function tick(ms) {
    raf = 0;
    if (!playing) return;
    const dt = wall ? (ms - wall) / 1000 : 0;
    wall = ms;
    seek(now + dt * speed);
    if (now >= end()) { playing = false; onFrame({ ...state(now), ended: true }); return; }
    raf = requestAnimationFrame(tick);
  }

  return {
    load(r) { run = r; playing = false; seek(r.t[0]); },
    play() {
      if (!run) return;
      if (now >= end()) seek(run.t[0]);
      playing = true;
      wall = 0;
      raf ||= requestAnimationFrame(tick);
    },
    pause() { playing = false; },
    playing: () => playing,
    seek,
    speed: (k) => { speed = k; },
    now: () => now,
  };
}
