// What a pointer drag sends (hwc/web/control/drag.js): one target at each pointer event, in that event (no wait for a frame),
// the drop after; a tap and a press while no drag may start send nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('../hwc/web/node-hooks.mjs', import.meta.url);

/** @type {any} */ (globalThis).window = { matchMedia: () => ({ addEventListener() {} }) };
const { setAxes } = await import('../hwc/web/control/axes.js');
const { attachDrag } = await import('../hwc/web/control/drag.js');
setAxes([['x', 'mm'], ['y', 'mm'], ['z', 'mm'], ['roll', '°'], ['pitch', '°'], ['yaw', '°']]);

// a view looking straight down on a platform that every ray hits: a client point is a point of the plane
function drag(active = true) {
  const mesh = { isMesh: true, visible: true, parent: null, userData: { id: 1 }, material: { opacity: 1 } };
  let x = 0, y = 0;
  const THREE = {
    Vector2: class { set(a, b) { x = a * 50, y = -b * 50; } },
    Raycaster: class {
      layers = { enable() {} };
      ray = { origin: { toArray: () => [x, y, 100] }, direction: { toArray: () => [0, 0, -1] } };
      setFromCamera() {}
      intersectObject() { return [{ object: mesh, point: { toArray: () => [x, y, 0] } }]; }
    },
  };
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), setPointerCapture() {}, hasPointerCapture: () => false };
  const sent = /** @type {[string, number[]][]} */ ([]);
  let tool;
  attachDrag(/** @type {any} */ ({ v: { THREE, renderer: { domElement: canvas }, camera: { position: { toArray: () => [0, 0, 100] } } }, parts: { root: {} } }),
    { stop() {} }, /** @type {any} */ ({ add: (t) => { tool = t; } }),
    { part: { ids: [1], center: [0, 0, 0] }, active: () => active, pose: () => [0, 0, 0, 0, 0, 0], onDrag: (p) => sent.push(['drag', p]), onDrop: (p) => sent.push(['drop', p]), streaming: () => true });
  const at = (clientX, clientY) => /** @type {any} */ ({ clientX, clientY, pointerId: 1 });
  return { sent, at, press: () => tool.claim(at(50, 50)) };
}

test('each pointer event of a drag sends its target at once, then the drop', () => {
  const d = drag(), held = d.press();
  for (const k of [1, 2, 3]) {
    held.move(d.at(50 + 20 * k, 50));
    assert.equal(d.sent.length, k);
  }
  assert.deepEqual(d.sent.map(([, p]) => Math.round(p[0])), [20, 40, 60]);
  held.up(d.at(110, 50));
  assert.deepEqual([d.sent.at(-1)[0], Math.round(d.sent.at(-1)[1][0])], ['drop', 60]);
});

test('a tap, and a press while no drag may start, send nothing', () => {
  const d = drag(), held = d.press();
  held.move(d.at(51, 50));
  held.up(d.at(51, 50));
  assert.equal(d.sent.length, 0);
  assert.equal(drag(false).press(), null);
});
