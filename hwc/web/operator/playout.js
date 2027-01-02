// Playout of a live frame stream: the page draws the world as it was `delay` ms ago, blended between the two frames around that moment,
// instead of the newest frame at whatever instant the display asks. Frames arrive at the host's pace in bursts (WiFi, the browser's timers),
// the display at its own: drawing the newest gives steps of uneven length (judder) and a camera that follows them shakes. The host stamps
// frames with its wall clock (`w`, s); the offset between that clock and this page's is the smallest difference seen (a frame that took the
// quickest way), so a late frame is late against it rather than moving it.
// The delay is a floor: a stream that comes in bursts (frames held up and delivered together) needs the picture to stay behind by about the longest
// hold-up, or it runs out of frames between bursts and stands still. The hold-up of a frame is how much later than the quickest frame it came;
// the delay follows the largest recent one (up at once, down slowly) plus SLACK, and the picture's time never goes back.
//   const play = makePlayout({ delay: 60 });  play.push(frame, nowMs);  const f = play.at(nowMs);  // f: a blended frame (or the newest one held), null before any
// Blended: q (linear), base.p (linear) and base.quat (nlerp, the short way), props' p and quat; everything else is the earlier frame's.
const KEEP = 64; // frames kept (about a second at 50 Hz)
const SLACK = 25, MAX_DELAY = 250; // ms: room over the longest hold-up, and the most the picture is ever kept behind
const DECAY = 0.2; // ms the remembered hold-up falls per frame (10 ms a second at 50 Hz)

/** @typedef {{ p: number[], quat: number[], [k: string]: any }} Pose */
/** @typedef {{ w: number, q: number[], base?: { p?: number[], quat?: number[] } | null, props?: Record<string, Pose>, [k: string]: any }} Frame a host frame */
/** @param {number[]} a @param {number[]} b @param {number} f */
const lerp = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
/** @param {number[]} a @param {number[]} b @param {number} f */
const nlerp = (a, b, f) => {
  const s = a.reduce((d, x, i) => d + x * b[i], 0) < 0 ? -1 : 1;
  const q = a.map((x, i) => x + (s * b[i] - x) * f), n = Math.hypot(...q);
  return q.map((x) => x / n);
};
/** @param {Pose} a @param {Pose} b @param {number} f */
const pose = (a, b, f) => ({ ...a, p: lerp(a.p, b.p, f), quat: nlerp(a.quat, b.quat, f) });

/** @param {Frame} a @param {Frame} b @param {number} f @returns {Frame} */
export function blend(a, b, f) {
  const out = { ...a, q: lerp(a.q, b.q, f) };
  if (a.base?.p && b.base?.p) out.base = pose(/** @type {Pose} */ (a.base), /** @type {Pose} */ (b.base), f);
  if (a.props && b.props) out.props = Object.fromEntries(Object.entries(a.props).map(([k, v]) => [k, (/** @type {Record<string, Pose>} */ (b.props))[k] ? pose(v, (/** @type {Record<string, Pose>} */ (b.props))[k], f) : v]));
  return out;
}

/** @param {{ delay?: number }} [o] */
export function makePlayout({ delay = 80 } = {}) {
  let frames = /** @type {Frame[]} */ ([]), offset = /** @type {number | null} */ (null), holdup = 0, shown = -Infinity; // offset: page ms - host ms, the smallest seen; shown: the host time last drawn
  const lag = () => Math.min(MAX_DELAY, holdup > 1 ? Math.max(delay, holdup + SLACK) : delay);
  return {
    /** @param {Frame} frame @param {number} now page ms */
    push(frame, now) {
      const o = now - frame.w * 1000;
      offset = offset === null ? o : Math.min(offset, o);
      holdup = Math.max(o - offset, holdup - DECAY);
      if (frames.length && frame.w <= (/** @type {Frame} */ (frames.at(-1))).w) { frames = []; offset = o; holdup = 0; shown = -Infinity; } // the host restarted its clock (a new session): start over
      frames.push(frame);
      if (frames.length > KEEP) frames.shift();
    },
    /** the frame to draw at page time `now` ms */
    /** @param {number} now */
    at(now) {
      if (!frames.length) return null;
      const t = shown = Math.max(shown, (now - /** @type {number} */ (offset) - lag()) / 1000); // host seconds; never back, when the delay has grown
      if (t <= frames[0].w) return frames[0];
      if (t >= (/** @type {Frame} */ (frames.at(-1))).w) return frames.at(-1);
      let i = frames.length - 2;
      while (frames[i].w > t) i--;
      const [a, b] = [frames[i], frames[i + 1]];
      return blend(a, b, (t - a.w) / (b.w - a.w));
    },
    /** frames newer than what `at(now)` shows are still to come (keep asking for animation frames) */
    pending(/** @type {number} */ now) { return frames.length > 0 && Math.max(shown, (now - /** @type {number} */ (offset) - lag()) / 1000) < (/** @type {Frame} */ (frames.at(-1))).w; },
    reset() { frames = []; offset = null; holdup = 0; shown = -Infinity; },
    delay: lag,
  };
}

// The ordered pacer (a control page's line: its pacer contract push/tick/after/flush/reset): the host's frames handed on at
// the pace the host sent them (each frame carries w, its clock when sent; a frame is due at w + base + delay, base the least lag
// of the last windowS and delay the Q quantile above it, capped at maxDelayS; both ease back at easeRatePerS). A message that is
// not a frame is queued in its place by after(fn): it runs once every frame the host sent before it has been handed on, never ahead
// of them - the exact host frames and the ordering a control page's refusals ride on. Pure: clock and hand-on injected.
const Q = 0.99; // quantile of the lag spread the delay covers (1 % of frames may come late)
const MAX_QUEUE = 120; // frames held at most (2 s): past it, all are handed on
// while the machine is following a hand (a frame's host.stream.moving) the picture is kept no further behind than the median
// jitter, at most LIVE_CAP_S, and comes down at once: what is dragged is seen, not smoothed (2027-01-02: 190-250 ms held otherwise)
const LIVE_Q = 0.5, LIVE_CAP_S = 1 / 30;

/** @typedef {{ w?: number, run?: () => void, [k: string]: any }} Held a frame, or after()'s {run} */
/** @param {(frame: any) => void} deliver @param {() => number} now s @param {{ windowS?: number, maxDelayS?: number, easeRatePerS?: number }} [o] */
export function makeHandOn(deliver, now, { windowS = 3, maxDelayS = 0.25, easeRatePerS = 0.01 } = {}) {
  let q = /** @type {Held[]} */ ([]), lags = /** @type {[number, number][]} */ ([]), base = /** @type {number | null} */ (null), delay = 0, last = /** @type {number | null} */ (null); // q: frames, and after()'s {run} among them
  const hand = (/** @type {Held} */ x) => (x.run ? x.run() : deliver(x));
  /** @param {Held} f */
  function push(f) {
    if (typeof f.w !== 'number') {
      deliver(f);
      return;
    } // a host without w: as it comes
    const t = now(), ease = last === null ? 0 : easeRatePerS * (t - last);
    last = t;
    lags.push([t, t - f.w]);
    while (lags[0][0] < t - windowS)
      lags.shift();
    const ls = lags.map((l) => l[1]).sort((a, b) => a - b);
    base = base === null ? ls[0] : Math.min(ls[0], base + ease);
    const live = !!f.host?.stream?.moving, quantile = live ? LIVE_Q : Q;
    const want = Math.min(live ? LIVE_CAP_S : maxDelayS, Math.max(0, ls[Math.floor(quantile * (ls.length - 1))] - base));
    delay = live ? want : Math.max(want, delay - ease);
    q.push(f);
    if (q.length > MAX_QUEUE)
      flush();
  }
  function tick() { // hand on every frame now due, in order (and the messages queued behind them); true while some are still held
    const t = now();
    while (q.length && (q[0].run || /** @type {number} */ (q[0].w) + /** @type {number} */ (base) + delay <= t))
      hand(/** @type {Held} */ (q.shift()));
    return q.length > 0;
  }
  function flush() {
    const was = q;
    q = [];
    for (const x of was)
    hand(x);
  }
  // discards what is held (never handed on) and forgets the host's clock
  function drop() {
    q = [];
    lags = [];
    base = last = null;
    delay = 0;
  }
  // fn once the frames pushed so far are handed on: now, if none is held
  /** @param {() => void} fn */
  function after(fn) {
    if (q.length)
    q.push({ run: fn }); else
    fn();
  }
  return {
    push, tick, flush, after,
    reset() {
      flush();
      drop();
    }, // a new connection: a new host clock, maybe
    drop, // the line moved to another machine: what the old one sent is not shown on the new
    held: () => q.length,
    delay: () => delay,
  };
}
