// The v1 adapter: a legacy rig.json (one platform on N serial legs, written before hwc.robot/1) read as a robot.json,
// so such a robot is drawn by the same tree FK without being regenerated.
//
//   rig.frame                  -> scenes.default.static
//   rig.platform               -> the root body "base", attach "base", kin.base.kind "euler6" (center, home as given)
//   rig.legs[i].joints[k]      -> one body per rig.bodies[k], a chain from a root with attach "world"; its joint is
//                                 q index (legs.length-major) i * k_count + k, named <joint><i> in lower case
//   rig.legs[i].bodies[name]   -> that body's part ids
//   rig.legs[i].drive.groups   -> kin.mimics, gain × the leg's first joint
//
// Where a mount meets the platform stays the host's answer (the legs are drawn from the joints the host sends).
// The result is hwc.robot/1 shaped (source_hash is a placeholder: nothing built it) plus `camera`, a v1 field kept
// for the page's eye view. Memoised per rig object.

const DEFAULT_HOME_VIEW = [-60, 25, 900, [0, 0, 60]]; // what a viewer showed before a robot could say its own

export const isRigV1 = (x) => !!x && !x.schema && Array.isArray(x.legs) && !!x.platform;

/** @type {WeakMap<object, any>} */
const cache = new WeakMap();

/** @param {any} rig @returns {any} */
export function fromRigV1(rig) {
  if (cache.has(rig)) return cache.get(rig);
  const n = rig.bodies.length;
  const joints = [], bodies = [], mimics = [];
  const base = { name: 'base', parent: -1, attach: 'base', joint: null, ids: [...rig.platform.ids] };
  bodies.push(base);
  rig.legs.forEach((g, i) => {
    if (g.joints.length !== n) throw new Error(`rig v1: leg ${i} has ${g.joints.length} joints, bodies lists ${n} (${rig.bodies.join(', ')})`);
    g.joints.forEach((j, k) => {
      const index = i * n + k;
      joints.push({ name: `${(j.name ?? `j${k}`).toLowerCase()}${i}`, index, type: 'hinge', range: null, qpos0: 0, home: 0, actuator: null });
      const first = k === 0;
      const body = { name: `${rig.bodies[k]}_${i}`, parent: first ? -1 : bodies.length - 1,
        joint: { index, point: j.point, dir: j.dir }, ids: [...g.bodies[rig.bodies[k]]] };
      if (first) body.attach = 'world';
      bodies.push(body);
    });
    for (const { ids, point, dir, gain } of g.drive?.groups ?? []) mimics.push({ ids: [...ids], point, dir, gain, of: i * n });
  });
  const robot = {
    schema: 'hwc.robot/1', id: 'rig_v1', source_hash: '0'.repeat(64), joints,
    kin: { base: { kind: 'euler6', body: 'base', qpos0: { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] },
      home: { R: rig.platform.home.R.flat(), t: rig.platform.home.t }, center: rig.platform.center }, bodies, mimics },
    scenes: { default: { static: [...rig.frame] } },
    views: { home: DEFAULT_HOME_VIEW },
    camera: rig.camera ?? null,
  };
  cache.set(rig, robot);
  return robot;
}

// robot.json as the page uses it: a v1 rig is adapted, an hwc.robot/1 is as it is
export const asRobot = (file) => (isRigV1(file) ? fromRigV1(file) : file);
