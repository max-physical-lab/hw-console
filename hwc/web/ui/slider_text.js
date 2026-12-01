// The text a slider's value shows (slider.js, textOf). readout 'number': the valuetext is "3 s" (the value and its unit), the box
// shows the bare value. readout 'output': format(x), with the unit after it: format(x) + " " + unit ("2 Hz"), or String(x) with a unit
// ("2 Hz"); no unit, no space. readout 'none': valuetext(x), which the slider never adds a unit to. A text function that throws, or
// returns no string, throws naming it (format(x) threw …, valuetext(x) must return a string …). The result is what the slider shows.
import { describe, fail } from './errors.js';

/** @type {Record<'format' | 'valuetext', string>} */
export const TEXT_FIX = {
  format: "e.g. format: (x) => x.toFixed(2)",
  valuetext: 'e.g. valuetext: (x) => `${x} of ten`',
};

/**
 * @param {string} who the slider's name in an error
 * @param {{ readout: string, unit: string, format: ((x: number) => string) | null, valuetext: ((x: number) => string) | null }} o
 * @returns {(x: number) => string}
 */
export function textOf(who, { readout, unit, format, valuetext }) {
  const fn = readout === 'output' ? format : readout === 'none' ? valuetext : null;
  const suffix = readout === 'output' && unit ? ` ${unit}` : '';
  if (!fn) return (x) => (readout === 'output' ? `${x}${suffix}` : unit ? `${x} ${unit}` : String(x));
  const name = readout === 'output' ? 'format' : 'valuetext';
  return (x) => {
    let t;
    try {
      t = fn(x);
    } catch (e) {
      throw Object.assign(fail(who, `${name}(${x}) threw ${describe(/** @type {Error} */ (e)?.message ?? e)}`,
        `${name} returns a string for every value the slider takes, ${TEXT_FIX[name]}`), { cause: e });
    }
    if (typeof t !== 'string') throw fail(who, `${name}(${x}) must return a string, got ${describe(t)}`, `${name} returns a string, ${TEXT_FIX[name]}`);
    return readout === 'output' ? `${t}${suffix}` : t;
  };
}
