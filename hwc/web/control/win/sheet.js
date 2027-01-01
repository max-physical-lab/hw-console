import { policy } from '../policy.js';
// The phone's bottom sheet (hwc/web/control/win/phone.js): where it settles. Pure, no DOM.
// Heights in px from the screen's bottom; detents ascending (peek, half, full).
export const FLICK = policy.sheet.flickPxPerMs; // px/ms: a release faster than this goes one detent on, whatever is nearest
const TAP = 6; // px: a press that moved less is a tap

// The detents for a screen h px tall: peek (the head and a line of the first window), half, most.
export const detents = (/** @type {number} */ h, peek = 168) => [peek, Math.round(h * 0.5), Math.round(h * 0.86)];

// Where a drag that started at detent `at` and let go at height `h` with
// velocity `v` (px/ms, + up) settles: a flick one detent on in its
// direction, else the nearest. A tap on the grabber (moved < TAP) steps
// up, from the top back to peek. -> the detent's index.
/** @param {{ at: number, h: number, v?: number, moved: number, detents: number[], tapped?: boolean }} o */
export function settle({ at, h, v = 0, moved, detents: d, tapped = false }) {
  if (moved < TAP)
    return tapped ? (at + 1) % d.length : at;
  if (Math.abs(v) > FLICK)
    return Math.max(0, Math.min(d.length - 1, at + Math.sign(v)));
  return d.reduce((b, x, i) => (Math.abs(x - h) < Math.abs(d[b] - h) ? i : b), 0);
}

// How far it is dragged: from its detent by dy (px, + up), kept between a little under peek and the top.
export const dragged = (/** @type {number} */ from, /** @type {number} */ dy, /** @type {number[]} */ d) => Math.max(d[0] - 40, Math.min(d[d.length - 1], from + dy));

// The part of a W × H screen the 3D view is framed in: {top, bottom, left, right} px covered.
// Portrait: under the bar (its bottom, barBottom), above the sheet (sheet px high); on its side
// (W > H): left of the window column (column px wide), under the bar too (the machine is as
// tall as the screen at zoom 1: the machine went under the bar). over: the boxes {y, h} of what else lies over the view (a strip);
// one in the upper half of the screen takes the view's top down to its foot, one in the lower half brings the bottom up to its head.
/** @param {{ W: number, H: number, barBottom: number, sheet: number, column: number, over?: { y: number, h: number }[] }} o */
export function cover({ W, H, barBottom, sheet, column, over = [] }) {
  const c = W > H ? { top: barBottom + 8, bottom: 0, left: 0, right: column + 12 } : { top: barBottom + 8, bottom: sheet, left: 0, right: 0 };
  for (const { y, h } of over.filter((b) => b.h > 0)) {
    if (y + h / 2 < H / 2)
      c.top = Math.max(c.top, y + h + 8);
    else
      c.bottom = Math.max(c.bottom, H - y + 8);
  }
  return c;
}
