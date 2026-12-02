// busy(node, text): aria-busy and the label swap on a kit button, the text update, the restore at release, and the
// coexistence with lockNode (busy never locks; a locked-and-busy control stays locked after release).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, toggle } = await import('../hwc/web/ui/controls.js');
const { busy, isBusy } = await import('../hwc/web/ui/busy.js');
const { lockNode } = await import('../hwc/web/ui/lock.js');
const { seg } = await import('../hwc/web/ui/seg.js');

test('busy sets aria-busy and replaces the label; the text updates on a second call; release restores the label and removes aria-busy', () => {
  const b = button('Run', () => {});
  busy(b, 'planning… 0 %');
  assert.equal(b.getAttribute('aria-busy'), 'true');
  assert.equal(b.textContent, 'planning… 0 %');
  assert.equal(isBusy(b), true);
  busy(b, 'planning… 40 %');
  assert.equal(b.textContent, 'planning… 40 %');
  busy(b, null);
  assert.equal(b.hasAttribute('aria-busy'), false);
  assert.equal(b.textContent, 'Run');
  assert.equal(isBusy(b), false);
});

test('a label that is a node comes back as the same node at release', () => {
  const icon = win.document.createElement('i');
  const b = button(/** @type {any} */ (icon), () => {});
  busy(b, 'wait');
  assert.equal(b.contains(/** @type {any} */ (icon)), false);
  busy(b, false);
  assert.equal(b.firstChild, icon);
});

test('release on a node that is not busy is a no-op', () => {
  const b = button('Go', () => {});
  assert.doesNotThrow(() => busy(b, null));
  assert.equal(b.textContent, 'Go');
  assert.equal(b.hasAttribute('aria-busy'), false);
});

test('busy never locks: no aria-disabled, and a busy button still runs its click', () => {
  let n = 0;
  const b = button('Run', () => { n++; });
  busy(b, 'planning…');
  assert.equal(b.hasAttribute('aria-disabled'), false);
  b.click();
  assert.equal(n, 1);
});

test('a locked-and-busy control stays locked after release while the lock holds', () => {
  const b = button('Run', () => {});
  lockNode(b, 'Power is off');
  busy(b, 'planning…');
  busy(b, null);
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.getAttribute('title'), 'Power is off');
  lockNode(b, null);
  assert.equal(b.hasAttribute('aria-disabled'), false);
});

test('busy works on a toggle root and on a seg option button', () => {
  const t = toggle({ label: 'Hold' });
  busy(t.root, 'working');
  assert.equal(t.root.textContent, 'working');
  busy(t.root, null);
  assert.equal(t.root.textContent, 'Hold');
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] });
  busy(/** @type {any} */ (s.button('b')), '…');
  assert.equal(s.button('b').textContent, '…');
  busy(/** @type {any} */ (s.button('b')), null);
  assert.equal(s.button('b').textContent, 'B');
});

test('bad arguments throw, naming busy() and the fix', () => {
  const b = button('Go', () => {});
  assert.throws(() => busy(/** @type {any} */ (null), 'x'), /busy\(\): node must be an element, got null/);
  assert.throws(() => busy(b, /** @type {any} */ ('')), /busy\(\): text must be a non-empty string, got ""; fix:/);
  assert.throws(() => busy(b, /** @type {any} */ (3)), /busy\(\): text must be a non-empty string, got 3/);
});
