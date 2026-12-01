// The kit's guards: select with no options, format's magnitude, table's column labels, row heads and ids, store.set's quota and its
// JSON refusals, card's title, seg's labels and unknown ids, and the dom listener rule's reason.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document, localStorage: win.localStorage });
const { select } = await import('../hwc/web/ui/controls.js');
const { num, signed, int, length, UNKNOWN } = await import('../hwc/web/ui/format.js');
const { table } = await import('../hwc/web/ui/table.js');
const { store } = await import('../hwc/web/ui/dom.js');
const { card } = await import('../hwc/web/ui/card.js');
const { seg } = await import('../hwc/web/ui/seg.js');

test('a select with no options: a change event does not call onChange with undefined', () => {
  /** @type {any[]} */
  const seen = [];
  const s = select('run', [], null, (v) => seen.push(v));
  s.root.querySelector('select')?.dispatchEvent(/** @type {any} */ (new win.Event('change')));
  assert.deepEqual(seen, []);
  assert.equal(s.get(), null);
});

test('format: a magnitude of 1e21 or more is the dash, padded to its width, never an exponent', () => {
  assert.equal(num(1e21, 0, 5), `    ${UNKNOWN}`);
  assert.equal(num(-1e25, 2, 4), `   ${UNKNOWN}`);
  assert.equal(length(1e21), UNKNOWN);
  assert.equal(int(-1e22), UNKNOWN);
  assert.equal(signed(1e30, 1), UNKNOWN);
  assert.equal(num(999999999999999900000, 0).includes('e'), false, 'just under 1e21 prints in full, no exponent');
});

test('progress and format docs name the supported magnitude', () => {
  assert.match(readFileSync(new URL('../hwc/web/ui/format.js', import.meta.url), 'utf8'), /1e21/);
});

test('table: a column label must be a non-empty string, named by the table', () => {
  assert.throws(() => table({ label: 'runs', columns: [{ key: 'a', label: '' }], rows: ['x'] }),
    /table\("runs"\): columns\[0\]\.label must be a non-empty string, got ""; fix: /);
});

test('table: a rowHead that returns no text or node is named as the table\'s, not el("th")\'s', () => {
  assert.throws(() => table({ label: 'runs', columns: [{ key: 'a', label: 'A' }], rows: ['x'], rowHead: () => /** @type {any} */ ({ a: 1 }) }),
    /table\("runs"\): rowHead\(\) must return a string, a number or a node, got \{"a":1\}; fix: /);
});

test('table: a row id must be a string or a number; null names the table and the id', () => {
  assert.throws(() => table({ label: 'runs', columns: [{ key: 'a', label: 'A' }], rows: ['x', /** @type {any} */ (null)] }),
    /table\("runs"\): rows\[1\] must be a string or a number, got null; fix: /);
});

test('store.set: a quota or a security error is dropped; any other error is thrown', () => {
  const real = globalThis.localStorage;
  const fake = (/** @type {Error} */ err) => /** @type {any} */ ({ getItem: () => null, removeItem() {}, setItem() { throw err; } });
  try {
    globalThis.localStorage = fake(Object.assign(new Error('full'), { name: 'QuotaExceededError' }));
    assert.doesNotThrow(() => store.set('k', 1));
    globalThis.localStorage = fake(Object.assign(new Error('blocked'), { name: 'SecurityError' }));
    assert.doesNotThrow(() => store.set('k', 1));
    globalThis.localStorage = fake(Object.assign(new Error('odd'), { name: 'InvalidStateError' }));
    assert.throws(() => store.set('k', 1), /odd/);
  } finally {
    globalThis.localStorage = real;
  }
});

test('store.set(key, undefined) removes the key', () => {
  store.set('probe-key', 'x');
  store.set('probe-key', undefined);
  assert.equal(localStorage.getItem('probe-key'), null);
});

test('store.set refuses a value JSON cannot represent, naming the key (a function, a symbol, a bigint)', () => {
  for (const bad of [() => 1, Symbol('s'), BigInt(10)]) {
    assert.throws(() => store.set('probe-key', bad), /store\.set\("probe-key"\): value must be JSON .*got .*; fix: /);
  }
  assert.equal(localStorage.getItem('probe-key'), null, 'nothing was written');
});

test('card: the title must be a non-empty string or a node; anything else names card', () => {
  assert.throws(() => card(''), /card\(""\): title must be a non-empty string or a node, got ""; fix: /);
  assert.throws(() => card(/** @type {any} */ (null)), /card: title must be a non-empty string or a node, got null; fix: /);
  assert.equal(card(document.createElement('span')).tagName, 'SECTION');
});

test('seg: an empty label is refused as button() refuses it', () => {
  assert.throws(() => seg({ options: [{ id: 'a', label: '' }] }), /seg: options\[0\]\.label must be a string or a node, got ""; fix: /);
});

test('seg.button(id) with an id that is no option throws, naming the id', () => {
  const s = seg({ options: [{ id: 'a', label: 'A' }] });
  assert.throws(() => s.button('zz'), /seg\.button\(\): id must be one of the options \(a\), got "zz"; fix: /);
});

test('the dom listener rule is written down with its reason in the module header', () => {
  const head = readFileSync(new URL('../hwc/web/ui/dom.js', import.meta.url), 'utf8').split('\n').slice(0, 18).join('\n'); // the header names svgFrom's allowlist too, so the listener rule sits lower
  assert.match(head, /inline handler/i);
});

test('store.set names the key when a BigInt nested inside the value makes JSON.stringify throw (the catch, not the top-level check)', () => {
  assert.throws(() => store.set('probe-key', { n: BigInt(3) }), /store\.set\("probe-key"\): value must be JSON .*got .*; fix: /);
  assert.equal(localStorage.getItem('probe-key'), null, 'nothing was written');
});
