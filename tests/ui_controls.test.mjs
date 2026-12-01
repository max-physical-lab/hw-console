// The ui kit's form controls (hwc/web/ui/controls.js) under happy-dom: classes, events, the change-vs-input split, limits,
// the log scale and the lock that restores a control's own title.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, buttons, select, checkbox, numberField, slider } = await import('../hwc/web/ui/controls.js');
const { lockNode, retitleNode } = await import('../hwc/web/ui/lock.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));

test('button: variants map to the look classes, always type=button, the pill is the topbar .opt', () => {
  const plain = button('Go', () => {}, { title: 'a title' });
  assert.equal(plain.className, 'btn');
  assert.equal(plain.getAttribute('type'), 'button');
  assert.equal(plain.getAttribute('title'), 'a title');
  assert.equal(button('Go', () => {}, { variant: 'primary' }).className, 'btn primary');
  assert.equal(button('Go', () => {}, { variant: 'danger' }).className, 'btn danger');
  assert.equal(button('Go', () => {}, { variant: 'quiet' }).className, 'btn quiet');
  assert.equal(button('Go', () => {}, { variant: 'pill' }).className, 'opt');
  assert.equal(button('Go', () => {}, { size: 'sm' }).className, 'btn sm');
  assert.equal(button('Go', () => {}, { variant: 'primary', size: 'sm' }).className, 'btn primary sm');
  assert.equal(button('Go', () => {}).title, '');
});

test('button: a click calls onClick; buttons wraps them in div.buttons', () => {
  let n = 0;
  const b = button('Go', () => { n += 1; });
  b.click();
  assert.equal(n, 1);
  const row = buttons(b, button('Stop', () => {}));
  assert.equal(row.tagName, 'DIV');
  assert.equal(row.className, 'buttons');
  assert.equal(row.children.length, 2);
});

test('select: options, a pick fires onChange, set paints silently, options() keeps a value still listed', () => {
  const picks = [];
  const s = select('run', [['a', 'Alpha'], ['b', 'Beta']], 'a', (v) => picks.push(v));
  assert.equal(s.get(), 'a');
  assert.equal(s.root.querySelectorAll('option').length, 2);
  s.set('b');
  assert.deepEqual(picks, [], 'set does not fire');
  s.root.querySelector('select').value = 'a';
  fire(s.root.querySelector('select'), 'change');
  assert.deepEqual(picks, ['a']);
  s.options([['b', 'Beta'], ['c', 'Gamma']], 'c');
  assert.equal(s.get(), 'c', 'the chosen value is gone: the fallback');
  s.set('b');
  s.options([['b', 'Beta2'], ['c', 'Gamma']], 'c');
  assert.equal(s.get(), 'b', 'still listed: kept');
  assert.equal(s.root.querySelectorAll('option')[0].textContent, 'Beta2');
});

test('select: lock disables with the reason as title; unlock restores the own title (none here)', () => {
  const s = select('run', [['a', 'Alpha']], 'a');
  const node = s.root.querySelector('select');
  s.lock('busy: a run is loading');
  assert.equal(node.disabled, true);
  assert.equal(node.title, 'busy: a run is loading');
  s.lock(null);
  assert.equal(node.disabled, false);
  assert.equal(node.title, '');
});

test('checkbox: a toggle fires onChange(checked); set paints silently; lock disables it', () => {
  const seen = [];
  const c = checkbox('Ghost', false, (v) => seen.push(v));
  const input = c.root.querySelector('input');
  input.checked = true;
  fire(input, 'change');
  assert.deepEqual(seen, [true]);
  c.set(false);
  assert.equal(c.get(), false);
  assert.deepEqual(seen, [true]);
  c.lock('needs power');
  assert.equal(input.disabled, true);
  assert.equal(input.title, 'needs power');
});

test('numberField: a commit clamps and fires; an emptied box falls back to the value in effect; bounds keeps the value inside', () => {
  const seen = [];
  const n = numberField({ label: 'k', unit: 'N', min: 0, max: 10, step: 1, value: 4, onChange: (x) => seen.push(x) });
  assert.equal(n.input.getAttribute('title'), 'N');
  n.input.value = '25';
  fire(n.input, 'change');
  assert.equal(n.get(), 10, 'clamped to max');
  assert.equal(n.input.value, '10');
  n.input.value = '';
  fire(n.input, 'change');
  assert.equal(n.get(), 10, 'an empty box keeps the value in effect');
  assert.equal(n.input.value, '10');
  assert.deepEqual(seen, [10, 10]);
  n.bounds(0, 6);
  assert.equal(n.get(), 6, 'bounds clamps the value');
  assert.deepEqual(seen, [10, 10], 'bounds does not fire');
  n.set(3);
  n.lock('locked');
  assert.equal(n.input.disabled, true);
  n.lock(null);
  assert.equal(n.input.title, 'N', 'own title back');
});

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

test('lock: the own title is the title attribute; lock(true) keeps it, a reason replaces it, false/null/undefined/"" give it back', () => {
  const b = button('Go', () => {}, { title: 'own words' });
  assert.equal(b.getAttribute('title'), 'own words');
  lockNode(b, true);
  assert.equal(b.disabled, true);
  assert.equal(b.getAttribute('title'), 'own words', 'lock(true): the own title kept');
  lockNode(b, 'busy: a run is loading');
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  for (const off of [false, null, undefined, '']) {
    lockNode(b, true);
    lockNode(b, off);
    assert.equal(b.disabled, false, `lock(${JSON.stringify(off)}) enables`);
    assert.equal(b.getAttribute('title'), 'own words', `lock(${JSON.stringify(off)}) gives the own title back`);
  }
});

test('lock: a control with no own title gets no title attribute back (not an empty one)', () => {
  const raw = document.createElement('button');
  lockNode(raw, 'why not');
  assert.equal(raw.getAttribute('title'), 'why not');
  lockNode(raw, null);
  assert.equal(raw.hasAttribute('title'), false);
});

test('lock: retitle while locked keeps the reason; after unlock the new own title shows', () => {
  const raw = document.createElement('button');
  raw.setAttribute('title', 'first');
  lockNode(raw, 'refused');
  retitleNode(raw, 'second');
  assert.equal(raw.getAttribute('title'), 'refused');
  lockNode(raw, false);
  assert.equal(raw.getAttribute('title'), 'second');
});
