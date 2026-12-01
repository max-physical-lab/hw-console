// The progress row (hwc/web/ui/status.js progressRow) under happy-dom: hidden while none runs, an indeterminate bar for a
// null value, the bar at value / max (no floor on max: .25 of .5 is half), the words, and a bad value or max throws.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { progressRow, note } = await import('../hwc/web/ui/status.js');

test('progressRow: show(null) hides the row; a shown row has its words and no hidden', () => {
  const row = progressRow();
  assert.equal(row.root.hidden, true, 'hidden at first');
  row.show({ value: 0.5, text: 'half' });
  assert.equal(row.root.hidden, false);
  assert.equal(row.root.querySelector('span').textContent, 'half');
  row.show(null);
  assert.equal(row.root.hidden, true);
});

test('progressRow: value null is indeterminate (no value attribute); the words still show', () => {
  const row = progressRow();
  row.show({ value: null, text: 'starting' });
  const bar = row.root.querySelector('progress');
  assert.equal(bar.hasAttribute('value'), false);
  assert.equal(row.root.querySelector('span').textContent, 'starting');
  row.show({ value: 2, max: 4, text: 'two' });
  assert.equal(bar.getAttribute('value'), '2', 'a measured value again');
});

test('progressRow: max is taken as given, no floor: {value: .25, max: .5} shows half; max defaults to 1', () => {
  const row = progressRow();
  row.show({ value: 0.25, max: 0.5, text: 'half of half' });
  const bar = row.root.querySelector('progress');
  assert.equal(bar.max, 0.5);
  assert.equal(bar.value, 0.25);
  row.show({ value: 0.25, text: 'quarter' });
  assert.equal(bar.max, 1, 'no max: 1');
  assert.equal(bar.value, 0.25);
});

test('progressRow: a max that is not above 0 throws, naming the field, the value and a fix', () => {
  const row = progressRow();
  assert.throws(() => row.show({ value: 1, max: 0, text: 'x' }), /progressRow\.show\(\): max must be a number above 0, got 0; fix: e\.g\./);
  assert.throws(() => row.show({ value: 1, max: -2, text: 'x' }), /max must be a number above 0, got -2/);
  assert.throws(() => row.show({ value: 1, max: NaN, text: 'x' }), /max must be a number above 0, got NaN/);
});

test('progressRow: a non-finite value (other than null) throws, naming the field and the value', () => {
  const row = progressRow();
  assert.throws(() => row.show({ value: NaN, text: 'x' }), /value must be a finite number or null .*got NaN/);
});

test('progressRow: a value above max throws, naming both; a string max is quoted in the error', () => {
  const row = progressRow();
  assert.throws(() => row.show({ value: 5, max: 4, text: 'x' }), /progressRow\.show\(\): value must be at most max, got 5 \(max 4\); fix: e\.g\. \{ value: 1, max: 4, text: 'frame 1 of 4' \}/);
  assert.throws(() => row.show({ value: 1, max: /** @type {any} */ ('4'), text: 'x' }), /max must be a number above 0, got "4"/);
});

test('note: the root is role=status only when it opts in with live (a milestone a reader hears)', () => {
  assert.equal(note().root.getAttribute('role'), null);
  assert.equal(note(0, { live: true }).root.getAttribute('role'), 'status');
});

test('progressRow: value must be from 0 to max; a negative value throws, naming the value and max', () => {
  const row = progressRow();
  assert.throws(() => row.show({ value: -1, max: 4, text: 'x' }), /progressRow\.show\(\): value must be at least 0, got -1 \(max 4\); fix: e\.g\./);
});

test('progressRow: text must be a string or null; null is no words; any other text throws, naming it', () => {
  const row = progressRow();
  assert.throws(() => row.show({ value: 1, max: 4, text: /** @type {any} */ (7) }), /progressRow\.show\(\): text must be a string or null, got 7; fix: e\.g\./);
  row.show({ value: 1, max: 4, text: null });
  assert.equal(row.root.querySelector('span').textContent, '');
});

test('note(lines): lines is 0, 1, 2 or 3; anything else throws, naming note(), the value and a fix', () => {
  assert.throws(() => note(/** @type {any} */ (4)), /^Error: note\(\): lines must be 0, 1, 2 or 3, got 4; fix: e\.g\. note\(2\)$/);
  assert.throws(() => note(/** @type {any} */ ('2')), /note\(\): lines must be 0, 1, 2 or 3, got "2"/);
  assert.throws(() => note(/** @type {any} */ (-1)), /note\(\): lines must be 0, 1, 2 or 3, got -1/);
});

test('note.set(text, tone): the tone is one of "", ok, warn, bad; another throws naming it and an example', () => {
  const n = note(1);
  assert.throws(() => n.set('x', /** @type {any} */ ('error')),
    /^Error: note\(\)\.set\(\): tone must be '', 'ok', 'warn' or 'bad', got "error"; fix: e\.g\. set\('saved', 'ok'\)$/);
  assert.equal(n.root.textContent, '', 'a refused set writes nothing');
});

test('note.set writes its text through put: the same text and tone write nothing to the DOM', async () => {
  const n = note(1);
  const seen = [];
  const mo = new win.MutationObserver((records) => seen.push(...records));
  mo.observe(/** @type {any} */ (n.root), { childList: true, characterData: true, subtree: true, attributes: true });
  n.set('ready', 'ok');
  await new Promise((r) => setTimeout(r, 0));
  const after = seen.length;
  assert.ok(after > 0, 'the first write mutates the note');
  n.set('ready', 'ok');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(seen.length, after, 'the same text and tone: no write at all');
  mo.disconnect();
});

test('the class is written only when it changes: a new text under the same tone leaves the class alone', async () => {
  const n = note(2);
  const classes = [];
  const mo = new win.MutationObserver((records) => classes.push(...records));
  mo.observe(/** @type {any} */ (n.root), { attributes: true, attributeFilter: ['class'] });
  n.set('first', 'warn');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.length, 1);
  n.set('second', 'warn');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.length, 1, 'same tone: no class write');
  assert.equal(n.root.textContent, 'second');
  mo.disconnect();
});
