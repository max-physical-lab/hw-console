// The second machine: the model the page already loaded, drawn again (its geometry shared: the merged batches where the viewer has
// them, shared/batch.js) in one see-through colour, placed by the other hub's joints and base through the same FK (the page's drawn.fk).
// No kinematics of its own, no shadow, never picked. Static parts stand too, so it reads as a whole machine when it stands apart.
import { token } from '../../shared/tokens.js';
import { visible } from '../ray.js';
import { differs, gap, look } from './clock.js';

const OLD = '#808080'; // data that is not now: no colour of a machine

/** @param {any} app the page's app: {v, parts, robot, drawn} */
export function secondBody(app) {
  const { v, parts, drawn } = app, { THREE } = v;
  const group = new THREE.Group();
  group.name = 'juxtapose';
  group.visible = false;
  const material = () => new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0, transparent: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }); // coincident surfaces: this one in front, no flicker
  const same = material(), other = material();
  const batches = drawn.batches?.batches ?? [];
  const batched = new Set(batches.flatMap((/** @type {any} */ b) => b.members));
  // the parts the FK places together share one placement object: one set each (a body, a mimic group, what stands still)
  const together = new Map();
  for (const [id, T] of drawn.fk(null).place) together.set(T, [...(together.get(T) ?? []), id]);
  const sets = [...together.values()].map((ids) => {
    const ms = ids.map((/** @type {string} */ id) => parts.byId.get(id));
    const drawables = [
      ...batches.filter((/** @type {any} */ b) => ids.includes(b.members[0].userData.id)).map((/** @type {any} */ b) => ({ geometry: b.mesh.geometry, from: b.members })),
      ...ms.filter((/** @type {any} */ m) => !batched.has(m)).map((/** @type {any} */ m) => ({ geometry: m.geometry, from: [m] }))];
    const meshes = drawables.map(({ geometry, from }) => {
      const mesh = new THREE.Mesh(geometry, same);
      Object.assign(mesh, { matrixAutoUpdate: false, renderOrder: 3 });
      mesh.raycast = () => {};
      group.add(mesh);
      return { mesh, from };
    });
    const box = new THREE.Box3();
    for (const m of ms) box.union((m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox)));
    return { id: ids[0], meshes, centre: box.getCenter(new THREE.Vector3()).toArray() };
  });
  const floor = v.stage.ground.children.find((/** @type {any} */ o) => o.geometry?.type === 'CircleGeometry');
  const disc = floor ? floor.clone() : null; // it stands on a floor of its own
  if (disc) group.add(disc);
  v.scene.add(group);
  // geared rotors turn many times a joint's angle (kin.mimics): drawn, but not counted as a difference between the machines
  const geared = new Set((app.robot?.kin.mimics ?? []).flatMap((/** @type {any} */ m) => m.ids));
  let distance = 0, old = false, marked = /** @type {boolean[]} */ ([]);

  function paint() {
    const a = look(distance), color = old ? OLD : token('--stage-simghost');
    for (const [m, opacity] of /** @type {const} */ ([[same, old ? 0.3 : a.same], [other, old ? 0.3 : a.other]])) {
      m.color.set(color);
      m.opacity = opacity;
      m.depthWrite = opacity > 0.6;
    }
    if (disc) disc.visible = distance > 0.5; // while they overlap, one floor
  }
  return {
    group,
    repaint: paint,
    show(/** @type {boolean} */ on) { group.visible = on; },
    /** the offset (mm, world) and how far that is in machine widths */
    stand(/** @type {import('three').Vector3} */ offset, /** @type {number} */ d) {
      group.position.copy(offset);
      distance = d;
      paint();
    },
    stale(/** @type {boolean} */ is) { if (is !== old) { old = is; paint(); } },
    /** its frame {q, base}, and the page's own for the differences (null: nothing to compare) -> the largest {mm, deg} */
    place(/** @type {any} */ f, /** @type {any} */ mine) {
      const at = drawn.fk(f.q, f.base).place;
      const ref = mine ? drawn.fk(mine.q, mine.base).place : null;
      const worst = { mm: 0, deg: 0 };
      sets.forEach(({ id, meshes, centre }, i) => {
        const T = /** @type {any} */ (at.get(id));
        const g = ref && !geared.has(id) ? gap(/** @type {any} */ (ref.get(id)), T, centre) : { mm: 0, deg: 0 };
        worst.mm = Math.max(worst.mm, g.mm);
        worst.deg = Math.max(worst.deg, g.deg);
        marked[i] = differs(g) && !old;
        for (const { mesh, from } of meshes) {
          mesh.visible = from.every(visible); // Show (showparts.js) holds for both
          mesh.material = marked[i] ? other : same;
          mesh.matrix.set(T.R[0], T.R[1], T.R[2], T.t[0], T.R[3], T.R[4], T.R[5], T.t[1], T.R[6], T.R[7], T.R[8], T.t[2], 0, 0, 0, 1);
          mesh.matrixWorldNeedsUpdate = true;
        }
      });
      if (disc && floor) disc.position.copy(floor.position);
      return ref ? worst : null;
    },
    marked: () => marked.filter(Boolean).length,
    remove() {
      v.scene.remove(group);
      same.dispose();
      other.dispose(); // the geometry is the page's own: not disposed
    },
  };
}
