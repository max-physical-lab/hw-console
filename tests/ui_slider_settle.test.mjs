// The slider's settle rules (hwc/web/ui/slider.js) under happy-dom: relimit() is the one non-input path that runs limit; a
// drag leaves the range to the user (paint does not rewrite it); aria-valuetext is the shown text; onChange fires once per
// change of the committed value; the limit's ±Infinity is clamped while NaN and non-numbers throw.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider, logScale } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const drag = (/** @type {any} */ s, /** @type {number | string} */ x) => { s.range.value = String(x); fire(s.range, 'input'); };
const typed = (/** @type {any} */ s, /** @type {string} */ text) => { s.num.value = text; fire(s.num, 'input'); };
// a listener's exception does not reach dispatchEvent (as in a browser): happy-dom reports it on the window's error event
const errorsOf = (/** @type {() => void} */ run) => {
  const errs = [];
  const h = (/** @type {any} */ e) => errs.push(String(e.error?.message ?? e.message));
  win.addEventListener('error', h);
  try { run(); } finally { win.removeEventListener('error', h); }
  return errs.join('\n');
};

test('relimit(): re-applies limit to the value when the wall moved; repaints the range and box; fires nothing', () => {
  let wall = 100;
  const inputs = [], changes = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 80, limit: (x) => Math.min(x, wall),
    onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  assert.equal(s.get(), 80, 'the constructor does not run limit');
  wall = 50;
  s.relimit();
  assert.equal(s.get(), 50);
  assert.equal(s.range.value, '50');
  assert.equal(s.num.value, '50');
  assert.deepEqual(inputs, []);
  assert.deepEqual(changes, []);
});

test('relimit() is the only non-input path that runs limit: set() and span() do not, relimit() does', () => {
  let calls = 0;
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: (x) => { calls += 1; return Math.min(x, 10); } });
  s.set(50);
  s.span(0, 90);
  assert.equal(calls, 0);
  s.relimit();
  assert.equal(calls, 1);
  assert.equal(s.get(), 10);
});

test('a drag does not rewrite the range: a coarse log grid keeps the thumb where the user put it; change rewrites it', () => {
  const inputs = [];
  // 1..10000 log, step 1: position 20 is the value 1.05, which lands on the grid point 1 (position 0)
  const s = slider({ label: 'f', min: 1, max: 10000, step: 1, value: 100, scale: logScale, onInput: (x) => inputs.push(x) });
  drag(s, 20);
  assert.deepEqual(inputs, [1]);
  assert.equal(s.get(), 1);
  assert.equal(s.range.value, '20', 'the thumb stays where the user dragged it');
  assert.equal(s.num.value, '1', 'the box shows get()');
  fire(s.range, 'change');
  assert.equal(s.range.value, '0', 'on change the range is rewritten to the value in effect');
});

test('a typed box value rewrites the range at once (the range shows get() after a typed value)', () => {
  const s = slider({ label: 'f', min: 1, max: 10000, step: 1, value: 100, scale: logScale });
  typed(s, '1000');
  assert.equal(s.get(), 1000);
  assert.equal(s.range.value, String(Math.round(Math.log(1000) / Math.log(10000) * 1000)));
});

test('aria-valuetext: the shown text, format() for the output readout and the number for the box; output is aria-live off', () => {
  const out = slider({ label: 'freq', min: 0, max: 10, step: 0.5, value: 5, readout: 'output', format: (/** @type {number} */ x) => `${x.toFixed(1)} Hz` });
  assert.equal(out.range.getAttribute('aria-valuetext'), '5.0 Hz');
  assert.equal(out.num.getAttribute('aria-live'), 'off');
  drag(out, 7.2);
  assert.equal(out.range.getAttribute('aria-valuetext'), '7.0 Hz', 'a drag updates the text');
  out.set(2.5);
  assert.equal(out.range.getAttribute('aria-valuetext'), '2.5 Hz');
  const plain = slider({ label: 'n', min: 0, max: 10, step: 1, value: 4 });
  assert.equal(plain.range.getAttribute('aria-valuetext'), '4');
  drag(plain, 6);
  assert.equal(plain.range.getAttribute('aria-valuetext'), '6');
  const log = slider({ label: 'f', min: 1, max: 100, step: 0.01, value: 10, scale: logScale });
  assert.equal(log.range.getAttribute('aria-valuetext'), '10', 'the value, not the position');
});

test('onChange fires only when the committed value differs from the last committed one', () => {
  const changes = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 5, onChange: (x) => changes.push(x) });
  fire(s.range, 'change');
  assert.deepEqual(changes, [], 'no move, no commit');
  drag(s, 30);
  fire(s.range, 'change');
  assert.deepEqual(changes, [30]);
  fire(s.range, 'change');
  assert.deepEqual(changes, [30], 'a second change at the same value does not fire');
  s.set(40);
  typed(s, '40');
  fire(s.num, 'change');
  assert.deepEqual(changes, [30], 'a typed entry that settles to the value set() gave does not fire');
  drag(s, 60);
  drag(s, 40);
  fire(s.range, 'change');
  assert.deepEqual(changes, [30], 'a drag that ends where it began does not fire');
  drag(s, 70);
  fire(s.range, 'change');
  assert.deepEqual(changes, [30, 70]);
});

test('blur only settles the box text: no onChange, the value kept from the input events', () => {
  const changes = [], inputs = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 5, onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  typed(s, '9');
  fire(s.num, 'blur');
  assert.deepEqual(inputs, [9]);
  assert.deepEqual(changes, [], 'blur is not a commit');
  assert.equal(s.num.value, '9', 'the box settles to get()');
});

test('lock rewrites the box to get(); it does not undo values already applied via onInput', () => {
  const inputs = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 5, onInput: (x) => inputs.push(x) });
  drag(s, 30);
  s.lock('the host is busy');
  assert.deepEqual(inputs, [30]);
  assert.equal(s.get(), 30);
  assert.equal(s.range.value, '30');
  assert.equal(s.num.value, '30');
});

test('limit returning ±Infinity is clamped to the ends; NaN and a non-number still throw, naming the field', () => {
  const up = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: () => Infinity });
  drag(up, 4);
  assert.equal(up.get(), 10);
  const down = slider({ label: 'x', min: 0, max: 10, step: 1, value: 5, limit: () => -Infinity });
  drag(down, 4);
  assert.equal(down.get(), 0);
  const nan = slider({ label: 'x', min: 0, max: 10, step: 1, value: 5, limit: () => NaN });
  assert.match(errorsOf(() => drag(nan, 4)), /slider\("x"\): the limit\(x\) result must be a number, got NaN; fix: limit returns a number/);
  const word = slider({ label: 'x', min: 0, max: 10, step: 1, value: 5, limit: () => /** @type {any} */ ('far') });
  assert.match(errorsOf(() => drag(word, 4)), /the limit\(x\) result must be a number, got "far"/);
});
