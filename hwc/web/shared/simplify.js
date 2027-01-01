// Geometry simplification for the interactive pages: a CAD model tessellated for fabrication (a 608 bearing is
// 10 464 triangles, a whole machine 1.3 M) is drawn at a few hundred thousand once it is simplified within a
// bound far below a pixel. meshoptimizer's simplifier (edge collapse by quadric error, normals as attributes so
// smooth shading survives; WASM, MIT) runs once at load; the parts keep their names, materials and placement, only
// their geometry has fewer triangles. `error` is relative to each part's own extent (0.003: 0.07 mm on a 22 mm
// bearing). A page that does not ask (the agent page: its captures stay exact) draws the model as built.
// loadSimplifier() -> the library, or null where it cannot load (offline, no WASM): the model is then drawn as built.
// simplifyGeometry(S, THREE, geometry, {error, keep}) -> a BufferGeometry (position, normal, index), or `geometry`
// itself when there is nothing to gain or it is not a plain indexed position+normal mesh.
// simplifyMeshes(S, THREE, meshes, {error, yieldMs}) -> {before, after, ms}: each mesh's geometry replaced.
const SIMPLIFIER = 'https://cdn.jsdelivr.net/npm/meshoptimizer@1.3.0/meshopt_simplifier.js';
// How much a normal's change counts against a collapse (meshoptimizer's attribute weights), and the Regularize flag
// (regular triangle shapes). At 0.5 the output's triangles mixed normals across bearing creases (dark speckle,
// hw-console issue #9). Measured on the consumer's model at error 0.003, 3 + Regularize: 58.6 % of the triangles kept
// (0.5: 39.6 %), arm crop 69 px differing by more than 8 levels (0.5: 1 207), triangles whose corners are 70 deg or more
// apart 226 (0.5: 6 497). Regularize keeps a regular grid (a generated torus) at 99 %, so the reduction test uses an
// irregular tessellation, as OCC's is.
const NORMAL_WEIGHT = 3;
const FLAGS = ['Regularize'];
const MIN_TRIANGLES = 64; // below this a part is left alone: nothing to save

/** @typedef {{ ready: Promise<void>, supported: boolean, simplifyWithAttributes: (indices: Uint32Array, positions: Float32Array,
 *   positionStride: number, attributes: Float32Array, attributeStride: number, weights: number[], lock: Uint8Array | null,
 *   targetIndexCount: number, targetError: number, flags: string[]) => [Uint32Array, number] }} Simplifier */
/** @typedef {import('three').BufferAttribute | import('three').InterleavedBufferAttribute} Attr */
/** @type {Promise<Simplifier | null> | null} */
let loading = null;
export function loadSimplifier(url = SIMPLIFIER) {
  loading ??= import(/* @vite-ignore */ url).then(async ({ MeshoptSimplifier: S }) => {
    await S.ready;
    return S.supported ? S : null;
  }).catch((e) => { console.warn(`geometry simplifier not loaded (${e.message}): the model is drawn as built`); return null; });
  return loading;
}

// an attribute as the float array the simplifier takes: a plain Float32 one as it is; an interleaved one, or a quantized one (normalized
// int8 or int16: a GLB with KHR_mesh_quantization; three's GLTFLoader builds an InterleavedBufferAttribute for its normals, byteStride
// 4) as the float each one stands for (getX/getY/getZ denormalize and de-interleave; hw-console issue #11)
/** @param {Attr} attr */
function floatAttr(attr) {
  if (!(/** @type {import('three').InterleavedBufferAttribute} */ (attr)).isInterleavedBufferAttribute && attr.array instanceof Float32Array) return attr.array;
  const out = new Float32Array(3 * attr.count);
  for (let k = 0; k < attr.count; k++) out.set([attr.getX(k), attr.getY(k), attr.getZ(k)], 3 * k);
  return out;
}

/** @param {Simplifier} S @param {typeof import('three')} THREE @param {import('three').BufferGeometry} geometry
 * @param {{ error?: number, keep?: number }} [options] */
export function simplifyGeometry(S, THREE, geometry, { error = 0.003, keep = 0 } = {}) {
  const a = geometry.attributes, pos = a.position, nor = a.normal, index = geometry.index;
  const plain = Object.keys(a).every((k) => k === 'position' || k === 'normal');
  const why = !plain ? 'it has attributes other than position and normal (uv...)' : !index ? 'it is not indexed' : !nor ? 'it has no normals'
    : pos.itemSize !== 3 || nor.itemSize !== 3 ? 'its position or normal is not three components' : index.count / 3 < MIN_TRIANGLES ? null : '';
  if (why !== '') { // (null: too small to be worth saying)
    if (why) console.warn(`simplifyGeometry: left as built: ${why}`);
    return geometry;
  }
  const normals = floatAttr(nor), positions = floatAttr(pos);
  const indices = (/** @type {import('three').BufferAttribute} */ (index)).array instanceof Uint32Array ? /** @type {Uint32Array} */ ((/** @type {import('three').BufferAttribute} */ (index)).array) : Uint32Array.from((/** @type {import('three').BufferAttribute} */ (index)).array);
  const [kept] = S.simplifyWithAttributes(indices, positions, 3, normals, 3, [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT],
    null, Math.max(0, Math.floor(keep * indices.length / 3) * 3), error, FLAGS);
  if (kept.length >= indices.length * 0.95) return geometry; // not worth the swap
  // keep only the vertices still used, in first-use order (deterministic)
  const remap = new Int32Array(pos.count).fill(-1);
  let n = 0;
  for (let i = 0; i < kept.length; i++) if (remap[kept[i]] < 0) remap[kept[i]] = n++;
  const p = new Float32Array(3 * n), q = new Float32Array(3 * n), out = n > 65535 ? new Uint32Array(kept.length) : new Uint16Array(kept.length);
  for (let v = 0; v < remap.length; v++) {
    const r = remap[v];
    if (r < 0) continue;
    p.set(positions.subarray(3 * v, 3 * v + 3), 3 * r);
    q.set(normals.subarray(3 * v, 3 * v + 3), 3 * r);
  }
  for (let i = 0; i < kept.length; i++) out[i] = remap[kept[i]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(q, 3));
  g.setIndex(new THREE.BufferAttribute(out, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// every mesh of a Map(name -> Mesh) (or array); between meshes it yields the thread after `yieldMs`, so a loading
// bar keeps moving. Returns the triangle counts before and after, and the time.
/** @param {Simplifier} S @param {typeof import('three')} THREE
 * @param {Map<string, import('three').Mesh> | import('three').Mesh[]} meshes @param {{ error?: number, yieldMs?: number }} [options] */
export async function simplifyMeshes(S, THREE, meshes, { error = 0.003, yieldMs = 40 } = {}) {
  const t0 = performance.now();
  let before = 0, after = 0, tick = t0;
  for (const m of meshes instanceof Map ? meshes.values() : meshes) {
    const g = m.geometry, g2 = simplifyGeometry(S, THREE, g, { error });
    before += (g.index?.count ?? g.attributes.position.count) / 3;
    after += (g2.index?.count ?? g2.attributes.position.count) / 3;
    if (g2 !== g) { m.geometry = g2; g.dispose(); }
    if (performance.now() - tick > yieldMs) { await new Promise((r) => setTimeout(r)); tick = performance.now(); }
  }
  return { before, after, ms: Math.round(performance.now() - t0) };
}
