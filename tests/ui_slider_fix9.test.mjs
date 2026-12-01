// The slider's fix round 9 behaviour (hwc/web/ui/slider.js): a log scale with a step coarser than a range position (items 4), an
// overflow slider's typed value that quantizes past the float range (5), the output's unit (9), the label-to-range association and
// the trimmed valuetext (19), and set() inside onInput consuming the gesture's onChange (20).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider, logScale } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
// a keyboard press on the range: the value of the range moves one position, then input and change fire (as a browser does)
const press = (/** @type {any} */ s, /** @type {number} */ by) => {
  s.range.value = String(+s.range.value + by);
  fire(s.range, 'input');
  fire(s.range, 'change');
};

test('a log slider with step 1 moves on every key press: one grid step per press, the thumb repaints to the new value', () => {
  const s = slider({ label: 'f', min: 1, max: 1000, step: 1, value: 1, scale: logScale, readout: 'number' });
  const seen = [s.get()];
  for (let k = 0; k < 5; k++) { press(s, 1); seen.push(s.get()); }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6]);
  assert.equal(+s.range.value, Math.round(Math.log10(6) / 3 * 1000), 'the thumb sits at the position of 6');
});

test('a log slider drag across the first 70 positions does not stick and never goes back: the value is monotone and moves off 1', () => {
  const s = slider({ label: 'f', min: 1, max: 1000, step: 1, value: 1, scale: logScale });
  const values = [];
  for (let p = 1; p <= 70; p++) {
    s.range.value = String(p);
    fire(s.range, 'input');
    values.push(s.get());
  }
  for (let k = 1; k < values.length; k++) assert.ok(values[k] >= values[k - 1], `value fell at position ${k + 1}: ${values.join(', ')}`);
  assert.ok(values[values.length - 1] > 1, `the drag moved the value: ${values[values.length - 1]}`);
});

test('a typed value that quantizes past the float range is invalid: the box reverts, nothing fires, the value stays', () => {
  /** @type {number[]} */
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 1, step: 1e-10, overflow: true, value: 0.5, onInput: (x) => inputs.push(x) });
  s.num.value = '1e308';
  fire(s.num, 'input');
  assert.equal(s.get(), 0.5);
  assert.equal(Number.isFinite(s.get()), true);
  assert.deepEqual(inputs, []);
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '0.5', 'the box shows the value in effect');
  assert.equal(s.range.getAttribute('aria-valuetext'), '0.5', 'the valuetext is the value and its unit (none here)');
});

test('set() and the constructor refuse a value whose grid point is not finite, naming the field', () => {
  const s = slider({ label: 'x', min: 0, max: 1, step: 1e-10, overflow: true, value: 0.5 });
  assert.throws(() => s.set(1e308), /slider\("x"\)\.set\(\): .*finite.*; fix: /);
  assert.throws(() => slider({ label: 'y', min: 0, max: 1, step: 1e-10, overflow: true, value: 1e308 }), /slider\("y"\): value .*finite/);
});

test('readout output with a unit shows the unit after the value: format(v) + " " + unit, and the valuetext too', () => {
  const s = slider({ label: 'f', unit: 'Hz', min: 1, max: 10, step: 1, value: 2, readout: 'output' });
  assert.equal(s.num.textContent, '2 Hz');
  assert.equal(s.range.getAttribute('aria-valuetext'), '2 Hz');
  const t = slider({ label: 'g', unit: 'Hz', min: 1, max: 10, step: 1, value: 2, readout: 'output', format: (x) => x.toFixed(1) });
  assert.equal(t.num.textContent, '2.0 Hz');
});

test('the readout number keeps its box text and the unit only in the valuetext (item 9 does not change it)', () => {
  const s = slider({ label: 'f', unit: 'Hz', min: 1, max: 10, step: 1, value: 2 });
  assert.equal(/** @type {HTMLInputElement} */ (s.num).value, '2');
  assert.equal(s.range.getAttribute('aria-valuetext'), '2 Hz');
});

test('the visible label is the range\'s accessible name: for points at the range id, and the range has no aria-label', () => {
  const s = slider({ label: 'Gain', min: 0, max: 10, step: 1, value: 3 });
  const label = s.root.querySelector('label');
  assert.ok(s.range.id !== '', 'the range has an id');
  assert.equal(label?.getAttribute('for'), s.range.id);
  assert.equal(s.range.hasAttribute('aria-label'), false);
  const other = slider({ label: 'Gain', min: 0, max: 10, step: 1, value: 3 });
  assert.notEqual(other.range.id, s.range.id, 'two sliders never share an id');
});

test('aria-valuetext is trimmed: a format that pads its text is read without the padding', () => {
  const s = slider({ label: 'p', min: 0, max: 10, step: 1, value: 3, readout: 'none', valuetext: (x) => `  ${x} of ten  ` });
  assert.equal(s.range.getAttribute('aria-valuetext'), '3 of ten');
});

test('set() inside onInput consumes the gesture\'s onChange: the change finds nothing new to report', () => {
  /** @type {number[]} */
  const changes = [];
  const s = slider({ label: 'c', min: 0, max: 100, step: 1, value: 5, onInput: () => s.set(7), onChange: (x) => changes.push(x) });
  s.range.value = '30';
  fire(s.range, 'input');
  fire(s.range, 'change');
  assert.deepEqual(changes, [], 'the set() made the value committed, so no onChange');
  assert.equal(s.get(), 7);
});
