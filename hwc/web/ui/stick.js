// A spring-centred two-axis pad: drag the knob, it returns on release, or when the window loses focus. onInput(x, y) in -1..1, x right,
// y up; (0, 0) on release.
// set(x, y) draws a position that came from elsewhere (keys, the host); a pad being dragged ignores it.
import { el } from './dom.js';
import { describe, fail } from './errors.js';

const clamp = (/** @type {number} */ v) => Math.max(-1, Math.min(1, v));

/** @param {{ label: string, onInput: (x: number, y: number) => void }} o
 *  @returns {{ root: HTMLDivElement, set: (x: number, y: number) => void }} */
export function stick({ label, onInput }) {
  if (typeof label !== 'string' || label === '') throw fail('stick()', `label must be a non-empty string, got ${describe(label)}`, "e.g. stick({ label: 'Walk', onInput })");
  const knob = el('i', { class: 'stick-knob' });
  const pad = el('div', { class: 'stick-pad', role: 'group', 'aria-label': label }, knob);
  const root = el('div', { class: 'stick' }, pad, el('span', { class: 'stick-label' }, label));
  /** @type {number | null} */
  let held = null;
  const draw = (/** @type {number} */ x, /** @type {number} */ y) => { knob.style.left = `${50 + 50 * x}%`; knob.style.top = `${50 - 50 * y}%`; };
  const at = (/** @type {PointerEvent} */ e) => {
    const r = pad.getBoundingClientRect();
    return [clamp((2 * (e.clientX - r.left)) / r.width - 1), clamp(1 - (2 * (e.clientY - r.top)) / r.height)];
  };
  const move = (/** @type {PointerEvent} */ e) => { if (e.pointerId !== held) return; const [x, y] = at(e); draw(x, y); onInput(x, y); };
  const release = () => { if (held === null) return; held = null; draw(0, 0); onInput(0, 0); };
  const end = (/** @type {PointerEvent} */ e) => { if (e.pointerId === held) release(); };
  globalThis.window?.addEventListener('blur', release);
  pad.addEventListener('pointerdown', (e) => {
    if (held !== null || e.button !== 0) return;
    e.preventDefault();
    held = e.pointerId;
    pad.setPointerCapture?.(held);
    move(e);
  });
  pad.addEventListener('pointermove', move);
  for (const type of /** @type {const} */ (['pointerup', 'pointercancel', 'lostpointercapture'])) pad.addEventListener(type, end);
  draw(0, 0);
  return { root, set: (/** @type {number} */ x, /** @type {number} */ y) => { if (held === null) draw(clamp(x), clamp(y)); } };
}
