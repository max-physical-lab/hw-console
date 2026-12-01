// The replay time helpers (hwc/web/replay/time.js): nextUp is the next double above x, and a run's span is never empty, even for a
// single sample at a time too large for a 0.005 s step to move (|t| near 1e17).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextUp, spanOf, TIME_STEP } from '../hwc/web/replay/time.js';

test('nextUp: the next double above x, and the smallest positive double above 0', () => {
  assert.equal(nextUp(1), 1 + Number.EPSILON);
  assert.equal(nextUp(1e17), 1e17 + 16);
  assert.equal(nextUp(-1e17), -1e17 + 16, 'a negative x moves toward zero');
  assert.equal(nextUp(0), Number.MIN_VALUE);
});

test('spanOf: a single sample at t = 0 spans one time step; at a huge |t| the span is still not empty', () => {
  assert.deepEqual(spanOf({ t: [0] }), [0, TIME_STEP]);
  const [a, b] = spanOf({ t: [1e17] });
  assert.ok(b > a, `span [${a}, ${b}]`);
  const [c, d] = spanOf({ t: [-1e17] });
  assert.ok(d > c, `span [${c}, ${d}]`);
  assert.equal(d, -1e17 + 16);
});
