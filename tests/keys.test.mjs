// holdKeys: held keys add up, release and blur let go, typing in a field is not driving.
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** @type {any} */ (globalThis).HTMLElement = class {};
const { holdKeys } = await import('../hwc/web/operator/keys.js');

function fakeTarget() {
  const on = {};
  return { addEventListener: (t, f) => { on[t] = f; }, fire: (t, e) => on[t]?.({ preventDefault() {}, ...e }) };
}
const MAP = { w: { vx: 1 }, s: { vx: -1 }, a: { wz: 1 }, d: { wz: -1 } };

test('held keys add up and each change reports every axis', () => {
  const t = fakeTarget(), seen = [];
  holdKeys(MAP, (a) => seen.push(a), { target: /** @type {any} */ (t) });
  t.fire('keydown', { key: 'w' });
  t.fire('keydown', { key: 'a' });
  t.fire('keydown', { key: 'w' }); // auto-repeat: no change
  t.fire('keydown', { key: 's' });
  t.fire('keyup', { key: 'w' });
  assert.deepEqual(seen, [{ vx: 1, wz: 0 }, { vx: 1, wz: 1 }, { vx: 0, wz: 1 }, { vx: -1, wz: 1 }]);
});

test('blur lets go of everything; keys outside the map and modified keys are ignored', () => {
  const t = fakeTarget(), seen = [];
  holdKeys(MAP, (a) => seen.push(a), { target: /** @type {any} */ (t) });
  t.fire('keydown', { key: 'x' });
  t.fire('keydown', { key: 'w', ctrlKey: true });
  assert.deepEqual(seen, []);
  t.fire('keydown', { key: 'W' });
  t.fire('blur', {});
  assert.deepEqual(seen.at(-1), { vx: 0, wz: 0 });
});
