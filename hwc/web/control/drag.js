// Drag the target's part in the 3D view (Stream and Move): press on the platform
// and drag — it slides in the horizontal plane through the grabbed point,
// Shift lifts it (a vertical plane facing the camera), Alt (Option) turns it
// about its center. The pose under the pointer is the target, one an
// animation frame (onDrag), and the drop's (onDrop): in Stream each is
// streamed and the host walks it along the wall (space/project.py slide:
// the machine slides where the part is dragged past it); in Move it sets
// the target for Go. It is the Drag tool's owner (pointer.js): a press on the
// part with Move picked; a press elsewhere orbits, and a press that does not
// travel is the pick's click (pick.js). Escape: in Move the part goes back where
// the drag began; in Stream it stops where it last streamed (no second target is
// sent). The arithmetic is dragmath.js; no geometry here but the platform's ids
// and center (rig JSON).
import { canDrag, centerAt, dragKind, dragPlane, dragPose, planeHit } from './dragmath.js';
import { TAP } from './pointer.js';
import { pointRay, visible } from './ray.js';

// part: {ids: the parts a press may grab, center: [x, y, z] they turn about at pose 0}; router: pointer.js; active() -> a drag may start (a slider mode, powered, connected); pose() -> the target now;
// onDrag(pose) while it drags, onDrop(pose) when it ends; streaming() -> Stream (an Escape then keeps the last streamed pose).
/** @typedef {import('./dragmath.js').DragKind} DragKind */
/** @typedef {{ id: number, x: number, y: number, grab: number[], start: number[], kind: DragKind, plane: { point: number[], normal: number[] }, moved: boolean, last: number[] | null, center: number[] }} Press */
/**
 * @param {{ v: import('./ray.js').Viewer, parts: ReturnType<typeof import('../shared/parts.js').organize> }} app @param {{ stop: () => void }} camera
 * @param {ReturnType<typeof import('./pointer.js').makeRouter>} router
 * @param {{ part: { ids: any[], center: number[] }, active: () => boolean, pose: () => number[], onDrag: (p: number[]) => void, onDrop: (p: number[]) => void, streaming?: () => boolean }} o
 */
export function attachDrag(app, camera, router, { part, active, pose, onDrag, onDrop, streaming = () => false }) {
  const { v, parts } = app;
  const canvas = v.renderer.domElement, picker = pointRay(v);
  const dragged = new Set(part.ids);
  let press = /** @type {Press | null} */ (null), frame = 0, next = /** @type {number[] | null} */ (null); // press: the grab; next: the pose waiting for the frame

  const rayAt = (/** @type {number} */ x, /** @type {number} */ y) => picker.aim(x, y).ray;
  // the first hit on the platform, if nothing opaque is in front of it (clear bodies are looked through)
  /** @param {number} x @param {number} y */
  function grabAt(x, y) {
    for (const h of picker.aim(x, y).intersectObject(parts.root, true)) {
      if (!(/** @type {import('three').Mesh} */ (h.object)).isMesh || !visible(h.object))
        continue;
      if (dragged.has(h.object.userData.id))
        return h.point.toArray();
      if ((h.object.userData.opacity ?? 1) >= 1 && (/** @type {import('three').Mesh<any, import('three').Material>} */ (h.object)).material.opacity >= 1)
        return null;
    }
    return null;
  }

  /** @param {number[]} p */
  function send(p) {
    next = p;
    if (!frame)
      frame = requestAnimationFrame(() => {
      frame = 0;
      if (next)
      onDrag(next);
      next = null;
    });
  }

  /** @param {PointerEvent} e */
  function claim(e) {
    if (!active())
      return null;
    const grab = grabAt(e.clientX, e.clientY);
    if (!grab)
      return null;
    const start = pose(), kind = dragKind(e);
    if (!canDrag(kind))
      return null;
    const plane = dragPlane(kind, grab, v.camera.position.toArray());
    if (!plane)
      return null;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, grab, start, kind, plane, moved: false, last: null,
      center: centerAt(part.center, start) };
    camera.stop();
    canvas.setPointerCapture(e.pointerId);
    return { move, up: (/** @type {PointerEvent} */ e) => end(e, true), cancel: () => end(null, false) };
  }

  /** @param {PointerEvent} e */
  function move(e) {
    if (!press || e.pointerId !== press.id)
      return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= TAP)
      return; // a tap (pointer.js: the same test)
    press.moved = true;
    const r = rayAt(e.clientX, e.clientY);
    const at = planeHit(r.origin.toArray(), r.direction.toArray(), press.plane.point, press.plane.normal);
    if (at)
      send(press.last = dragPose(press.start, press.kind, press.grab, at, press.center));
  }

  /** @param {PointerEvent | null} e @param {boolean} drop */
  function end(e, drop) { // e null: cancelled (Escape): the part goes back where it was picked up
    const p = press;
    if (!p)
      return;
    press = null;
    if (canvas.hasPointerCapture(p.id))
      canvas.releasePointerCapture(p.id);
    if (!p.moved)
      return 'tap'; // a click: the pick's
    cancelAnimationFrame(frame);
    frame = 0;
    next = null;
    if (drop && p.last)
      onDrop(p.last); // the pointer's pose: the Target may have kept its last reachable one
    else if (!e && !streaming())
      onDrop(p.start); // Drag: back to the start; Stream: it stays where it was streamed
  }
  // the cursor over the part (the router asks at most every 50 ms)
  router.add({ name: 'pose', tool: 'move', prio: 1, claim, hover: (/** @type {PointerEvent} */ e) => (active() && grabAt(e.clientX, e.clientY) ? 'move' : null) });
  return { dragging: () => !!press?.moved };
}
