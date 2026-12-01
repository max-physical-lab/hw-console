// The lock's sweep (hwc/web/ui/lock.js): the reason nodes of controls removed from the page go at a sweep, and a sweep runs when a new
// reason node finds the registry past its threshold (64, then twice the survivors). Locking N controls reads no child of the box
// (the spy on its children getter counts the reads: 0). Each sweep test locks fresh controls until lockStats().sweeps moves, so the
// removal is seen by a real sweep and not by a lucky one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, lockStats } = await import('../hwc/web/ui/lock.js');
const { button } = await import('../hwc/web/ui/controls.js');

const reasonsBox = () => /** @type {HTMLElement} */ (document.querySelector('[data-kit="reasons"]'));
const idOf = (/** @type {HTMLElement} */ b) => b.getAttribute('aria-describedby') ?? '';

// locks fresh connected controls until a sweep runs; they are returned locked, to be released by releaseAll
/** @returns {HTMLButtonElement[]} */
function lockUntilSweep() {
  const keep = [];
  const before = lockStats().sweeps;
  while (lockStats().sweeps === before) {
    const b = button('filler', () => {});
    document.body.append(b);
    lockNode(b, 'filler');
    keep.push(b);
  }
  return keep;
}
/** @param {HTMLButtonElement[]} list */
const releaseAll = (list) => { for (const b of list) { lockNode(b, false); b.remove(); } };

test('locking N connected controls reads no child of the reason box: the sweep walks the registry, never the box', () => {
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

test('a control removed while locked loses its reason node at the sweep that the threshold starts', () => {
  const gone = button('Gone', () => {});
  document.body.append(gone);
  lockNode(gone, 'busy');
  const id = idOf(gone);
  gone.remove();
  const keep = lockUntilSweep();
  assert.ok(document.getElementById(id) === null, 'the removed control\'s reason node is gone after the sweep');
  releaseAll(keep);
});

test('a control removed and put back before the sweep keeps its reason node', () => {
  const back = button('Back', () => {});
  document.body.append(back);
  lockNode(back, 'busy');
  const id = idOf(back);
  back.remove();
  document.body.append(back);
  const keep = lockUntilSweep();
  assert.ok(document.getElementById(id), 'a control that is in the page again keeps its node');
  releaseAll(keep);
  lockNode(back, false);
  back.remove();
});

test('a removed ancestor drops the reason nodes of the controls inside it at the sweep', () => {
  const wrap = document.createElement('div');
  const inner = button('Inner', () => {});
  wrap.append(inner);
  document.body.append(wrap);
  lockNode(inner, 'busy');
  const id = idOf(inner);
  wrap.remove();
  const keep = lockUntilSweep();
  assert.ok(document.getElementById(id) === null, 'the control inside the removed wrapper is detached: its node goes');
  releaseAll(keep);
});

test('a sweep runs only past the threshold: the first 64 reason nodes cost no sweep', () => {
  const before = lockStats().sweeps;
  const held = Array.from({ length: 40 }, (_, i) => button(`H${i}`, () => {}));
  for (const b of held) { document.body.append(b); lockNode(b, 'held'); }
  assert.equal(lockStats().sweeps, before, 'a few reasons trip no sweep');
  for (const b of held) { lockNode(b, false); b.remove(); }
  assert.equal(reasonsBox().childNodes.length, 0, 'unlock took every node out of the box');
});
