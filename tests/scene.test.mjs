// A robot drawn into a three.js scene without a GPU: parts organised from a catalog, bound to the robot's bodies
// (attachRobot), placed by place(q, base). The viewer is a stub; what is under test is where the meshes end up and
// what the viewer is told (the followed point), for a free base.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { organize } from '../hwc/web/shared/parts.js';
import { attachRobot } from '../hwc/web/shared/robot.js';
import { quatR } from '../hwc/web/shared/kin/fk.js';

const robot = JSON.parse(readFileSync(new URL('./golden/robot_biped_lite.json', import.meta.url), 'utf8'));

function scene() {
  const ids = [...robot.scenes.default.static, ...robot.kin.bodies.flatMap((b) => b.ids)];
  const meshes = new Map(ids.map((id) => [id, Object.assign(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10)), { name: id })]));
  const catalog = { finishes: { matte: { roughness: 0.7, metalness: 0 } },
    parts: ids.map((id) => ({ id, name: `${id.startsWith('floor') ? 'static' : 'body'}/${id}`, color: '#888888', finish: 'matte' })) };
  const told = [];
  const viewer = { THREE, scene: new THREE.Scene(), render() {}, moved() {}, warm() {}, flush() {}, addPass() {}, track: (p) => told.push(p),
    stage: { centre: () => ({ toArray: () => [0, 0, 260] }) } };
  const parts = organize(viewer, meshes, catalog);
  return { drawn: attachRobot(viewer, parts.byId, robot), parts, told };
}

test('place(q, base) puts every mesh where the FK says and tells the viewer where the robot is', () => {
  const { drawn, parts, told } = scene();
  const q = [0.3, -0.5, 0.1, 0.9];
  const base = { p: [120, -40, 300], quat: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] };
  drawn.place(q, base);
  const want = drawn.fk(q, base);
  for (const [id, T] of want.place) {
    const m = parts.byId.get(id);
    assert.deepEqual(m.matrix.elements.slice(12, 15), T.t, `${id} translation`);
    assert.equal(m.matrix.elements[0], T.R[0], `${id} rotation`);
  }
  // the root body is the base: its matrix is the base's, relative to the exported pose (z 300)
  const R = quatR(base.quat);
  assert.ok(Math.abs(parts.byId.get('pelvis-0').matrix.elements[1] - R[3]) < 1e-12);
  // the followed point: the model's centre (0, 0, 260) carried by the base's move (exported at (0, 0, 300)): the
  // centre is 40 mm under the base, so it is at (120, -40, 260) now
  assert.equal(told.length, 1);
  told[0].forEach((x, i) => assert.ok(Math.abs(x - [120, -40, 260][i]) < 1e-9, `${x} at ${i}`));
  assert.deepEqual(drawn.last(), { q, base });
});

test('no base and no q: the home pose (joints at home, base at the home file\'s)', () => {
  const { drawn, parts, told } = scene();
  drawn.place(undefined, undefined);
  const knee = robot.kin.bodies.findIndex((b) => b.name === 'left_shank');
  const want = drawn.fk(undefined, undefined).bodies[knee];
  assert.deepEqual(parts.byId.get('left_shank-0').matrix.elements.slice(12, 15), want.t);
  // home base z 260 vs exported 300: the delta is -40 mm, so the root sits 40 mm lower
  assert.equal(parts.byId.get('pelvis-0').matrix.elements[14], -40);
  assert.equal(told[0][2], 220);
});

test('a missing part is named, not skipped', () => {
  const { drawn } = scene();
  const broken = { ...drawn.fk(), place: new Map([['ghost-0', { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }]]), delta: { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] } };
  assert.throws(() => drawn.show(broken), /robot part missing from model: ghost-0/);
});
