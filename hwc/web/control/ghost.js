// A translucent second machine: the moving bodies of the model, each merged into one mesh of one see-through material in a token
// color, no shadows. The real model shows where the machine is; the ghost shows where it is told to go. A pure renderer: the caller
// places each body (no kinematics here). For an hwc.robot model: bodies from its jointed bodies, then place(drawn.fk(q).place).
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { token } from '../shared/tokens.js';

const OPACITY = 0.28;

// v: the viewer; parts: {byId} of the model; bodies: [{ids, group?}], the parts of one rigid body each, `group` naming a
// sub-group (`<name>-<group>`) that can be shown or hidden alone; tok: the color's token; order: the draw order.
export function ghostBodies(v, parts, bodies, { token: tok = '--stage-ghost', name = 'ghost', order = 2 } = {}) {
  const { THREE } = v;
  // the parts' geometry (CAD coordinates) merged: position, normal, index
  const merged = (ids) => {
    const g = mergeGeometries(ids.map((id) => {
      const src = parts.byId.get(id).geometry, out = new THREE.BufferGeometry();
      if (!src.index || !src.attributes.normal)
        throw new Error(`ghost: part ${id} has no index or normals`);
      out.setAttribute('position', src.attributes.position);
      out.setAttribute('normal', src.attributes.normal);
      return out.setIndex(src.index);
    }));
    if (!g)
      throw new Error(`ghost: parts ${ids} cannot be merged`);
    return g; // the display model's geometry as it is: a coarser copy here cost a simplifier pass at every page load (#488)
  };
  const material = new THREE.MeshStandardMaterial({ color: token(tok), roughness: 0.4, metalness: 0,
    transparent: true, opacity: OPACITY, depthWrite: false });
  const root = new THREE.Group(), groups = {};
  root.name = name;
  const groupOf = (key) => {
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
  const put = (i, { R, t }) => {
    meshes[i].matrix.set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);
    meshes[i].matrixWorldNeedsUpdate = true;
  };
  /** every body where a placement map (part id -> {R, t}) has its first part, then drawn */
  const place = (at) => {
    bodies.forEach(({ ids }, i) => put(i, at.get(ids[0])));
    v.render();
  };
  const visible = (on) => {
    root.visible = on;
    v.render();
  };
  return { root, groups, put, place, visible, shown: () => root.visible };
}
