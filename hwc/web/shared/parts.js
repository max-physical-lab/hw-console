// Part organization: catalog.json names become a THREE.Group tree
// (base/…, limbs/left/…, …), every mesh gets its own
// MeshStandardMaterial (CAD color + finish, refined by the part's material
// category: materials.js), and parts are addressed by name
// patterns: "limbs/left/rod", "limbs/*/fork/**", "**/screw_?" ("a/**/b" also
// matches "a/b"). Finishes carry an optional opacity ("clear" = see-through
// CAD bodies). Groups keep identity transforms, so robot.js can place meshes in
// world space. robot.js draws alike parts merged (batch.js): a part its batch
// draws sits on layer BATCHED, so a Raycaster that picks parts enables it.
// Two catalog formats: hwc.catalog/1 (`hwc build`: parts {id: {name, kind}}, the look is the glb's own material,
// kept and restored by reset()) and the legacy one (parts [{id, name, color, finish, …}] + finishes).

import { lookOf } from './materials.js';

/** @typedef {import('./batch.js').Part} Part */
/** @typedef {{ id: string, name: string, color: string | number | null, finish: string | null, kind?: string, volume?: number }} Entry */
/** @typedef {{ schema?: string, parts: any, finishes?: any }} Catalog parts: by id (hwc.catalog/1) or a list of Entry (legacy) */
/** @typedef {{ color?: import('three').ColorRepresentation, opacity?: number, visible?: boolean, finish?: string }} Style */
/** @typedef {{ color: import('three').Color, roughness: number, metalness: number, envMapIntensity: number, opacity: number }} Native */

const glob = (/** @type {string} */ pattern) => new RegExp(`^${pattern
  .replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0000')
  .replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  .replace(/\u0001/g, '(?:/|/.*/)').replace(/\u0000/g, '.*')}(/.*)?$`);

// See-through parts (ghosted, clear finish) cast no shadow: the shadow pass
// ignores opacity, so a faint part would still darken what it ghosts over.
const SHADOW_MIN_OPACITY = 0.5;

// hwc.catalog/1 as the legacy list; `finish: null` marks a part that keeps the model's material
/** @type {(catalog: Catalog) => Entry[]} */
const entries = (catalog) => (catalog.schema === 'hwc.catalog/1'
  ? Object.entries(/** @type {Record<string, { name: string, kind?: string }>} */ (catalog.parts)).map(([id, p]) => ({ id, name: p.name, kind: p.kind, color: null, finish: null }))
  : catalog.parts);
const ENV_NATIVE = 0.7; // reflection strength of a part with its own material (the stage's room is all there is to reflect)

/** @param {Part} mesh @param {number} opacity */
function setOpacity(mesh, opacity) {
  const m = mesh.material, transparent = opacity < 1;
  if (m.transparent !== transparent) m.needsUpdate = true; // shader define
  Object.assign(m, { transparent, opacity, depthWrite: !transparent });
  mesh.castShadow = opacity >= SHADOW_MIN_OPACITY;
}

/**
 * @param {{ THREE: typeof import('three'), scene: import('three').Scene, render: () => void, moved: () => void }} viewer
 * @param {Map<string, import('three').Mesh<any, any>>} meshes @param {Catalog} catalog
 */
export function organize(viewer, meshes, catalog) {
  const { THREE, scene, render, moved } = viewer;
  const root = new THREE.Group();
  root.name = 'twin';
  scene.add(root);
  const groups = new Map([['', root]]);
  const groupOf = (/** @type {string} */ path) => {
    if (groups.has(path)) return /** @type {import('three').Group} */ (groups.get(path));
    const i = path.lastIndexOf('/');
    const g = new THREE.Group();
    g.name = path.slice(i + 1);
    groupOf(i < 0 ? '' : path.slice(0, i)).add(g);
    groups.set(path, g);
    return g;
  };

  const list = entries(catalog);
  const native = /** @type {Map<Part, Native>} */ (new Map()); // mesh -> the model's own material look (hwc.catalog/1)
  const finish = (/** @type {string} */ key) => {
    const f = catalog.finishes[key];
    if (!f) throw new Error(`unknown finish: ${key}`);
    return f;
  };
  const applyFinish = (/** @type {Part} */ mesh, /** @type {string | null} */ key) => {
    if (key === null) { // the model's own look
      const { color, opacity, ...pbr } = /** @type {Native} */ (native.get(mesh));
      Object.assign(mesh.material, pbr);
      mesh.material.color.copy(color);
      setOpacity(mesh, opacity);
      mesh.userData.opacity = opacity;
      return;
    }
    const { opacity: cad = 1, ...pbr } = finish(key);
    const { opacity = cad, ...look } = lookOf(mesh.userData.name, key, pbr); // a category may restate the opacity
    Object.assign(mesh.material, look);
    setOpacity(mesh, opacity);
    mesh.userData.opacity = opacity; // its own (a clear body's), not a ghosting's
  };

  const parts = /** @type {Map<string, { mesh: Part, entry: Entry }>} */ (new Map()); // name -> { mesh, entry }
  const extra = [...meshes.keys()].filter((id) => !list.some((e) => e.id === id));
  if (extra.length) throw new Error(`model meshes not in catalog: ${extra.slice(0, 5)}`);
  const dup = list.map((e) => e.name).filter((/** @type {string} */ n, /** @type {number} */ i, /** @type {string[]} */ all) => all.indexOf(n) !== i);
  if (dup.length) throw new Error(`catalog part names are not unique: ${[...new Set(dup)].slice(0, 5)} (the viewer addresses parts by name; rebuild with hwc build)`);
  for (const e of list) {
    const mesh = meshes.get(e.id);
    if (!mesh) throw new Error(`catalog part missing from model: ${e.id} (${e.name})`);
    if (e.finish === null) { // its own material, copied so styling one part touches no other
      const m = mesh.material.clone();
      m.envMapIntensity = ENV_NATIVE;
      mesh.material = m;
      native.set(mesh, { color: m.color.clone(), roughness: m.roughness, metalness: m.metalness, envMapIntensity: m.envMapIntensity,
        opacity: m.transparent ? m.opacity : 1 });
    } else mesh.material = new THREE.MeshStandardMaterial({ color: /** @type {string | number} */ (e.color) });
    mesh.userData = { id: e.id, name: e.name, finish: e.finish, kind: e.kind };
    applyFinish(mesh, e.finish);
    mesh.name = e.name.slice(e.name.lastIndexOf('/') + 1);
    groupOf(e.name.slice(0, e.name.lastIndexOf('/'))).add(mesh);
    parts.set(e.name, { mesh, entry: e });
  }
  const byId = new Map([...parts.values()].map((p) => [p.entry.id, p.mesh]));

  const find = (pattern = '**') => {
    const re = glob(pattern);
    return [...parts.keys()].filter((n) => re.test(n));
  };

  // style(pattern, {color, opacity, visible, finish}); omitted keys untouched.
  /** @param {string | string[]} pattern @param {Style} [s] */
  function style(pattern, s = {}, draw = true) {
    for (const n of typeof pattern === 'string' ? find(pattern) : pattern) {
      const { mesh } = /** @type {{ mesh: Part }} */ (parts.get(n)), m = mesh.material;
      if (s.color !== undefined) m.color.set(s.color);
      if (s.finish) applyFinish(mesh, s.finish);
      if (s.visible !== undefined) mesh.visible = s.visible;
      if (s.opacity !== undefined) setOpacity(mesh, s.opacity);
    }
    moved(); // visibility and opacity decide who casts a shadow
    if (draw) render();
  }

  // Back to CAD colors/finishes (incl. see-through bodies), all visible.
  function reset(draw = true) {
    for (const { mesh, entry } of parts.values()) {
      if (entry.color !== null) mesh.material.color.set(/** @type {string | number} */ (entry.color));
      applyFinish(mesh, entry.finish);
      mesh.visible = true;
    }
    moved();
    if (draw) render();
  }

  // Show only `pattern` (others hidden, or ghosted when ghost > 0).
  /** @param {string} pattern */
  function isolate(pattern, ghost = 0) {
    reset(false);
    const keep = new Set(find(pattern));
    const others = [...parts.keys()].filter((n) => !keep.has(n));
    style(others, ghost > 0 ? { opacity: ghost } : { visible: false });
  }

  // Distinct hues per matched part (identification renders); returns legend.
  /** @param {string} pattern */
  function colorize(pattern, ghost = 0) {
    isolate(pattern, ghost);
    const legend = find(pattern).map((n, i) => {
      const m = /** @type {{ mesh: Part }} */ (parts.get(n)).mesh.material;
      m.color.setHSL((i * 0.618) % 1, 0.75, 0.5);
      m.metalness = Math.min(m.metalness, 0.3); // a hue must read as that hue, not as a mirror of the room
      return `${n} #${/** @type {{ mesh: Part }} */ (parts.get(n)).mesh.material.color.getHexString()}`;
    });
    render();
    return legend;
  }

  const tree = () => [...groups.keys()].filter(Boolean).sort();
  const detail = /** @type {Promise<void> | undefined} */ (undefined); // boot.js: resolves when a preview's geometry is replaced
  return { root, parts, byId, detail, find, style, reset, isolate, colorize, tree };
}
