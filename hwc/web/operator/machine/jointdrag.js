// Dragging a part in the view turns (or slides) the joint that moves it: the nearest driven joint between that part and the
// base. The pointer's move is measured along the way the grabbed point would go on the screen, so any joint at any angle
// follows the hand, with no IK. A press that misses such a part stays the orbit camera's.
import { bodyTransforms } from '../../shared/kin/fk.js';

const PROBE = 1e-3; // rad or mm: the step the screen direction is measured over

/** where the joints are asked to end up: a stream's target, not the ramp on its way there (host.qTarget). A new target built
 * on the ramp would stop every other joint where it happens to be. @param {any} frame @returns {number[]} */
export const goalOf = (frame) => frame.stream?.target ?? frame.host.qTarget;

const ECHO_MS = 1000; // a frame shows a target this long after it was sent, at the latest

/** What a new target is built on: every joint's last asked value. A frame is behind by the link's delay, so what this page
 * has just sent wins over it: two commits closer together than that delay must not undo each other. */
export function aim() {
  let asked = /** @type {number[] | null} */ (null), at = -Infinity;
  return {
    from: (/** @type {any} */ frame) => [...(asked && performance.now() - at < ECHO_MS ? asked : goalOf(frame))],
    to(/** @type {number[]} */ target) { asked = target; at = performance.now(); },
    drop() { asked = null; }, // something else moves the machine now (park, stop)
  };
}

/** @param {any} ctx @param {{ controls: { enabled: boolean }, state: () => { hello: any, frame: any } | null, send: (m: object) => boolean, goal: ReturnType<typeof aim> }} o */
export function jointDrag(ctx, { controls, state, send, goal }) {
  const { v, robot, parts } = ctx;
  const { THREE, camera } = v, canvas = v.renderer.domElement;
  const bodies = robot.kin.bodies, ray = new THREE.Raycaster();
  let grab = null;

  /** the first body from `k` up whose joint is driven, with its place in hello.driven */
  function driven(k, hello) {
    for (; k >= 0; k = bodies[k].parent) {
      const j = bodies[k].joint;
      const i = j ? hello.driven.findIndex((d) => d.name === robot.joints[j.index].name) : -1;
      if (i >= 0) return { k, i, joint: j };
    }
    return null;
  }

  const screen = (p) => {
    const s = p.clone().project(camera), r = canvas.getBoundingClientRect();
    return new THREE.Vector2((s.x + 1) * r.width / 2, (1 - s.y) * r.height / 2);
  };

  /** the driven joint of the part under the pointer, and where it was hit; null: none there */
  function under(e, hello) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    const hit = ray.intersectObjects([...parts.byId.values()].filter((m) => m.visible), false)[0];
    const id = hit && [...parts.byId].find(([, m]) => m === hit.object)?.[0];
    const found = id && driven(bodies.findIndex((b) => b.ids.includes(id)), hello);
    return found ? { found, hit } : null;
  }

  // a hand where a press would take a joint: asked once a frame at most
  let asked = 0;
  function hover(e) {
    if (grab || e.pointerType !== 'mouse' || e.buttons || asked) return;
    asked = requestAnimationFrame(() => {
      asked = 0;
      const s = state();
      canvas.style.cursor = !grab && s && under(e, s.hello) ? 'grab' : '';
    });
  }
  canvas.addEventListener('pointermove', hover);

  function down(e) {
    const s = state();
    if (!s || e.button !== 0 || grab) return;
    const picked = under(e, s.hello);
    if (!picked) return;
    const { found, hit } = picked;
    canvas.style.cursor = 'grabbing';
    e.stopImmediatePropagation();
    e.preventDefault();
    controls.enabled = false;
    canvas.setPointerCapture?.(e.pointerId);
    // the joint's line in the world now: where its parent has carried it
    const { start } = bodyTransforms(robot, s.frame.q, s.frame.base);
    const { R, t } = start[found.k];
    const turn = (a) => new THREE.Vector3(R[0] * a[0] + R[1] * a[1] + R[2] * a[2], R[3] * a[0] + R[4] * a[1] + R[5] * a[2], R[6] * a[0] + R[7] * a[1] + R[8] * a[2]);
    const slides = robot.joints[found.joint.index].type === 'slide';
    const dir = turn(found.joint.dir).normalize();
    const point = turn(found.joint.point).add(new THREE.Vector3(...t));
    const way = slides ? dir.clone() : dir.clone().cross(hit.point.clone().sub(point));
    const along = screen(hit.point.clone().addScaledVector(way, PROBE)).sub(screen(hit.point)).divideScalar(PROBE);
    // seen end on, the point hardly moves on the screen: a sideways drag turns it, 100 px a radian (or 100 mm)
    if (along.length() < (slides ? 0.2 : 20)) along.set(slides ? 1 : 100, 0);
    grab = { id: e.pointerId, i: found.i, along, x: e.clientX, y: e.clientY, target: goal.from(s.frame) };
  }

  function move(e) {
    const s = state();
    if (!grab || e.pointerId !== grab.id || !s) return;
    e.stopImmediatePropagation();
    const d = new THREE.Vector2(e.clientX - grab.x, e.clientY - grab.y);
    const step = d.dot(grab.along) / grab.along.lengthSq();
    const { min, max } = s.hello.driven[grab.i];
    const target = [...grab.target];
    target[grab.i] = Math.min(max, Math.max(min, grab.target[grab.i] + step));
    goal.to(target);
    send({ type: 'stream', target });
  }

  function up(e) {
    if (!grab || e.pointerId !== grab.id) return;
    e.stopImmediatePropagation();
    grab = null;
    controls.enabled = true;
    canvas.style.cursor = '';
  }

  for (const [type, fn] of Object.entries({ pointerdown: down, pointermove: move, pointerup: up, pointercancel: up })) {
    canvas.addEventListener(type, fn, { capture: true });
  }
}
