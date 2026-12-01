// One error format across the ui kit (hwc/web/ui/errors.js): "<who>: <what>; fix: <example>", the what naming the field, the
// problem and the value ("<field> <problem>, got <value>"). Each bad
// call below throws, and each message names the builder, what it got and a fix, so a page's error says what to change.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, select, checkbox, numberField, slider, seg, table, note, progressRow, el, logScale, num, show, length } = await import('../hwc/web/ui/index.js');

const BAD = {
  'button onClick': () => button('Go', /** @type {any} */ ('x')),
  'button variant': () => button('Go', () => {}, { variant: /** @type {any} */ ('loud') }),
  'button options': () => button('Go', () => {}, /** @type {any} */ ('primary')),
  'select value': () => select('run', [['a', 'A']], 'z'),
  'select options fallback': () => select('run', [['a', 'A']], 'a').options([['b', 'B']], 'zz'),
  'checkbox checked': () => checkbox('C', /** @type {any} */ ('y')),
  'numberField min': () => numberField({ label: 'k', min: NaN, max: 1 }),
  'numberField set': () => numberField({ label: 'k', value: 1 }).set(/** @type {any} */ ('2')),
  'slider step': () => slider({ label: 'x', min: 0, max: 1, step: 0 }),
  'slider readout': () => slider({ label: 'x', min: 0, max: 1, readout: /** @type {any} */ ('box') }),
  'slider format': () => slider({ label: 'x', min: 0, max: 1, format: (x) => `${x}` }),
  'slider logScale': () => slider({ label: 'x', min: 0, max: 100, scale: logScale }),
  'logScale': () => logScale(0, 1),
  'seg empty': () => seg({ options: [] }),
  'seg duplicate': () => seg({ options: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] }),
  'seg attrs': () => seg({ options: [{ id: 'a', label: 'A', attrs: /** @type {any} */ ('x') }] }),
  'table duplicate': () => table({ columns: [{ key: 'a', label: 'A' }], rows: [1, 1] }),
  'table row': () => table({ columns: [{ key: 'a', label: 'A' }], rows: [1] }).set(2, 'a', 'x'),
  'note lines': () => note(/** @type {any} */ (9)),
  'note tone': () => note().set('x', /** @type {any} */ ('loud')),
  'progressRow max': () => progressRow().show({ value: 1, max: 0, text: null }),
  'el attrs': () => el('p', /** @type {any} */ ('x')),
  'num v': () => num(/** @type {any} */ ('1'), 2),
  'num d': () => num(1, 21),
  'length': () => length(/** @type {any} */ ('1')),
  'show digits': () => show('1', 2),
};

test('every kit error reads "<who>: <field> <problem>, got <value>; fix: <example>"', () => {
  for (const [name, call] of Object.entries(BAD)) {
    let msg = '';
    try { call(); } catch (e) { msg = /** @type {Error} */ (e).message; }
    assert.ok(msg, `${name} throws`);
    assert.match(msg, /^[^:]+: .+; fix: .+$/, `${name}: ${msg}`);
    // "got <value>" names what was given; a missing row lists the rows the way the spec's example does instead
    if (!name.startsWith('table row')) assert.match(msg, /, got /, `${name}: ${msg}`);
  }
});
