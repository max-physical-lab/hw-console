// A dial for an axis that turns without ends: a full circle, the angle in the middle and the whole turns under it; the pointer is
// where the axis is, the ring where it was told to go. Angles are unwrapped degrees (740 is two turns and 20°), 0 up, clockwise.
// With onTurn it is also the control: press a point to go there the short way, drag round to go on for as many turns as you drag,
// −1 / +1 for a whole turn; arrows step 1° (10° with Shift), Page keys a turn. onTurn(target) gets the unwrapped angle asked for.
// turnDial({ label, onTurn }) -> { root, set(angle, target), lock(why) }; angle null or not finite: unknown (—), and nothing to aim from.
import { el, put, putAttr, svg } from './dom.js';
import { describe, fail } from './errors.js';
import { lockNode } from './lock.js';
import { button } from './controls.js';

const TURN = 360;
/** The same direction in [-180, 180). */
const wrap = (/** @type {number} */ a) => ((((a + 180) % TURN) + TURN) % TURN) - 180;
const turnsOf = (/** @type {number} */ a) => Math.round((a - wrap(a)) / TURN);
const signed = (/** @type {number} */ n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const KEYS = /** @type {Record<string, number>} */ ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: TURN, PageDown: -TURN });

/** @param {{ label: string, onTurn?: ((target: number) => void) | null }} o
 *  @returns {{ root: HTMLDivElement, set: (angle: number | null | undefined, target?: number | null) => void, lock: (why: string | null) => void }} */
export function turnDial({ label, onTurn = null }) {
  if (typeof label !== 'string' || label === '') throw fail('turnDial()', `label must be a non-empty string, got ${describe(label)}`, "e.g. turnDial({ label: 'pan' })");
  const number = svg('text', { class: 'dial-number', x: 50, y: 53 }), turns = svg('text', { class: 'dial-unit', x: 50, y: 67 });
  const goal = svg('circle', { class: 'turn-goal', cx: 50, cy: 8, r: 5 }), hand = svg('path', { class: 'turn-hand', d: 'M 50 3 L 50 19' });
  const face = svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  face.append(svg('circle', { class: 'dial-track turn-ring', cx: 50, cy: 50, r: 42 }), goal, hand, number, turns);
  const dial = el('div', { class: 'turn-face' }, face);
  const root = el('div', { class: 'dial turndial' }, dial, el('span', { class: 'dial-label', 'aria-hidden': 'true' }, label));
  /** @type {number | null} */
  let at = null;
  /** @type {number | null} */
  let aim = null;
  /** @type {number | null} where the pointer was, while it drags */
  let from = null;
  let locked = false;
  const paint = () => {
    const text = at === null ? '—' : `${wrap(at).toFixed(1)}°`;
    const n = at === null ? 0 : turnsOf(at), m = aim === null ? n : turnsOf(aim);
    const words = n === m ? (n ? `${signed(n)} turn${Math.abs(n) > 1 ? 's' : ''}` : '') : `turn ${signed(n)} → ${signed(m)}`;
    put(number, text);
    put(turns, words);
    for (const [node, angle] of /** @type {const} */ ([[hand, at], [goal, aim]])) {
      node.toggleAttribute('hidden', angle === null);
      if (angle !== null) putAttr(node, 'transform', `rotate(${wrap(angle).toFixed(1)} 50 50)`);
    }
    const said = [text, words].filter(Boolean).join(', ');
    if (onTurn) {
      putAttr(dial, 'aria-valuenow', aim === null ? null : String(Math.round(aim * 10) / 10));
      putAttr(dial, 'aria-valuetext', said);
    } else putAttr(dial, 'aria-label', `${label}: ${said}`);
  };
  /** @type {HTMLButtonElement[]} */
  const whole = [];
  /** @param {number} delta */
  const turn = (delta) => {
    if (locked || aim === null || !onTurn) return;
    aim = Math.round((aim + delta) * 10) / 10;
    paint();
    onTurn(aim);
  };
  if (onTurn) {
    for (const [k, v] of Object.entries({ role: 'spinbutton', tabindex: '0', 'aria-label': `${label} target` })) dial.setAttribute(k, v);
    const pointerAngle = (/** @type {PointerEvent} */ e) => {
      const box = face.getBoundingClientRect();
      return (Math.atan2(e.clientX - box.left - box.width / 2, box.top + box.height / 2 - e.clientY) * 180) / Math.PI;
    };
    dial.addEventListener('pointerdown', (e) => {
      if (locked || aim === null || e.button > 0) return;
      e.preventDefault();
      dial.setPointerCapture?.(e.pointerId);
      from = pointerAngle(e);
      turn(wrap(from - aim));
    });
    dial.addEventListener('pointermove', (e) => {
      if (from === null) return;
      const now = pointerAngle(e), delta = wrap(now - from);
      from = now;
      if (delta) turn(delta);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) dial.addEventListener(type, () => { from = null; });
    dial.addEventListener('keydown', (e) => {
      const step = KEYS[e.key];
      if (!step) return;
      e.preventDefault();
      turn(e.shiftKey && Math.abs(step) === 1 ? 10 * step : step);
    });
    whole.push(button('−1 turn', () => turn(-TURN), { size: 'sm' }), button('+1 turn', () => turn(TURN), { size: 'sm' }));
    root.append(el('div', { class: 'turn-whole' }, ...whole));
  } else dial.setAttribute('role', 'img');
  const known = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  paint();
  return {
    root,
    set(angle, target = null) {
      at = known(angle);
      if (from === null) aim = known(target) ?? at;
      paint();
    },
    lock(why) {
      locked = !!why;
      if (locked) from = null;
      for (const b of whole) lockNode(b, why);
      putAttr(dial, 'aria-disabled', why ? 'true' : null);
    },
  };
}
