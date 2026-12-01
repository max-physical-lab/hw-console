// The slider's limit (hwc/web/ui/slider.js, value.js roundFrom) for a user's value: limit's result is clamped into the ends,
// then rounded to the grid from the value limit was given (down when limit lowered it, up when it raised it, the nearest point
// when it kept it), then clamped under the grid's end. One call, no search; no step: the result as it is, clamped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const drag = (/** @type {any} */ s, /** @type {number | string} */ x) => { s.range.value = String(x); fire(s.range, 'input'); };

test('limit: the result is rounded from where it lands: down when limit lowers the value, up when it raises it', () => {
  const down = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: () => 3.3 });
  drag(down, 9);
  assert.equal(down.get(), 3, 'lowered: 3.3 rounds down');
  const up = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: (x) => Math.max(x, 2.5) });
  drag(up, 1);
  assert.equal(up.get(), 3, 'raised: 2.5 rounds up');
  assert.equal(up.range.value, '3');
});

test('limit: below min lands on min; the result is clamped into [min, max] before rounding', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: () => -3, onInput: (x) => inputs.push(x) });
  drag(s, 5);
  assert.deepEqual(inputs, [0]);
});

test('limit: a wall clamp is never crossed: min 0, max 10, step 4 (the top grid point is 8); a limit raising to 9 lands on 8', () => {
  const s = slider({ label: 'x', min: 0, max: 10, step: 4, value: 0, limit: (x) => Math.max(x, 9) });
  drag(s, 1);
  assert.equal(s.get(), 8);
  assert.equal(s.range.value, '8');
});

test('limit: runs once per user value (constant time, no search)', () => {
  let calls = 0;
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: (x) => { calls += 1; return Math.min(x, 7.5); } });
  drag(s, 9);
  assert.equal(calls, 1);
  assert.equal(s.get(), 7);
});

test('limit with no step: the result as it is, clamped to the ends (no rounding)', () => {
  const s = slider({ label: 'x', min: 0, max: 10, value: 0, limit: (x) => Math.min(x, 7.5) });
  drag(s, 9);
  assert.equal(s.get(), 7.5);
  const high = slider({ label: 'x', min: 0, max: 10, value: 0, limit: () => 12 });
  drag(high, 3);
  assert.equal(high.get(), 10, 'the result above max is clamped');
});

test('limit: a result equal to the value keeps it (the nearest grid point is the value itself)', () => {
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: (x) => x });
  drag(s, 4);
  assert.equal(s.get(), 4);
});

