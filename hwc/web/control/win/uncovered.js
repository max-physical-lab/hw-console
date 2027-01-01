// The part of the screen a desk's windows leave free, for the 3D view behind them (operator/camera.js frameIn).
import { clearPart } from '../../operator/clearpart.js';
import { policy } from '../policy.js';
import { box } from './arrange.js';

/** desk: the desk's root; band(): what else lies over the view (the console, a menu's button); onChange(): another part is free now. It is
 *  called once the windows rest, not while one is dragged or a layout settles.
 *  @param {{ desk: HTMLElement, band?: () => (Element | null | undefined)[], onChange: () => void }} o */
export function uncovered({ desk, band = () => [], onChange }) {
  let timer = /** @type {any} */ (null);
  const changed = () => {
    policy.clear(timer);
    timer = policy.after(() => (desk.querySelector(':scope > .win.dragging') ? changed() : onChange()), policy.desk.reframe);
  };
  const sizes = new ResizeObserver(changed);
  const moves = new MutationObserver((list) => {
    if (list.some((m) => m.type === 'childList'))
      watch();
    changed();
  });
  // a window moves by its style, is sized by data-size and leaves by hidden; what changes inside one (meters, several times a second) is not watched
  const watch = () => {
    for (const w of desk.querySelectorAll(':scope > .win')) {
      sizes.observe(w);
      moves.observe(w, { attributes: true, attributeFilter: ['style', 'hidden', 'data-size'] });
    }
  };
  moves.observe(desk, { childList: true });
  watch();
  return {
    /** -> px covered on each side {top, bottom, left, right}; null: center the view in the whole screen */
    cover: () => clearPart({ w: window.innerWidth, h: window.innerHeight },
      [...desk.querySelectorAll(':scope > .win'), .../** @type {Element[]} */ (band().filter(Boolean))].map(box).filter((b) => b.w > 0 && b.h > 0)),
    dispose() {
      policy.clear(timer);
      sizes.disconnect();
      moves.disconnect();
    },
  };
}
