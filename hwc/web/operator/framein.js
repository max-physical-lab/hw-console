// The control page's view framed in the part of the screen nothing covers, and the timing of a turn (camera.js). No three.js here: a page
// with a stand-in camera (gallery/) frames it the same way.
import { zoomFor } from './clearpart.js';

export const TURN = 320; // ms a turn takes (none with reduced motion)
export const ease = (/** @type {number} */ k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2); // cubic in-out
export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The control page's view, centered in the part of the screen its windows
// leave free: cover() -> {top, bottom, left, right} px covered (a phone:
// win/phone.js; a desk: win/uncovered.js), or null (the whole screen).
// The projection center moves to that part's center, and the zoom fits the
// machine to it (portrait: to its width). -> refit(smooth), for when it
// changes; smooth: eased there (a window moved), else at once (a drag). v.free:
// the share of the screen's width that part has (control/juxtapose fits two machines into it).
export function frameIn(v, cover) {
  let at = null, moving = 0; // where the view is: {dx, dy, zoom}
  const put = (to) => {
    at = to;
    const w = window.innerWidth, h = window.innerHeight;
    v.camera.setViewOffset(w, h, to.dx, to.dy, w, h);
    v.camera.zoom = to.zoom;
    v.camera.updateProjectionMatrix();
    v.render();
  };
  const fit = (smooth = false) => {
    const w = window.innerWidth, h = window.innerHeight;
    const c = cover() ?? { top: 0, bottom: 0, left: 0, right: 0 };
    const rw = Math.max(1, w - c.left - c.right), rh = Math.max(1, h - c.top - c.bottom);
    v.free = rw / w;
    const to = { dx: (c.right - c.left) / 2, dy: (c.bottom - c.top) / 2, zoom: zoomFor(rw, rh, h) };
    cancelAnimationFrame(moving);
    if (!smooth || !at || still())
      return put(to);
    const from = at, t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / TURN)), e = ease(k), mix = (key) => from[key] + (to[key] - from[key]) * e;
      put({ dx: mix('dx'), dy: mix('dy'), zoom: mix('zoom') });
      if (k < 1)
        moving = requestAnimationFrame(step);
    };
    moving = requestAnimationFrame(step);
  };
  window.addEventListener('resize', () => fit()); // after the viewer's own resize handler
  fit();
  return fit;
}
