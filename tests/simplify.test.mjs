// shared/simplify.js: the geometry swap around meshoptimizer's simplifier (the library is a devDependency here; pages load it from the CDN).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { MeshoptSimplifier as S } from 'meshoptimizer/simplifier';
import { simplifyGeometry, simplifyMeshes } from '../hwc/web/shared/simplify.js';

await S.ready;
// Fixtures are tessellated like OCC's (irregular grid lines, per-face vertices), not as regular grids: a regular grid is
// what Regularize (simplify.js) refuses to collapse, so it says nothing about a CAD part.
const rng = (seed) => () => { // mulberry32: the jitter is the same on every run
  seed = (seed + 0x6d2b79f5) >>> 0; let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const jitter = (n, rnd, amp) => Array.from({ length: n + 1 }, (_, i) => (i === 0 || i === n ? 0 : (rnd() - 0.5) * amp));
function cadTorus() { // 48 x 96 grid lines jittered in parameter space: 9 216 triangles, a bearing's order of size
  const nu = 48, nv = 96, rnd = rng(3), ju = jitter(nu, rnd, 0.35), jv = jitter(nv, rnd, 0.35);
  const P = [], N = [], I = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = ((i + ju[i]) / nu) * 2 * Math.PI, v = ((j + jv[j]) / nv) * 2 * Math.PI;
    P.push((10 + 3 * Math.cos(v)) * Math.cos(u), (10 + 3 * Math.cos(v)) * Math.sin(u), 3 * Math.sin(v));
    N.push(Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u), Math.sin(v));
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = (i + 1) * (nv + 1) + j;
    I.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)).setIndex(I);
}
function flangedBearing() { // a cylinder (curved) with two flat annuli at 90 deg (sharp): each face its own vertices, flat or radial normals
  const seg = 96, rnd = rng(7), P = [], N = [], I = [], TAU = 2 * Math.PI;
  const grid = (nu, nv, pos, nor) => {
    const base = P.length / 3, ju = jitter(nu, rnd, 0.6), jv = jitter(nv, rnd, 0.4);
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const [u, v] = [(i + ju[i]) / nu, (j + jv[j]) / nv];
      P.push(...pos(u, v)); N.push(...nor(u));
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = base + j * (nu + 1) + i;
      I.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1);
    }
  };
  const ring = (r, z) => (u, v) => [r * Math.cos(u * TAU), r * Math.sin(u * TAU), z(v)];
  const radial = (s) => (u) => [s * Math.cos(u * TAU), s * Math.sin(u * TAU), 0];
  grid(seg, 6, ring(5, (v) => (v - 0.5) * 2), radial(1));
  grid(seg, 6, ring(3, (v) => (v - 0.5) * 2), radial(-1));
  grid(seg, 3, (u, v) => [(3 + 2 * v) * Math.cos(u * TAU), (3 + 2 * v) * Math.sin(u * TAU), 1], () => [0, 0, 1]);
  grid(seg, 3, (u, v) => [(3 + 2 * v) * Math.cos(u * TAU), (3 + 2 * v) * Math.sin(u * TAU), -1], () => [0, 0, -1]);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)).setIndex(I);
}
const textured = () => new THREE.TorusGeometry(10, 3, 48, 96); // with uv: a textured part keeps its geometry
const torus = () => cadTorus();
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

test('sharp creases keep their shading: no triangle has two corner normals 30 deg apart', () => {
  // the flanges are flat at 90 deg to the cylinder: a collapse across the edge would give their triangles the cylinder's normal
  // (or the average of both, if the normals were welded by position first) and the flanges would show dark speckle
  const g = flangedBearing(), out = simplifyGeometry(S, THREE, g, { error: 0.003 });
  assert.notEqual(out, g, 'a real simplification (a flat-faced part is 100 % kept otherwise)');
  const n = out.attributes.normal.array, I = out.index.array, cos30 = Math.cos(30 * Math.PI / 180);
  let bad = 0;
  for (let t = 0; t < I.length; t += 3) {
    const k = [I[t], I[t + 1], I[t + 2]].map((v) => 3 * v);
    const split = [[0, 1], [1, 2], [0, 2]].some(([a, b]) => n[k[a]] * n[k[b]] + n[k[a] + 1] * n[k[b] + 1] + n[k[a] + 2] * n[k[b] + 2] < cos30);
    if (split) bad++;
  }
  assert.equal(bad, 0, `${bad} of ${tris(out)} triangles span a crease`);
  assert.ok(tris(out) < 0.95 * tris(g));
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
  const flat = new THREE.BufferGeometry().setAttribute('position', cadTorus().attributes.position); // no index, no normal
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

// hw-console issue #11: three's GLTFLoader builds an InterleavedBufferAttribute for a KHR_mesh_quantization normal (int8, byteStride 4)
// and the simplifier used to return such a geometry as built, with no word.
function quantized(g) {
  const n = g.attributes.normal, buf = new Int8Array(4 * n.count);
  for (let k = 0; k < n.count; k++) buf.set([Math.round(n.getX(k) * 127), Math.round(n.getY(k) * 127), Math.round(n.getZ(k) * 127)], 4 * k);
  const out = new THREE.BufferGeometry().setAttribute('position', g.attributes.position).setIndex(g.index);
  out.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(buf, 4), 3, 0, true));
  return out;
}

test('a quantized (interleaved int8) normal simplifies like the float32 one, with unit normals', () => {
  const g = torus(), q = quantized(g);
  assert.ok(q.attributes.normal instanceof THREE.InterleavedBufferAttribute);
  const want = simplifyGeometry(S, THREE, g, { error: 0.003 }), out = simplifyGeometry(S, THREE, q, { error: 0.003 });
  assert.notEqual(out, q);
  assert.ok(tris(out) < tris(g) * 0.7 && Math.abs(tris(out) - tris(want)) < tris(want) * 0.1, `${tris(out)} vs float ${tris(want)} of ${tris(g)}`);
  const n = out.attributes.normal;
  for (let k = 0; k < n.count; k += 97) assert.ok(Math.abs(Math.hypot(n.getX(k), n.getY(k), n.getZ(k)) - 1) < 0.05);
});

test('a geometry the simplifier leaves as built says why (except one too small to matter)', () => {
  const said = [], warn = console.warn;
  console.warn = (m) => said.push(m);
  try {
    const noNormals = new THREE.BufferGeometry().setAttribute('position', torus().attributes.position).setIndex(torus().index);
    assert.equal(simplifyGeometry(S, THREE, noNormals), noNormals);
    const tiny = new THREE.BoxGeometry(1, 1, 1);
    tiny.deleteAttribute('uv'); // (a plain position + normal mesh of 12 triangles)
    assert.equal(simplifyGeometry(S, THREE, tiny), tiny);
  } finally { console.warn = warn; }
  assert.equal(said.length, 1);
  assert.match(said[0], /no normals/);
});
