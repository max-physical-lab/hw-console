// status.js (fix round 9): the note and the progress row carry role=status only when a page opts in (item 7); a note keeps its
// lines at every tone, the error too (item 14); progressRow's value must be a number or null, undefined throws (item 13).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { note, progressRow } = await import('../hwc/web/ui/status.js');

test('a note has no role=status by default (frame-rate updates would flood a screen reader)', () => {
  assert.equal(note(1).root.hasAttribute('role'), false);
  assert.equal(note().root.hasAttribute('role'), false);
});

test('note(lines, { live: true }) is the opt-in live line: role=status', () => {
  assert.equal(note(1, { live: true }).root.getAttribute('role'), 'status');
  assert.equal(note(0, { live: true }).root.getAttribute('role'), 'status');
});

test('note live must be true or false: anything else names the note', () => {
  assert.throws(() => note(1, /** @type {any} */ ({ live: 'yes' })), /note\(\): live must be true or false, got "yes"; fix: /);
});

test('a note at a tone keeps its lines class: note(2).set(…, "bad") is still keep2, so the card keeps its height', () => {
  const n = note(2);
  n.set('disk full', 'bad');
  assert.equal(n.root.className, 'note keep2 bad');
  n.set('ok', 'ok');
  assert.equal(n.root.className, 'note keep2 ok');
});

test('progressRow has no role=status by default; progressRow({ live: true }) does', () => {
  assert.equal(progressRow().root.hasAttribute('role'), false);
  assert.equal(progressRow({ live: true }).root.getAttribute('role'), 'status');
});

test('progressRow value undefined throws naming the field; null is the indeterminate bar (no value attribute)', () => {
  const p = progressRow();
  assert.throws(() => p.show(/** @type {any} */ ({ value: undefined, text: 'x' })), /progressRow\.show\(\): value must be a finite number or null .*got undefined; fix: /);
  p.show({ value: null, text: 'working' });
  assert.equal(p.root.querySelector('progress')?.hasAttribute('value'), false);
});
