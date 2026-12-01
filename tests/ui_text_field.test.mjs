// textField (hwc/web/ui/fields.js): a text box (type text or search) with a label; onInput(text) on each input; onChange(text) on
// change only when the text differs from the last committed one; set() paints without firing; lock and retitle as the other fields.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { textField } = await import('../hwc/web/ui/index.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));

test('textField is a label.field with a span and a type=text input holding value and placeholder', () => {
  const t = textField({ label: 'Run name', value: 'a1', placeholder: 'e.g. run-2' });
  assert.equal(t.root.tagName, 'LABEL');
  assert.equal(t.root.className, 'field');
  assert.equal(t.root.querySelector('span')?.textContent, 'Run name');
  assert.equal(t.input.getAttribute('type'), 'text');
  assert.equal(t.input.value, 'a1');
  assert.equal(t.input.getAttribute('placeholder'), 'e.g. run-2');
  assert.equal(t.get(), 'a1');
});

test('type: search gives input type=search; any other type throws naming the field and the two it takes', () => {
  assert.equal(textField({ label: 'Find', type: 'search' }).input.getAttribute('type'), 'search');
  assert.throws(() => textField({ label: 'Find', type: /** @type {any} */ ('email') }), /textField\("Find"\): type must be 'text' or 'search', got "email"; fix: /);
});

test('onInput fires per input with the text; onChange fires on change once when the text differs from the last committed text', () => {
  /** @type {string[]} */ const typed = [];
  /** @type {string[]} */ const committed = [];
  const t = textField({ label: 'Name', value: 'a', onInput: (s) => typed.push(s), onChange: (s) => committed.push(s) });
  t.input.value = 'ab'; fire(t.input, 'input');
  t.input.value = 'abc'; fire(t.input, 'input');
  assert.deepEqual(typed, ['ab', 'abc']);
  assert.deepEqual(committed, [], 'no change while typing');
  fire(t.input, 'change');
  assert.deepEqual(committed, ['abc']);
  fire(t.input, 'change');
  assert.deepEqual(committed, ['abc'], 'a change that settles to the same text does not fire');
});

test('set(text) paints without firing; set refuses a non-string naming the field', () => {
  /** @type {string[]} */ const typed = [];
  const t = textField({ label: 'Name', onInput: (s) => typed.push(s) });
  t.set('hello');
  assert.equal(t.input.value, 'hello');
  assert.equal(t.get(), 'hello');
  assert.deepEqual(typed, []);
  assert.throws(() => t.set(/** @type {any} */ (3)), /textField\("Name"\)\.set\(\): text must be a string, got 3; fix: /);
  assert.throws(() => textField({ label: 'Name', value: /** @type {any} */ (null) }), /textField\("Name"\): value must be a string, got null/);
});

test('lock: the input is native disabled (no typing); unlock gives it back; the reason is its title', () => {
  const t = textField({ label: 'Name', value: 'x' });
  t.lock('Locked while running');
  assert.equal(t.input.disabled, true);
  assert.equal(t.input.getAttribute('title'), 'Locked while running');
  t.lock(false);
  assert.equal(t.input.disabled, false);
});

test('retitle sets the own title; a hidden label names the input with its text', () => {
  const t = textField({ label: { text: 'Filter', hidden: true }, attrs: { 'data-k': 'f' } });
  assert.equal(t.root.querySelector('span'), null);
  assert.equal(t.input.getAttribute('aria-label'), 'Filter');
  assert.equal(t.input.getAttribute('data-k'), 'f');
  t.retitle('Filter the runs');
  assert.equal(t.input.getAttribute('title'), 'Filter the runs');
  assert.throws(() => t.retitle(/** @type {any} */ (1)), /textField\("Filter"\)\.retitle\(\): title must be a string/);
});
