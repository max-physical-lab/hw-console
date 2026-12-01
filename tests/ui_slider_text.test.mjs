// The slider's text functions (format, valuetext) and limit under a failing listener (hwc/web/ui/slider.js) under happy-dom: the
// text of a value is computed before anything commits, so a throw leaves the slider on its last good value and state; the
// construction checks the text of the initial value; set() and span() that the text refuses change nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider } = await import('../hwc/web/ui/slider.js');

const fire = (/** @type {Element} */ node, /** @type {string} */ type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const drag = (/** @type {any} */ s, /** @type {number} */ x) => { s.range.value = String(x); fire(s.range, 'input'); };
// a listener's exception does not reach dispatchEvent: happy-dom reports it on the window's error event, as a browser does
const errorsOf = (/** @type {() => void} */ run) => {
  const errs = /** @type {string[]} */ ([]);
  const h = (/** @type {any} */ e) => errs.push(String(e.error?.message ?? e.message));
  win.addEventListener('error', h);
  try { run(); } finally { win.removeEventListener('error', h); }
  return errs.join('\n');
};

test('valuetext that throws on a drag: the value, the range, the text and onInput stay on the last good value', () => {
  const inputs = /** @type {number[]} */ ([]);
  const s = slider({ label: 'v', unit: 's', min: 0, max: 10, step: 1, value: 4, readout: 'none', onInput: (x) => inputs.push(x),
    valuetext: (x) => { if (x === 7) throw new Error('no text for 7'); return `${x} of ten`; } });
  const msg = errorsOf(() => drag(s, 7));
  assert.match(msg, /slider\("v"\): valuetext\(7\) threw "no text for 7"; fix: /);
  assert.equal(s.get(), 4, 'the last good value');
  assert.deepEqual(inputs, [], 'onInput is not called');
  assert.equal(s.range.value, '4', 'the range shows the value in effect');
  assert.equal(s.range.getAttribute('aria-valuetext'), '4 of ten');
});

test('format that throws on a drag (readout output): the output keeps its text and onInput is not called', () => {
  const inputs = /** @type {number[]} */ ([]);
  const s = slider({ label: 'f', min: 0, max: 10, step: 1, value: 3, readout: 'output', onInput: (x) => inputs.push(x),
    format: (x) => { if (x === 9) throw new Error('bad'); return `${x} Hz`; } });
  const msg = errorsOf(() => drag(s, 9));
  assert.match(msg, /slider\("f"\): format\(9\) threw "bad"; fix: /);
  assert.equal(s.get(), 3);
  assert.deepEqual(inputs, []);
  assert.equal(s.num.textContent, '3 Hz');
  assert.equal(s.range.value, '3');
});

test('limit that throws on a typed box value: nothing commits, onInput is not called, the range shows the value in effect', () => {
  const inputs = /** @type {number[]} */ ([]);
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 2, onInput: (x) => inputs.push(x),
    limit: (x) => { if (x === 8) throw new Error('wall'); return x; } });
  const msg = errorsOf(() => { /** @type {HTMLInputElement} */ (s.num).value = '8'; fire(s.num, 'input'); });
  assert.match(msg, /wall/);
  assert.equal(s.get(), 2);
  assert.deepEqual(inputs, []);
  assert.equal(s.range.value, '2');
});

test('construction: a format or valuetext that throws, or returns no string, for the initial value names the function', () => {
  assert.throws(() => slider({ label: 'a', min: 0, max: 1, value: 0, readout: 'output', format: () => { throw new Error('x'); } }),
    /^Error: slider\("a"\): format\(0\) threw "x"; fix: /);
  assert.throws(() => slider({ label: 'b', min: 0, max: 1, readout: 'none', valuetext: () => /** @type {any} */ (3) }),
    /^Error: slider\("b"\): valuetext\(0\) must return a string, got 3; fix: /);
  assert.throws(() => slider({ label: 'c', min: 0, max: 1, readout: 'output', format: () => /** @type {any} */ (undefined) }),
    /^Error: slider\("c"\): format\(0\) must return a string, got undefined; fix: /);
});

test('set() that the text refuses leaves the slider as it was', () => {
  const s = slider({ label: 'g', min: 0, max: 10, step: 1, value: 1, readout: 'output',
    format: (x) => { if (x === 5) throw new Error('no five'); return `${x}`; } });
  assert.throws(() => s.set(5), /^Error: slider\("g"\): format\(5\) threw "no five"/);
  assert.equal(s.get(), 1);
  assert.equal(s.num.textContent, '1');
});

test('span() whose value the text refuses changes nothing: the ends, the value and the range keep their old state', () => {
  const s = slider({ label: 'h', min: 0, max: 10, step: 1, value: 5, readout: 'output',
    format: (x) => { if (x === 8) throw new Error('no eight'); return `${x}`; } });
  assert.throws(() => s.span(8, 20), /no eight/); // the value moves to 8 on the new track: its text is refused
  assert.equal(s.get(), 5);
  assert.equal(s.range.getAttribute('min'), '0');
  assert.equal(s.range.getAttribute('max'), '10');
  assert.equal(s.num.textContent, '5');
  assert.equal(s.range.getAttribute('aria-valuetext'), '5');
});
