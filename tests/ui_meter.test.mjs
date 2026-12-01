// meter (hwc/web/ui/meter.js): the markup components.css .meter styles (label | .track > .fill | .val), role=meter with the
// fraction; set(frac, text, tone): frac clamped to [0, 1] (non-finite: empty fill, no valuenow, the text as given), tone '' |
// 'ok' | 'warn' | 'bad' (ok -> .cool, bad -> .alarm, warn and '' the default fill); writes are put (no churn).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { meter } = await import('../hwc/web/ui/meter.js');
const kit = await import('../hwc/web/ui/index.js');

test('meter is exported from the kit and has the .meter markup: label, track with fill, val', () => {
  assert.equal(kit.meter, meter);
  const m = meter({ label: 'CPU' });
  assert.equal(m.root.className, 'meter');
  assert.equal(m.root.getAttribute('role'), 'meter');
  assert.equal(m.root.getAttribute('aria-label'), 'CPU');
  assert.equal(m.root.querySelector('span')?.textContent, 'CPU');
  assert.ok(m.root.querySelector('.track > .fill'), 'the fill sits in the track');
  assert.ok(m.root.querySelector('.val'), 'the value cell');
});

test('set(frac, text): the fill width is the fraction, clamped to [0, 1]; aria-valuenow follows; the text is the value cell and valuetext', () => {
  const m = meter({ label: 'Load' });
  const fill = /** @type {HTMLElement} */ (m.root.querySelector('.fill'));
  m.set(0.25, '25 %');
  assert.equal(fill.style.width, '25%');
  assert.equal(m.root.getAttribute('aria-valuenow'), '0.25');
  assert.equal(m.root.getAttribute('aria-valuetext'), '25 %');
  assert.equal(m.root.querySelector('.val')?.textContent, '25 %');
  m.set(1.7, 'over');
  assert.equal(fill.style.width, '100%');
  assert.equal(m.root.getAttribute('aria-valuenow'), '1');
  m.set(-0.4, 'under');
  assert.equal(fill.style.width, '0%');
  assert.equal(m.root.getAttribute('aria-valuenow'), '0');
});

test('a non-finite fraction: an empty fill, no aria-valuenow, the text as given', () => {
  const m = meter({ label: 'Temp' });
  m.set(0.5, 'ok');
  m.set(NaN, 'no reading');
  const fill = /** @type {HTMLElement} */ (m.root.querySelector('.fill'));
  assert.equal(fill.style.width, '0%');
  assert.equal(m.root.hasAttribute('aria-valuenow'), false);
  assert.equal(m.root.querySelector('.val')?.textContent, 'no reading');
  m.set(Infinity, '∞');
  assert.equal(fill.style.width, '0%');
});

test('tone: ok -> cool fill, bad -> alarm fill, warn and empty -> the default fill; any other tone throws', () => {
  const m = meter({ label: 'Heat' });
  const fill = () => /** @type {HTMLElement} */ (m.root.querySelector('.fill'));
  m.set(0.5, 'x', 'bad');
  assert.equal(fill().className, 'fill alarm');
  m.set(0.5, 'x', 'ok');
  assert.equal(fill().className, 'fill cool');
  m.set(0.5, 'x', 'warn');
  assert.equal(fill().className, 'fill');
  m.set(0.5, 'x', '');
  assert.equal(fill().className, 'fill');
  m.set(0.5, 'x', 'bad');
  m.set(0.5, 'x');
  assert.equal(fill().className, 'fill alarm', 'a tone left out keeps the tone in effect');
  assert.throws(() => m.set(0.5, 'x', /** @type {any} */ ('red')), /meter\("Heat"\)\.set\(\): tone must be '', 'ok', 'warn' or 'bad', got "red"; fix: /);
  assert.throws(() => m.set(/** @type {any} */ ('half'), 'x'), /meter\("Heat"\)\.set\(\): frac must be a number, got "half"; fix: /);
  assert.throws(() => meter({ label: 'Heat', tone: /** @type {any} */ ('blue') }), /meter\("Heat"\): tone must be/);
});

test('no churn: the same text and fraction write nothing (the value cell keeps its text node)', () => {
  const m = meter({ label: 'Churn' });
  m.set(0.5, '50 %');
  const cell = /** @type {Element} */ (m.root.querySelector('.val'));
  const node = cell.firstChild;
  m.set(0.5, '50 %');
  assert.equal(cell.firstChild, node, 'an unchanged text is not rewritten');
});
