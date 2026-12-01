// A lost pointer capture ends a drag (hwc/web/ui/slider.js), as blur and pointercancel do: the key presses after it step as on a fresh
// slider. A log slider on step 1 is the case that shows it: while a drag is under way a position takes the nearest grid point (the
// value holds at 1); a key press after the drag ends steps one grid point (2, 3, 4).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider, logScale } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
// a keyboard press: the range moves one position, then input and change fire (as a browser does)
const press = (/** @type {any} */ s, /** @type {number} */ by) => {
  s.range.value = String(+s.range.value + by);
  fire(s.range, 'input');
  fire(s.range, 'change');
};
const keys = (/** @type {any} */ s, /** @type {number} */ n) => Array.from({ length: n }, () => { press(s, 1); return s.get(); });
const fresh = () => slider({ label: 'cap', min: 1, max: 1000, step: 1, value: 1, scale: logScale });

test('lostpointercapture ends a drag: the key presses after it step (2, 3, 4), as on a fresh slider', () => {
  const s = fresh();
  fire(s.range, 'pointerdown');
  fire(s.range, 'lostpointercapture');
  assert.deepEqual(keys(s, 3), [2, 3, 4]);
});

test('during a drag the same position holds the value (nearest grid point); lostpointercapture then releases the steps', () => {
  const s = fresh();
  fire(s.range, 'pointerdown');
  s.range.value = '2';
  fire(s.range, 'input');
  assert.equal(s.get(), 1, 'a drag takes the nearest grid point: position 2 is still 1');
  fire(s.range, 'lostpointercapture');
  assert.deepEqual(keys(s, 2), [2, 3]);
});
