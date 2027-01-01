// The pointer's ray into the 3D view: one place turns a client point into a ray through the camera (drag.js, pick.js,
// disturb/gpick.js), and one visibility test (a part hidden, or under a hidden parent, is not hit).
import { BATCHED } from '../shared/batch.js';

// v: the viewer; returns {aim(x, y) -> the Raycaster aimed through the client point (px), ray}. Batched parts are hit.
/** @typedef {ReturnType<typeof import('../shared/viewer.js').createViewer>} Viewer */
/** @param {Viewer} v */
export function pointRay(v) {
  const { THREE } = v, canvas = v.renderer.domElement, caster = new THREE.Raycaster(), ndc = new THREE.Vector2();
  caster.layers.enable(BATCHED);
  return {
    ray: caster,
    /** @param {number} x @param {number} y */
    aim(x, y) {
      const r = canvas.getBoundingClientRect();
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      caster.setFromCamera(ndc, v.camera);
      return caster;
    },
  };
}

// true when the object and every ancestor is visible
/** @param {import('three').Object3D | null} o */
export const visible = (o) => {
  for (; o; o = o.parent)
  if (!o.visible)
  return false;
  return true;
};
