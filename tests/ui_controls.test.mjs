// The ui kit's form controls (hwc/web/ui/controls.js) under happy-dom: button classes and click, select, checkbox and the
// number box (its commit, clamp and bounds). The slider is ui_slider_drag.test.mjs; the lock is ui_lock.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, buttons, select, checkbox, numberField } = await import('../hwc/web/ui/controls.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));

test('button: variants map to the look classes, always type=button, the pill is the topbar .opt', () => {
  const plain = button('Go', () => {}, { title: 'a title' });
  assert.equal(plain.className, 'btn');
  assert.equal(plain.getAttribute('type'), 'button');
  assert.equal(plain.getAttribute('title'), 'a title');
  assert.equal(button('Go', () => {}, { variant: 'primary' }).className, 'btn primary');
  assert.equal(button('Go', () => {}, { variant: 'danger' }).className, 'btn danger');
  assert.equal(button('Go', () => {}, { variant: 'quiet' }).className, 'btn quiet');
  assert.equal(button('Go', () => {}, { shape: 'pill' }).className, 'opt');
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
  assert.deepEqual(seen, [10], 'the empty entry is no change: no second fire');
  n.bounds(0, 6);
  assert.equal(n.get(), 6, 'bounds clamps the value');
  assert.deepEqual(seen, [10], 'bounds does not fire');
  n.set(3);
  n.lock('locked');
  assert.equal(n.input.disabled, true);
  n.lock(null);
  assert.equal(n.input.title, 'N', 'own title back');
});

test('checkbox: checked and set(v) must be true or false; anything else throws naming the field, the value and a fix', () => {
  assert.throws(() => checkbox('Ghost', /** @type {any} */ ('yes')),
    /^Error: checkbox\("Ghost"\): checked must be true or false, got "yes"; fix: e\.g\. checkbox\("Ghost", false\)$/);
  const c = checkbox('Ghost', false);
  assert.throws(() => c.set(/** @type {any} */ ('yes')), /^Error: checkbox\("Ghost"\)\.set\(\): value must be true or false, got "yes"; fix: /);
  assert.equal(c.get(), false, 'a refused set leaves the value');
});

test('button: a listener in attrs throws, pointing at the onClick argument', () => {
  assert.throws(() => button('Go', null, { attrs: { onclick: () => {} } }), /button\("Go"\): attrs\.onclick is a listener, got function; fix: pass it as the onClick argument, not in attrs/);
});
