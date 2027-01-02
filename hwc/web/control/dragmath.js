// The target drag's arithmetic (drag.js, the consumer's), pure: where the pointer's
// ray meets the drag's plane, the pose that puts the grabbed point there,
// and when the host's target has settled after a drop. Poses are
// vectors in the order of the machine's axis table (axes.js), about pose 0; a drag writes the axes named x, y, z (mm) and yaw (deg)
// and leaves the rest. The world is the scene's (mm, z up); yaw turns about the grabbed part's center moved by the pose's translation.
import { policy } from './policy.js';
import { DEG_PER_RAD } from '../shared/units.js';
import { AXIS_NAMES } from './axes.js';

const PARALLEL = 1e-6; // |ray·normal| below this: the ray runs along the plane, no hit

// The point where the ray (origin, dir) meets the plane through `point` with
// `normal`, or null (parallel, or behind the origin).
/** @typedef {'xy' | 'z' | 'yaw' | 'view'} DragKind */
/** @param {number[]} origin @param {number[]} dir @param {number[]} point @param {number[]} normal */
export function planeHit(origin, dir, point, normal) {
  const d = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2];
  if (Math.abs(d) < PARALLEL)
    return null;
  const s = ((point[0] - origin[0]) * normal[0] + (point[1] - origin[1]) * normal[1]
    + (point[2] - origin[2]) * normal[2]) / d;
  return s < 0 ? null : [0, 1, 2].map((k) => origin[k] + s * dir[k]);
}

// The drag's plane through the grab point: 'xy' and 'yaw' the horizontal one;
// 'z' the vertical one facing the camera (its normal the view direction
// flattened; looking straight down there is none: null); 'view' the one facing
// the camera, so the part stays under the pointer.
/** @param {DragKind} kind @param {number[]} grab @param {number[]} eye */
export function dragPlane(kind, grab, eye) {
  if (kind === 'view') {
    const d = [0, 1, 2].map((k) => eye[k] - grab[k]), l = Math.hypot(...d);
    return { point: grab, normal: d.map((x) => x / l) };
  }
  if (kind !== 'z')
    return { point: grab, normal: [0, 0, 1] };
  const n = [eye[0] - grab[0], eye[1] - grab[1], 0], r = Math.hypot(n[0], n[1]);
  return r < 1e-9 ? null : { point: grab, normal: [n[0] / r, n[1] / r, 0] };
}

// the axes each kind of drag writes
/** @type {Record<DragKind, string[]>} */
const NEEDS = { xy: ['x', 'y'], z: ['z'], yaw: ['yaw'], view: ['x', 'y', 'z'] };
/** whether this machine's target has the axes a drag of `kind` writes @param {DragKind} kind */
export const canDrag = (kind) => NEEDS[kind].every((name) => AXIS_NAMES.includes(name));
/** where the grabbed part's center `c` is at `pose`: moved by the translation axes the machine has @param {number[]} c @param {number[]} pose */
export const centerAt = (c, pose) => ['x', 'y', 'z'].map((name, k) => c[k] + (pose[AXIS_NAMES.indexOf(name)] ?? 0));

// The pose a drag from `grab` to `at` makes of `start`: 'xy' moves x and y,
// 'z' z, 'yaw' turns about the center (center: the platform's center at the
// start pose, world) by the pointer's angle about it.
/** @param {number[]} start @param {DragKind} kind @param {number[]} grab @param {number[]} at @param {number[]} center */
export function dragPose(start, kind, grab, at, center) {
  const p = [...start];
  const i = (/** @type {string} */ name) => AXIS_NAMES.indexOf(name);
  if (kind === 'view')
    ['x', 'y', 'z'].forEach((name, k) => { p[i(name)] += at[k] - grab[k]; });
  else if (kind === 'xy') {
    p[i('x')] += at[0] - grab[0];
    p[i('y')] += at[1] - grab[1];
  }
  else if (kind === 'z')
    p[i('z')] += at[2] - grab[2];
  else {
    const a = Math.atan2(grab[1] - center[1], grab[0] - center[0]);
    const b = Math.atan2(at[1] - center[1], at[0] - center[0]);
    p[i('yaw')] += ((((b - a) * DEG_PER_RAD) % 360) + 540) % 360 - 180; // the short way round
  }
  return p;
}

// Which drag a press makes: Shift lifts (z), Alt (Option) turns (yaw), else it slides (xy).
/** @param {{ shiftKey: boolean, altKey: boolean }} e @returns {DragKind} */
export const dragKind = (e) => (e.shiftKey ? 'z' : e.altKey ? 'yaw' : 'xy');

// settler(ms): after a drop, the host's target once it has stopped changing
// for `ms` (its walks along the wall come back corner by corner): arm() at
// the drop, see(target) every frame -> the target to take, once, or null.
/** @param {number} [ms] @param {() => number} [now] */
export function settler(ms = policy.drag.settle, now = () => performance.now()) {
  let since = /** @type {number | null} */ (null), last = /** @type {string | null} */ (null);
  return {
    arm() {
      since = now();
      last = null;
    },
    cancel() {
      since = null;
    },
    /** @param {number[] | null | undefined} target */
    see(target) {
      if (since === null || !target)
        return null;
      const key = JSON.stringify(target);
      if (key !== last) {
        last = key;
        since = Math.max(since, now());
        return null;
      }
      if (now() - since < ms)
        return null;
      since = null;
      return target;
    },
  };
}
