// The lock's sweep (hwc/web/ui/lock.js): the reason nodes of controls removed from the page go on the next new reason, found through
// the removals the body's observer records (connect tracking), never by a scan of the box. Locking N connected controls reads no child
// of the box (the spy on its children getter counts the reads: 0).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode } = await import('../hwc/web/ui/lock.js');
const { button } = await import('../hwc/web/ui/controls.js');

const reasonsBox = () => /** @type {HTMLElement} */ (document.querySelector('[data-kit="reasons"]'));
const idOf = (/** @type {HTMLElement} */ b) => b.getAttribute('aria-describedby') ?? '';

test('locking N fresh connected controls reads no child of the reason box: the sweep is over the detached list (size 0), not the box', () => {
  const first = button('First', () => {});
  document.body.append(first);
  lockNode(first, 'busy'); // makes the box
  const box = reasonsBox();
  let reads = 0;
  const real = Object.getOwnPropertyDescriptor(win.Element.prototype, 'children')?.get;
  Object.defineProperty(box, 'children', { configurable: true, get() { reads++; return real?.call(this); } });
  const many = Array.from({ length: 50 }, (_, i) => button(`B${i}`, () => {}));
  for (const b of many) { document.body.append(b); lockNode(b, `reason ${b.textContent}`); }
  assert.equal(reads, 0, 'no box scan across 50 locks');
  assert.equal(box.childNodes.length >= 51, true, 'each lock still made its reason node in the box');
  delete (/** @type {any} */ (box)).children;
  for (const b of [first, ...many]) { lockNode(b, false); b.remove(); }
});

test('a control removed while locked is dropped by the next new reason, found by the removal records', () => {
  const gone = button('Gone', () => {});
  document.body.append(gone);
  lockNode(gone, 'busy');
  const id = idOf(gone);
  gone.remove();
  lockNode(button('Next', () => {}), 'a new reason'); // a new reason node: the sweep reads the removal
  assert.ok(document.getElementById(id) === null, 'the removed control\'s reason node is gone');
});

test('a control removed and put back before the next sweep keeps its reason node', () => {
  const back = button('Back', () => {});
  document.body.append(back);
  lockNode(back, 'busy');
  const id = idOf(back);
  back.remove();
  document.body.append(back);
  lockNode(button('Another', () => {}), 'a new reason');
  assert.ok(document.getElementById(id), 'a control that is in the page again keeps its node');
  lockNode(back, false);
  back.remove();
});

test('a removed ancestor drops the reason nodes of the controls inside it', () => {
  const wrap = document.createElement('div');
  const inner = button('Inner', () => {});
  wrap.append(inner);
  document.body.append(wrap);
  lockNode(inner, 'busy');
  const id = idOf(inner);
  wrap.remove();
  lockNode(button('Third', () => {}), 'another new reason');
  assert.ok(document.getElementById(id) === null, 'the control inside the removed wrapper is detached: its node goes');
});
