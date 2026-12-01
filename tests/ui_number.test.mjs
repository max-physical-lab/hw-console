// The number box (hwc/web/ui/number.js) under happy-dom: set() and bounds() take the slider's value path (quantized to the
// step grid anchored at min, clamped); a non-finite value throws naming the field; a typed value is quantized on change;
// set() and bounds() fire nothing; the step attribute is always written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { numberField } = await import('../hwc/web/ui/number.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));

test('set() quantizes and clamps: set(3.6) on step 1 is 4, set(150) on [0, 10] is 10; nothing fires', () => {
  const fired = [];
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 2, onChange: (x) => fired.push(x) });
  n.set(3.6);
  assert.equal(n.get(), 4);
  assert.equal(n.input.value, '4');
  n.set(150);
  assert.equal(n.get(), 10);
  assert.deepEqual(fired, []);
});

test('the grid is anchored at min: min .05 step .1, the value .42 is .45, set(.33) is .35', () => {
  const n = numberField({ label: 'q', min: 0.05, max: 1, step: 0.1, value: 0.42 });
  assert.equal(n.get(), 0.45);
  n.set(0.33);
  assert.equal(n.get(), 0.35);
});

test('a non-finite value throws, naming the field, the value and a fix (set and constructor)', () => {
  const n = numberField({ label: 'k', min: 0, max: 10, value: 1 });
  assert.throws(() => n.set(NaN), /numberField\("k"\): set\(value\) must be a finite number, got NaN\. e\.g\. set\(4\)/);
  assert.throws(() => n.set(/** @type {any} */ (null)), /set\(value\) must be a finite number, got null/);
  assert.throws(() => numberField({ label: 'k', value: Infinity }), /numberField\("k"\): value must be a finite number, got Infinity/);
  assert.equal(n.get(), 1, 'a refused set leaves the value');
});

test('a typed value is quantized on change: 2.7 on step 1 commits as 3, the box shows 3, onChange gets 3', () => {
  const seen = [];
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 0, onChange: (x) => seen.push(x) });
  n.input.value = '2.7';
  fire(n.input, 'change');
  assert.equal(n.get(), 3);
  assert.equal(n.input.value, '3');
  assert.deepEqual(seen, [3]);
});

test('bounds() quantizes and clamps the value, fires nothing, and an inverted pair throws', () => {
  const fired = [];
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 8, onChange: (x) => fired.push(x) });
  n.bounds(0, 6);
  assert.equal(n.get(), 6);
  assert.equal(n.input.getAttribute('max'), '6');
  n.bounds(undefined, undefined);
  assert.equal(n.input.hasAttribute('max'), false, 'no end: the attribute is left off');
  assert.throws(() => n.bounds(5, 5), /numberField\("k"\)\.bounds: min must be below max, got min 5, max 5/);
  assert.deepEqual(fired, []);
});

test('the step attribute is always written: the step, or any without one', () => {
  assert.equal(numberField({ label: 'a', step: 0.5 }).input.getAttribute('step'), '0.5');
  assert.equal(numberField({ label: 'a' }).input.getAttribute('step'), 'any');
});
