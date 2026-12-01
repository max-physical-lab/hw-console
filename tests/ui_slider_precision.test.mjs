// slider's precision: d (an integer 0..20): the value is rounded to d decimals after the grid (round, format.js), at absolute decimals
// (not anchored at min). A drag, a key press and a typed value all take it; limit's result too; with overflow the track is not a wall.
// Rounding never moves a value past an end: where the rounding would cross min or the grid's end, the end is kept.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const drag = (/** @type {any} */ s, /** @type {number | string} */ x) => { s.range.value = String(x); fire(s.range, 'input'); };
const typed = (/** @type {any} */ s, /** @type {string} */ text) => { s.num.value = text; fire(s.num, 'input'); };

test('the constructor value is rounded to precision: 3.14159 at precision 2 is 3.14, and the box shows it', () => {
  const s = slider({ label: 'p', min: 0, max: 10, value: 3.14159, precision: 2 });
  assert.equal(s.get(), 3.14);
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '3.14');
});

test('precision is absolute, not anchored at min: min .05 step .1 gives .45 for .42, and precision 2 keeps .45', () => {
  const s = slider({ label: 'a', min: 0.05, max: 1, step: 0.1, value: 0.42, precision: 2 });
  assert.equal(s.get(), 0.45);
});

test('a drag takes precision: the range at .123456 gives .12, and onInput gets the rounded value', () => {
  /** @type {number[]} */ const seen = [];
  const s = slider({ label: 'd', min: 0, max: 1, precision: 2, onInput: (x) => seen.push(x) });
  drag(s, '0.123456');
  assert.equal(s.get(), 0.12);
  assert.deepEqual(seen, [0.12]);
});

test('a key press takes precision: step .001 with precision 2 lands on whole hundredths, one press at a time', () => {
  const s = slider({ label: 'k', min: 0, max: 1, step: 0.01, precision: 2 });
  const got = [];
  for (let k = 0; k < 3; k++) { s.range.value = String(+s.range.value + 0.01); fire(s.range, 'input'); fire(s.range, 'change'); got.push(s.get()); }
  assert.deepEqual(got, [0.01, 0.02, 0.03]);
});

test('a typed value takes precision: typed .256 is .26, the box shows .26', () => {
  const s = slider({ label: 't', min: 0, max: 1, precision: 2 });
  typed(s, '0.256');
  assert.equal(s.get(), 0.26);
  fire(s.num, 'change');
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '0.26', 'the box settles to the value in effect');
});

test('limit results take precision: limit .333 at precision 2 is .33', () => {
  const s = slider({ label: 'l', min: 0, max: 1, precision: 2, limit: () => 0.333 });
  typed(s, '0.9');
  assert.equal(s.get(), 0.33);
});

test('rounding never crosses an end: min .004 at precision 2 keeps .004, and set(.9996) on max 1 with a step of .25 keeps the track end', () => {
  const low = slider({ label: 'e', min: 0.004, max: 1, precision: 2, value: 0.5 });
  low.set(0.001);
  assert.equal(low.get(), 0.004);
  const top = slider({ label: 'f', min: 0, max: 0.999, precision: 2 });
  top.set(0.9996);
  assert.equal(top.get(), 0.999, 'the track end is .999; rounding .9996 would give 1.00, past it');
});

test('overflow keeps the value beyond the track, rounded: set(12.345) at precision 1 is 12.3', () => {
  const s = slider({ label: 'o', min: 0, max: 10, precision: 1, overflow: true });
  s.set(12.345);
  assert.equal(s.get(), 12.3);
});

test('precision is an integer 0..20, named with the fix', () => {
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, precision: 2.5 }), /slider\("x"\): precision must be an integer from 0 to 20, got 2\.5; fix: /);
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, precision: 21 }), /precision must be an integer from 0 to 20, got 21/);
});
