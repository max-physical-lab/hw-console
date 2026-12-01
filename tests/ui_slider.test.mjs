// The slider (hwc/web/ui/slider.js) under happy-dom: one value path (the step grid anchored at min, the ends, limit after
// them), the range/box/get() agreement, the readout option (number | output), span() and the scale guards. set(), span()
// and the constructor fire nothing.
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

test('value path: the top grid point never exceeds max: max 0.29999999995, step 0.1, set(1) is 0.2 (0.3 is above max)', () => {
  const s = slider({ label: 'g', min: 0, max: 0.29999999995, step: 0.1, value: 0 });
  s.set(1);
  assert.equal(s.get(), 0.2);
  assert.ok(s.get() <= 0.29999999995);
});

test('value path: set(150) on [0, 100] is 100 in get, range and box; set fires nothing', () => {
  const fired = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 5, onInput: (x) => fired.push(['in', x]), onChange: (x) => fired.push(['ch', x]) });
  s.set(150);
  assert.equal(s.get(), 100);
  assert.equal(s.range.value, '100');
  assert.equal(s.num.value, '100');
  assert.deepEqual(fired, []);
});

test('value path: the constructor value 250 on [0, 100] is 100, and the constructor fires nothing', () => {
  const fired = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 250, onInput: (x) => fired.push(x), onChange: (x) => fired.push(x) });
  assert.equal(s.get(), 100);
  assert.equal(s.range.value, '100');
  assert.equal(s.num.value, '100');
  assert.deepEqual(fired, []);
});

test('value path: the grid is anchored at min (min .05, step .1: .05, .15, .25 …), not at 0', () => {
  const inputs = [];
  const s = slider({ label: 'g', min: 0.05, max: 1, step: 0.1, value: 0.42, onInput: (x) => inputs.push(x) });
  assert.equal(s.get(), 0.45);
  s.set(0.33);
  assert.equal(s.get(), 0.35);
  drag(s, 0.52);
  assert.equal(inputs.at(-1), 0.55, 'a drag lands on the grid too');
  assert.equal(s.range.value, '0.52', 'a drag leaves the thumb where the user put it (paint does not rewrite the range)');
  typed(s, '0.2');
  assert.equal(s.get(), 0.25, 'a typed value takes the same grid');
});

test('value path: limit runs on user input only; its result enters the path again (on the grid, under the ends)', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: (x) => (x > 50 ? 40 : x), onInput: (x) => inputs.push(x) });
  drag(s, 80);
  assert.deepEqual(inputs, [40], 'limit(80) is 40: a grid point that limit accepts');
  assert.equal(s.range.value, '40');
  const set = slider({ label: 'z', min: 0, max: 100, step: 1, value: 0, limit: (x) => Math.min(x, 10) });
  set.set(50);
  assert.equal(set.get(), 50, 'set() does not run limit');
});

test('value path: limit returning NaN throws, naming the field', () => {
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: () => NaN });
  const report = errorsOf(() => drag(s, 30));
  assert.match(report, /slider\("x"\): the limit\(x\) result must be a number, got NaN/);
  assert.equal(s.get(), 0, 'a refused value leaves the slider as it was');
});

test('validation: a non-finite min or max, or value, throws naming the field, the value and a fix', () => {
  assert.throws(() => slider({ label: 'x', min: NaN, max: 1 }), /slider\("x"\): min must be a finite number, got NaN; fix: e\.g\. min: 0, max: 100/);
  assert.throws(() => slider({ label: 'x', min: 0, max: Infinity }), /max must be a finite number, got Infinity/);
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, value: NaN }), /slider\("x"\): value must be a finite number, got NaN/);
  assert.throws(() => slider({ label: 'x', min: 5, max: 4 }), /min must be at most max, got min 5, max 4/);
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, step: 0 }), /step must be a number above 0, got 0/);
});

test('span(50, 40) throws, naming lo and hi, and changes nothing', () => {
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 80 });
  assert.throws(() => s.span(50, 40), /slider\("t"\)\.span: lo must be at most hi, got lo 50, hi 40; fix: e\.g\. span\(0, 100\)/);
  assert.equal(s.get(), 80);
  assert.equal(s.range.getAttribute('max'), '100');
});

test('span keeping the value inside: span(0, 50) on a value of 80 is 50 in get, range and box, and fires nothing', () => {
  const fired = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 80, onInput: (x) => fired.push(x), onChange: (x) => fired.push(x) });
  s.span(0, 50);
  assert.equal(s.get(), 50);
  assert.equal(s.range.value, '50');
  assert.equal(s.num.value, '50');
  assert.deepEqual(fired, []);
});

test('step attribute: always written (the step, any without one; 1 on the 0..1000 range of a scale)', () => {
  assert.equal(slider({ label: 'a', min: 0, max: 1, step: 0.1 }).range.getAttribute('step'), '0.1');
  assert.equal(slider({ label: 'a', min: 0, max: 1 }).range.getAttribute('step'), 'any');
  const sc = slider({ label: 'a', min: 1, max: 100, step: 0.01, scale: logScale });
  assert.equal(sc.range.getAttribute('step'), '1');
  assert.equal(sc.range.getAttribute('max'), '1000');
});

test('agreement: after a drag the box shows get(); after a typed value the box keeps its text until change, then shows get()', () => {
  const changes = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 5, onChange: (x) => changes.push(x) });
  drag(s, 42);
  assert.equal(s.num.value, String(s.get()));
  typed(s, '150');
  assert.equal(s.num.value, '150', 'while typed, the box keeps the text');
  assert.equal(s.range.value, '100', 'the range shows the value in effect');
  fire(s.num, 'change');
  assert.equal(s.num.value, '100', 'on change the box is rewritten to get()');
  assert.deepEqual(changes, [100]);
});

test('readout output: an <output> shows format(get()) in place of the box; nothing is typed', () => {
  const inputs = [];
  const s = slider({ label: 'freq', min: 0, max: 10, step: 0.5, value: 5, readout: 'output',
    format: (x) => `${x.toFixed(1)} Hz`, onInput: (x) => inputs.push(x) });
  assert.equal(s.num.tagName, 'OUTPUT');
  assert.equal(s.num.textContent, '5.0 Hz');
  assert.equal(s.num.getAttribute('aria-label'), 'freq value');
  drag(s, 7.2);
  assert.equal(s.get(), 7);
  assert.equal(s.num.textContent, '7.0 Hz', 'a drag repaints the output');
  s.set(2.5);
  assert.equal(s.num.textContent, '2.5 Hz');
  assert.deepEqual(inputs, [7]);
  assert.equal(slider({ label: 'n', min: 0, max: 9, value: 4, readout: 'output' }).num.textContent, '4', 'format defaults to String');
  assert.throws(() => slider({ label: 'n', min: 0, max: 9, readout: /** @type {any} */ ('box') }), /slider\("n"\): readout must be 'number', 'output' or 'none', got "box"/);
});

test('log to linear without rebuilding: the scale reads a host state; span(lo, hi) re-maps the bar, the value kept', () => {
  let linear = false;
  const scale = (/** @type {number} */ lo, /** @type {number} */ hi) => (linear
    ? { to: (/** @type {number} */ x) => (x - lo) / (hi - lo), from: (/** @type {number} */ p) => lo + p * (hi - lo) }
    : logScale(lo, hi));
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.01, value: 10, scale, readout: 'output', format: (x) => `${x.toFixed(2)} Hz` });
  assert.equal(s.range.value, '500', 'log: 10 is the middle of 1..100');
  linear = true;
  s.span(1, 100);
  assert.equal(s.get(), 10, 'the value kept');
  assert.equal(s.range.value, '91', 'linear: (10 - 1) / 99 of the way, 91 of 1000');
  assert.equal(s.num.textContent, '10.00 Hz');
  s.set(50);
  assert.equal(s.range.value, '495', 'linear: (50 - 1) / 99');
  linear = false;
  s.span(1, 100);
  assert.equal(s.range.value, '849', 'back to log: log10(50) / 2');
});

test('scale guards: a log scale with lo <= 0 throws a clear error (no NaN); a scale with non-finite ends throws', () => {
  assert.throws(() => slider({ label: 'f', min: 0, max: 100, scale: logScale }), /logScale\(0, 100\): lo and hi must satisfy 0 < lo < hi, got lo 0, hi 100; fix: e\.g\. logScale\(1, 100\)/);
  const nan = () => ({ to: () => NaN, from: (/** @type {number} */ p) => p });
  assert.throws(() => slider({ label: 'f', min: 1, max: 100, scale: nan }), /slider\("f"\): scale\(1, 100\) must put min and max at finite positions, got NaN and NaN/);
});

test('span on a scaled slider whose scale throws changes nothing (the ends and the bar stay as they were)', () => {
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.01, value: 10, scale: logScale });
  assert.throws(() => s.span(0, 100), /logScale\(0, 100\)/);
  assert.equal(s.get(), 10);
  assert.equal(s.range.value, '500');
  assert.equal(s.num.getAttribute('min'), '1');
});

test('grid-safe clamp: min 0, max 10, step 4: set(10) is 8 in get, range and box (the top grid point under max)', () => {
  const s = slider({ label: 'g', min: 0, max: 10, step: 4, value: 0 });
  s.set(10);
  assert.equal(s.get(), 8);
  assert.equal(s.range.value, '8');
  assert.equal(s.num.value, '8');
  drag(s, 9.9);
  assert.equal(s.get(), 8, 'a drag past the last grid point lands on it');
});

test('limit after the grid: limit x => min(x, 7.5), step 1, drag to 9 is 7 (7.5 is off the grid; 8 is refused by limit)', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: (x) => Math.min(x, 7.5), onInput: (x) => inputs.push(x) });
  drag(s, 9);
  assert.deepEqual(inputs, [7]);
  assert.equal(s.range.value, '7');
  assert.equal(s.num.value, '7');
});

test('typed text is kept while the box is being typed in: set() and a repaint do not rewrite it; change or blur syncs it', () => {
  const changes = [];
  const s = slider({ label: 't', min: 5, max: 10, step: 1, value: 7, onInput: () => s.set(s.get()), onChange: (x) => changes.push(x) });
  s.num.value = '1';
  fire(s.num, 'input');
  assert.equal(s.get(), 5, 'the value is in effect at once');
  assert.equal(s.range.value, '5');
  assert.equal(s.num.value, '1', 'the box keeps the typed text through onInput and set()');
  s.set(9);
  assert.equal(s.num.value, '1', 'a set() while typing does not rewrite the box');
  fire(s.num, 'change');
  assert.equal(s.num.value, '9', 'change syncs the box to get()');
  assert.deepEqual(changes, [], 'set(9) made 9 the committed value: the change commits nothing new');
  s.num.value = '2';
  fire(s.num, 'input');
  s.set(6);
  fire(s.num, 'blur');
  assert.equal(s.num.value, '6', 'blur syncs the box too');
});

test('readout none with a value: no box is typed into, and the scale-free range shows get()', () => {
  const s = slider({ label: 'r', min: 0, max: 10, step: 1, value: 3, readout: 'none' });
  assert.equal(s.num, null);
  assert.equal(s.root.querySelectorAll('input, output').length, 1, 'the range only');
  s.set(12);
  assert.equal(s.get(), 10);
  assert.equal(s.range.value, '10');
});

test('readout none: drags fire onInput, span and lock still work on the range alone', () => {
  const inputs = [];
  const s = slider({ label: 'r', min: 0, max: 10, step: 1, value: 3, readout: 'none', onInput: (x) => inputs.push(x) });
  drag(s, 7);
  assert.deepEqual(inputs, [7]);
  s.span(0, 5);
  assert.equal(s.get(), 5);
  s.lock('busy');
  assert.equal(s.range.disabled, true);
});

test('constructor: limit, scale and format must be functions when given, each named', () => {
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, limit: /** @type {any} */ ('x') }), /slider\("x"\): limit must be a function, got "x"; fix: e\.g\. limit: \(x\) => Math\.min\(x, 10\)/);
  assert.throws(() => slider({ label: 'x', min: 1, max: 10, scale: /** @type {any} */ (3) }), /slider\("x"\): scale must be a function, got 3; fix: e\.g\. scale: logScale/);
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, readout: 'output', format: /** @type {any} */ (3) }), /slider\("x"\): format must be a function or null, got 3; fix: e\.g\./);
});

test('label "": no aria-label on the range or the box, and no empty title on the label or the box', () => {
  const s = slider({ label: '', unit: '', min: 0, max: 1, step: 0.1, value: 0.5 });
  assert.equal(s.range.hasAttribute('aria-label'), false);
  assert.equal(s.num.hasAttribute('aria-label'), false);
  assert.equal(s.num.hasAttribute('title'), false);
  assert.equal(s.root.querySelector('label').hasAttribute('title'), false);
});

test('format with a readout other than output throws, naming the readout and the fix', () => {
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, format: (x) => `${x} Hz` }),
    /slider\("x"\): format is shown by readout 'output' only, got readout 'number'; fix: readout: 'output', or leave format out/);
  assert.throws(() => slider({ label: 'x', min: 0, max: 1, readout: 'none', format: (x) => `${x}` }),
    /slider\("x"\): format is shown by readout 'output' only, got readout 'none'/);
});
