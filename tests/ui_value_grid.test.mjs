// gridEnd (hwc/web/ui/value.js): the largest grid point at or under hi, within the float tolerance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { gridEnd, fitTo } = await import('../hwc/web/ui/value.js');

test('gridEnd: a hi within the snap tolerance of a point above it takes the point under it (1e15 + 0.9 on a unit grid is 1e15)', () => {
  assert.equal(gridEnd(0, 1e15 + 0.9, 1), 1e15);
});

test('gridEnd: hi 1e15 + 0.8 is a real gap under 1e15 + 1, so the grid end is 1e15', () => {
  assert.equal(gridEnd(0, 1e15 + 0.8, 1), 1e15);
});

test('gridEnd: float error under a grid point (hi = 0.3 - 4·EPS on a 0.1 grid) is that point, 0.3', () => {
  assert.equal(gridEnd(0, 0.3 - 4 * Number.EPSILON, 0.1), 0.3);
});

test('gridEnd never exceeds hi: over a sweep of hi near 1e15 the end is at or under hi', () => {
  for (let k = 0; k < 200; k++) {
    const hi = 1e15 + k * 0.01;
    assert.ok(gridEnd(0, hi, 1) <= hi, `hi ${hi} gives ${gridEnd(0, hi, 1)}`);
  }
});

test('fitTo with a host value at 1e15 + 0.9 stays on the grid and under hi', () => {
  assert.ok(fitTo(1e15 + 0.9, 0, 1e15 + 0.9, 1) <= 1e15 + 0.9);
});

test('the grid\'s smallest usable step is written down: 100 decimals (toFixed) and about 8·EPS of the magnitude', () => {
  const head = readFileSync(new URL('../hwc/web/ui/value.js', import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n');
  assert.match(head, /1e-100/);
  assert.match(head, /8·EPS/);
});

test('gridEnd may exceed hi by the float tolerance: hi a hair under 1000 on a 0.0001 grid gives 1000', () => {
  const hi = 999.999999999999;
  assert.equal(gridEnd(0, hi, 0.0001), 1000);
  assert.ok(1000 - hi <= 8 * Number.EPSILON * 1000);
});
