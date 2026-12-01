// A number box (hwc/web/ui/number.js). Its value takes the slider's path (value.js): set(x) and bounds() clamp and
// quantize to the step grid anchored at min. A typed value is quantized on change (enter, blur); an empty or invalid
// entry falls back to the value in effect. set() and bounds() fire nothing; onChange(x) fires once per commit. A
// non-finite value throws, naming the field, the value and a fix.
import { el } from './dom.js';
import { lockNode } from './lock.js';
import { checkEnds, checkNumber, checkStep, fitTo } from './value.js';

/**
 * @param {{ label: string, unit?: string, min?: number, max?: number, step?: number, value?: number, onChange?: (x: number) => void }} o
 */
export function numberField({ label, unit = '', min, max, step, value = 0, onChange = () => {} }) {
  const who = `numberField("${label}")`;
  checkStep(who, step);
  if (min != null && max != null) checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 10');
  checkNumber(who, 'value', value, 'e.g. value: 4');
  let lo = min ?? -Infinity, hi = max ?? Infinity;
  let cur = fitTo(value, lo, hi, step);
  const input = el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit });
  const paint = () => { input.value = String(cur); };
  input.addEventListener('change', () => {
    const raw = input.value.trim();
    const x = raw === '' ? NaN : Number(raw);
    if (Number.isFinite(x)) cur = fitTo(x, lo, hi, step);
    paint();
    onChange(cur);
  });
  /** @param {string} k @param {number | undefined} v */
  const attr = (k, v) => (v == null || !Number.isFinite(v) ? input.removeAttribute(k) : input.setAttribute(k, String(v)));
  return {
    root: el('label', { class: 'field' }, el('span', {}, label), input),
    input,
    get: () => cur,
    /** @param {number} x */
    set(x) { checkNumber(who, 'set(value)', x, 'e.g. set(4)'); cur = fitTo(x, lo, hi, step); paint(); },
    /** @param {number | undefined} a @param {number | undefined} b */
    bounds(a, b) {
      if (a != null && b != null) checkEnds(`${who}.bounds`, a, b, ['min', 'max'], 'e.g. bounds(0, 10)');
      lo = a ?? -Infinity;
      hi = b ?? Infinity;
      attr('min', a);
      attr('max', b);
      cur = fitTo(cur, lo, hi, step);
      paint();
    },
    /** @param {boolean | string | null} why */
    lock: (why) => lockNode(input, why),
  };
}
