// Forward kinematics of a robot.json (hwc.robot/1) tree: where every part is for a joint vector `q` and a
// base. The page draws what the host sends; it solves nothing (no IK anywhere in a page).
//
//   T(body k) = T_base_delta · screw(J1, q1 − qpos0_1) ⋯ screw(Jk, qk − qpos0_k)
//
// (a hinge turns by rad about its line, a slide moves by mm along it) along the body's ancestors, every joint axis J in the qpos0 world coordinates the meshes were exported in, so a
// mesh is placed by T(its body) directly (identity node transforms). A root with attach "base" starts from
// T_base_delta, one with attach "world" from the identity. Transforms are { R: row-major 9, t: mm }.
//
//   base kind  value (`base` argument)                T_base_delta
//   fixed      (none)                                 identity
//   free       { p: [x,y,z mm], quat: [w,x,y,z] }     T(base) · T(kin.base.qpos0)⁻¹
//   euler6     { pose: [x,y,z mm, roll,pitch,yaw °] } poseT(pose, kin.base.center) · kin.base.home
//
// No `base` means the home base (free: kin.base.home; euler6: pose zeros). `q` omitted: every joint at its home.
import { I3, T_ID, apply, compose, mv3, norm, poseT, screw, unit } from './math.js';

// a slide joint's move: `mm` along the unit dir
const slide = (dir, mm) => ({ R: I3, t: [dir[0] * mm, dir[1] * mm, dir[2] * mm] });

const near1 = (v) => Math.abs(norm(v) - 1) < 1e-9;

// {R, t} with R as 9 numbers (a nested 3×3 is flattened)
export const flat = ({ R, t }) => ({ R: R.flat(), t });

export const inverse = ({ R, t }) => {
  const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  const m = mv3(Rt, t);
  return { R: Rt, t: [-m[0], -m[1], -m[2]] };
};

// a unit quaternion [w, x, y, z] as a row-major 3×3
/** @param {number[]} q */
export function quatR([w, x, y, z]) {
  const n = Math.hypot(w, x, y, z);
  [w, x, y, z] = [w / n, x / n, y / n, z / n];
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}

// The base's move from where the meshes were exported (see the table above).
export function baseDelta(base, value) {
  switch (base.kind) {
    case 'fixed': return T_ID;
    case 'euler6': return compose(poseT(value?.pose ?? [0, 0, 0, 0, 0, 0], base.center), flat(base.home));
    case 'free': {
      const now = value ? { R: quatR(value.quat), t: value.p } : flat(base.home);
      return compose(now, inverse(flat(base.qpos0)));
    }
    default: throw new Error(`unknown base kind: ${base.kind}`);
  }
}

// Every body's transform, in kin.bodies order. Also `delta`, the base's, and `parent[k]`, where body k's own
// joint turns about (what it hangs from).
export function bodyTransforms(robot, q, base) {
  const { kin, joints } = robot;
  const dq = (index) => (q?.[index] ?? joints[index].home) - joints[index].qpos0;
  const delta = baseDelta(kin.base, base);
  const out = [], start = [];
  kin.bodies.forEach((b, k) => {
    start[k] = b.parent >= 0 ? out[b.parent] : b.attach === 'base' ? delta : T_ID;
    const j = b.joint;
    out[k] = !j ? start[k] : compose(start[k], joints[j.index].type === 'slide' ? slide(unit(j.dir), dq(j.index))
      : screw(j.point, unit(j.dir), dq(j.index)));
  });
  return { T: out, start, delta, dq };
}

// Where every part is: { place: Map(part id -> {R, t}), bodies: [T per body], delta }. Static parts (the scene's)
// stay at the identity; a mimic part turns about its own axis at gain × its joint, on what that joint hangs from.
export function placeParts(robot, q, base, scene = 'default') {
  const { kin } = robot;
  const { T, start, delta, dq } = bodyTransforms(robot, q, base);
  const place = new Map();
  for (const id of robot.scenes[scene].static) place.set(id, T_ID);
  kin.bodies.forEach((b, k) => { for (const id of b.ids) place.set(id, T[k]); });
  for (const { ids, point, dir, gain, of } of kin.mimics ?? []) {
    const k = kin.bodies.findIndex((b) => b.joint?.index === of);
    const turn = screw(point, near1(dir) ? dir : unit(dir), gain * dq(of));
    const Tg = k >= 0 && start[k] !== T_ID ? compose(start[k], turn) : turn; // no compose with an identity: -0 would become +0
    for (const id of ids) place.set(id, Tg);
  }
  return { place, bodies: T, delta };
}

// The parts that placeParts always places together (one transform each set: the static parts, each body, each
// mimic group), as [{key, ids}]; a part in a body and in a mimic group turns with the group.
export function rigidSets(robot, scene = 'default') {
  const of = new Map();
  for (const id of robot.scenes[scene].static) of.set(id, 'static');
  for (const b of robot.kin.bodies) for (const id of b.ids) of.set(id, b.name);
  (robot.kin.mimics ?? []).forEach(({ ids }, k) => { for (const id of ids) of.set(id, `mimic_${k}`); });
  const sets = new Map();
  for (const [id, key] of of) { if (!sets.has(key)) sets.set(key, []); sets.get(key).push(id); }
  return [...sets].map(([key, ids]) => ({ key, ids }));
}

// The model's centre moved by the base: where a camera following the robot looks.
export const followPoint = (delta, centre) => apply(delta, centre);
