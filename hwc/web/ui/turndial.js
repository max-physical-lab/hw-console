// A dial for an axis: the angle it is at in the middle, the hand where it is, the ring where it was told to go. Angles are degrees,
// 0 up, clockwise (zero: where 0 sits on the face, ccw: true to count the other way, for a tilt seen from the side).
// Without min and max the axis turns without ends: a full circle, unwrapped angles (740 is two turns and 20°) and the whole turns
// under the number. With both it is an arc from min to max, a degree drawn as a degree.
// With onTurn it is also the control: press a point to go there (an endless axis the short way), drag to go on (as many turns as you
// drag), type the angle in the box; arrows and, with the dial focused, the wheel step 1° (10° with Shift); Page keys a turn (10° on
// an arc, Home and End its ends); −1 / +1 for a whole turn of an endless axis. onTurn(target) gets the angle asked for.
// turnDial({ label, onTurn, min, max, zero, ccw }) -> { root, set(angle, target), lock(why) }; angle null or not finite: unknown (—),
// and nothing to aim from.
import { el, put, putAttr, svg } from './dom.js';
import { describe, fail } from './errors.js';
import { lockNode } from './lock.js';
import { button } from './controls.js';
import { numberField } from './number.js';
import { clampTo } from './value.js';

const TURN = 360;
/** The same direction in [-180, 180). */
const wrap = (/** @type {number} */ a) => ((((a + 180) % TURN) + TURN) % TURN) - 180;
const turnsOf = (/** @type {number} */ a) => Math.round((a - wrap(a)) / TURN);
const signed = (/** @type {number} */ n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const ARROWS = /** @type {Record<string, number>} */ ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 });
const NOTCH = 40; // wheel travel for one step (a mouse notch is 100 or so, a trackpad sends many small ones)
const R = 42;
/** The point of the face at d degrees clockwise from up. @param {number} d */
const spot = (d) => `${(50 + R * Math.sin((d * Math.PI) / 180)).toFixed(2)} ${(50 - R * Math.cos((d * Math.PI) / 180)).toFixed(2)}`;

/** @param {{ label: string, onTurn?: ((target: number) => void) | null, min?: number | null, max?: number | null, zero?: number, ccw?: boolean }} o
 *  @returns {{ root: HTMLDivElement, set: (angle: number | null | undefined, target?: number | null) => void, lock: (why: string | null) => void }} */
export function turnDial({ label, onTurn = null, min = null, max = null, zero = 0, ccw = false }) {
  if (typeof label !== 'string' || label === '') throw fail('turnDial()', `label must be a non-empty string, got ${describe(label)}`, "e.g. turnDial({ label: 'pan' })");
  const ends = min !== null && max !== null ? { min, max } : null;
  if ((min === null) !== (max === null) || (ends && !(ends.max > ends.min && ends.max - ends.min <= TURN))) {
    throw fail(`turnDial("${label}")`, `min and max come together, max above min by a turn at most, got ${describe(min)} and ${describe(max)}`, 'e.g. min: -35, max: 80');
  }
  const sign = ccw ? -1 : 1;
  /** Where the angle v sits on the face. @param {number} v */
  const facing = (v) => zero + sign * v;
  const number = svg('text', { class: 'dial-number', x: 50, y: 53 }), turns = svg('text', { class: 'dial-unit', x: 50, y: 67 });
  const goal = svg('circle', { class: 'turn-goal', cx: 50, cy: 8, r: 5 }), hand = svg('path', { class: 'turn-hand', d: 'M 50 3 L 50 15' });
  // the box ends under the arc's lowest point (never above the number), so an upper arc leaves no hole below it
  const down = (/** @type {number} */ v) => 50 - R * Math.cos((facing(v) * Math.PI) / 180);
  const bottom = !ends || Math.abs(wrap(180 - facing((ends.min + ends.max) / 2))) <= (ends.max - ends.min) / 2
    ? 100 : Math.max(66, Math.ceil(Math.max(down(ends.min), down(ends.max)) + 8));
  const face = svg('svg', { viewBox: `0 0 100 ${bottom}`, 'aria-hidden': 'true' });
  const track = ends && ends.max - ends.min < TURN
    ? svg('path', { class: 'dial-track', d: `M ${spot(facing(ccw ? ends.max : ends.min))} A ${R} ${R} 0 ${ends.max - ends.min > 180 ? 1 : 0} 1 ${spot(facing(ccw ? ends.min : ends.max))}` })
    : svg('circle', { class: 'dial-track turn-ring', cx: 50, cy: 50, r: R });
  face.append(track, goal, hand, number, turns);
  const dial = el('div', { class: 'turn-face' }, face);
  const root = el('div', { class: 'dial turndial' }, dial, el('span', { class: 'dial-label', 'aria-hidden': 'true' }, label));
  /** @type {number | null} */
  let at = null;
  /** @type {number | null} */
  let aim = null;
  /** @type {number | null} where the pointer was, while it drags */
  let from = null;
  /** @type {string | null} */
  let why = null;
  /** @type {string | null | undefined} the reason the box was last locked for */
  let boxWhy;
  /** @type {HTMLButtonElement[]} */
  const whole = [];
  const box = onTurn && numberField({
    label: { text: `${label} target`, hidden: true }, unit: '°', step: 0.1, ...ends, onChange: (v) => go(v), attrs: { class: 'turn-type' },
  });
  const paint = () => {
    const shown = at === null ? null : ends ? at : wrap(at);
    const text = shown === null ? '—' : `${shown.toFixed(1)}°`;
    const n = at === null || ends ? 0 : turnsOf(at), m = aim === null || ends ? n : turnsOf(aim);
    const words = n === m ? (n ? `${signed(n)} turn${Math.abs(n) > 1 ? 's' : ''}` : '') : `turn ${signed(n)} → ${signed(m)}`;
    put(number, text);
    put(turns, words);
    for (const [node, angle] of /** @type {const} */ ([[hand, at], [goal, aim]])) {
      node.toggleAttribute('hidden', angle === null);
      if (angle !== null) putAttr(node, 'transform', `rotate(${wrap(facing(angle)).toFixed(1)} 50 50)`);
    }
    const said = [text, words].filter(Boolean).join(', ');
    if (!box) {
      putAttr(dial, 'aria-label', `${label}: ${said}`);
      return;
    }
    putAttr(dial, 'aria-valuenow', aim === null ? null : String(Math.round(aim * 10) / 10));
    putAttr(dial, 'aria-valuetext', said);
    const held = why ?? (aim === null ? 'no reading' : null);
    if (held !== boxWhy) box.lock((boxWhy = held)); // locking discards typing: only when the reason changes
    if (aim === null) box.input.value = '';
    else box.set(aim);
  };
  /** @param {number} v */
  const go = (v) => {
    if (why || aim === null || !onTurn) return;
    aim = Math.round((ends ? clampTo(v, ends.min, ends.max) : v) * 10) / 10;
    paint();
    onTurn(aim);
  };
  /** @param {number} delta */
  const turn = (delta) => { if (aim !== null) go(aim + delta); };
  if (box) {
    for (const [k, v] of Object.entries({ role: 'spinbutton', tabindex: '0', 'aria-label': `${label} target`, ...(ends && { 'aria-valuemin': String(ends.min), 'aria-valuemax': String(ends.max) }) })) dial.setAttribute(k, v);
    const pointerAngle = (/** @type {PointerEvent} */ e) => {
      const rect = face.getBoundingClientRect();
      return (Math.atan2(e.clientX - rect.left - rect.width / 2, rect.top + rect.width / 2 - e.clientY) * 180) / Math.PI;
    };
    dial.addEventListener('pointerdown', (e) => {
      if (why || aim === null || e.button > 0) return;
      e.preventDefault();
      dial.focus?.();
      dial.setPointerCapture?.(e.pointerId);
      from = pointerAngle(e);
      const pressed = sign * (from - zero), middle = ends ? (ends.min + ends.max) / 2 : aim;
      go(middle + wrap(pressed - middle));
    });
    dial.addEventListener('pointermove', (e) => {
      if (from === null) return;
      const now = pointerAngle(e), delta = sign * wrap(now - from);
      from = now;
      if (delta) turn(delta);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) dial.addEventListener(type, () => { from = null; });
    dial.addEventListener('keydown', (e) => {
      const arrow = ARROWS[e.key], page = e.key === 'PageUp' ? 1 : e.key === 'PageDown' ? -1 : 0;
      const end = ends && (e.key === 'Home' ? ends.min : e.key === 'End' ? ends.max : null);
      if (!arrow && !page && end === null) return;
      e.preventDefault();
      if (typeof end === 'number') go(end);
      else turn(arrow ? arrow * (e.shiftKey ? 10 : 1) : page * (ends ? 10 : TURN));
    });
    let rolled = 0;
    dial.addEventListener('wheel', (e) => {
      if (document.activeElement !== dial) return; // a page scrolled past a dial must not move the machine
      e.preventDefault();
      rolled += e.deltaY || e.deltaX; // Shift turns a wheel sideways
      const steps = Math.trunc(rolled / NOTCH);
      if (!steps) return;
      rolled = 0;
      turn(-Math.sign(steps) * (e.shiftKey ? 10 : 1));
    }, { passive: false });
    root.append(box.root);
    if (!ends) {
      whole.push(button('−1 turn', () => turn(-TURN), { size: 'sm' }), button('+1 turn', () => turn(TURN), { size: 'sm' }));
      root.append(el('div', { class: 'turn-whole' }, ...whole));
    }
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
    lock(reason) {
      why = reason;
      if (why) from = null;
      for (const b of whole) lockNode(b, why);
      putAttr(dial, 'aria-disabled', why ? 'true' : null);
      paint();
    },
  };
}
