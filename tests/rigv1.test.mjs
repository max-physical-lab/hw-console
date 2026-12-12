// The v1 adapter (kin/rigv1.js): a legacy rig.json read as a robot.json is schema-valid, and its tree FK places every
// part exactly where the legacy chain code did. The oracle below is that code (the pre-hwc placement.js), kept here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { compose, poseT, screw, T_ID, unit } from '../hwc/web/shared/kin/math.js';
import { placeParts, rigidSets } from '../hwc/web/shared/kin/fk.js';
import { asRobot, fromRigV1, isRigV1 } from '../hwc/web/shared/kin/rigv1.js';

const ax = (x, y, z) => [x, y, z];
const rig = {
  bodies: ['crank', 'rod', 'mount'],
  frame: ['fr-0', 'fr-1'],
  platform: { ids: ['pl-0'], center: [0, 0, 150], home: { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, -2.4] } },
  camera: { position: [0, 0, 40] },
  legs: [0, 1].map((i) => ({
    joints: [
      { name: 'A', point: [10 + i, 20, 0], dir: unit(ax(0.3, 0.9, 0.1)) },
      { name: 'Rc', point: [60, 70 + i, 20], dir: unit(ax(0.1, 0.2, 0.95)) },
      { name: 'R1', point: [110, 90, 40 + i], dir: unit(ax(0.9, 0.1, 0.2)) }],
    bodies: { crank: [`c${i}-0`], rod: [`r${i}-0`, `r${i}-1`], mount: [`m${i}-0`] },
    drive: { groups: [{ name: 'motor', ids: [`g${i}-0`], point: [30, 40, 5], dir: unit(ax(0.3, 0.9, 0.1)), gain: 16 }] },
  })),
};

// the legacy jointState, as it was
const T = ({ R, t }) => ({ R: R.flat(), t });
function oracle(r, pose, joints) {
  const place = new Map();
  for (const id of r.frame) place.set(id, T_ID);
  const plate = compose(poseT(pose, r.platform.center), T(r.platform.home));
  for (const id of r.platform.ids) place.set(id, plate);
  r.legs.forEach((g, i) => {
    let Tk = T_ID;
    g.joints.forEach((j, k) => {
      Tk = compose(Tk, screw(j.point, unit(j.dir), joints[i][k]));
      for (const id of g.bodies[r.bodies[k]]) place.set(id, Tk);
    });
  });
  r.legs.forEach((g, i) => g.drive.groups.forEach(({ ids, point, dir, gain }) => {
    const Tg = screw(point, dir, gain * joints[i][0]);
    for (const id of ids) place.set(id, Tg);
  }));
  return place;
}

test('the adapter output is hwc.robot/1 (a v1 rig is not regenerated, but it is read as one)', () => {
  const robot = /** @type {any} */ ({ ...fromRigV1(rig) });
  assert.equal(isRigV1(rig), true);
  assert.equal(isRigV1(robot), false);
  assert.equal(asRobot(robot), robot);
  assert.equal(asRobot(rig), fromRigV1(rig), 'memoised per rig object');
  delete robot.camera; // the one v1 field the frozen schema has no place for: the page's eye view
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(new URL('../hwc/schema/robot.schema.json', import.meta.url), 'utf8')));
  const valid = check(structuredClone(robot)); // (a type guard would narrow `robot` to unknown)
  assert.ok(valid, JSON.stringify(check.errors));
  assert.deepEqual(robot.joints.map((j) => j.name), ['a0', 'rc0', 'r10', 'a1', 'rc1', 'r11']);
  assert.deepEqual(robot.joints.map((j) => j.index), [0, 1, 2, 3, 4, 5]);
});

test('tree FK through the adapter places every part where the legacy chain did, bit for bit', () => {
  const robot = fromRigV1(rig);
  for (const pose of [[0, 0, 0, 0, 0, 0], [10, -5, 12, 3, -2, 6], [-30, 20, -10, -5, 6, -40]]) {
    const joints = [[0.1, -0.2, 0.3], [-0.4, 0.5, 0.6]];
    const want = oracle(rig, pose, joints), { place } = placeParts(robot, joints.flat(), { pose });
    assert.deepEqual([...place.keys()], [...want.keys()], 'same parts, same order');
    for (const [id, t] of want) assert.deepEqual(place.get(id), t, `${id} at ${pose}`);
  }
});

test('rigidSets keeps the legacy grouping: static, the platform, each chain body, each mimic group', () => {
  const sets = rigidSets(fromRigV1(rig));
  assert.deepEqual(sets.map((s) => s.key), ['static', 'base', 'crank_0', 'rod_0', 'mount_0', 'crank_1', 'rod_1', 'mount_1', 'mimic_0', 'mimic_1']);
  assert.deepEqual(sets[0], { key: 'static', ids: ['fr-0', 'fr-1'] });
  assert.deepEqual(sets[1], { key: 'base', ids: ['pl-0'] });
  assert.deepEqual(sets.find((s) => s.key === 'mimic_1').ids, ['g1-0']);
});

test('a leg whose joint count disagrees with bodies is refused with the numbers', () => {
  const bad = { ...rig, legs: [{ ...rig.legs[0], joints: rig.legs[0].joints.slice(0, 2) }] };
  assert.throws(() => fromRigV1(bad), /rig v1: leg 0 has 2 joints, bodies lists 3 \(crank, rod, mount\)/);
});

test('the robot id: rig_v1 unless the consumer names it (its runs and hello say which robot), memoised per rig and id', () => {
  assert.equal(fromRigV1(rig).id, 'rig_v1');
  assert.equal(asRobot(rig).id, 'rig_v1');
  const named = asRobot(rig, 'my-robot');
  assert.equal(named.id, 'my-robot');
  assert.equal(asRobot(rig, 'my-robot'), named);
  assert.notEqual(named, fromRigV1(rig));
  assert.equal(fromRigV1(rig), fromRigV1(rig));
});

test('the zero placement is zero_placement; the old home key is read only when zero_placement is absent', () => {
  const zp = { R: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], t: [1, 2, 3] };
  const { center, ids } = rig.platform;
  const named = { ...rig, platform: { ids, center, zero_placement: zp } };
  assert.deepEqual(fromRigV1(named).kin.base.home, { R: zp.R.flat(), t: zp.t });
  const both = { ...rig, platform: { ids, center, zero_placement: zp, home: rig.platform.home } };
  assert.deepEqual(fromRigV1(both).kin.base.home, { R: zp.R.flat(), t: zp.t }, 'zero_placement wins over the old key');
  assert.deepEqual(fromRigV1(rig).kin.base.home, { R: rig.platform.home.R.flat(), t: rig.platform.home.t });
  assert.throws(() => fromRigV1({ ...rig, platform: { ids, center } }), /neither zero_placement nor home/);
});
