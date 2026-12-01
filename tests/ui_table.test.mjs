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
  assert.equal(heads[0].textContent, 'row', 'the empty corner is the visually-hidden row label');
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

test('the numeric class is scoped to the table: .ui-table .n in components.css, no bare .n rule', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8');
  assert.match(css, /(^|\n)\.ui-table \.n \{/);
  assert.doesNotMatch(css, /(^|\n)\.n \{/, 'a bare .n would style every element with that class page-wide');
});

test('head: false has no thead; the rows stay, with their row heads', () => {
  const t = table({ columns: COLS, rows: [1], head: false });
  assert.ok(t.root.querySelector('thead') === null, 'no thead');
  assert.equal(t.root.querySelector('tbody').querySelectorAll('th').length, 1);
});

test('the corner cell: rowHeadLabel is its text; an empty one is a visually-hidden "row" (class vh) for screen readers', () => {
  const named = table({ columns: COLS, rows: [1], rowHeadLabel: 'Leg' });
  assert.equal(named.root.querySelector('thead th').textContent, 'Leg');
  assert.ok(named.root.querySelector('thead th .vh') === null, 'no vh when named');
  const bare = table({ columns: COLS, rows: [1] });
  const corner = bare.root.querySelector('thead th');
  assert.equal(corner.querySelector('.vh').textContent, 'row');
  assert.equal(corner.textContent, 'row');
});

test('a column className is added to its header and its cells, next to the num class', () => {
  const t = table({ columns: [{ key: 'a', label: 'A', num: true, className: 'wide' }, { key: 'b', label: 'B', className: 'tight' }], rows: [1] });
  assert.equal(t.root.querySelector('thead th:nth-child(2)').className, 'n wide');
  assert.equal(t.cell(1, 'a').className, 'n wide');
  assert.equal(t.cell(1, 'b').className, 'tight');
});

test('label is the table aria-label; there is no caption (the caption option is gone): no <caption> element is ever written', () => {
  const t = table({ columns: COLS, rows: [1], label: 'zeros' });
  assert.equal(t.root.getAttribute('aria-label'), 'zeros');
  assert.ok(t.root.querySelector('caption') === null, 'no caption element');
  const bare = table({ columns: COLS, rows: [1] });
  assert.equal(bare.root.hasAttribute('aria-label'), false);
});

test('a duplicate row id names the field, the id and a fix; ids are compared as text, so 1 and "1" are one id', () => {
  assert.throws(() => table({ columns: COLS, rows: ['a', 'b', 'a'] }),
    /^Error: table: rows must have unique ids, got "a" twice; fix: each row needs its own id, e.g. rows: \['a', 'b'\]$/);
  assert.throws(() => table({ columns: COLS, rows: [3, 3] }), /table: rows must have unique ids, got 3 twice; fix: /);
  assert.throws(() => table({ columns: COLS, rows: [1, '1'] }), /table: rows must have unique ids, got "1" twice/);
});

test('a row that does not exist names the id with its type and lists the rows the same way', () => {
  const t = table({ columns: COLS, rows: ['a', 'b'] });
  assert.throws(() => t.cell(1, 'map'), /^Error: table: no row 1 \(number\); rows: "a" \(string\), "b" \(string\); fix: pass one of those ids$/);
  assert.throws(() => t.set('zz', 'map', '1'), /table: no row "zz" \(string\); rows: "a" \(string\), "b" \(string\)/);
  assert.throws(() => t.row(3), /table: no row 3 \(number\)/);
  assert.throws(() => t.cell('a', 'nope'), /^Error: table: no column "nope"; columns: map, zero, state; fix: pass one of those keys$/);
});

test('a row given by a number finds its row when the id is the same text (rows: ["1"], row 1)', () => {
  const t = table({ columns: COLS, rows: ['1'] });
  t.set(1, 'map', '5');
  assert.equal(t.cell('1', 'map').textContent, '5');
});
