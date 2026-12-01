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
  assert.throws(() => n.set(NaN), /numberField\("k"\): set\(value\) must be a finite number, got NaN; fix: e\.g\. set\(4\)/);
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
  assert.equal(n.get(), 6, 'an omitted end keeps its value: nothing moves');
  assert.equal(n.input.getAttribute('max'), '6');
  n.bounds(null, null);
  assert.equal(n.input.hasAttribute('max'), false, 'null clears: the attribute is left off');
  assert.throws(() => n.bounds(5, 5), /numberField\("k"\)\.bounds: min must be below max, got min 5, max 5/);
  assert.deepEqual(fired, []);
});

test('the step attribute is always written: the step, or any without one', () => {
  assert.equal(numberField({ label: 'a', step: 0.5 }).input.getAttribute('step'), '0.5');
  assert.equal(numberField({ label: 'a' }).input.getAttribute('step'), 'any');
});

test('grid-safe clamp: min 0, max 10, step 4: set(10) is 8 in get and box; bounds(0, 10) keeps 8', () => {
  const n = numberField({ label: 'k', min: 0, max: 10, step: 4, value: 0 });
  n.set(10);
  assert.equal(n.get(), 8);
  assert.equal(n.input.value, '8');
  n.bounds(0, 10);
  assert.equal(n.get(), 8);
});

test('the given min, max and bounds arguments must be finite numbers: NaN, Infinity and a string throw, naming the field', () => {
  assert.throws(() => numberField({ label: 'k', min: NaN, max: 10 }), /numberField\("k"\): min must be a finite number, got NaN; fix: e\.g\. min: 0, max: 10/);
  assert.throws(() => numberField({ label: 'k', min: 0, max: Infinity }), /numberField\("k"\): max must be a finite number, got Infinity/);
  assert.throws(() => numberField({ label: 'k', min: /** @type {any} */ ('5'), max: 10 }), /numberField\("k"\): min must be a finite number, got "5"/);
  const n = numberField({ label: 'k', min: 0, max: 10, value: 1 });
  assert.throws(() => n.bounds(/** @type {any} */ ('5'), 6), /numberField\("k"\)\.bounds: min must be a finite number, got "5"/);
  assert.throws(() => n.bounds(0, NaN), /numberField\("k"\)\.bounds: max must be a finite number, got NaN/);
  assert.equal(numberField({ label: 'k', min: null, max: undefined, value: 1 }).get(), 1, 'null and undefined are not given');
  assert.equal(n.get(), 1, 'a refused bounds leaves the value');
});

test('typed text is kept while the box is typed in: set() does not rewrite it; change commits and clamps, blur syncs', () => {
  const seen = [];
  const n = numberField({ label: 'k', min: 5, max: 10, step: 1, value: 7, onChange: (x) => seen.push(x) });
  n.input.value = '1';
  fire(n.input, 'input');
  n.set(8);
  assert.equal(n.input.value, '1', 'set() while typing keeps the text');
  fire(n.input, 'change');
  assert.equal(n.get(), 5, 'the typed 1 commits clamped to min');
  assert.equal(n.input.value, '5');
  assert.deepEqual(seen, [5]);
  n.input.value = '3';
  fire(n.input, 'input');
  n.set(9);
  fire(n.input, 'blur');
  assert.equal(n.input.value, '9', 'blur syncs the box to get()');
});

test('a unit of "" gives the box no empty title', () => {
  assert.equal(numberField({ label: 'k', unit: '', value: 1 }).input.hasAttribute('title'), false);
});

test('lock() on a box being typed in: the box shows the value in effect, and a later set repaints it', () => {
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 4 });
  n.input.value = '7';
  fire(n.input, 'input');
  n.lock('busy');
  assert.equal(n.input.value, '4', 'the typed 7 is not committed: the value in effect');
  n.set(3);
  assert.equal(n.input.value, '3', 'the flag is cleared: set repaints');
});

test('onChange fires only when the committed value differs from the value in effect before the change', () => {
  const seen = [];
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 4, onChange: (x) => seen.push(x) });
  n.input.value = '4';
  fire(n.input, 'change');
  assert.deepEqual(seen, [], 'the same value: no fire');
  n.input.value = '';
  fire(n.input, 'change');
  assert.deepEqual(seen, [], 'an empty entry keeps the value: no fire');
  n.set(2);
  n.input.value = '2.2';
  fire(n.input, 'change');
  assert.deepEqual(seen, [], 'set() moved the value to 2: the entry commits 2, which is no change');
  n.input.value = '7';
  fire(n.input, 'change');
  assert.deepEqual(seen, [7]);
});
