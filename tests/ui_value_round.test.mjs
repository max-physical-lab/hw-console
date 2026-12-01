// The grid rounding of value.js: float-safe snapping (a value within a few ulps of a grid point is that point), the direction
// rule of a limit's result (down when the limit lowered the value, up when it raised it, nearest when it kept it), and
// half-away-from-zero on the grid index (as format.js rounds).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitTo, gridEnd, quantize, roundFrom } from '../hwc/web/ui/value.js';

const EPS = Number.EPSILON;
// the grid point k of lo + k·step at the decimals of step and lo (what value.js writes)
const point = (/** @type {number} */ lo, /** @type {number} */ step, /** @type {number} */ k) => +(lo + k * step).toFixed(Math.max(String(step).split('.')[1]?.length ?? 0, String(lo).split('.')[1]?.length ?? 0));

test('float-safe snap: a value a few ulps off a grid point is that point, at step 1e-4 near x = 1 and x = 1000', () => {
  for (const lo of [1, 1000]) {
    for (let k = 0; k <= 2000; k += 7) {
      const g = point(lo, 1e-4, k);
      for (const sign of [-1, 1]) {
        const z = g + sign * 4 * EPS * Math.max(1, Math.abs(g));
        assert.equal(quantize(z, lo, 1e-4), g, `lo ${lo} k ${k} noise ${sign}`);
        assert.equal(roundFrom(z, g, lo, 1e-4), g, `lo ${lo} k ${k}: the equal case snaps too`);
      }
    }
  }
});

test('float-safe sweep at step 1e-3 from 0 to 2: every grid point with float noise lands on itself (no misses)', () => {
  let misses = 0;
  for (let k = 0; k <= 2000; k += 1) {
    const g = point(0, 1e-3, k);
    for (const z of [g + 2 * EPS * Math.max(1, g), g - 2 * EPS * Math.max(1, g), g]) {
      if (quantize(z, 0, 1e-3) !== g) misses += 1;
      if (fitTo(z, 0, 2, 1e-3) !== g) misses += 1;
    }
  }
  assert.equal(misses, 0);
});

test('float-safe gridEnd: a max a few ulps above a grid point is that point; a max genuinely below the next point is the point under', () => {
  assert.equal(gridEnd(0, 0.3 + 4 * EPS, 0.1), 0.3);
  assert.equal(gridEnd(0, 0.3 - 4 * EPS, 0.1), 0.3);
  assert.equal(gridEnd(0, 0.29999999995, 0.1), 0.2, 'the spec case: 5e-11 under the point is a real gap, so the point below');
  assert.equal(fitTo(1, 0, 0.3 + 4 * EPS, 0.1), 0.3);
});

test('direction rule: a limit that lowered the value rounds down, raised rounds up, kept it rounds to the nearest', () => {
  assert.equal(roundFrom(1.00005, 1.2, 1, 1e-4), 1.0000, 'lowered: floor of 1.00005 on the grid is 1');
  assert.equal(roundFrom(1.00005, 0.9, 1, 1e-4), 1.0001, 'raised: ceil');
  assert.equal(roundFrom(1.00004, 1.00004, 1, 1e-4), 1, 'kept: nearest');
  assert.equal(roundFrom(1.00006, 1.00006, 1, 1e-4), 1.0001, 'kept: nearest up');
});

test('half-away-from-zero on the grid index: -2.5 on step 1 (unbounded min) is -3, as format.js rounds it', () => {
  assert.equal(quantize(-2.5, -Infinity, 1), -3);
  assert.equal(quantize(2.5, -Infinity, 1), 3);
  assert.equal(quantize(-0.5, -Infinity, 1), -1);
  assert.equal(quantize(0.5, -Infinity, 1), 1);
  assert.equal(quantize(-2.4, -Infinity, 1), -2);
  assert.equal(roundFrom(2.5, 2.5, -Infinity, 1), 3, 'the equal case rounds half away too');
});

test('gridEnd: a max 0.8 above a grid point (1e15 + 0.8, step 1) is the point under it, not the one above', () => {
  assert.equal(gridEnd(0, 1e15 + 0.8, 1), 1e15);
});
