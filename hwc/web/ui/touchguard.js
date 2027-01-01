// A finger on a slider inside something that scrolls: the browser moves the slider on touch down, before it knows whether the finger
// will scroll. The guard holds what the slider reports until the finger goes sideways (SIDE px) or lifts without the page having
// taken the gesture; a gesture the page takes (pointercancel) puts the slider back and reports nothing. A mouse or pen is not held.
const SIDE = 6;

/** @param {HTMLInputElement} range @param {() => void} report takes the range's position @param {() => void} restore paints the value in effect
 *  @returns {{ input: () => void, change: () => void }} for the range's input and change events (change first) */
export function touchGuard(range, report, restore) {
  let held = /** @type {{ x: number, y: number, moved: boolean } | null} */ (null);
  const flush = () => { const moved = held?.moved; held = null; if (moved) report(); };
  range.addEventListener('pointerdown', (e) => { held = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY, moved: false } : null; });
  range.addEventListener('pointermove', (e) => {
    const dx = held ? Math.abs(e.clientX - held.x) : 0;
    if (held && dx > SIDE && dx > Math.abs(e.clientY - held.y)) flush();
  });
  range.addEventListener('pointerup', flush);
  range.addEventListener('pointercancel', () => { if (held) { held = null; restore(); } });
  return { input: () => { if (held) held.moved = true; else report(); }, change: flush };
}
