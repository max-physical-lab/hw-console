// lock(why) and retitle(title) on every lockable builder (hwc/web/ui/*.js): one argument, the reason checked (true, false,
// null, undefined or a non-empty string; seg also takes a function of the id), and retitle needs a string.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { select, checkbox, numberField, slider } = await import('../hwc/web/ui/controls.js');
const { seg } = await import('../hwc/web/ui/seg.js');
const { lockNode, retitleNode } = await import('../hwc/web/ui/lock.js');

const ONE = /lock takes exactly one argument \(the reason\), got 2; fix: lock\('Power is off'\)/;

test('lock takes exactly one argument: none or two throw, naming the builder, with the example', () => {
  assert.throws(() => select('run', [['a', 'A']]).lock('x', 'y'), new RegExp(`^Error: select\\("run"\\): ${ONE.source}$`));
  assert.throws(() => checkbox('C', false).lock('x', 'y'), new RegExp(`^Error: checkbox\\("C"\\): ${ONE.source}$`));
  assert.throws(() => numberField({ label: 'k' }).lock('x', 'y'), new RegExp(`numberField\\("k"\\): ${ONE.source}`));
  assert.throws(() => slider({ label: 's', min: 0, max: 1 }).lock(true, null), new RegExp(`slider\\("s"\\): ${ONE.source}`));
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }] }).lock('x', 'y'), new RegExp(`^Error: seg\\.lock\\(\\): ${ONE.source}$`));
});

test('a reason must be true, false, null, undefined or a non-empty string: 1, 0, {} and "" are not', () => {
  const s = select('run', [['a', 'A']]);
  for (const bad of [1, 0, {}, [], Symbol('x')]) {
    assert.throws(() => s.lock(/** @type {any} */ (bad)), /select\("run"\): reason must be true, false, null or a non-empty string, got /);
  }
  assert.throws(() => s.lock(/** @type {any} */ (1)), /got 1; fix: lock\('Power is off'\)/);
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }] }).lock(/** @type {any} */ (0)), /seg\.lock\(\): reason must be true, false, null or a non-empty string, got 0/);
  assert.throws(() => lockNode(document.createElement('button'), /** @type {any} */ ({})), /lockNode\(\): reason must be true, false, null or a non-empty string, got \[object Object\]|got \{\}/);
});

test('each allowed reason locks or unlocks: true, a non-empty string, false, null, undefined (unlocked)', () => {
  const c = checkbox('C', false);
  c.lock(true);
  assert.equal(c.root.querySelector('input').disabled, true);
  c.lock('why');
  assert.equal(c.root.querySelector('input').title, 'why');
  for (const off of [false, null, undefined]) {
    c.lock('why');
    c.lock(/** @type {any} */ (off));
    assert.equal(c.root.querySelector('input').disabled, false, `${JSON.stringify(off)} unlocks`);
  }
});

test('retitle(title) on select, checkbox, slider and numberField: the own title, kept under a lock', () => {
  const s = select('run', [['a', 'A']], 'a');
  s.retitle('Pick a run');
  assert.equal(s.root.querySelector('select').title, 'Pick a run');
  s.lock('busy');
  s.retitle('Pick again');
  assert.equal(s.root.querySelector('select').title, 'busy', 'the reason stays while locked');
  s.lock(null);
  assert.equal(s.root.querySelector('select').title, 'Pick again');

  const c = checkbox('Ghost', false);
  c.retitle('Show ghost');
  assert.equal(c.root.querySelector('input').title, 'Show ghost');

  const n = numberField({ label: 'k', unit: 'mm', value: 1 });
  n.retitle('Gap');
  assert.equal(n.input.title, 'Gap');

  const r = slider({ label: 't', unit: 's', min: 0, max: 1, value: 0.5 });
  r.retitle('Time');
  assert.equal(r.range.title, 'Time');
  assert.equal(r.num.title, 'Time', 'the box too: its unit title is replaced');
  r.lock('busy');
  assert.equal(r.num.title, 'busy');
  r.lock(null);
  assert.equal(r.num.title, 'Time');
});

test('retitle with a non-string throws, naming the builder: retitle(undefined) on select and on seg', () => {
  const s = select('run', [['a', 'A']], 'a');
  assert.throws(() => s.retitle(/** @type {any} */ (undefined)), /select\("run"\)\.retitle\(\): title must be a string, got undefined; fix: retitle\('Pick a run'\)/);
  assert.throws(() => checkbox('C', false).retitle(/** @type {any} */ (3)), /checkbox\("C"\)\.retitle\(\): title must be a string, got 3/);
  assert.throws(() => slider({ label: 's', min: 0, max: 1 }).retitle(/** @type {any} */ (null)), /slider\("s"\)\.retitle\(\): title must be a string, got null/);
  assert.throws(() => numberField({ label: 'k' }).retitle(/** @type {any} */ (true)), /numberField\("k"\)\.retitle\(\): title must be a string, got true/);
  const g = seg({ options: [{ id: 'a', label: 'A' }] });
  assert.throws(() => g.retitle('a', /** @type {any} */ (undefined)), /seg\.retitle\(\): title must be a string, got undefined; fix: /);
  assert.equal(retitleNode(document.createElement('button'), ''), undefined, 'the raw node retitle takes an empty title');
});

test('seg lock takes a function of the id or a reason; the function form is seg-only', () => {
  const g = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] });
  g.lock((id) => (id === 'b' ? 'no' : null));
  assert.equal(g.button('b').title, 'no');
  g.lock(null);
  assert.equal(g.button('b').hasAttribute('aria-disabled'), false);
});
