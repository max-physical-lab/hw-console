// The control page's number text (hwc/web/control/*: the kit's num/sig and the sigValue/sigText pair): one rule everywhere.
// A value that is not finite is the dash in text, a value that rounds to zero carries no sign, and sigValue stays a NUMBER for the
// sites that compute with it (sigText is the text of the same number).
import assert from 'node:assert/strict';
import test from 'node:test';
import { install } from '../hwc/web/test-dom.mjs';

install();
const { sigValue, sigText } = await import('../hwc/web/control/units.js');
const { rateText } = await import('../hwc/web/control/timescale.js');
const { spanText } = await import('../hwc/web/control/chart/timeaxis.js');
const { tickLabel } = await import('../hwc/web/control/chart/timechart.js');

test('sigValue is the number the old toPrecision text read back to, for every finite value', () => {
  for (const v of [0.5, -0.5, 2.675, -2.675, 12345, 9.9e20, 1.5e21, 1.5e-7, -1.5e-7, 0.0001, 1, 0, -0.0001, 999.96]) {
    for (const n of [1, 2, 3]) assert.equal(sigValue(v, n), +v.toPrecision(n), `${v} to ${n}`);
  }
  // a number, not text: the sites that compute with it (wheeled, sized) keep NaN as NaN
  assert.ok(Number.isNaN(sigValue(NaN, 2)));
});

test('sigText: the text of sigValue; a non-finite value is the dash, never NaN or Infinity', () => {
  assert.equal(sigText(NaN, 2), '–');
  assert.equal(sigText(Infinity, 3), '–');
  assert.equal(sigText(-Infinity, 2), '–');
  assert.equal(sigText(1.5, 3), '1.5', 'trailing zeros stripped, as the toPrecision text was');
  assert.equal(sigText(12345, 3), '12300');
  assert.equal(sigText(-0.0001, 2), '-0.0001', 'ASCII minus, as sigValue reads it');
  assert.equal(sigText(1.5e-7, 2), '1.5e-7');
});

test('the text sites: a non-finite value shows the dash (the chart tick)', () => {
  assert.equal(tickLabel(NaN), '–');
  assert.equal(tickLabel(Infinity), '–');
  assert.equal(tickLabel(-1.5), '-1.5');
});

test('rateText and spanText: a non-finite value is the dash; a negative zero prints as zero', () => {
  assert.equal(rateText(NaN), '–×');
  assert.equal(spanText(-0.04), '0.0 s');
  assert.equal(spanText(12.5), '13 s');
});
