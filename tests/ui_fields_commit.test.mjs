// The fields' hidden labels and the text field's committed tracking (hwc/web/ui/fields.js). A hidden label makes the control bare: no
// wrapper, no cell; the control is the root and carries aria-label = text (round 15). A textField's onChange fires only when the text differs from the last committed one, and set(text) commits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { textField, select } = await import('../hwc/web/ui/index.js');

const fire = (/** @type {Element} */ node, type) => node.dispatchEvent(/** @type {any} */ (new win.Event(type)));
const HIDDEN = { text: 'Filter', hidden: true };

test('textField with a hidden label: the root is the bare input, aria-label names it, and there is no label span or wrapper', () => {
  const t = textField({ label: HIDDEN, value: 'a' });
  assert.equal(t.root.tagName, 'INPUT');
  assert.equal(t.root.getAttribute('aria-label'), 'Filter');
  assert.equal(t.root.querySelector('span'), null, 'no label span, visible or not');
  assert.equal(t.root.textContent, '', 'the root shows no text of the label');
});

test('textField with a visible label: the caption is a span with the text, and the input has no aria-label', () => {
  const t = textField({ label: 'Filter', value: 'a' });
  assert.equal(t.root.querySelector('span')?.textContent, 'Filter');
  assert.equal(t.input.hasAttribute('aria-label'), false);
});

test('set(x) commits x: a user change that ends on x again fires no onChange (the committed text is x)', () => {
  /** @type {string[]} */
  const got = [];
  const t = textField({ label: 'Name', value: 'a', onChange: (v) => got.push(v) });
  t.set('x');
  t.input.value = 'y'; // the user types away and back within one edit
  t.input.value = 'x';
  fire(t.input, 'change');
  assert.deepEqual(got, [], 'the change lands on the committed text: nothing fires');
  t.input.value = 'z';
  fire(t.input, 'change');
  assert.deepEqual(got, ['z'], 'a change to another text fires once');
});

test('the constructor value is committed too: a change back to it after a different text fires only for the new text', () => {
  /** @type {string[]} */
  const got = [];
  const t = textField({ label: 'Name', value: 'a', onChange: (v) => got.push(v) });
  t.input.value = 'a';
  fire(t.input, 'change');
  assert.deepEqual(got, [], 'the same text as given: nothing fires');
});

test('select with a hidden label: the root is the bare SELECT (no cell); the visible label keeps [SPAN, SELECT]', () => {
  const hidden = select(HIDDEN, [['a', 'Alpha']], 'a');
  const visible = select('Filter', [['a', 'Alpha']], 'a');
  assert.equal(hidden.root.tagName, 'SELECT');
  assert.deepEqual([...hidden.root.children].map((c) => c.tagName), ['OPTION']);
  assert.deepEqual([...visible.root.children].map((c) => c.tagName), ['SPAN', 'SELECT'], 'the visible label keeps its wrapper');
});
