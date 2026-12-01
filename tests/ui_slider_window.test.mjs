// The slider's drag end and its track (hwc/web/ui/slider.js) under happy-dom: a drag that ends outside the range repaints the
// range to get() (the release is heard on the window, and the listener is removed after it); a zero-width track (min === max)
// is allowed; lo above hi throws; span() checks everything before it changes anything.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider, logScale } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, /** @type {string} */ type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const release = (/** @type {string} */ type) => win.dispatchEvent(/** @type {any} */ (new win.Event(type)));

test('a drag that ends outside the range: the release on the window repaints the range to get(), once', () => {
  const s = slider({ label: 'v', min: 0, max: 100, step: 1, value: 5, onInput: () => {} });
  s.range.value = '30'; // the thumb as the user dragged it past the range's edge
  fire(s.range, 'pointerdown');
  release('pointerup');
  assert.equal(s.range.value, '5', 'the thumb goes back to get()');
  s.range.value = '40';
  release('pointerup');
  assert.equal(s.range.value, '40', 'the window listener is gone after the release');
});

test('pointercancel on the window ends a drag the same way', () => {
  const s = slider({ label: 'c', min: 0, max: 100, step: 1, value: 20 });
  s.range.value = '70';
  fire(s.range, 'pointerdown');
  release('pointercancel');
  assert.equal(s.range.value, '20');
});

test('a zero-width track (min === max) is allowed: the range is fixed there, and span(lo, hi) may make one', () => {
  const s = slider({ label: 'z', min: 3, max: 3, step: 1, value: 3 });
  assert.equal(s.get(), 3);
  assert.equal(s.range.getAttribute('min'), '3');
  assert.equal(s.range.getAttribute('max'), '3');
  s.span(4, 4);
  assert.equal(s.get(), 4);
  assert.equal(s.range.getAttribute('max'), '4');
});

test('a zero-width track with a scale: the scale is not built (a log scale has no zero width), the range is fixed', () => {
  const s = slider({ label: 'l', min: 2, max: 2, value: 2, scale: logScale });
  assert.equal(s.get(), 2);
  assert.equal(s.range.getAttribute('max'), '1000');
});

test('lo above hi throws at construction and in span(); span validates before anything changes', () => {
  assert.throws(() => slider({ label: 'z', min: 4, max: 3 }), /^Error: slider\("z"\): min must be at most max, got min 4, max 3; fix: /);
  const s = slider({ label: 'w', min: 0, max: 10, step: 1, value: 5 });
  assert.throws(() => s.span(9, 2), /^Error: slider\("w"\)\.span: lo must be at most hi, got lo 9, hi 2; fix: /);
  assert.equal(s.range.getAttribute('min'), '0');
  assert.equal(s.range.getAttribute('max'), '10');
  assert.equal(s.get(), 5);
});
