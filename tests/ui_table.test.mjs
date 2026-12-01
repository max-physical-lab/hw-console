// The data table (hwc/web/ui/table.js): structure, the row head, numeric columns, and set() writing only a changed text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { table } = await import('../hwc/web/ui/table.js');

const COLS = [{ key: 'map', label: 'map', num: true }, { key: 'zero', label: 'zero °', title: 'encoder zero', num: true }, { key: 'state', label: 'state' }];

test('structure: thead with a corner and the columns; tbody with one row per id, the id as the row head', () => {
  const t = table({ columns: COLS, rows: [1, 2], rowHead: (id) => `leg ${id}`, className: 'legs' });
  assert.equal(t.root.tagName, 'TABLE');
  assert.equal(t.root.className, 'ui-table legs');
  const heads = [...t.root.querySelectorAll('thead th')];
  assert.equal(heads.length, 4);
  assert.equal(heads[0].textContent, '');
  assert.equal(heads[2].getAttribute('title'), 'encoder zero');
  const rows = [...t.root.querySelectorAll('tbody tr')];
  assert.equal(rows.length, 2);
  const head = rows[0].querySelector('th');
  assert.equal(head.getAttribute('scope'), 'row');
  assert.equal(head.textContent, 'leg 1');
  assert.equal(rows[0].querySelectorAll('td').length, 3);
  assert.equal(t.row(2), rows[1]);
});

test('num columns: the class n on the header and the cells; the others carry none', () => {
  const t = table({ columns: COLS, rows: ['a'] });
  assert.equal(t.cell('a', 'map').className, 'n');
  assert.equal(t.cell('a', 'zero').className, 'n');
  assert.equal(t.cell('a', 'state').className, '');
  const heads = [...t.root.querySelectorAll('thead th')];
  assert.equal(heads[1].className, 'n');
  assert.equal(heads[3].className, '');
});

test('default row head is the id as a string; the default class is ui-table alone', () => {
  const t = table({ columns: [{ key: 'v', label: 'v' }], rows: [7] });
  assert.equal(t.root.className, 'ui-table');
  assert.equal(t.root.querySelector('tbody th').textContent, '7');
});

test('set writes the text; a set with the same text writes nothing (no DOM mutation)', async () => {
  const t = table({ columns: COLS, rows: ['a'] });
  const td = t.cell('a', 'map');
  const seen = [];
  const mo = new win.MutationObserver((records) => seen.push(...records));
  mo.observe(/** @type {any} */ (td), { childList: true, characterData: true, subtree: true });
  t.set('a', 'map', '3');
  assert.equal(td.textContent, '3');
  await new Promise((r) => setTimeout(r, 0));
  const after = seen.length;
  assert.ok(after > 0, 'the first write mutates the cell');
  t.set('a', 'map', '3');
  t.set('a', 'map', 3);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(seen.length, after, 'the same text, numbers included: no write');
  assert.equal(t.cell('a', 'map'), td, 'the node is kept');
  mo.disconnect();
});

test('unknown row or column names throw a message that names what exists', () => {
  const t = table({ columns: COLS, rows: ['a'] });
  assert.throws(() => t.set('zz', 'map', '1'), /no row zz/);
  assert.throws(() => t.cell('a', 'nope'), /no column nope/);
});

test('duplicate row ids throw, naming the id', () => {
  assert.throws(() => table({ columns: COLS, rows: ['a', 'b', 'a'] }), /duplicate row id a\b/);
  assert.throws(() => table({ columns: COLS, rows: [3, 3] }), /duplicate row id 3\b/);
});

test('the numeric class is scoped to the table: .ui-table .n in components.css, no bare .n rule', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8');
  assert.match(css, /(^|\n)\.ui-table \.n \{/);
  assert.doesNotMatch(css, /(^|\n)\.n \{/, 'a bare .n would style every element with that class page-wide');
});
