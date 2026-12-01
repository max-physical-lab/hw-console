// The ui kit's form controls (hwc/web/ui/controls.js) under happy-dom: classes, events, the change-vs-input split, limits,
// the log scale and the lock that restores a control's own title.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, buttons, select, checkbox, numberField, slider } = await import('../hwc/web/ui/controls.js');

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

test('slider: scale maps the range 0..1000 to a log value; the box shows the value', () => {
  const scale = { to: (/** @type {number} */ x) => Math.log(x) / Math.log(100), from: (/** @type {number} */ p) => 100 ** p };
  const inputs = [];
  const s = slider({ label: 'f', min: 1, max: 100, step: 0.1, value: 10, scale, onInput: (x) => inputs.push(x) });
  assert.equal(s.range.getAttribute('max'), '1000');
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
  assert.equal(s.num.disabled, true);
  assert.equal(s.num.title, 'the host is busy');
  s.lock(null);
  assert.equal(s.range.disabled, false);
  assert.equal(s.num.title, 'mm');
});
