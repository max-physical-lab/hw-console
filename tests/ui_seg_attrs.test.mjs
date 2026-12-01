// seg's options with a node label (an icon and its text) and its root attrs (a page class, data-*; no on* listeners). The root keeps
// the kit's classes and role; attrs' class is appended.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');

test('an option label may be a node: the node is the button content, and the choice works', () => {
  const icon = /** @type {any} */ (win.document.createElement("span"));
  icon.className = 'ico';
  icon.textContent = '◎';
  /** @type {string[]} */ const picks = [];
  const s = seg({ options: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: /** @type {any} */ (icon) }], onChange: (id) => picks.push(id), value: 'a' });
  const b = s.button('b');
  assert.equal(b.querySelector('.ico')?.textContent, '◎');
  b.click();
  assert.deepEqual(picks, ['b']);
  assert.equal(s.get(), 'b');
});

test('root attrs: a page class is appended to the kit class; data-* and aria-* reach the root; the role stays group', () => {
  const s = seg({ options: [{ id: 'a', label: 'A' }], attrs: { class: 'tiles', 'data-k': 'mode', 'aria-describedby': 'hint' }, label: 'mode' });
  assert.equal(s.root.className, 'seg tiles');
  assert.equal(s.root.getAttribute('data-k'), 'mode');
  assert.equal(s.root.getAttribute('aria-describedby'), 'hint');
  assert.equal(s.root.getAttribute('role'), 'group');
  assert.equal(s.root.getAttribute('aria-label'), 'mode', 'the kit label wins over an attrs aria-label of the same name');
});

test('root attrs work for groups too; a listener in attrs is refused, naming the call', () => {
  const g = seg({ groups: [{ caption: 'Speed', options: [{ id: 'slow', label: 'Slow' }] }], attrs: { class: 'tiles' } });
  assert.equal(g.root.className, 'segs tiles');
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }], attrs: { onclick: () => {} } }), /seg: attrs\.onclick is a listener, got function; fix: /);
});
