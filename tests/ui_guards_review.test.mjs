// The kit's guards and error paths: lock takes exactly one argument; seg.lock(fn) names seg in its errors; a revoked
// Proxy describes as an object; show drops the sign of a value that rounds to zero; button size and title are checked; a table
// column is a keyed object, and set() refuses any child node; the grid's top never passes hi (value.js tolerance is capped);
// a numberField's kept min holds after bounds(undefined, max).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { describe } from '../hwc/web/ui/errors.js';
import { gridEnd, fitTo } from '../hwc/web/ui/value.js';
import * as ui from '../hwc/web/ui/index.js';
import { lockNode, retitleNode } from '../hwc/web/ui/lock.js';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { select, checkbox, numberField, slider, seg, button, table, show, arming, logScale } = ui;

test('lock() with no argument throws in every builder: lock takes exactly one argument (the reason)', () => {
  const msg = /^Error: \S.*: lock takes exactly one argument \(the reason\), got 0; fix: /;
  assert.throws(() => select('run', [['a', 'A']], 'a').lock(), msg);
  assert.throws(() => checkbox('c', false).lock(), msg);
  assert.throws(() => numberField({ label: 'n' }).lock(), msg);
  assert.throws(() => slider({ label: 's', min: 0, max: 1 }).lock(), msg);
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }] }).lock(), msg);
});

test('seg.lock(fn): each returned reason is checked by seg (named seg("…").lock()), and no option is locked when one is bad', () => {
  const m = seg({ label: 'mode', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] });
  assert.throws(() => m.lock((/** @type {string} */ id) => (id === 'b' ? 7 : null)),
    /^Error: seg\("mode"\)\.lock\(\): reason must be true, false, null or a non-empty string, got 7; fix: /);
  assert.equal(m.button('a').hasAttribute('aria-disabled'), false, 'the good reason was not applied either');
  m.lock((/** @type {string} */ id) => (id === 'a' ? 'Busy' : false));
  assert.equal(m.button('a').getAttribute('aria-disabled'), 'true');
  assert.equal(m.button('b').hasAttribute('aria-disabled'), false);
});

test('lockNode and retitleNode name the builder that passed a bad value (who)', () => {
  const b = document.createElement('button');
  assert.throws(() => lockNode(b, /** @type {any} */ (7), 'slider("x").lock()'),
    /^Error: slider\("x"\)\.lock\(\): reason must be true, false, null or a non-empty string, got 7; fix: /);
  assert.throws(() => retitleNode(b, /** @type {any} */ (7), 'button("Go").retitle()'),
    /^Error: button\("Go"\)\.retitle\(\): title must be a string, got 7; fix: /);
});

test('describe: a revoked Proxy reads as "an object" (describe never throws)', () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.equal(describe(proxy), 'an object');
  assert.equal(describe('x'), '"x"', 'the other cases keep their text');
});

test('show(x, digits): a value that rounds to zero carries no sign; a half rounds away from zero when exact', () => {
  assert.equal(show(-0.001, 2), '0.00');
  assert.equal(show(-0.4, 0), '0');
  assert.equal(show(-1.5, 0), '-2');
  assert.equal(show(-2.5, 0), '-3');
  assert.equal(show(-0.25, 1), '-0.3');
});

test('button: size is "" or "sm", title is a string or null; anything else throws naming the field', () => {
  assert.throws(() => button('Go', null, { size: /** @type {any} */ ('lg') }), /^Error: button\("Go"\): size must be '' or 'sm', got "lg"; fix: /);
  assert.throws(() => button('Go', null, { title: /** @type {any} */ (3) }), /^Error: button\("Go"\): title must be a string or null, got 3; fix: /);
  assert.equal(button('Go', null, { size: 'sm' }).className, 'btn sm');
  assert.equal(button('Go', null, { title: null }).hasAttribute('title'), false);
  assert.equal(button('Go', null, { title: 'Save now' }).getAttribute('title'), 'Save now');
});

test('table: a column is a plain object with a non-empty unique string key, named by its index', () => {
  const rows = ['r'];
  assert.throws(() => table({ label: 't', columns: /** @type {any} */ ([{ label: 'A' }]), rows }), /^Error: table\("t"\): columns\[0\]\.key must be a non-empty string, got undefined; fix: /);
  assert.throws(() => table({ label: 't', columns: /** @type {any} */ (['a']), rows }), /^Error: table\("t"\): columns\[0\] must be \{ key, label \}, got "a"; fix: /);
  assert.throws(() => table({ label: 't', columns: [{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }], rows }),
    /^Error: table\("t"\): columns\[1\]\.key must be unique, got "a" twice; fix: /);
});

test('table: set() refuses a cell that holds a text node (it would overwrite the text), and names the cell', () => {
  const t = table({ label: 't', columns: [{ key: 'a', label: 'A' }], rows: ['r'] });
  t.cell('r', 'a').append('note');
  assert.throws(() => t.set('r', 'a', '5'), /^Error: table\("t"\): cell "r" "a" holds child nodes, got text "5"; fix: /);
  assert.equal(t.cell('r', 'a').textContent, 'note', 'the text is kept');
});

test('value path: the grid top never passes hi (the float tolerance is capped at a quarter step)', () => {
  const hi = 3e14 + 0.625; // float error at this size is 0.5 of a unit, wider than a step of 1
  assert.ok(gridEnd(0, hi, 1) <= hi, `gridEnd ${gridEnd(0, hi, 1)} is above hi ${hi}`);
  assert.ok(fitTo(1e20, 0, hi, 1) <= hi, 'a value far above hi is clamped under hi');
});

test('numberField: bounds(undefined, max) keeps the min; set below it clamps to the kept min', () => {
  const n = numberField({ label: 'n', min: 0, max: 10, value: 5 });
  n.bounds(undefined, 6);
  n.set(-3);
  assert.equal(n.get(), 0);
  n.set(9);
  assert.equal(n.get(), 6);
});

test('index: arming and logScale are helpers, not builders (no root element); their values are the ones they document', () => {
  assert.equal(typeof arming, 'function');
  assert.equal('root' in arming(), false, 'arming returns press/live/disarm, not an element');
  const once = arming(() => 0);
  assert.equal(once.press('save'), false, 'the first press arms');
  assert.equal(once.press('save'), true, 'the second, within ARM_MS, completes');
  assert.equal(typeof logScale, 'function');
  assert.equal('root' in logScale(1, 100), false);
  assert.ok(Math.abs(logScale(1, 100).to(10) - 0.5) < 1e-12);
  assert.ok(Math.abs(logScale(1, 100).from(0.5) - 10) < 1e-9);
  assert.ok(ui.ARM_MS > 0);
});
