// The time and the numbers of the two-machine view (index.js), pure. Each hub stamps its frames with its own wall clock (`w`, s); the
// offset to this page's clock is the smallest (arrival - w) seen lately, a frame that took the quickest way (operator/playout.js's rule).
// Both machines are drawn at one moment: the one the page's own machine is showing. What is left unknown is the difference of the two
// hubs' quickest one-way delays, which a page that sends nothing cannot measure (0 when both hubs are on one host).
import { blend } from '../../operator/playout.js';

const KEEP_MS = 3000; // offsets and frames older than this are forgotten
const AHEAD_MS = 50; // the most a pose is carried on past the newest frame (one frame at 20 Hz or more)
export const LIVE_MS = 200; // the page's own machine counts as showing a frame this long after it was handed on

/** @typedef {import('../../operator/playout.js').Frame & { paused?: boolean, [k: string]: any }} Frame */

/** @param {number[]} a @param {number[]} b @param {number} f */
const pose6 = (a, b, f) => a.map((x, i) => x + (i < 3 ? b[i] - x : ((((b[i] - x) % 360) + 540) % 360) - 180) * f);

/** @param {Frame} a @param {Frame} b @param {number} f (> 1: carried on) @returns {Frame} */
function mix(a, b, f) {
  const out = blend(a, b, f);
  const from = /** @type {any} */ (a.base), to = /** @type {any} */ (b.base);
  if (from?.pose && to?.pose) out.base = /** @type {any} */ ({ pose: pose6(from.pose, to.pose, f) });
  return out;
}

/** the smallest (arrival - w) of the last KEEP_MS, in ms */
export function offsets() {
  let seen = /** @type {{ at: number, o: number }[]} */ ([]);
  return {
    /** @param {number} w host s @param {number} at page ms */
    add(w, at) {
      seen.push({ at, o: at - w * 1000 });
      seen = seen.filter((s) => s.at > at - KEEP_MS);
    },
    min: () => (seen.length ? Math.min(...seen.map((s) => s.o)) : null),
    clear() { seen = []; },
  };
}

/** one machine's frames as they arrived */
export function stream() {
  const offset = offsets();
  let frames = /** @type {Frame[]} */ ([]), heard = -Infinity;
  return {
    offset: offset.min,
    heard: () => heard,
    newest: () => frames.at(-1),
    /** @param {Frame} f @param {number} at page ms */
    push(f, at) {
      const last = frames.at(-1);
      if (last && f.w <= last.w) { frames = []; offset.clear(); } // its host started its clock over
      offset.add(f.w, at);
      frames.push(f);
      frames = frames.filter((x) => x.w > f.w - KEEP_MS / 1000);
      heard = at;
    },
    /** the frame at host time w: blended, or carried on by at most AHEAD_MS @param {number} w @returns {Frame | null} */
    at(w) {
      const n = frames.length;
      if (n < 2 || w <= frames[0].w)
        return frames[0] ?? null;
      let i = n - 2;
      while (i > 0 && frames[i].w > w) i--;
      const a = frames[i], b = frames[i + 1];
      // past the newest: a frame that is late or a pause; carried on only a little, and not from a paused host
      const most = b.paused ? b.w : b.w + AHEAD_MS / 1000;
      return mix(a, b, (Math.min(w, most) - a.w) / (b.w - a.w));
    },
    clear() { frames = []; offset.clear(); heard = -Infinity; },
  };
}

/** The other hub's time (host s) of the moment the page's own machine shows. `own`: the last frame the page was handed, when, and
 * its clock offset. A page that draws no fresh frame (paused, line down) draws the other at now.
 * @param {{ w: number, at: number } | null} own @param {number | null} ownOffset @param {number} theirOffset @param {number} now */
export function moment(own, ownOffset, theirOffset, now) {
  const page = own && ownOffset !== null && now - own.at < LIVE_MS ? own.w * 1000 + ownOffset : now;
  return (page - theirOffset) / 1000;
}

/** @typedef {{ R: number[], t: number[] }} Placement */
/** How far the two draw one body from each other: the shift of a point of it (mm) and the turn (deg).
 * @param {Placement} a @param {Placement} b @param {number[]} c a point of the body, as built */
export function gap(a, b, [x, y, z]) {
  const at = (/** @type {Placement} */ { R, t }) => [0, 1, 2].map((i) => R[3 * i] * x + R[3 * i + 1] * y + R[3 * i + 2] * z + t[i]);
  const p = at(a), q = at(b);
  const trace = a.R.reduce((s, v, i) => s + v * b.R[i], 0);
  return { mm: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), deg: Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) * 180 / Math.PI };
}

/** how far past "the same" a body is: 1 at 0.5 mm or 0.25 degrees */
export const excess = (/** @type {{ mm: number, deg: number }} */ g) => Math.max(g.mm / 0.5, g.deg / 0.25);

const smooth = (/** @type {number} */ x) => { const s = Math.min(1, Math.max(0, x)); return s * s * (3 - 2 * s); };

/** 0 while the two machines overlap, 1 once the second stands clear (d in machine widths) */
export const apart = (/** @type {number} */ d) => smooth((d - 0.45) / 0.15); // the box a width is counted in is wider than the machine

/** How a body of the second machine is drawn: its opacity and how much of it is the marking colour (0: its own materials). Where
 * they coincide only what differs shows, fading in from the tolerance to twice it (no edge to flicker at).
 * @param {number} d @param {number} e excess() @param {boolean} old the picture is not now */
export function look(d, e, old) {
  const k = apart(d), over = Math.max(0.45 * smooth(d / 0.2), 0.6 * Math.min(1, Math.max(0, e - 1)));
  return { alpha: over + ((old ? 0.35 : 1) - over) * k, tint: old ? 1 : 1 - k };
}
