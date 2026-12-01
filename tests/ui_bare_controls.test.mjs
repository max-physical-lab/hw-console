// A hidden label means a bare control (round 15): numberField, textField, select and checkbox with label { text, hidden: true } render
// no wrapper and no cell. root is the input or select itself, carrying aria-label = text and the caller's attrs and classes. A visible
// label keeps the wrapper (label.field, label.check) and its shape. lock and retitle work on the bare control.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const kit = await import('../hwc/web/ui/index.js');

const HIDDEN = { text: 'Speed', hidden: true };
// root is the bare control or, with a visible label, the wrapper: the tests read the control, so the cast names it for tsc
const ctl = (/** @type {Element} */ r) => /** @type {HTMLInputElement} */ (r);
const kids = (/** @type {Element} */ n) => [...n.children].map((c) => c.tagName);

test('numberField hidden: root is the INPUT itself, aria-labelled, with the caller class and data-*; no LABEL ancestor', () => {
  const n = kit.numberField({ label: HIDDEN, min: 0, max: 9, value: 4, attrs: { class: 'mini', 'data-k': 'v' } });
  assert.ok(n.root === n.input, 'the root is the control');
  assert.equal(n.root.tagName, 'INPUT');
  assert.equal(n.root.getAttribute('aria-label'), 'Speed');
  assert.ok(n.root.classList.contains('mini'), 'the caller class is on the control');
  assert.equal(n.root.getAttribute('data-k'), 'v');
  assert.equal(n.root.closest('label'), null, 'no label ancestor');
  assert.equal(n.get(), 4);
});

test('numberField hidden: lock and retitle act on the bare input (native disabled; title is the reason, then the own title back)', () => {
  const n = kit.numberField({ label: HIDDEN, min: 0, max: 9, unit: 'mm' });
  n.retitle('Own');
  n.lock('Busy');
  assert.equal(ctl(n.root).disabled, true, 'native disabled');
  assert.equal(n.root.getAttribute('title'), 'Busy');
  n.lock(false);
  assert.equal(ctl(n.root).disabled, false);
  assert.equal(n.root.getAttribute('title'), 'Own', 'the own title comes back');
  n.set(3);
  assert.equal(ctl(n.root).value, '3', 'set paints the bare control');
});

test('textField hidden: root is the INPUT, aria-label names it, attrs on it; lock and retitle on it; no span, no wrapper', () => {
  const t = kit.textField({ label: HIDDEN, value: 'a', attrs: { class: 'filter', 'data-k': 'f' } });
  assert.ok(t.root === t.input);
  assert.equal(t.root.tagName, 'INPUT');
  assert.equal(t.root.getAttribute('aria-label'), 'Speed');
  assert.equal(t.root.getAttribute('type'), 'text');
  assert.ok(t.root.classList.contains('filter'));
  assert.equal(t.root.getAttribute('data-k'), 'f');
  assert.equal(t.root.closest('label'), null);
  t.retitle('Own');
  t.lock('Busy');
  assert.equal(ctl(t.root).disabled, true);
  assert.equal(t.root.getAttribute('title'), 'Busy');
  t.lock(null);
  assert.equal(t.root.getAttribute('title'), 'Own');
  t.set('b');
  assert.equal(t.get(), 'b');
});

test('select hidden: root is the SELECT, aria-label = text, caller class on it, no cell; get/set/options/lock/retitle work', () => {
  const s = kit.select(HIDDEN, [['a', 'Alpha'], ['b', 'Beta']], 'a', null, { attrs: { class: 'mini' } });
  assert.equal(s.root.tagName, 'SELECT');
  assert.equal(s.root.getAttribute('aria-label'), 'Speed');
  assert.ok(s.root.classList.contains('mini'));
  assert.equal(s.root.closest('label'), null);
  assert.equal(s.root.children.length, 2, 'the options only: no empty cell');
  s.set('b');
  assert.equal(s.get(), 'b');
  s.retitle('Own');
  s.lock('Busy');
  assert.equal(ctl(s.root).disabled, true);
  assert.equal(s.root.getAttribute('title'), 'Busy');
  s.lock(false);
  assert.equal(s.root.getAttribute('title'), 'Own');
});

test('checkbox hidden: root is the INPUT checkbox, aria-label = text, caller attrs on it; lock/retitle/set work', () => {
  const c = kit.checkbox(HIDDEN, true, null, { attrs: { class: 'tick', id: 'cb9' } });
  assert.equal(c.root.tagName, 'INPUT');
  assert.equal(c.root.getAttribute('type'), 'checkbox');
  assert.equal(c.root.getAttribute('aria-label'), 'Speed');
  assert.ok(c.root.classList.contains('tick'));
  assert.equal(c.root.id, 'cb9');
  assert.equal(c.root.closest('label'), null);
  assert.equal(c.get(), true);
  c.retitle('Own');
  c.lock('Busy');
  assert.equal(ctl(c.root).disabled, true);
  assert.equal(c.root.getAttribute('title'), 'Busy');
  c.lock(false);
  assert.equal(c.root.getAttribute('title'), 'Own');
  c.set(false);
  assert.equal(c.get(), false);
});

test('visible labels keep the wrapper and its shape: label.field [span, control] for number, text and select; label.check for checkbox', () => {
  const n = kit.numberField({ label: 'Speed', min: 0, max: 9 });
  assert.equal(n.root.tagName, 'LABEL');
  assert.deepEqual(kids(n.root), ['SPAN', 'INPUT']);
  assert.equal(n.input.hasAttribute('aria-label'), false);
  const t = kit.textField({ label: 'Filter', value: 'a' });
  assert.equal(t.root.tagName, 'LABEL');
  assert.deepEqual(kids(t.root), ['SPAN', 'INPUT']);
  const s = kit.select('Filter', [['a', 'Alpha']], 'a');
  assert.equal(s.root.tagName, 'LABEL');
  assert.deepEqual(kids(s.root), ['SPAN', 'SELECT']);
  assert.equal(s.root.querySelector('span')?.textContent, 'Filter');
  const c = kit.checkbox('Speed', true);
  assert.equal(c.root.tagName, 'LABEL');
  assert.equal(c.root.className, 'check');
  assert.equal(c.root.textContent, 'Speed');
});

test('a hidden label is refused unless { text, hidden }: the four builders name the field and the fix (unchanged)', () => {
  assert.throws(() => kit.textField({ label: /** @type {any} */ ({ text: 'x', hidden: 'yes' }) }), /textField\(\): label must be a string or \{ text, hidden \}/);
});
