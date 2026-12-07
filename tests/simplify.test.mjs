// shared/simplify.js: the geometry swap around meshoptimizer's simplifier (the library is a devDependency here; pages load it from the CDN).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { MeshoptSimplifier as S } from 'meshoptimizer/simplifier';
import { simplifyGeometry, simplifyMeshes } from '../hwc/web/shared/simplify.js';

await S.ready;
const textured = () => new THREE.TorusGeometry(10, 3, 48, 96); // 9 216 triangles, a bearing's order of size; with uv
const torus = () => textured().deleteAttribute('uv'); // what a CAD part has: position, normal, index
const tris = (g) => g.index.count / 3;
const extent = (g) => { g.computeBoundingBox(); return g.boundingBox.getSize(new THREE.Vector3()).length(); };

test('a fine torus loses most triangles, keeps its size, indices and unit normals', () => {
  const g = torus(), out = simplifyGeometry(S, THREE, g, { error: 0.003 });
  assert.notEqual(out, g);
  assert.ok(tris(out) < 0.6 * tris(g), `${tris(out)} of ${tris(g)} triangles`);
  const n = out.attributes.position.count;
  assert.equal(out.attributes.normal.count, n);
  assert.ok(out.index.array.every((i) => i < n));
  assert.ok(!out.attributes.position.array.some(Number.isNaN));
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => out.attributes.normal.array[3 * i + k]);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-4);
  }
  // same box within the bound (relative to the extent)
  const [a, b] = [extent(g), extent(out)];
  assert.ok(Math.abs(a - b) <= 0.01 * a, `extent ${a} vs ${b}`);
  assert.ok(out.boundingSphere, 'bounds computed for the frustum test');
});

test('a quantized normal (normalized int8: a GLB with KHR_mesh_quantization) simplifies like the float one', () => {
  const g = torus(), n = g.attributes.normal, q = new Int8Array(3 * n.count);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(n.array[i] * 127);
  g.setAttribute('normal', new THREE.BufferAttribute(q, 3, true));
  const out = simplifyGeometry(S, THREE, g, { error: 0.003 });
  assert.notEqual(out, g, 'not left as it was');
  assert.ok(tris(out) < 0.6 * tris(torus()), `${tris(out)} triangles`);
  assert.ok(out.attributes.normal.array instanceof Float32Array);
  for (let i = 0; i < out.attributes.normal.count; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => out.attributes.normal.array[3 * i + k]);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-2, `normal ${i} is unit`);
  }
});

test('looser bound, fewer triangles; deterministic', () => {
  const a = simplifyGeometry(S, THREE, torus(), { error: 0.003 }), b = simplifyGeometry(S, THREE, torus(), { error: 0.03 });
  assert.ok(tris(b) < tris(a));
  const c = simplifyGeometry(S, THREE, torus(), { error: 0.003 });
  assert.deepEqual(Array.from(c.index.array), Array.from(a.index.array));
  assert.deepEqual(Array.from(c.attributes.position.array), Array.from(a.attributes.position.array));
});

test('what has nothing to gain, or is not plain, comes back as it was', () => {
  const small = new THREE.BoxGeometry(1, 1, 1);
  assert.equal(simplifyGeometry(S, THREE, small), small);
  const uv = textured(); // a textured part keeps its geometry
  assert.ok(uv.attributes.uv);
  assert.equal(simplifyGeometry(S, THREE, uv), uv);
  const flat = new THREE.BufferGeometry().setAttribute('position', torus().attributes.position); // no index, no normal
  assert.equal(simplifyGeometry(S, THREE, flat), flat);
});

test('simplifyMeshes swaps each geometry and reports the totals', async () => {
  const g = torus();
  const meshes = new Map(/** @type {[string, THREE.Mesh][]} */ ([['a', new THREE.Mesh(g)], ['b', new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))]]));
  const box = meshes.get('b').geometry;
  const r = await simplifyMeshes(S, THREE, meshes, { error: 0.003, yieldMs: 0 });
  assert.equal(r.before, tris(g) + 12);
  assert.ok(r.after < r.before && r.after > 12);
  assert.equal(meshes.get('b').geometry, box);
  assert.notEqual(meshes.get('a').geometry, g);
});
