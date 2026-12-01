// Labels of the field builders (hwc/web/ui/fields.js, number.js, slider.js): a label is a string (visible, as before) or
// { text, hidden: true } (no visible label; the control gets aria-label = text). slider, select and checkbox take attrs (the
// control's: class, id, aria-*, data-*; no on* listeners).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const kit = await import('../hwc/web/ui/index.js');

const HIDDEN = { text: 'Speed', hidden: true };

test('numberField: a visible label is a span in the root; a hidden label is no span, and the box is aria-labelled', () => {
  const v = kit.numberField({ label: 'Speed', min: 0, max: 9 });
  assert.equal(v.root.querySelector('span')?.textContent, 'Speed');
  const h = kit.numberField({ label: HIDDEN, min: 0, max: 9 });
  assert.equal(h.root.querySelector('span'), null, 'no visible label element');
  assert.equal(h.input.getAttribute('aria-label'), 'Speed');
  assert.equal(h.root.textContent, '', 'no text of its own in the root');
});

test('slider: a hidden label leaves no <label>; the range and its box are aria-labelled with the text', () => {
  const s = kit.slider({ label: HIDDEN, min: 0, max: 10 });
  assert.equal(s.root.querySelector('label'), null);
  assert.equal(s.range.getAttribute('aria-label'), 'Speed', 'the range is named');
  assert.equal(/** @type {HTMLElement} */ (s.num).getAttribute('aria-label'), 'Speed value');
  const v = kit.slider({ label: 'Speed', min: 0, max: 10 });
  assert.equal(v.root.querySelector('label')?.textContent, 'Speed');
  assert.equal(v.range.getAttribute('aria-label'), null, 'a visible label names the range through <label for>');
});

test('select and checkbox: a hidden label is aria-labelled on the control and leaves no text', () => {
  const s = kit.select(HIDDEN, [['a', 'Alpha']], 'a');
  const cell = s.root.querySelector('span'); // an empty aria-hidden cell: the select keeps the second column (round 12, item 9)
  assert.equal(cell?.getAttribute('aria-hidden'), 'true');
  assert.equal(cell?.textContent, '');
  assert.equal(s.root.querySelector('select')?.getAttribute('aria-label'), 'Speed');
  const c = kit.checkbox(HIDDEN, true);
  assert.equal(c.root.textContent, '');
  assert.equal(c.root.querySelector('input')?.getAttribute('aria-label'), 'Speed');
  assert.equal(kit.checkbox('Speed', true).root.textContent, 'Speed', 'a visible label is the text');
});

test('a label object must be { text: non-empty string, hidden: true or false }, named by the builder and the field', () => {
  assert.throws(() => kit.numberField({ label: /** @type {any} */ ({ text: '', hidden: true }) }), /label must be a string or \{ text, hidden \}.*fix: /);
  assert.throws(() => kit.select(/** @type {any} */ ({ text: 'x', hidden: 'yes' }), [['a', 'A']]), /label must be a string or \{ text, hidden \}/);
});

test('slider and select take attrs: class and data-* on the control; an on* listener is refused', () => {
  const s = kit.slider({ label: 'x', min: 0, max: 1, attrs: { class: 'wide', 'data-k': 'v' } });
  assert.equal(s.range.className, 'wide');
  assert.equal(s.range.getAttribute('data-k'), 'v');
  const sel = kit.select('y', [['a', 'A']], 'a', null, { attrs: { class: 'mini', 'data-x': '1' } });
  assert.equal(sel.root.querySelector('select')?.className, 'mini');
  assert.equal(sel.root.querySelector('select')?.getAttribute('data-x'), '1');
  assert.throws(() => kit.slider({ label: 'x', min: 0, max: 1, attrs: { onclick: () => {} } }), /slider\("x"\): attrs\.onclick is a listener/);
  assert.throws(() => kit.select('y', [['a', 'A']], 'a', null, { attrs: { onchange: () => {} } }), /select\("y"\): attrs\.onchange is a listener/);
});

test('slider attrs id: the visible label points at it (label for = the given id)', () => {
  const s = kit.slider({ label: 'Gain', min: 0, max: 1, attrs: { id: 'gain-1' } });
  assert.equal(s.range.id, 'gain-1');
  assert.equal(s.root.querySelector('label')?.getAttribute('for'), 'gain-1');
});
