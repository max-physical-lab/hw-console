// busyAnnounce(node, text, name): the page's one announcement of a busy control: the start once, the end once, never a text update;
// busy() itself writes no aria-live and no role (a pin: adding aria-live to busy() must turn this red).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button } = await import('../hwc/web/ui/controls.js');
const { busy, busyAnnounce } = await import('../hwc/web/ui/busy.js');

const region = () => win.document.querySelector('[role="status"]');

test('busy() writes no aria-live and no role on the control or anywhere in the page', () => {
  const b = button('Run', () => {});
  win.document.body.append(/** @type {any} */ (b));
  busy(b, 'planning… 0 %');
  assert.equal(b.hasAttribute('aria-live'), false);
  assert.equal(b.hasAttribute('role'), false);
  assert.equal(win.document.querySelector('[aria-live]'), null, 'no aria-live anywhere');
  busy(b, null);
  b.remove();
});

test('busyAnnounce says the start once, with its first text, and the end once; a text update is not said', () => {
  const b = button('Run', () => {});
  win.document.body.append(/** @type {any} */ (b));
  busyAnnounce(b, 'planning… 0 %', 'Run');
  assert.equal(region().textContent, 'Run: planning… 0 %');
  busyAnnounce(b, 'planning… 40 %', 'Run');
  busyAnnounce(b, 'planning… 90 %', 'Run');
  assert.equal(region().textContent, 'Run: planning… 0 %', 'the ticks say nothing');
  busyAnnounce(b, null, 'Run');
  assert.equal(region().textContent, 'Run done');
  assert.equal(b.textContent, 'Run', 'the label is restored');
  busyAnnounce(b, null, 'Run');
  assert.equal(region().textContent, 'Run done', 'a release on a node that is not busy says nothing');
  b.remove();
});

test('the region is one visually hidden role=status node, made once and kept across announcements', () => {
  const a = button('A', () => {}), c = button('C', () => {});
  win.document.body.append(/** @type {any} */ (a), /** @type {any} */ (c));
  busyAnnounce(a, 'x', 'A');
  const r1 = region();
  busyAnnounce(c, 'y', 'C');
  assert.ok(region() === r1, 'the same node');
  assert.equal(r1.getAttribute('class'), 'sr-only');
  assert.equal(win.document.querySelectorAll('[role="status"]').length, 1, 'one region on the page');
  busyAnnounce(a, null, 'A'); busyAnnounce(c, null, 'C');
  a.remove(); c.remove();
});

test('the region is made again when the body dropped it', () => {
  const b = button('Go', () => {});
  win.document.body.append(/** @type {any} */ (b));
  busyAnnounce(b, 'x', 'Go');
  region().remove();
  busyAnnounce(b, null, 'Go');
  assert.equal(region().textContent, 'Go done');
  b.remove();
});

test('busyAnnounce refuses a name that is not text, naming the fix', () => {
  const b = button('Go', () => {});
  assert.throws(() => busyAnnounce(b, 'x', ''), /busyAnnounce\(\): name must be a non-empty string, got ""; fix:/);
  assert.equal(b.hasAttribute('aria-busy'), false, 'a refused call changes nothing');
});
