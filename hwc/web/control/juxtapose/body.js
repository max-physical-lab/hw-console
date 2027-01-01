// The second machine: the loaded model drawn again (geometry shared, merged batches where the viewer has them), placed by the other
// hub's frame through the page's drawn.fk, in copies of its materials worn as clock.js look() says. No shadow, never picked.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { token } from '../../shared/tokens.js';
import { visible } from '../ray.js';
import { apart, excess, gap, look } from './clock.js';

const OLD = '#808080'; // data that is not now: no colour of a machine

/** @param {any} app the page's app: {v, parts, drawn} */
export function secondBody(app) {
  const { v, parts, drawn } = app, { THREE } = v;
  const group = Object.assign(new THREE.Group(), { name: 'juxtapose', visible: false });
  const color = new THREE.Color();
  // a copy of a material of the page's, that can be turned towards the marking colour (uniform uTint) and faded
  const copy = (/** @type {any} */ source) => {
    const m = source.clone(), tint = { value: 1 };
    Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }); // coincident: this one in front
    m.userData = { tint, color };
    m.onBeforeCompile = (/** @type {any} */ s) => {
      Object.assign(s.uniforms, { uTint: tint, uMark: { value: color } });
      s.fragmentShader = `uniform float uTint; uniform vec3 uMark;\n${s.fragmentShader}`
        .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, uMark, uTint);');
    };
    m.customProgramCacheKey = () => 'juxtapose';
    const { roughness, metalness, opacity: own } = source;
    return { m, roughness, metalness, own }; // own: a see-through part stays see-through
  };
  const batches = drawn.batches?.batches ?? [];
  const batched = new Set(batches.flatMap((/** @type {any} */ b) => b.members));
  // the parts the FK places together share one placement object: one set each (a body, a mimic group, what stands still)
  const together = new Map();
  for (const [id, T] of drawn.fk(null).place) together.set(T, [...(together.get(T) ?? []), id]);
  // geared rotors turn many times a joint's angle (kin.mimics): not counted as a difference
  const geared = new Set((app.robot?.kin.mimics ?? []).flatMap((/** @type {any} */ m) => m.ids));
  const sets = [...together.values()].map((ids) => {
    const ms = ids.map((/** @type {string} */ id) => parts.byId.get(id));
    const drawables = [
      ...batches.filter((/** @type {any} */ b) => ids.includes(b.members[0].userData.id)).map((/** @type {any} */ b) => ({ of: b.mesh, from: b.members })),
      ...ms.filter((/** @type {any} */ m) => !batched.has(m)).map((/** @type {any} */ m) => ({ of: m, from: [m] }))];
    const meshes = drawables.map(({ of, from }) => {
      const wear = copy(of.material), mesh = new THREE.Mesh(of.geometry, wear.m);
      Object.assign(mesh, { matrixAutoUpdate: false, renderOrder: 3 });
      mesh.raycast = () => {};
      group.add(mesh);
      return { mesh, from, ...wear };
    });
    const box = new THREE.Box3();
    for (const m of ms) box.union(m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox));
    return { id: ids[0], meshes, centre: box.getCenter(new THREE.Vector3()).toArray(), e: 0 };
  });

  // its floor: the stage's disc once more, just above (no fight where two meet: it writes no depth), and the dashed ring
  const floor = v.stage.ground.children.find((/** @type {any} */ o) => o.geometry?.type === 'CircleGeometry');
  const disc = floor ? new THREE.Mesh(floor.geometry, floor.material.clone()) : null;
  const dash = (/** @type {number} */ i) => new THREE.RingGeometry(0.9, 0.93, 4, 1, i * Math.PI / 12, Math.PI / 20);
  const ring = disc && new THREE.Mesh(mergeGeometries(Array.from({ length: 24 }, (_, i) => dash(i))),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
  if (ring) { disc.material.depthWrite = false; group.add(disc, ring); }
  let distance = 0, old = false;
  v.scene.add(group);

  function paint() {
    color.set(old ? OLD : token('--stage-simghost'));
    for (const { meshes, e } of sets) {
      const { alpha, tint } = look(distance, e, old);
      for (const { mesh, from, m, roughness, metalness, own } of meshes) {
        const opacity = alpha * (own + (1 - own) * tint); // marked bodies are all one colour and strength
        mesh.visible = alpha > 0.01 && from.every(visible); // Show (showparts.js) holds for both
        m.userData.tint.value = tint;
        Object.assign(m, { roughness: roughness + (0.5 - roughness) * tint, metalness: metalness * (1 - tint) });
        if (m.transparent !== opacity < 1) m.needsUpdate = true; // shader define
        // depth is written while see-through too: one surface of it blends, not every part behind (no cracked look)
        Object.assign(m, { transparent: opacity < 1, opacity, depthWrite: opacity > 0.2 && (own === 1 || tint > 0), polygonOffset: tint > 0 });
      }
    }
    if (!ring) return;
    const k = apart(distance); // while the two overlap, one floor
    for (const [o, up] of /** @type {const} */ ([[disc, 1], [ring, 1.5]])) {
      o.position.copy(floor.position).z += up;
      o.scale.copy(floor.scale);
      o.material.opacity = k;
      o.visible = k > 0;
    }
    disc.material.color.copy(floor.material.color);
    ring.material.color.copy(color);
  }

  return {
    group, repaint: paint,
    show(/** @type {boolean} */ on) { group.visible = on; },
    /** the offset (mm, world) and how far that is in machine widths */
    stand(/** @type {import('three').Vector3} */ offset, /** @type {number} */ d) {
      group.position.copy(offset);
      distance = d;
      paint();
    },
    stale(/** @type {boolean} */ is) { old = is; },
    /** its frame {q, base}, and the page's own for the differences (null: nothing to compare) -> the largest {mm, deg} */
    place(/** @type {any} */ f, /** @type {any} */ mine) {
      const at = drawn.fk(f.q, f.base).place;
      const ref = mine ? drawn.fk(mine.q, mine.base).place : null;
      const worst = { mm: 0, deg: 0 };
      for (const set of sets) {
        const T = /** @type {any} */ (at.get(set.id));
        const g = ref && !geared.has(set.id) ? gap(/** @type {any} */ (ref.get(set.id)), T, set.centre) : { mm: 0, deg: 0 };
        worst.mm = Math.max(worst.mm, g.mm);
        worst.deg = Math.max(worst.deg, g.deg);
        set.e = excess(g);
        for (const { mesh } of set.meshes) {
          mesh.matrix.set(T.R[0], T.R[1], T.R[2], T.t[0], T.R[3], T.R[4], T.R[5], T.t[1], T.R[6], T.R[7], T.R[8], T.t[2], 0, 0, 0, 1);
          mesh.matrixWorldNeedsUpdate = true;
        }
      }
      paint();
      return ref ? worst : null;
    },
    marked: () => sets.some((s) => s.e > 1),
    remove() {
      v.scene.remove(group);
      for (const { meshes } of sets) for (const { m } of meshes) m.dispose(); // the geometry is the page's own: not disposed
      for (const o of ring ? [disc.material, ring.material, ring.geometry] : []) o.dispose();
    },
  };
}
