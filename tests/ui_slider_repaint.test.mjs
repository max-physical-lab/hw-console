// The slider's settle and readout rules: relimit() leaves the value last heard (committed) alone and
// repaints only a value that moved; a drag that ends without change repaints the range on release; aria-valuetext follows
// the typed box and the unit; readout 'none' takes valuetext(x); readout 'output' is one line and its title follows retitle.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider, logScale } = await import('../hwc/web/ui/index.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const drag = (/** @type {any} */ s, /** @type {number | string} */ x) => { s.range.value = String(x); fire(s.range, 'input'); };
const typed = (/** @type {any} */ s, /** @type {string} */ text) => { s.num.value = text; fire(s.num, 'input'); };

test('relimit() does not touch committed: a value dragged before the wall moved is reported on release', () => {
  let wall = 100;
  const changes = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: (x) => Math.min(x, wall), onChange: (x) => changes.push(x) });
  drag(s, 90);
  wall = 50;
  s.relimit();
  assert.equal(s.get(), 50);
  fire(s.range, 'change');
  assert.deepEqual(changes, [50]);
});

test('relimit() with an unchanged value does not move the thumb mid-drag', () => {
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: (x) => Math.min(x, 100) });
  drag(s, 70);
  s.range.value = '75'; // the thumb as the user holds it, before its next input event
  s.relimit();
  assert.equal(s.get(), 70);
  assert.equal(s.range.value, '75', 'relimit repaints only a value that changed');
});

test('a drag that ends without change repaints the range on pointerup, pointercancel and blur; onChange stays on change', () => {
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    const changes = [];
    const s = slider({ label: 'f', min: 1, max: 10000, step: 1, value: 100, scale: logScale, onChange: (x) => changes.push(x) });
    drag(s, 20); // the thumb is at 20, the value is the grid point 1
    assert.equal(s.range.value, '20');
    fire(s.range, type);
    assert.equal(s.range.value, '0', `${type} rewrites the range to the value in effect`);
    assert.deepEqual(changes, [], `${type} is not a change`);
  }
});

test('aria-valuetext follows a typed box value, on input and on change', () => {
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 5 });
  typed(s, '42');
  assert.equal(s.range.getAttribute('aria-valuetext'), '42');
  typed(s, '60');
  fire(s.num, 'change');
  assert.equal(s.range.getAttribute('aria-valuetext'), '60');
});

test('readout number: aria-valuetext includes the unit ("3 s"); readout none: number + unit, or valuetext(x) when given', () => {
  const n = slider({ label: 't', unit: 's', min: 0, max: 10, step: 1, value: 3 });
  assert.equal(n.range.getAttribute('aria-valuetext'), '3 s');
  const plain = slider({ label: 'p', unit: 'm', min: 0, max: 10, step: 1, value: 4, readout: 'none' });
  assert.equal(plain.range.getAttribute('aria-valuetext'), '4 m');
  const custom = slider({ label: 'q', min: 0, max: 10, step: 1, value: 4, readout: 'none', valuetext: (/** @type {number} */ x) => `${x} of ten` });
  assert.equal(custom.range.getAttribute('aria-valuetext'), '4 of ten');
  custom.set(5);
  assert.equal(custom.range.getAttribute('aria-valuetext'), '5 of ten');
});

test('valuetext is shown by readout none only: another readout with it throws, naming the readout and the fix', () => {
  assert.throws(() => slider({ label: 'x', min: 0, max: 10, valuetext: (/** @type {number} */ x) => `${x}` }),
    /^Error: slider\("x"\): valuetext is shown by readout 'none' only, got readout 'number'; fix: /);
  assert.throws(() => slider({ label: 'x', min: 0, max: 10, readout: 'none', valuetext: /** @type {any} */ (3) }),
    /^Error: slider\("x"\): valuetext must be a function or null, got 3; fix: /);
});

test('readout output: the <output> is class line, and retitle titles the range and the output', () => {
  const s = slider({ label: 'f', min: 0, max: 10, value: 3, readout: 'output', format: (/** @type {number} */ x) => `${x} Hz` });
  assert.ok(s.num?.classList.contains('line'), 'the output is one line');
  assert.equal(s.num?.textContent, '3 Hz');
  s.retitle('Pick a frequency');
  assert.equal(s.range.getAttribute('title'), 'Pick a frequency');
  assert.equal(s.num?.getAttribute('title'), 'Pick a frequency');
});

test('a typed value refused by limit: the range shows get() at once; the box keeps the typed text until the entry settles', () => {
  const changes = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 5, limit: (x) => Math.min(x, 10), onChange: (x) => changes.push(x) });
  typed(s, '50');
  assert.equal(s.range.value, '10');
  assert.equal(s.num?.value, '50', 'the box keeps the text while it is typed in');
  fire(/** @type {Element} */ (s.num), 'change');
  assert.equal(s.num?.value, '10');
  assert.deepEqual(changes, [10]);
});
