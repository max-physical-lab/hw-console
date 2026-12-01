// numberField's options (hwc/web/ui/number.js): snap: false keeps a typed value off the grid (step is the spinner hint only);
// overflow: true keeps a typed value outside [min, max] and passes it to onChange; attrs reach the box (no on* listeners).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { numberField } = await import('../hwc/web/ui/number.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const typed = (/** @type {any} */ n, /** @type {string} */ text) => { n.input.value = text; fire(n.input, 'change'); };

test('default snap: a typed value is quantized to the grid anchored at min (min .1 step .5: 7 is 7.1)', () => {
  const n = numberField({ label: 'a', min: 0.1, step: 0.5 });
  typed(n, '7');
  assert.equal(n.get(), 7.1);
});

test('snap: false keeps a typed value off the grid: min .1 step .5 typed 7 is 7; min 100 step 50 typed 1025 is 1025', () => {
  const a = numberField({ label: 'a', min: 0.1, step: 0.5, snap: false });
  typed(a, '7');
  assert.equal(a.get(), 7);
  const b = numberField({ label: 'b', min: 100, step: 50, snap: false });
  typed(b, '1025');
  assert.equal(b.get(), 1025);
  assert.equal(b.input.getAttribute('step'), '50', 'step stays the spinner hint');
});

test('snap: false still clamps to [min, max] by default (overflow off): typed 30 on [0, 10] is 10', () => {
  const n = numberField({ label: 'c', min: 0, max: 10, step: 3, snap: false });
  typed(n, '30');
  assert.equal(n.get(), 10);
});

test('overflow: true keeps a typed value outside the range, and onChange gets it; the default clamps', () => {
  /** @type {number[]} */
  const seen = [];
  const o = numberField({ label: 'd', min: 0, max: 10, step: 1, overflow: true, onChange: (x) => seen.push(x) });
  typed(o, '14');
  assert.equal(o.get(), 14);
  assert.deepEqual(seen, [14]);
  typed(o, '-3');
  assert.deepEqual(seen, [14, -3]);
  const c = numberField({ label: 'e', min: 0, max: 10, step: 1 });
  typed(c, '14');
  assert.equal(c.get(), 10);
});

test('overflow: true still quantizes to the grid (4.4 on step 1 is 4; 14.6 is 15), and set() keeps an out-of-range value', () => {
  const o = numberField({ label: 'f', min: 0, max: 10, step: 1, overflow: true });
  typed(o, '14.6');
  assert.equal(o.get(), 15);
  o.set(-4.2);
  assert.equal(o.get(), -4);
});

test('overflow: true and snap: false together: 1025 on [0, 1000] is 1025, bounds() keeps it', () => {
  const n = numberField({ label: 'g', min: 0, max: 1000, step: 50, snap: false, overflow: true });
  typed(n, '1025');
  assert.equal(n.get(), 1025);
  n.bounds(0, 500);
  assert.equal(n.get(), 1025, 'a wall moved in code is not a clamp under overflow');
});

test('snap and overflow must be true or false: a string names the field and the fix', () => {
  assert.throws(() => numberField({ label: 'h', snap: /** @type {any} */ ('no') }), /numberField\("h"\): snap must be true or false, got "no"; fix: /);
  assert.throws(() => numberField({ label: 'h', overflow: /** @type {any} */ (1) }), /numberField\("h"\): overflow must be true or false, got 1; fix: /);
});

test('attrs reach the box: class is appended, aria-* and data-* set, the kit type stays input type=number', () => {
  const n = numberField({ label: 'i', min: 0, max: 9, attrs: { class: 'mini', id: 'speed', 'aria-describedby': 'hint', 'data-unit': 'Hz', type: 'text' } });
  assert.equal(n.input.className, 'mini');
  assert.equal(n.input.id, 'speed');
  assert.equal(n.input.getAttribute('aria-describedby'), 'hint');
  assert.equal(n.input.getAttribute('data-unit'), 'Hz');
  assert.equal(n.input.getAttribute('type'), 'number', 'the kit type wins');
});

test('attrs refuse a listener (the change goes to onChange) and a non-object, naming the field', () => {
  assert.throws(() => numberField({ label: 'j', attrs: { onchange: () => {} } }), /numberField\("j"\): attrs\.onchange is a listener, got function; fix: /);
  assert.throws(() => numberField({ label: 'j', attrs: /** @type {any} */ ('class')}), /numberField\("j"\): attrs must be an object, got "class"; fix: /);
});
