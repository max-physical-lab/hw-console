// The button's options and the drop-down's choice (hwc/web/ui/controls.js) under happy-dom: a third argument that is not an
// options object throws; attrs reach the element; a select's value and fallback must be options (null is none).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, select } = await import('../hwc/web/ui/controls.js');

test('button: the third argument must be an options object (or none): a string throws, naming the label and the value', () => {
  assert.throws(() => button('Go', () => {}, /** @type {any} */ ('primary')),
    /^Error: button\("Go"\): the third argument must be an options object, got "primary"; fix: e\.g\. \{ variant: 'primary' \}$/);
  assert.throws(() => button('Go', () => {}, /** @type {any} */ (3)), /got 3; fix: /);
  assert.equal(button('Go', () => {}, null).className, 'btn', 'null: none');
  assert.throws(() => button('Go', () => {}, { attrs: /** @type {any} */ ('aria-label') }), /attrs must be an object, got "aria-label"/);
});

test('button: attrs reach the element (aria-label, data-*); the kit keeps its own type and class', () => {
  const b = button('×', () => {}, { variant: 'quiet', attrs: { 'aria-label': 'Close', 'data-k': '7', type: 'submit', class: 'x' } });
  assert.equal(b.getAttribute('aria-label'), 'Close');
  assert.equal(b.getAttribute('data-k'), '7');
  assert.equal(b.getAttribute('type'), 'button');
  assert.equal(b.className, 'btn quiet x', 'attrs.class is appended to the kit classes');
  assert.equal(button('Go', () => {}, { title: 'own', attrs: { title: 'other' } }).title, 'own');
  assert.equal(button('Go', () => {}, { attrs: { title: 'from attrs' } }).title, 'from attrs');
});

test('select: a value that is not an option throws, naming it and listing the options; null is none', () => {
  assert.throws(() => select('run', [['a', 'A'], ['b', 'B']], 'z'),
    /^Error: select\("run"\): value must be one of the options \(a, b\), got "z"; fix: pass one of those, or null for none$/);
  const s = select('run', [['a', 'A'], ['b', 'B']], 'a');
  assert.throws(() => s.set('zz'), /select\("run"\)\.set\(\): value must be one of the options \(a, b\), got "zz"/);
  assert.equal(s.get(), 'a', 'a refused set leaves the choice');
  s.set(null);
  assert.equal(s.get(), null, 'null: none chosen');
  assert.equal(s.root.querySelector('select').selectedIndex, -1);
  s.set('b');
  assert.equal(s.get(), 'b');
  assert.equal(select('run', [], null).get(), null, 'an empty list with none chosen (the replay page with no runs)');
});

test('select: options(list, fallback) throws when the fallback is not in the new list; null fallback is none', () => {
  const s = select('run', [['a', 'A'], ['b', 'B']], 'a');
  assert.throws(() => s.options([['c', 'C']], 'zz'), /select\("run"\)\.options\(\): fallback must be one of the new options \(c\), got "zz"; fix: /);
  assert.equal(s.get(), 'a', 'a refused options() leaves the list and the choice');
  s.options([['c', 'C']], null);
  assert.equal(s.get(), null, 'no fallback: none');
});
