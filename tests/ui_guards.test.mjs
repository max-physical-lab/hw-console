// Entry guards of the ui kit: describe() never throws and shows a value short; the builders' arguments that used to fail as
// native TypeErrors now throw through fail (table rows and columns, select list, button label, note text, num's width, show of a
// non-finite number); an on* attribute is a listener only when it is a function, and any other value throws (dom.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { describe } = await import('../hwc/web/ui/errors.js');
const { el, svg } = await import('../hwc/web/ui/dom.js');
const { button, select } = await import('../hwc/web/ui/controls.js');
const { table } = await import('../hwc/web/ui/table.js');
const { note } = await import('../hwc/web/ui/status.js');
const { num, show, UNKNOWN } = await import('../hwc/web/ui/format.js');

const COLS = [{ key: 'a', label: 'A' }];

test('describe never throws: a null-prototype object, a cycle and a symbol all read; functions say so', () => {
  assert.equal(describe(Object.assign(Object.create(null), { a: 1 })), '{"a":1}');
  const cyc = /** @type {any} */ ({ a: 1 });
  cyc.self = cyc;
  assert.doesNotThrow(() => describe(cyc));
  assert.equal(describe(Symbol('s')), 'Symbol(s)');
  assert.equal(describe(() => 1), 'a function');
  assert.equal(describe('ok'), '"ok"');
  assert.equal(describe(undefined), 'undefined');
  assert.equal(describe(null), 'null');
  assert.equal(describe(3), '3');
  assert.equal(describe(12n), '12');
  assert.equal(describe([1, 2]), '[1,2]');
  assert.equal(describe({ a: 1 }), '{"a":1}');
});

test('describe shortens a long plain object or array to about 60 characters', () => {
  const long = describe(Array.from({ length: 40 }, (_, k) => k));
  assert.ok(long.length <= 60, `${long.length} chars`);
  assert.ok(long.endsWith('...'));
  assert.ok(describe({ key: 'x'.repeat(200) }).length <= 60);
});

test('table rows and columns must be arrays; empty rows say "rows: none" with a fix', () => {
  assert.throws(() => table({ columns: COLS, rows: /** @type {any} */ ('ab') }), /^Error: table: rows must be an array, got "ab"; fix: e\.g\. rows: \['a', 'b'\]$/);
  assert.throws(() => table({ columns: /** @type {any} */ (null), rows: ['a'] }), /table: columns must be an array, got null; fix: /);
  assert.throws(() => table({ columns: COLS, rows: [] }), /^Error: table: rows: none, got an empty array; fix: pass at least one row id, e\.g\. rows: \['a', 'b'\]$/);
});

test('table: a long id list is shown up to ten ids, then the count', () => {
  const t = table({ columns: COLS, rows: Array.from({ length: 12 }, (_, k) => k) });
  assert.throws(() => t.cell(99, 'a'), (/** @type {Error} */ e) => /no row 99 \(number\); rows: 0 \(number\), .*9 \(number\), … and 2 more; fix: /.test(e.message)
    && !/10 \(number\)/.test(e.message));
});

test('table: set() on a cell that holds element children throws, pointing at cell(id, key).append', () => {
  const t = table({ columns: COLS, rows: [1] });
  t.cell(1, 'a').append(document.createElement('b'));
  assert.throws(() => t.set(1, 'a', '3'), /^Error: table: cell 1 "a" holds element children, got text "3"; fix: use cell\(1, "a"\).append\(...\) to fill a cell that holds nodes$/);
  assert.equal(t.cell(1, 'a').children.length, 1, 'the nodes are kept');
});

test('select: the list must be an array of [value, text] pairs, named with the example', () => {
  const eg = /select\("run"\): list must be an array of \[value, text\] pairs, got /;
  assert.throws(() => select('run', /** @type {any} */ ('ab')), new RegExp(`${eg.source}"ab"; fix: e\\.g\\. select\\("run", \\[\\["a", "Alpha"\\]\\]\\)`));
  assert.throws(() => select('run', /** @type {any} */ ([['a']])), new RegExp(`${eg.source}\\[\\["a"\\]\\]; fix: `));
  assert.throws(() => select('run', /** @type {any} */ ([[1, 2]])), new RegExp(`${eg.source}\\[\\[1,2\\]\\]; fix: `));
  assert.throws(() => select('run', /** @type {any} */ ([null])), new RegExp(`${eg.source}\\[null\\]; fix: `));
});

test('button: the label is a non-empty string or a node; anything else throws, naming it', () => {
  assert.throws(() => button('', () => {}), /button\(""\): label must be a non-empty string or a node, got ""; fix: e\.g\. button\("Go", \(\) => save\(\)\)/);
  assert.throws(() => button(/** @type {any} */ (3), () => {}), /^Error: button: label must be a non-empty string or a node, got 3; fix: /);
  assert.doesNotThrow(() => button(document.createElement('i'), () => {}), 'a node is a label');
});

test('note().set(text): the text must be a string (empty allowed); a bad tone keeps the note as it was (keepN class)', () => {
  const n = note(2);
  assert.throws(() => n.set(/** @type {any} */ (3)), /^Error: note\(\)\.set\(\): text must be a string, got 3; fix: e\.g\. set\('saved', 'ok'\)$/);
  n.set('', '');
  assert.equal(n.root.textContent, '', 'empty text is a text');
  assert.equal(n.root.className, 'note keep2');
  assert.throws(() => n.set('x', /** @type {any} */ ('loud')), /tone must be/);
  assert.equal(n.root.className, 'note keep2', 'the bad tone changed nothing');
});

test('num: the width w is a non-negative integer; anything else throws, naming it', () => {
  assert.throws(() => num(1, 2, -1), /^Error: num\(\): w must be a non-negative integer, got -1; fix: num\(v, 2, 8\)$/);
  assert.throws(() => num(1, 2, 1.5), /num\(\): w must be a non-negative integer, got 1\.5/);
  assert.throws(() => num(1, 2, /** @type {any} */ ('8')), /num\(\): w must be a non-negative integer, got "8"/);
  assert.equal(num(1, 2, 0), '1.00', 'zero is no padding');
});

test('show(x, digits) with a non-finite x is the dash, as num is; without digits show keeps the text as it is', () => {
  assert.equal(show(Infinity, 2), UNKNOWN);
  assert.equal(show(NaN, 1), UNKNOWN);
  assert.equal(show(-Infinity, 0), UNKNOWN);
  assert.equal(show(2.5, 1), '2.5');
});

test('an on* attribute: a function is a listener, null or undefined is absent, anything else throws; a bare "on" is an attribute', () => {
  assert.throws(() => el('button', { onclick: 'alert(1)' }), /^Error: el\("button"\): attrs\.onclick must be a function or null, got "alert\(1\)"; fix: pass a function, e\.g\. \{ onclick: \(\) => go\(\) \}$/);
  assert.throws(() => svg('rect', { onclick: 3 }), /^Error: svg\("rect"\): attrs\.onclick must be a function or null, got 3; fix: /);
  assert.throws(() => el('p', { onclick: false }), /attrs\.onclick must be a function or null, got false/);
  assert.equal(el('p', { onclick: null, onmouseover: undefined }).hasAttribute('onclick'), false);
  assert.equal(el('p', { on: 'x' }).getAttribute('on'), 'x', 'a bare on is an attribute');
});
