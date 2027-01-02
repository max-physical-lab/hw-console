// A translucent second machine: the moving bodies of the model, each merged into one mesh of one see-through material in a token
// color, no shadows. The real model shows where the machine is; the ghost shows where it is told to go. A pure renderer: the caller
// places each body (no kinematics here). For an hwc.robot model: bodies from its jointed bodies, then place(drawn.fk(q).place).
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { token } from '../shared/tokens.js';

const OPACITY = 0.28;

// v: the viewer; parts: {byId} of the model; bodies: [{ids, group?}], the parts of one rigid body each, `group` naming a
// sub-group (`<name>-<group>`) that can be shown or hidden alone; tok: the color's token; order: the draw order.
/** @typedef {ReturnType<typeof import('../shared/parts.js').organize>} Parts */
/** @typedef {{ R: number[], t: number[] }} Placement R row-major 9 */
/**
 * @param {import('./ray.js').Viewer} v @param {Parts} parts @param {{ ids: any[], group?: string }[]} bodies
 * @param {{ token?: string, name?: string, order?: number }} [o]
 */
export function ghostBodies(v, parts, bodies, { token: tok = '--stage-ghost', name = 'ghost', order = 2 } = {}) {
  const { THREE } = v;
  // the parts' geometry (CAD coordinates) merged: position, normal, index
  const merged = (/** @type {any[]} */ ids) => {
    const g = mergeGeometries(ids.map((/** @type {any} */ id) => {
      const src = (/** @type {import('three').Mesh} */ (parts.byId.get(id))).geometry, out = new THREE.BufferGeometry();
      out.setAttribute('position', src.attributes.position);
      // a model exported without an index or normals: every corner its own, and the faces' own normals
      if (src.attributes.normal)
        out.setAttribute('normal', src.attributes.normal);
      else
        out.computeVertexNormals();
      return out.setIndex(src.index ?? [...Array(src.attributes.position.count).keys()]);
    }));
    if (!g)
      throw new Error(`ghost: parts ${ids} cannot be merged`);
    return g; // the display model's geometry as it is: a coarser copy here cost a simplifier pass at every page load (#488)
  };
  const material = new THREE.MeshStandardMaterial({ color: token(tok), roughness: 0.4, metalness: 0,
    transparent: true, opacity: OPACITY, depthWrite: false,
    // behind the solid part where the two lie on each other (at rest): else the two surfaces fight. A ghost that differs still shows.
    polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
  const root = new THREE.Group(), groups = /** @type {Record<string, import('three').Group>} */ ({});
  root.name = name;
  const groupOf = (/** @type {string | undefined} */ key) => {
    if (!key)
      return root;
    if (!groups[key]) {
      groups[key] = new THREE.Group();
      groups[key].name = `${name}-${key}`;
      root.add(groups[key]);
    }
    return groups[key];
  };
  const meshes = bodies.map(({ ids, group }) => {
    const m = new THREE.Mesh(merged(ids), material);
    parts.detail?.then(() => { m.geometry.dispose(); m.geometry = merged(ids); v.render(); });
    m.matrixAutoUpdate = false;
    m.renderOrder = order; // after the opaque model
    groupOf(group).add(m);
    return m;
  });
  v.scene.add(root);
  v.stage.watchTheme(() => {
    material.color.set(token(tok));
    v.render();
  });

  /** body i at {R (row-major 9), t} */
  const put = (/** @type {number} */ i, /** @type {Placement} */ { R, t }) => {
    meshes[i].matrix.set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);
    meshes[i].matrixWorldNeedsUpdate = true;
  };
  /** every body where a placement map (part id -> {R, t}) has its first part, then drawn */
  const place = (/** @type {Map<any, Placement>} */ at) => {
    bodies.forEach(({ ids }, i) => put(i, /** @type {Placement} */ (at.get(ids[0]))));
    v.render();
  };
  const visible = (/** @type {boolean} */ on) => {
    root.visible = on;
    v.render();
  };
  return { root, groups, put, place, visible, shown: () => root.visible };
}
