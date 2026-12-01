// The slider's drags and typed values (hwc/web/ui/slider.js) under happy-dom: input vs change, the typed box, limit on user
// values (its grid settle and its errors), the log scale, span() and lock. The value path itself is in ui_slider.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { slider } = await import('../hwc/web/ui/slider.js');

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

test('slider: input fires onInput while dragging; change fires onChange once; the box follows the range', () => {
  const inputs = [];
  const changes = [];
  const s = slider({ label: 't', unit: 's', min: 0, max: 100, step: 1, value: 5, onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  s.range.value = '30';
  fire(s.range, 'input');
  fire(s.range, 'input');
  assert.deepEqual(inputs, [30, 30]);
  assert.equal(s.num.value, '30');
  assert.equal(s.get(), 30);
  assert.deepEqual(changes, [], 'no change while dragging');
  fire(s.range, 'change');
  assert.deepEqual(changes, [30]);
  assert.deepEqual(inputs, [30, 30], 'the change does not re-fire onInput');
});

test('slider: a typed box drives the range; an empty box fires nothing until enter, then falls back', () => {
  const inputs = [];
  const changes = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 5, onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  s.num.value = '42';
  fire(s.num, 'input');
  assert.equal(s.range.value, '42');
  assert.deepEqual(inputs, [42]);
  s.num.value = '';
  fire(s.num, 'input');
  assert.deepEqual(inputs, [42], 'an empty box is no value');
  fire(s.num, 'change');
  assert.equal(s.num.value, '42', 'enter: the box falls back to the value in effect');
  assert.deepEqual(changes, [42]);
});

test('slider: limit clamps a user value and writes the clamp back to both inputs', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 0, limit: (x) => Math.min(x, 10), onInput: (x) => inputs.push(x) });
  s.range.value = '30';
  fire(s.range, 'input');
  assert.deepEqual(inputs, [10]);
  assert.equal(s.range.value, '10');
  assert.equal(s.num.value, '10');
  assert.equal(s.get(), 10);
  s.num.value = '4';
  fire(s.num, 'input');
  assert.deepEqual(inputs, [10, 4], 'a value inside the limit is taken as typed');
  assert.equal(s.range.value, '4');
});

// a log scale of the ends: lo..hi over the range's 0..1000
const logScale = (/** @type {number} */ lo, /** @type {number} */ hi) => ({
  to: (/** @type {number} */ x) => Math.log(x / lo) / Math.log(hi / lo),
  from: (/** @type {number} */ p) => lo * (hi / lo) ** p,
});

test('slider: scale is a function of the ends; the range runs 0..1000 through it and the box shows the value', () => {
  const inputs = [];
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.001, value: 10, scale: logScale, onInput: (x) => inputs.push(x) });
  assert.equal(s.range.getAttribute('max'), '1000', 'the range is 0..1000 whatever the ends');
  assert.equal(s.range.value, '500', 'value 10 is the middle of a 1..100 log scale');
  s.range.value = '1000';
  fire(s.range, 'input');
  assert.ok(Math.abs(inputs[0] - 100) < 1e-9);
  s.range.value = '0';
  fire(s.range, 'input');
  assert.ok(Math.abs(inputs[1] - 1) < 1e-9);
  s.set(50);
  assert.equal(s.num.value, '50');
  assert.equal(s.range.value, '849', 'log10(50)/2 = 0.8495 of the way, rounded to the 0..1000 step');
});

test('slider: a scaled value is quantized to step before onInput (a log slider emits 15.85, not 15.8489…)', () => {
  const inputs = [];
  const changes = [];
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.01, value: 10, scale: logScale, onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  s.range.value = '600'; // 100 ** 0.6 = 15.8489…
  fire(s.range, 'input');
  assert.equal(inputs[0], 15.85);
  assert.equal(s.num.value, '15.85');
  fire(s.range, 'change');
  assert.deepEqual(changes, [15.85]);
  const fine = slider({ label: 'g', min: 0, max: 1, step: 0.005, value: 0, onInput: (x) => inputs.push(x) });
  fine.range.value = '0.333';
  fire(fine.range, 'input');
  assert.equal(inputs.at(-1), 0.335, '0.3330 snapped to the 0.005 grid, to its decimals');
});

test('slider: span with a scale re-maps the bar, keeps the value inside the new ends, and fires nothing', () => {
  const inputs = [];
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.01, value: 10, scale: logScale, onInput: (x) => inputs.push(x) });
  s.span(10, 1000);
  assert.equal(s.get(), 10, 'the value is at the new low end');
  assert.equal(s.range.value, '0', 'so the bar is at the start of the new scale');
  assert.equal(s.num.value, '10');
  s.set(100);
  assert.equal(s.range.value, '500', 'log(100/10)/log(1000/10) = 0.5 of the way on the new scale');
  s.span(1, 100);
  assert.equal(s.get(), 100);
  assert.equal(s.range.value, '1000', 'the value at the new high end');
  s.span(1, 50);
  assert.equal(s.get(), 50, 'the value kept inside the ends');
  assert.equal(s.num.value, '50');
  assert.equal(s.num.getAttribute('max'), '50');
  assert.equal(s.range.value, '1000');
  assert.deepEqual(inputs, [], 'span and set paint without firing');
});

test('slider: a typed value outside [min, max] is clamped (limit after), the range shows the clamp, the box settles on enter', () => {
  const inputs = [];
  const changes = [];
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 5, limit: (x) => Math.min(x, 60),
    onInput: (x) => inputs.push(x), onChange: (x) => changes.push(x) });
  s.num.value = '150';
  fire(s.num, 'input');
  assert.deepEqual(inputs, [60], 'clamped to max, then limit');
  assert.equal(s.range.value, '60', 'the range shows the clamp at once');
  assert.equal(s.num.value, '150', 'the typed text stays while it is typed');
  fire(s.num, 'change');
  assert.equal(s.num.value, '60', 'the box settles on the value in effect');
  assert.deepEqual(changes, [60]);
  s.num.value = '-5';
  fire(s.num, 'input');
  assert.equal(inputs.at(-1), 0);
  assert.equal(s.range.value, '0');
});

test('slider: range and number box carry aria-labels from label (the box also says value)', () => {
  const s = slider({ label: 'speed', min: 0, max: 1, step: 0.1, value: 0.5 });
  assert.equal(s.range.getAttribute('aria-label'), 'speed');
  assert.equal(s.num.getAttribute('aria-label'), 'speed value');
  const sc = slider({ label: 'freq', min: 1, max: 10, scale: logScale, value: 2 });
  assert.equal(sc.range.getAttribute('aria-label'), 'freq');
});

test('slider: span sets the ends and keeps the value inside them; set paints without firing', () => {
  const inputs = [];
  const s = slider({ label: 't', min: 0, max: 100, step: 1, value: 80, onInput: (x) => inputs.push(x) });
  s.span(0, 50);
  assert.equal(s.range.getAttribute('max'), '50');
  assert.equal(s.num.getAttribute('max'), '50');
  assert.equal(s.get(), 50);
  assert.equal(s.range.value, '50');
  assert.deepEqual(inputs, []);
});

test('slider: lock disables both inputs; unlock restores the box own title (its unit)', () => {
  const s = slider({ label: 't', unit: 'mm', min: 0, max: 10, value: 1 });
  assert.equal(s.num.title, 'mm');
  s.lock('the host is busy');
  assert.equal(s.range.disabled, true);
  assert.equal(/** @type {HTMLInputElement} */ (s.num).disabled, true);
  assert.equal(s.num.title, 'the host is busy');
  s.lock(null);
  assert.equal(s.range.disabled, false);
  assert.equal(s.num.title, 'mm');
});

test('a throwing limit on a drag: the range shows get() again (the effective value), and the error reaches the window', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 2, limit: (x) => (x > 5 ? NaN : x), onInput: (x) => inputs.push(x) });
  const report = errorsOf(() => drag(s, 9));
  assert.match(report, /limit\(x\) result must be a finite number/);
  assert.deepEqual(inputs, [], 'no value entered');
  assert.equal(s.get(), 2);
  assert.equal(s.range.value, String(s.get()));
  assert.equal(s.num.value, String(s.get()));
});

test('a throwing limit on a typed value: the range shows get(), and the box keeps the text the user typed', () => {
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 2, limit: (x) => (x > 5 ? NaN : x) });
  errorsOf(() => typed(s, '9'));
  assert.equal(s.get(), 2);
  assert.equal(s.range.value, '2');
  assert.equal(s.num.value, '9', 'the typed text stays until the entry settles');
});

// limit's result settles on the nearest grid point it accepts: the floor and ceiling of its result first, then outward
test('limit refuses the grid neighbours of its result: the nearest grid point it accepts is taken (x => (3 <= x && x <= 5) ? 3.5 : x, drag 4 is 2)', () => {
  const inputs = [];
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: (x) => ((3 <= x && x <= 5) ? 3.5 : x), onInput: (x) => inputs.push(x) });
  drag(s, 4);
  assert.deepEqual(inputs, [2], 'limit(4) is 3.5; 3, 4 and 5 map to 3.5 and are refused; 2 is the nearest accepted (1.5 away, 6 is 2.5)');
  assert.equal(s.range.value, '2');
});

test('limit search ties go toward the previous value (x => (x > 2 && x < 7) ? 4.5 : x: 2 and 7 are both 2.5 from 4.5)', () => {
  const band = (/** @type {number} */ x) => ((x > 2 && x < 7) ? 4.5 : x);
  const low = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: band });
  drag(low, 4);
  assert.equal(low.get(), 2, 'the previous value 0 is below: the lower tie');
  const high = slider({ label: 'x', min: 0, max: 10, step: 1, value: 10, limit: band });
  drag(high, 4);
  assert.equal(high.get(), 7, 'the previous value 10 is above: the upper tie');
});

test('limit accepting no grid point: the throw names the label and the range [lo, top], and the slider is left as it was', () => {
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 0, limit: () => 3.3 });
  const report = errorsOf(() => drag(s, 9));
  assert.match(report, /^slider "x": limit accepts no grid point in \[0, 10\]; fix: make limit idempotent and return grid values$/m);
  assert.equal(s.get(), 0, 'a refused value leaves the slider as it was');
});

test('lock() on a box being typed in: the box shows get() at once, and a later set repaints it (the typing flag is cleared)', () => {
  const s = slider({ label: 'x', min: 0, max: 100, step: 1, value: 5 });
  typed(s, '');
  assert.equal(s.num.value, '');
  s.lock('busy');
  assert.equal(s.num.value, '5');
  s.set(9);
  assert.equal(s.num.value, '9', 'not held by the typing flag');
});

test('format: null is String (as limit and scale: null is none): the output shows the value as text', () => {
  const s = slider({ label: 'n', min: 0, max: 10, step: 1, value: 3, readout: 'output', format: null });
  assert.equal(s.num.textContent, '3');
});
