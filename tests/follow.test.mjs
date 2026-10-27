// follow.js: the camera's point lags a step but converges, is the same at any frame rate, and does not copy a bobbing height.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSmoother } from '../hwc/web/shared/follow.js';

const run = (hz, seconds, raw) => {
  const s = makeSmoother();
  let out = s.step(raw(0), 0);
  for (let i = 1; i <= seconds * hz; i++) out = s.step(raw(i / hz), (i / hz) * 1000);
  return out;
};

test('the first point is itself; a jump is followed with a lag and reaches it', () => {
  const s = makeSmoother();
  assert.deepEqual(s.step([0, 0, 100], 0), [0, 0, 100]);
  const half = s.step([1000, 0, 100], 100); // 100 ms after a 1 m step: some of it, not all
  assert.ok(half[0] > 100 && half[0] < 500, half[0]);
  const late = s.step([1000, 0, 100], 100 + 3000);
  assert.ok(Math.abs(late[0] - 1000) < 1);
});

test('the lag does not depend on the frame rate', () => {
  const raw = (t) => [t < 1 ? 0 : 500, 0, 100];
  const a = run(20, 1.5, raw), b = run(60, 1.5, raw);
  assert.ok(Math.abs(a[0] - b[0]) < 15, `${a[0]} vs ${b[0]}`);
});

test('a bob of the body height barely moves the camera, a walk moves it fully', () => {
  const bob = run(50, 4, (t) => [0, 0, 100 + 10 * Math.sin(t * 12)]); // 10 mm bob at gait frequency
  assert.ok(Math.abs(bob[2] - 100) < 2, bob[2]);
  const walk = run(50, 8, (t) => [300 * t, 0, 100]); // 0.3 m/s
  assert.ok(Math.abs(walk[0] - 300 * 8) < 300 * 0.35 * 1.1, walk[0]); // trails by speed x tau
});

test('reset forgets the past (no swoop when following starts again)', () => {
  const s = makeSmoother();
  s.step([0, 0, 0], 0);
  s.reset();
  assert.deepEqual(s.step([5000, 0, 0], 10), [5000, 0, 0]);
});
