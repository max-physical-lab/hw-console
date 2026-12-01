// A number box (hwc/web/ui/number.js). Its value takes the slider's path (value.js): set(x) and bounds() quantize to the
// step grid anchored at min and clamp under the grid's end. A typed value is quantized on change (enter, blur); an empty or
// invalid entry falls back to the value in effect. onChange(x) fires once per commit whose value differs from the value in
// effect before it (an entry that settles to the same value does not fire). set() and bounds() fire nothing. While the user
// types, set() and bounds() leave the text in the box until the entry settles (change or blur); lock() settles it too (the box
// shows the value in effect). A locked control's value cannot change (the user cannot type; set() still paints it); uncommitted
// typing is discarded. Every number given (min, max, value, the ends of bounds) must be a finite number: a string or a
// non-finite one throws, naming the field.
// onChange(x) may be null or absent (no listener); anything else that is not a function throws.
// bounds(min, max): an end left out (undefined) keeps its current value; null clears it (no end); a given end is checked
// against the other end (min below max), with the kept one. A cleared end drops the min or max attribute.
// lock(why) takes exactly one argument (the reason, lock.js); retitle(title) sets the own title of the box.
import { el } from './dom.js';
import { checkEnds, checkFn, checkNumber, checkStep, fitTo } from './value.js';
import { lockArg, lockNode, retitleNode } from './lock.js';

/**
 * @param {{ label: string, unit?: string, min?: number, max?: number, step?: number, value?: number, onChange?: ((x: number) => void) | null }} o
 */
export function numberField({ label, unit = '', min, max, step, value = 0, onChange = null }) {
  const who = `numberField("${label}")`;
  checkStep(who, step);
  checkFn(who, 'onChange', onChange, 'e.g. numberField({ label: "n", onChange: (x) => save(x) })');
  if (min != null) checkNumber(who, 'min', min, 'e.g. min: 0, max: 10');
  if (max != null) checkNumber(who, 'max', max, 'e.g. min: 0, max: 10');
  if (min != null && max != null) checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 10');
  checkNumber(who, 'value', value, 'e.g. value: 4');
  let lo = min ?? -Infinity, hi = max ?? Infinity;
  let cur = fitTo(value, lo, hi, step);
  const input = el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit || null });
  let typing = false; // the box holds text the user is typing: a repaint leaves it until the entry settles
  const paint = () => { if (!typing) input.value = String(cur); };
  const settleBox = () => { typing = false; input.value = String(cur); };
  input.addEventListener('input', () => { typing = true; });
  input.addEventListener('blur', settleBox);
  input.addEventListener('change', () => {
    const raw = input.value.trim();
    const x = raw === '' ? NaN : Number(raw);
    const before = cur;
    if (Number.isFinite(x)) cur = fitTo(x, lo, hi, step);
    settleBox();
    if (cur !== before) onChange?.(cur);
  });
  /** @param {string} k @param {number | undefined} v */
  const attr = (k, v) => (v == null || !Number.isFinite(v) ? input.removeAttribute(k) : input.setAttribute(k, String(v)));
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), input),
    input,
    get: () => cur,
    /** @param {number} x */
    set(x) { checkNumber(who, 'set(value)', x, 'e.g. set(4)'); cur = fitTo(x, lo, hi, step); paint(); },
    /** @param {number | undefined | null} a @param {number | undefined | null} b */
    bounds(a, b) {
      const w = `${who}.bounds`;
      if (a != null) checkNumber(w, 'min', a, 'e.g. bounds(0, 10)');
      if (b != null) checkNumber(w, 'max', b, 'e.g. bounds(0, 10)');
      const nlo = a === undefined ? lo : a ?? -Infinity;
      const nhi = b === undefined ? hi : b ?? Infinity;
      if (Number.isFinite(nlo) && Number.isFinite(nhi)) checkEnds(w, nlo, nhi, ['min', 'max'], 'e.g. bounds(0, 10)');
      lo = nlo;
      hi = nhi;
      if (a !== undefined) attr('min', a ?? undefined);
      if (b !== undefined) attr('max', b ?? undefined);
      cur = fitTo(cur, lo, hi, step);
      paint();
    },
    /** @param {...any} args */
    lock(...args) { const why = lockArg(who, args); settleBox(); lockNode(input, why, `${who}.lock()`); },
    /** @param {string} title */
    retitle(title) { retitleNode(input, title, `${who}.retitle()`); },
  };
}
