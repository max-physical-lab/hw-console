// The lock's retention bound (hwc/web/ui/lock.js): reason nodes of controls that nothing references any more go at a sweep. GC cannot be
// forced in a node test, so the WeakRef is a stub that reports a control gone when the test says so: the deref-undefined branch is the
// one under test (a real collected WeakRef takes the same branch). The stub is installed before any lock, since lock.js reads the global
// WeakRef at each lock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });

/** @type {Array<{ t: object, dead: boolean, deref(): object | undefined }>} */
const refs = [];
globalThis.WeakRef = /** @type {any} */ (class StubRef {
  /** @param {object} t */
  constructor(t) { this.t = t; this.dead = false; refs.push(this); }
  deref() { return this.dead ? undefined : this.t; }
});
const { lockNode, lockStats } = await import('../hwc/web/ui/lock.js');
const { button } = await import('../hwc/web/ui/controls.js');
const reasonsBox = () => /** @type {HTMLElement} */ (document.querySelector('[data-kit="reasons"]'));

test('1000 never-connected locked controls held by nothing: their reason nodes go at the next sweep, and the box stays bounded', () => {
  const held = [];
  for (let i = 0; i < 1000; i++) {
    const b = button(`N${i}`, () => {});
    held.push(b);
    lockNode(b, 'never connected'); // never put in the page: the node waits in the box until the control is unreferenced
  }
  assert.equal(lockStats().reasons, 1000, 'while referenced, a never-connected control keeps its node (the documented rule)');
  held.length = 0; // unreferenced: what a collected WeakRef reports
  for (const r of refs) r.dead = true;
  const before = lockStats().sweeps;
  let n = 0;
  while (lockStats().sweeps === before && n < 5000) { // fresh reasons until the threshold (2 x 1000) is passed
    const f = button('filler', () => {});
    lockNode(f, 'filler');
    n++;
  }
  assert.ok(lockStats().sweeps > before, 'a sweep ran');
  assert.ok(lockStats().reasons < 100, `the dead nodes are gone: ${lockStats().reasons} held`);
  assert.ok(reasonsBox().childNodes.length < 100, `the box holds ${reasonsBox().childNodes.length} nodes`);
});

test('the stub is the only WeakRef in this file: the deref-undefined branch is the one exercised', () => {
  assert.ok(refs.length >= 1000, 'every lock made a WeakRef (lock.js reads the global at each lock)');
  assert.ok(refs.some((r) => r.deref() === undefined), 'some control reads as unreferenced');
});
