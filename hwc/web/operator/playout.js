// Playout of a live frame stream: the page draws the world as it was `delay` ms ago, blended between the two frames around that moment,
// instead of the newest frame at whatever instant the display asks. Frames arrive at the host's pace in bursts (WiFi, the browser's timers),
// the display at its own: drawing the newest gives steps of uneven length (judder) and a camera that follows them shakes. The host stamps
// frames with its wall clock (`w`, s); the offset between that clock and this page's is the smallest difference seen (a frame that took the
// quickest way), so a late frame is late against it rather than moving it.
//   const play = makePlayout({ delay: 80 });  play.push(frame, nowMs);  const f = play.at(nowMs);  // f: a blended frame (or the newest one held), null before any
// Blended: q (linear), base.p (linear) and base.quat (nlerp, the short way), props' p and quat; everything else is the earlier frame's.
const KEEP = 64; // frames kept (about a second at 50 Hz)

const lerp = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
const nlerp = (a, b, f) => {
  const s = a.reduce((d, x, i) => d + x * b[i], 0) < 0 ? -1 : 1;
  const q = a.map((x, i) => x + (s * b[i] - x) * f), n = Math.hypot(...q);
  return q.map((x) => x / n);
};
const pose = (a, b, f) => ({ ...a, p: lerp(a.p, b.p, f), quat: nlerp(a.quat, b.quat, f) });

export function blend(a, b, f) {
  const out = { ...a, q: lerp(a.q, b.q, f) };
  if (a.base?.p && b.base?.p) out.base = pose(a.base, b.base, f);
  if (a.props && b.props) out.props = Object.fromEntries(Object.entries(a.props).map(([k, v]) => [k, b.props[k] ? pose(v, b.props[k], f) : v]));
  return out;
}

export function makePlayout({ delay = 80 } = {}) {
  let frames = [], offset = null; // offset: page ms - host ms, the smallest seen
  return {
    push(frame, now) {
      const o = now - frame.w * 1000;
      offset = offset === null ? o : Math.min(offset, o);
      if (frames.length && frame.w <= frames.at(-1).w) frames = []; // the host restarted its clock (a new session): start over
      frames.push(frame);
      if (frames.length > KEEP) frames.shift();
    },
    /** the frame to draw at page time `now` ms */
    at(now) {
      if (!frames.length) return null;
      const t = (now - offset - delay) / 1000; // host seconds
      if (t <= frames[0].w) return frames[0];
      if (t >= frames.at(-1).w) return frames.at(-1);
      let i = frames.length - 2;
      while (frames[i].w > t) i--;
      const [a, b] = [frames[i], frames[i + 1]];
      return blend(a, b, (t - a.w) / (b.w - a.w));
    },
    /** frames newer than what `at(now)` shows are still to come (keep asking for animation frames) */
    pending(now) { return frames.length > 0 && (now - offset - delay) / 1000 < frames.at(-1).w; },
    reset() { frames = []; offset = null; },
  };
}
