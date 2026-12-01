// The segmented choice (hwc/web/ui/seg.js): the three looks, single selection, a press fires once, set() paints silently,
// a locked option does nothing, and retitling a locked option keeps the lock's reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');

const OPTS = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta', title: 'the second' }, { id: 'c', label: 'Gamma' }];
const on = (/** @type {HTMLElement} */ root) => [...root.querySelectorAll('button.on')].map((b) => b.textContent);

test('light: div.seg, radiogroup of radios with aria-checked; exactly one .on', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'b', onChange: (id) => picks.push(id), label: 'mode' });
  assert.equal(s.root.tagName, 'DIV');
  assert.equal(s.root.className, 'seg');
  assert.equal(s.root.getAttribute('role'), 'radiogroup');
  assert.equal(s.root.getAttribute('aria-label'), 'mode');
  const btns = [...s.root.querySelectorAll('button')];
  assert.deepEqual(btns.map((b) => b.getAttribute('role')), ['radio', 'radio', 'radio']);
  assert.deepEqual(btns.map((b) => b.getAttribute('aria-checked')), ['false', 'true', 'false']);
  assert.deepEqual(on(s.root), ['Beta']);
  assert.equal(s.get(), 'b');
  assert.equal(s.button('b').title, 'the second');
});

test('looks: dark is .seg.dark, size sm adds .sm, tabs is .segbar with .seg-b tabs and aria-selected', () => {
  assert.equal(seg({ options: OPTS, look: 'dark' }).root.className, 'seg dark');
  assert.equal(seg({ options: OPTS, size: 'sm' }).root.className, 'seg sm');
  const t = seg({ options: OPTS, look: 'tabs', value: 'c' });
  assert.equal(t.root.className, 'segbar');
  assert.equal(t.root.getAttribute('role'), 'tablist');
  const tabs = [...t.root.querySelectorAll('button')];
  assert.ok(tabs.every((b) => b.className === 'seg-b' || b.className === 'seg-b on'));
  assert.deepEqual(tabs.map((b) => b.getAttribute('role')), ['tab', 'tab', 'tab']);
  assert.deepEqual(tabs.map((b) => b.getAttribute('aria-selected')), ['false', 'false', 'true']);
  assert.equal(tabs.some((b) => b.hasAttribute('aria-checked')), false);
});

test('a press fires onChange once with the new id, moves .on and aria-checked; a press on the chosen one does nothing', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.button('b').click();
  assert.deepEqual(picks, ['b']);
  assert.equal(s.get(), 'b');
  assert.deepEqual(on(s.root), ['Beta']);
  assert.equal(s.button('a').getAttribute('aria-checked'), 'false');
  s.button('b').click();
  assert.deepEqual(picks, ['b'], 'the chosen option again: no fire');
});

test('set paints without firing; set(null) clears the choice', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.set('c');
  assert.deepEqual(picks, []);
  assert.deepEqual(on(s.root), ['Gamma']);
  assert.equal(s.get(), 'c');
  s.set(null);
  assert.deepEqual(on(s.root), []);
  assert.equal(s.get(), null);
});

test('lock with a string disables every option with that reason; lock(null) enables them', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.lock('busy');
  for (const id of ['a', 'b', 'c']) {
    assert.equal(s.button(id).disabled, true);
    assert.equal(s.button(id).title, 'busy');
  }
  s.button('b').click();
  assert.deepEqual(picks, [], 'a press on a locked option does nothing');
  s.lock(null);
  assert.equal(s.button('b').disabled, false);
  assert.equal(s.button('b').title, 'the second', 'own title back');
  assert.equal(s.button('a').title, '');
});

test('lock with a function locks per id; a locked id stays put and the rest press', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.lock((id) => (id === 'c' ? 'not yet' : null));
  assert.equal(s.button('c').disabled, true);
  assert.equal(s.button('c').title, 'not yet');
  assert.equal(s.button('b').disabled, false);
  s.button('c').click();
  s.button('b').click();
  assert.deepEqual(picks, ['b']);
});

test('retitle while locked keeps the lock reason as the title; after unlock the new title shows', () => {
  const s = seg({ options: OPTS, value: 'a' });
  s.lock((id) => (id === 'b' ? 'the host refuses it' : null));
  s.retitle('b', 'Beta, new words');
  assert.equal(s.button('b').title, 'the host refuses it');
  assert.equal(s.button('b').disabled, true);
  s.lock(null);
  assert.equal(s.button('b').title, 'Beta, new words');
  assert.equal(s.button('b').disabled, false);
});
