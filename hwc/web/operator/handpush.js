// A hand on the robot in the 3D view: press on it and drag to pull it (a force along the floor toward the drag), tap it to knock it
// (a short push away from the camera). The orbit camera keeps every press that misses the robot. onPush(force [x,y,z] N, seconds)
// is sent at most every PERIOD ms while held; seconds is how long the host may hold it without another, so a lost release ends.
//   handPush(v, { meshes: () => [...], controls, onPush, newtonsPerMetre? })  -> { pushing: () => boolean, dispose }
import { BATCHED } from '../shared/batch.js';

const PERIOD = 50, HOLD_S = 0.15, TAP_MS = 250, SLOP = 6, TAP_N = 6, TAP_S = 0.1, MAX_N = 12;

export function handPush(v, { meshes, controls, onPush, newtonsPerMetre = 60 }) {
  const { THREE, camera } = v, el = v.renderer.domElement;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane();
  ray.layers.enable(BATCHED); // a part its batch draws is still the one hit (shared/batch.js)
  let grab = null;
  const aim = (e) => {
    const r = el.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    ray.setFromCamera(ndc, camera);
  };
  const down = (e) => {
    if (e.button !== 0 || grab) return;
    aim(e);
    const hit = ray.intersectObjects(meshes(), false)[0];
    if (!hit) return;
    e.stopImmediatePropagation(); // the orbit camera and the floor clicks never see it
    e.preventDefault();
    controls.enabled = false;
    plane.set(new THREE.Vector3(0, 0, 1), -hit.point.z);
    el.setPointerCapture?.(e.pointerId);
    grab = { id: e.pointerId, from: hit.point.clone(), x: e.clientX, y: e.clientY, t: performance.now(), moved: false, sent: 0 };
  };
  const move = (e) => {
    if (e.pointerId !== grab?.id) return;
    e.stopImmediatePropagation();
    grab.moved ||= Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > SLOP;
    const now = performance.now();
    if (!grab.moved || now - grab.sent < PERIOD) return;
    aim(e);
    const to = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!to) return;
    const f = to.sub(grab.from).multiplyScalar(newtonsPerMetre / 1000).clampLength(0, MAX_N); // mm in view, N out
    grab.sent = now;
    onPush([f.x, f.y, 0], HOLD_S);
  };
  const up = (e) => {
    if (e.pointerId !== grab?.id) return;
    e.stopImmediatePropagation();
    const { moved, t } = grab;
    grab = null;
    controls.enabled = true;
    if (moved) onPush([0, 0, 0], 0);
    else if (performance.now() - t < TAP_MS) {
      const d = camera.getWorldDirection(new THREE.Vector3()).setZ(0).normalize().multiplyScalar(TAP_N);
      onPush([d.x, d.y, 0], TAP_S);
    }
  };
  const events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up };
  for (const [type, fn] of Object.entries(events)) el.addEventListener(type, fn, { capture: true });
  return {
    pushing: () => grab !== null,
    dispose: () => { for (const [type, fn] of Object.entries(events)) el.removeEventListener(type, fn, { capture: true }); },
  };
}
