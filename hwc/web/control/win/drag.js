// The desk's drag (hwc/web/control/win/desk.js): a window moves by its grip or its head's blank room; Shift snaps it (geometry.js snap) to the
// view's edges and the other windows, pressed or let go mid-drag too. The focused grip moves it with the arrow keys (Shift: further). A drop saves the window as the user's (desk: save), then
// resolves what it now covers (desk: rearrange). The guides (gv, gh) are the desk's.
import { setVar } from '../style.js';
import { snap } from './geometry.js';

const box = (/** @type {Element} */ e) => {
  const r = e.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** @typedef {import('./addopts.js').Win} Win */
/** @typedef {{ w: Win, id: number, dx: number, dy: number, cx: number, cy: number, shift: boolean }} Drag */
/** @param {{ gv: HTMLElement, gh: HTMLElement, shown: () => Win[], obstacles: () => Element[], view: () => import('./geometry.js').View,
 *  place: (w: Win, x: number, y: number) => void, save: (id: string) => void, rearrange: () => void, can: (w: Win) => boolean, hint: () => void }} o */
export function dragging({ gv, gh, shown, obstacles, view, place, save, rearrange, can, hint }) {
  let drag = /** @type {Drag | null} */ (null);
  const guide = /** @type {(g: HTMLElement, at: number | null, side?: 'left' | 'top') => void} */ ((g, at, side) => {
    g.classList.toggle('shown', at != null);
    if (at != null) {
    if (side === 'left')
    setVar(g, '--guide-x', `${at}px`); else
    setVar(g, '--guide-y', `${at}px`);
  }
  });
  function move() {
    const { w, dx, dy, cx, cy, shift } = /** @type {Drag} */ (drag);
    let x = cx - dx, y = cy - dy;
    if (shift) {
      const b = box(w.root), others = [...shown().filter((o) => o !== w).map((o) => o.root), ...obstacles()].map(box);
      const s = snap({ x, y, w: b.w, h: b.h }, others, view());
      [x, y] = [s.x, s.y];
      guide(gv, s.gx, 'left');
      guide(gh, s.gy, 'top');
    } else {
      guide(gv, null);
      guide(gh, null);
    }
    place(w, x, y);
  }
  /** @param {Win} w @param {Element} grip @param {PointerEvent} e */
  function grab(w, grip, e) {
    if (e.button !== 0 || drag || !can(w))
      return;
    const b = box(w.root);
    drag = { w, id: e.pointerId, dx: e.clientX - b.x, dy: e.clientY - b.y, cx: e.clientX, cy: e.clientY, shift: e.shiftKey };
    try {
      grip.setPointerCapture(e.pointerId);
    } catch { /* not a live pointer (a synthetic event): moves still reach the grip */ }
    w.root.classList.add('dragging');
    hint();
  }
  /** @param {PointerEvent} e */
  function track(e) {
    if (drag?.id !== e.pointerId)
      return;
    Object.assign(drag, { cx: e.clientX, cy: e.clientY, shift: e.shiftKey });
    move();
  }
  /** @param {PointerEvent} e */
  function drop(e) {
    if (drag?.id !== e.pointerId)
      return;
    drag.w.root.classList.remove('dragging');
    guide(gv, null);
    guide(gh, null);
    const id = drag.w.id;
    drag = null;
    save(id); // the moved window is the user's before anything is placed
    rearrange();
  }
  const ARROWS = /** @type {Record<string, [number, number]>} */ ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] });
  /** @param {Win} w @param {KeyboardEvent} e */
  function nudge(w, e) {
    const way = ARROWS[e.key];
    if (!way || !can(w))
      return;
    e.preventDefault();
    e.stopPropagation(); // the page's own arrow keys do not hear it
    const b = box(w.root), by = e.shiftKey ? 50 : 10;
    place(w, b.x + way[0] * by, b.y + way[1] * by);
    save(w.id);
    rearrange();
  }
  const shift = (/** @type {boolean} */ on) => (/** @type {KeyboardEvent} */ e) => {
    if (drag && e.key === 'Shift' && drag.shift !== on) {
    drag.shift = on;
    move();
  }
  };
  const down = shift(true), up = shift(false);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return {
    grab, track, drop, nudge,
    busy: () => !!drag, // a layout asked while a window is dragged waits for the drop
    dispose() {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    },
  };
}
