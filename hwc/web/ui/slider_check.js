// The slider's argument checks beyond its ends and step (slider.js): readout, format, valuetext, overflow, precision and attrs. Each
// check names the slider and the field, the value it got and a fix (errors.js). A check that passes changes nothing.
import { checkAttrs } from './dom.js';
import { describe, fail } from './errors.js';
import { checkFn } from './value.js';

/**
 * @param {string} who the slider, named in an error
 * @param {{ readout: unknown, format: unknown, valuetext: unknown, overflow: unknown, precision: unknown, attrs: unknown }} o
 */
export function checkSliderShape(who, { readout, format, valuetext, overflow, precision, attrs }) {
  if (readout !== 'number' && readout !== 'output' && readout !== 'none') {
    throw fail(who, `readout must be 'number', 'output' or 'none', got ${describe(readout)}`, "e.g. readout: 'output'");
  }
  if (format != null && readout !== 'output') {
    throw fail(who, `format is shown by readout 'output' only, got readout '${readout}'`, "readout: 'output', or leave format out");
  }
  if (format != null && typeof format !== 'function') {
    throw fail(who, `format must be a function or null, got ${describe(format)}`, 'e.g. format: (x) => x.toFixed(2)');
  }
  if (valuetext != null && readout !== 'none') {
    throw fail(who, `valuetext is shown by readout 'none' only, got readout '${readout}'`, "readout: 'none', or leave valuetext out");
  }
  if (valuetext != null && typeof valuetext !== 'function') {
    throw fail(who, `valuetext must be a function or null, got ${describe(valuetext)}`, 'e.g. valuetext: (x) => `${x} of ten`');
  }
  if (typeof overflow !== 'boolean') throw fail(who, `overflow must be true or false, got ${describe(overflow)}`, 'e.g. overflow: true');
  if (precision != null && !(Number.isInteger(precision) && /** @type {number} */ (precision) >= 0 && /** @type {number} */ (precision) <= 20)) {
    throw fail(who, `precision must be an integer from 0 to 20, got ${describe(precision)}`, 'e.g. precision: 2');
  }
  if (attrs != null) checkAttrs(who, attrs, 'onInput');
}
