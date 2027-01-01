// The dial: an unknown reading is never drawn or said as zero, and the scale's ends are the reading's state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { install } from '../hwc/web/test-dom.mjs';

install();
const { dial } = await import('../hwc/web/ui/dial.js');

test('a dial: its state from the scale, clamped at its ends, and no reading is not zero', () => {
  const d = dial({ label: 'Temperature', unit: '°C', max: 90, warn: 70, bad: 80 });
  const read = () => [d.root.dataset.level, d.root.getAttribute('aria-valuetext') ?? d.root.getAttribute('aria-label'), d.root.getAttribute('aria-valuenow')];
  assert.deepEqual(read(), ['unknown', 'Temperature: no reading', null]);
  d.set(42);
  assert.deepEqual(read(), ['', '42 °C', '42']);
  d.set(70);
  assert.equal(d.root.dataset.level, 'warn');
  d.set(200);
  assert.deepEqual(read(), ['bad', '200 °C', '90']);
  d.set(NaN);
  assert.deepEqual(read(), ['unknown', 'Temperature: no reading', null]);
  assert.throws(() => dial({ label: 'x', max: 0 }), /max must be a number above min/);
});
