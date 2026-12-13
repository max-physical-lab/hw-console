// The v1 adapter: a legacy rig.json (one platform on N serial legs, written before hwc.robot/1) read as a robot.json,
// so such a robot is drawn by the same tree FK without being regenerated.
//
//   rig.frame                  -> scenes.default.static
//   rig.platform               -> the root body "base", attach "base", kin.base.kind "euler6" (center, and zero_placement as kin.base.home)
//   rig.legs[i].joints[k]      -> one body per rig.bodies[k], a chain from a root with attach "world"; its joint is
//                                 q index (legs.length-major) i * k_count + k, named <joint><i> in lower case
//   rig.legs[i].bodies[name]   -> that body's part ids
//   rig.legs[i].drive.groups   -> kin.mimics, gain × the leg's first joint
//
// Where a mount meets the platform stays the host's answer (the legs are drawn from the joints the host sends).
// The result is hwc.robot/1 shaped (source_hash is a placeholder: nothing built it) plus `camera`, a v1 field kept
// for the page's eye view. `id` names the robot (its runs and hello say which one: the consumer's Python twin of this
// adapter has an id, and the page must call it the same; default 'rig_v1'). Memoised per rig object and id.

const DEFAULT_HOME_VIEW = [-60, 25, 900, [0, 0, 60]]; // what a viewer showed before a robot could say its own

export const isRigV1 = (x) => !!x && !x.schema && Array.isArray(x.legs) && !!x.platform;

/** @type {WeakMap<object, Map<string, any>>} */
const cache = new WeakMap();

/** @param {any} rig @param {string} [id] @returns {any} */
export function fromRigV1(rig, id = 'rig_v1') {
  const known = cache.get(rig)?.get(id);
  if (known) return known;
  const n = rig.bodies.length;
  // the zero placement: the one key a rig writes (a rig.json built before the rename, with only `home`, is refused: rebuild it)
  const zero = rig.platform.zero_placement;
  if (!zero) throw new Error('rig v1: platform has no zero_placement (the CAD export\'s placement of the platform at pose 0; a rig.json with only the old `home` key: rebuild it)');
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
    schema: 'hwc.robot/1', id, source_hash: '0'.repeat(64), joints,
    kin: { base: { kind: 'euler6', body: 'base', qpos0: { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] },
      home: { R: zero.R.flat(), t: zero.t }, center: rig.platform.center }, bodies, mimics },
    scenes: { default: { static: [...rig.frame] } },
    views: { home: DEFAULT_HOME_VIEW },
    camera: rig.camera ?? null,
  };
  if (!cache.has(rig)) cache.set(rig, new Map());
  cache.get(rig)?.set(id, robot);
  return robot;
}

// robot.json as the page uses it: a v1 rig is adapted, an hwc.robot/1 is as it is
export const asRobot = (file, id = undefined) => (isRigV1(file) ? fromRigV1(file, id) : file);
