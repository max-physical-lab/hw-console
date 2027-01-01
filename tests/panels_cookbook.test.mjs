// The promise of a cheap panel: each example mounts through the window table's one line, and stays within its line budget.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import '../hwc/web/node-resolve.mjs';
import { install } from '../hwc/web/test-dom.mjs';

install();
globalThis.ResizeObserver = class { observe() {} };
globalThis.requestAnimationFrame = () => 1;
const { mountPanels, panel } = await import('../hwc/web/control/win/panels.js');
const { makeRegistry } = await import('../hwc/web/control/window/registry.js');
const { badge } = await import('../hwc/web/ui/readout.js');

const BUDGET = 25; // lines of code: comments and blank lines apart
const EXAMPLES = { motors: 'motorsPanel', climate: 'climatePanel' };
const reading = { t: 1, temperature: [40, 75], load: 0.5, volts: 11, current: [1, 2], air: 24, humidity: 55 };

for (const [file, name] of Object.entries(EXAMPLES)) {
  test(`the ${file} example: one table line mounts it, it draws a reading, and it is short`, async () => {
    const text = await readFile(new URL(`../gallery/examples/${file}.js`, import.meta.url), 'utf8');
    assert.ok(text.split('\n').filter((line) => line.trim() && !line.trim().startsWith('//')).length <= BUDGET);
    const mount = (await import(`../gallery/examples/${file}.js`))[name];
    const body = document.createElement('div'), added = [];
    const desk = { add: (o) => (added.push(o), { body }), tabs: { isShown: () => true } };
    mountPanels(desk, makeRegistry({ bare: { owns: [] }, [file]: panel(file, mount) }), { data: { subscribe: (f) => f(reading) } });
    assert.deepEqual(added.map((o) => [o.id, o.title, o.kind]), [[file, file, 'panel']]);
    assert.ok(body.textContent.includes(file === 'motors' ? '11.0 V' : '24.0 °C'));
  });
}

test('a badge with no word takes no room (:empty)', () => {
  const state = badge();
  state.set('', 'warn');
  assert.equal(state.root.textContent, '');
});
