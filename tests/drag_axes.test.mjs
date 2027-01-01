import test from 'node:test';
import assert from 'node:assert/strict';
import { setAxes } from '../hwc/web/control/axes.js';

/** @type {any} */ (globalThis).window = { matchMedia: () => ({ addEventListener() {} }) };
const { canDrag, centerAt, dragPose } = await import('../hwc/web/control/dragmath.js');

test('a drag writes the axes the machine names, wherever its table has them', () => {
  setAxes([['y', 'mm'], ['x', 'mm']]);
  assert.deepEqual(['xy', 'z', 'yaw'].map(canDrag), [true, false, false]);
  assert.deepEqual(dragPose([1, 2], 'xy', [0, 0, 0], [10, 20, 0], [0, 0, 0]), [21, 12]);
  assert.deepEqual(centerAt([5, 5, 5], [1, 2]), [7, 6, 5]);
});

test('a machine whose two axes are angles has no drag', () => {
  setAxes([['pan', '°'], ['tilt', '°']]);
  assert.deepEqual(['xy', 'z', 'yaw'].map(canDrag), [false, false, false]);
});
