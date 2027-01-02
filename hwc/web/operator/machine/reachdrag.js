// Dragging a part in the view asks the host to bring the machine's tip there (hwc.serve.simjoint.reach solves the joints).
// A ball marks where the hand asks it to be: shown while it drags, and left red where the machine cannot get.
import { setAxes } from '../../control/axes.js';
import { attachDrag } from '../../control/drag.js';
import { makeRouter } from '../../control/pointer.js';

const FAR_MM = 10;

/** `ids`: the parts that can be grabbed; `frame`: the last frame (its `at` mm, `reach` {p, miss}, host power); `send` of
 * {type: 'reach', p}. -> draw(), to call on every frame.
 * @param {any} page @param {{ ids: string[], frame: () => any, send: (m: object) => boolean }} o */
export function reachDrag(page, { ids, frame, send }) {
  const { v } = page.ctx;
  const { THREE } = v;
  setAxes([['x', 'mm'], ['y', 'mm'], ['z', 'mm']]); // what the drag writes
  attachDrag(page.ctx, { stop: () => {} }, makeRouter(v.renderer.domElement, { controls: page.cam.controls }), {
    part: { ids, center: [0, 0, 0] },
    active: () => !!frame() && frame().host.power.state !== 'off',
    pose: () => [...frame().at],
    onDrag: (p) => send({ type: 'reach', p: p.slice(0, 3).map((x) => Math.round(x * 10) / 10) }),
    onDrop: () => {},
    streaming: () => true, inView: true,
  });
  const ghost = new THREE.Mesh(new THREE.SphereGeometry(14, 24, 16), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthTest: false }));
  ghost.visible = false;
  v.scene.add(ghost);
  let down = false;
  const draw = () => {
    const asked = frame()?.reach, far = !!asked && asked.miss > FAR_MM, shown = !!asked && (down || far);
    if (shown) {
      ghost.position.set(...asked.p);
      ghost.material.color.set(far ? 0xff5d4a : 0x9fd0ff);
    }
    if (ghost.visible || shown) {
      ghost.visible = shown;
      v.render();
    }
  };
  v.renderer.domElement.addEventListener('pointerdown', () => { down = true; });
  addEventListener('pointerup', () => { down = false; draw(); });
  return draw;
}
