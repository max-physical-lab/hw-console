// A slider pose sure to close without asking the host (hwc/web/control/wall.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inWall } from '../hwc/web/control/wall.js';

const walls = { pose: [0, 10], lo: [-20, -5], hi: [25, 40] };

test('one axis off the target, inside its interval: sure; the target itself too', () => {
  assert.ok(inWall(walls, [0, 10]));
  assert.ok(inWall(walls, [24.99, 10]));
  assert.ok(inWall(walls, [0, -5]));
  assert.ok(inWall(walls, [0, 40]));
});

test('past the interval, two axes off, or no walls: not sure', () => {
  assert.ok(!inWall(walls, [25.01, 10]));
  assert.ok(!inWall(walls, [0, -5.5]));
  assert.ok(!inWall(walls, [1, 11])); // a second slider before its walls came: each in its interval, not covered
  assert.ok(!inWall(null, [0, 10]));
});
