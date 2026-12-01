// overflow: true (hwc/web/ui/slider.js): a value beyond the track is kept (get(), the box, onInput, onChange and aria-valuetext
// show it) and the thumb sits at the nearer end. The grid (anchored at min) still applies, and limit still applies with its result
// not clamped to the track. Without overflow (the default) a value is clamped to the track, as before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, /** @type {string} */ type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const typed = (/** @type {any} */ s, /** @type {string} */ text) => { s.num.value = text; fire(s.num, 'input'); };
// a listener's exception reaches the window, not dispatchEvent (as in a browser)
const errorsOf = (/** @type {() => void} */ run) => {
  const errs = /** @type {string[]} */ ([]);
  const h = (/** @type {any} */ e) => errs.push(String(e.error?.message ?? e.message));
  win.addEventListener('error', h);
  try { run(); } finally { win.removeEventListener('error', h); }
  return errs.join('\n');
};

test('overflow: a typed value above max is kept; the box, aria-valuetext and onInput show it; the thumb sits at max', () => {
  const inputs = /** @type {number[]} */ ([]);
  const changes = /** @type {number[]} */ ([]);
  const s = slider({ label: 'o', unit: 's', min: 0, max: 10, step: 1, value: 4, overflow: true,
    onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  typed(s, '12');
  assert.equal(s.get(), 12);
  assert.deepEqual(inputs, [12]);
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '12');
  assert.equal(s.range.value, '10', 'the thumb at the nearer end');
  assert.equal(s.range.getAttribute('aria-valuetext'), '12 s', 'the text is the real value');
  fire(s.num, 'change');
  assert.deepEqual(changes, [12]);
});

test('overflow: a value below min is kept, and set() keeps it too', () => {
  const s = slider({ label: 'o', min: 0, max: 10, step: 1, value: 4, overflow: true });
  s.set(-3);
  assert.equal(s.get(), -3);
  assert.equal(s.range.value, '0');
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '-3');
  assert.equal(slider({ label: 'o', min: 0, max: 10, value: 14, overflow: true }).get(), 14, 'the constructor keeps it too');
});

test('overflow: the grid (anchored at min) still applies, and limit runs with its result not clamped to the track', () => {
  const s = slider({ label: 'g', min: 0, max: 10, step: 1, value: 0, overflow: true, limit: (x) => Math.min(x, 15) });
  typed(s, '12.4');
  assert.equal(s.get(), 12, 'on the grid');
  typed(s, '12.6');
  assert.equal(s.get(), 13);
  typed(s, '20');
  assert.equal(s.get(), 15, 'limit\'s result is kept, not clamped to max 10');
});

test('overflow: a limit result that is not finite throws naming limit, and commits nothing', () => {
  const s = slider({ label: 'i', min: 0, max: 10, step: 1, value: 2, overflow: true, limit: () => Infinity });
  const msg = errorsOf(() => typed(s, '11'));
  assert.match(msg, /slider\("i"\): the limit\(x\) result must be finite with overflow: true, got Infinity; fix: /);
  assert.equal(s.get(), 2);
});

test('without overflow (the default) a typed value above max is clamped to the track', () => {
  const s = slider({ label: 'd', min: 0, max: 10, step: 1, value: 4 });
  typed(s, '12');
  assert.equal(s.get(), 10);
});

test('overflow must be true or false', () => {
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, overflow: /** @type {any} */ ('yes') }),
    /^Error: slider\("x"\): overflow must be true or false, got "yes"; fix: e\.g\. overflow: true/);
});
