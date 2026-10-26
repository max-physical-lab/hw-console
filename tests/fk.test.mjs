// The tree FK (hwc/web/shared/kin/fk.js) on hand-checkable robots, and on the toy goldens for each base kind.
// Against MuJoCo's own forward kinematics: tests/test_web_fk.py.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { apply, mul3, poseT, rot } from '../hwc/web/shared/kin/math.js';
import { baseDelta, bodyTransforms, inverse, placeParts, quatR, rigidSets } from '../hwc/web/shared/kin/fk.js';

const golden = (n) => JSON.parse(readFileSync(new URL(`./golden/${n}`, import.meta.url), 'utf8'));
const near = (a, b, eps = 1e-9, what = '') => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${what} [${i}] ${x} vs ${b[i]}`));
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

test('quatR: identity, a quarter turn about z, and a non-unit quaternion is normalised', () => {
  near(quatR([1, 0, 0, 0]), I);
  const s = Math.SQRT1_2;
  near(quatR([s, 0, 0, s]), rot([0, 0, 1], Math.PI / 2));
  near(quatR([2, 0, 0, 2]), rot([0, 0, 1], Math.PI / 2));
});

test('inverse composes to the identity', () => {
  const T = { R: rot([0.3, 0.5, 0.8].map((x) => x / Math.hypot(0.3, 0.5, 0.8)), 0.7), t: [10, -20, 30] };
  const Ti = inverse(T);
  near(mul3(T.R, Ti.R), I);
  near(apply(T, apply(Ti, [1, 2, 3])), [1, 2, 3]);
});

test('a fixed base never moves: bodies are the plain chain, q is taken relative to qpos0', () => {
  const robot = golden('robot_arm2.json');
  const q = robot.joints.map((j) => j.qpos0 + 0.4);
  const { T, delta } = bodyTransforms(robot, q);
  near(delta.R, I);
  const [j1, j2] = robot.kin.bodies.filter((b) => b.joint);
  const turn1 = rot(j1.joint.dir, 0.4);
  const k = robot.kin.bodies.indexOf(j1);
  near(T[k].R, turn1);
  near(apply(T[k], j1.joint.point), j1.joint.point, 1e-9, 'a point on the axis stays');
  // the second joint turns on the first's result
  const k2 = robot.kin.bodies.indexOf(j2);
  near(T[k2].R, mul3(turn1, rot(j2.joint.dir, 0.4)));
  // at q = qpos0 (or omitted: the home, which is qpos0 here) nothing moves
  near(bodyTransforms(robot, robot.joints.map((j) => j.qpos0)).T[k2].R, I);
});

test('a free base: delta = T(base) · T(qpos0)⁻¹, and the base itself is the root', () => {
  const robot = golden('robot_biped_lite.json');
  const { qpos0, home } = robot.kin.base;
  // at the exported pose the delta is the identity
  const same = baseDelta(robot.kin.base, { p: qpos0.t, quat: [1, 0, 0, 0] });
  near(same.R, I);
  near(same.t, [0, 0, 0]);
  // no value: the home base (z 260 instead of 300)
  near(baseDelta(robot.kin.base, undefined).t, [home.t[0] - qpos0.t[0], home.t[1] - qpos0.t[1], home.t[2] - qpos0.t[2]]);
  // a turned and moved base carries every body: the root equals the delta
  const value = { p: [100, -50, 320], quat: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] };
  const { T, delta } = bodyTransforms(robot, null, value);
  const root = robot.kin.bodies.findIndex((b) => b.attach === 'base');
  assert.deepEqual(T[root], delta);
  near(apply(delta, qpos0.t), value.p, 1e-9, 'the exported base position lands on the base position');
});

test('euler6: delta = poseT(pose, center) · home; pose zeros is the home', () => {
  const base = { kind: 'euler6', body: 'b', qpos0: { R: I, t: [0, 0, 0] }, home: { R: I, t: [0, 0, -2.5] }, center: [0, 0, 150] };
  near(baseDelta(base, undefined).t, [0, 0, -2.5]);
  const pose = [5, -3, 10, 4, -6, 20];
  const want = poseT(pose, base.center);
  const got = baseDelta(base, { pose });
  near(got.R, want.R);
  const R = want.R;
  near(got.t, [want.t[0] + R[2] * -2.5, want.t[1] + R[5] * -2.5, want.t[2] + R[8] * -2.5], 1e-12);
});

test('a fixed base with a value, and an unknown kind, say what is wrong', () => {
  assert.deepEqual(baseDelta({ kind: 'fixed' }, { p: [1, 2, 3], quat: [1, 0, 0, 0] }).t, [0, 0, 0]);
  assert.throws(() => baseDelta({ kind: 'planar' }), /unknown base kind: planar/);
});

test('mimic parts turn at gain × their joint on what the joint hangs from; static parts do not move', () => {
  const robot = golden('robot_arm2.json');
  const base = { ...robot, scenes: { default: { static: ['floor-0'] } }, kin: { ...robot.kin,
    mimics: [{ ids: ['gear-0'], point: [0, 0, 0], dir: [0, 1, 0], gain: 2, of: 0 }] } };
  const { place } = placeParts(base, [0.25, 0]);
  near(place.get('gear-0').R, rot([0, 1, 0], 0.5));
  assert.deepEqual(place.get('floor-0').R, I);
  assert.equal(placeParts(base, [0.25, 0]).place.size, 1 + base.kin.bodies.reduce((n, b) => n + b.ids.length, 0) + 1);
});

test('rigidSets: static, bodies in order, then mimic groups taking their parts from the bodies', () => {
  const robot = golden('robot_arm2.json');
  const withMimic = { ...robot, kin: { ...robot.kin, mimics: [{ ids: [robot.kin.bodies[1].ids[0]], point: [0, 0, 0], dir: [0, 1, 0], gain: 1, of: 0 }] } };
  const sets = rigidSets(withMimic);
  const [b0, b1, b2] = robot.kin.bodies.map((b) => b.name);
  // body 1's only part is the mimic's now: its own set is gone, the group has it (at the part's place in the order)
  assert.deepEqual(sets.map((s) => s.key), ['static', b0, 'mimic_0', b2]);
  assert.deepEqual(sets[2].ids, [robot.kin.bodies[1].ids[0]]);
  assert.ok(b1);
});
