// meter.set() with the same values writes nothing: a mutation observer on the meter (its attributes, its subtree: the fill's style and
// class, the root's aria-valuenow and aria-valuetext, the value cell's text) sees no record. The width is in hundredths of a percent,
// so float noise does not reach the page: 0.07 is 7%, not 7.000000000000001%.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { meter } = await import('../hwc/web/ui/meter.js');

/** the records of every change inside the meter since the observer was made (taken now, synchronously) */
const watch = (/** @type {HTMLElement} */ root) => {
  const mo = new win.MutationObserver(() => {});
  mo.observe(/** @type {any} */ (root), { attributes: true, characterData: true, childList: true, subtree: true });
  return () => mo.takeRecords();
};

test('repeating set() with identical values writes nothing: no style, class, valuenow, valuetext or text record', () => {
  const m = meter({ label: 'Load' });
  document.body.append(m.root);
  m.set(0.25, '25 %', 'ok');
  const taken = watch(m.root);
  for (let i = 0; i < 5; i++) m.set(0.25, '25 %', 'ok');
  m.set(0.25, '25 %'); // the tone left out: the one in effect stays, nothing changes
  assert.deepEqual(taken().map((r) => r.type), [], 'no record at all while nothing moves');
  m.root.remove();
});

test('a change does write: the width, the class, the valuetext and the text each record (the observer is live)', () => {
  const m = meter({ label: 'Load' });
  document.body.append(m.root);
  m.set(0.25, '25 %');
  const taken = watch(m.root);
  m.set(0.5, '50 %', 'bad');
  const kinds = new Set(taken().map((r) => (r.type === 'attributes' ? r.attributeName : r.type)));
  for (const k of ['style', 'class', 'aria-valuenow', 'aria-valuetext']) assert.ok(kinds.has(k), `a change writes ${k}, got ${[...kinds].join(', ')}`);
  assert.ok(kinds.has('characterData') || kinds.has('childList'), 'the value cell text is written');
  m.root.remove();
});

test('the width is rounded to hundredths of a percent: 0.07 is 7%, never 7.000000000000001%', () => {
  const m = meter({ label: 'Disk' });
  const fill = /** @type {HTMLElement} */ (m.root.querySelector('.fill'));
  m.set(0.07, '7 %');
  assert.equal(fill.style.width, '7%');
  assert.equal(m.root.getAttribute('aria-valuenow'), '0.07', 'the valuenow stays the clamped fraction');
  m.set(0.123456, '12.3 %');
  assert.equal(fill.style.width, '12.35%', 'rounded to two decimals of a percent');
});
