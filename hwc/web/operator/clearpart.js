// Where the machine fits on a screen partly covered by windows. Pure: boxes {x, y, w, h} and the view {w, h} in CSS px.

const LEAST = 0.45; // a machine drawn smaller than this is worse than one partly under a window: then the view stays centered
const GAP = 8; // px kept between the machine's part and a window

/** How large the machine is drawn in a part rw × rh of a view h high, 1 = its full size: the part's height, or its width in a narrow one.
 *  @param {number} rw @param {number} rh @param {number} h */
export const zoomFor = (rw, rh, h) => Math.min(1, rh / h, (1.4 * rw) / h);

/** What to leave out on each side so that the rest holds no window and shows the machine as large as possible (of equals, the roomiest).
 *  null: nothing covers the view, or every free part is too small.
 *  @param {{ w: number, h: number }} view @param {{ x: number, y: number, w: number, h: number }[]} boxes
 *  @returns {{ top: number, bottom: number, left: number, right: number } | null} */
export function clearPart({ w, h }, boxes) {
  const all = boxes.map((b) => ({ x0: b.x - GAP, x1: b.x + b.w + GAP, y0: b.y - GAP, y1: b.y + b.h + GAP }))
    .filter((b) => b.x1 > 0 && b.x0 < w && b.y1 > 0 && b.y0 < h).sort((a, b) => a.y0 - b.y0);
  if (!all.length)
    return null;
  const lefts = [0, ...all.map((b) => b.x1)], rights = [w, ...all.map((b) => b.x0)];
  let best = null, zoom = LEAST, area = 0;
  for (const x0 of lefts)
    for (const x1 of rights) {
      if (x0 < 0 || x1 > w || x1 <= x0)
        continue;
      let y = 0; // the free run of this column of the screen starts here
      for (const b of [...all.filter((o) => o.x1 > x0 && o.x0 < x1), { y0: h, y1: h }]) {
        const rh = Math.min(h, b.y0) - y, z = zoomFor(x1 - x0, rh, h), a = (x1 - x0) * rh;
        if (rh > 0 && (z > zoom || (z === zoom && a > area))) {
          best = { top: y, bottom: h - y - rh, left: x0, right: w - x1 };
          zoom = z;
          area = a;
        }
        y = Math.max(y, b.y1);
      }
    }
  return best;
}
