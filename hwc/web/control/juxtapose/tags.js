// The name tags under the two machines: placed on screen, and not shown where something lies over the view (a window, the bar, the sheet).
import { setVar } from '../style.js';

const OVER = '.desk > .win, .console, .hubs, .jux, body.phone .desk, .stopdock';

/** Hides each tag that would be under or across one of those. */
export function hideCovered(/** @type {HTMLElement[]} */ tags) {
  const boxes = [...document.querySelectorAll(OVER)].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  for (const t of tags) {
    const a = t.getBoundingClientRect();
    t.classList.toggle('covered', boxes.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
  }
}

/** at: each machine's foot on screen [x, y] (px) */
export function placeTags(/** @type {HTMLElement[]} */ tags, /** @type {number[][]} */ at) {
  const within = (/** @type {number} */ x, /** @type {number} */ most) => Math.min(Math.max(x, 0), most);
  const apart = Math.max(0, 170 - Math.abs(at[1][0] - at[0][0])) / 2; // close together: the names part, not the machines
  tags.forEach((t, i) => {
    setVar(t, '--x', `${within(at[i][0] + (i ? apart : -apart) - 85, window.innerWidth - 170) + 85}px`);
    setVar(t, '--y', `${within(at[i][1], window.innerHeight - 40)}px`);
  });
  hideCovered(tags);
}
