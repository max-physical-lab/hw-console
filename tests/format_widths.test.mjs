// hwc/web/ui/format.js (the kit's num, as readouts use it): live numbers keep one length over the ranges a
// page shows, so nothing beside them moves as they change.
import assert from 'node:assert/strict';
import test from 'node:test';
import { UNKNOWN, num } from '../hwc/web/ui/format.js';

// value sweep over [lo, hi] including the values that change a string's
// length: zero from both sides, the digit-count boundaries
function sweep(lo, hi, d) {
  const out = [lo, hi, 0, -0, 1e-9, -1e-9, 0.5 * 10 ** -d, -0.49 * 10 ** -d];
  for (let p = 10 ** -d; p <= Math.max(-lo, hi); p *= 10) out.push(p, -p, p - 10 ** -d, -(p - 10 ** -d));
  for (let i = 0; i <= 200; i++) out.push(lo + ((hi - lo) * i) / 200);
  return out.filter((v) => v >= lo && v <= hi);
}

// [what, lo, hi, decimals, width]: the padded readouts the pages print
const RANGES = [
  ['Position: distance to target, mm', 0, 999.99, 2, 6],
  ['Position: angle to target, deg', 0, 99.99, 2, 5],
  ['Position: lag, mm', 0, 99.999, 3, 6],
  ['Position: lag angle, deg', 0, 9.999, 3, 5],
  ['Sensor: height, mm', 0, 999.9, 1, 5],
  ['Sensor: pixel', 0, 9999, 0, 4],
  ['Sensor: frame age, ms', 0, 9999, 0, 4],
  ['Move: progress, %', 0, 100, 0, 3],
  ['replay: time, s', 0, 99.999, 3, 6],
  ['replay: off target, mm', 0, 999.9, 1, 5],
  ['replay: estimate off by, mm', 0, 99.99, 2, 5],
  ['replay: tilt, deg', 0, 99.9, 1, 4],
];

test('padded readouts keep one length over their range', () => {
  for (const [what, lo, hi, d, w] of RANGES) {
    const lengths = new Set(sweep(lo, hi, d).map((v) => num(v, Number(d), Number(w)).length));
    assert.deepEqual([...lengths], [w], String(what));
  }
});

test('signed cells: the sign shows only where the rounded value is not zero', () => {
  assert.equal(num(-0.001, 2), '0.00');
  assert.equal(num(-0.0049, 2), '0.00');
  assert.equal(num(-0.005, 2), '-0.01'); // toFixed's own rounding, kept
  assert.equal(num(-0, 1), '0.0');
  assert.equal(num(-1.25, 1), '-1.3'); // exact in binary: toFixed rounds the half away from zero
  assert.equal(num(130.456, 2), '130.46');
  assert.equal(num(-60, 2, 7), ' -60.00');
});

test('an unknown value is a dash at the same width', () => {
  for (const v of [null, undefined, NaN, Infinity, -Infinity]) {
    assert.equal(num(v, 2, 6), `     ${UNKNOWN}`);
    assert.equal(num(v, 1), UNKNOWN);
  }
});
