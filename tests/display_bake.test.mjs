// The display model (hwc/display.mjs): the same parts under the same names, packed, their surface within the bound.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MeshoptDecoder } from '../hwc/web/vendor/meshoptimizer/meshopt_decoder.mjs';

// a 40 x 40 mm flat sheet of 2 x 20 x 20 triangles, as one part
function sheet() {
  const N = 20, pos = [], idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) pos.push(i * 2 + (i % N ? Math.sin(7 * i + 13 * j) * 0.6 : 0), j * 2 + (j % N ? Math.cos(11 * i + 5 * j) * 0.6 : 0), 5); // uneven, as a CAD kernel tessellates
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i;
    idx.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1);
  }
  const p = Buffer.from(new Float32Array(pos).buffer), x = Buffer.from(new Uint16Array(idx).buffer);
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, meshes: [{ name: 'sheet', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteLength: p.length }, { buffer: 0, byteOffset: p.length, byteLength: x.length }], buffers: [{ byteLength: p.length + x.length }] }));
  const chunk = (data, kind) => { const head = Buffer.alloc(8), body = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, kind === 'JSON' ? 32 : 0)]); head.writeUInt32LE(body.length, 0); head.write(kind, 4, 'latin1'); return Buffer.concat([head, body]); };
  const chunks = Buffer.concat([chunk(json, 'JSON'), chunk(Buffer.concat([p, x]), 'BIN\0')]), head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + chunks.length, 8);
  return Buffer.concat([head, chunks]);
}

test('the baked sheet keeps its name and corners with a few triangles, packed, the same bytes every time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'display-'));
  writeFileSync(join(dir, 'in.glb'), sheet());
  const bake = (out) => execFileSync('node', [new URL('../hwc/display.mjs', import.meta.url).pathname, join(dir, 'in.glb'), join(dir, out), '3']);
  bake('a.glb');
  bake('b.glb');
  const glb = readFileSync(join(dir, 'a.glb'));
  assert.ok(glb.equals(readFileSync(join(dir, 'b.glb'))));
  const n = glb.readUInt32LE(12), doc = JSON.parse(glb.toString('utf8', 20, 20 + n)), bin = glb.subarray(28 + n);
  assert.equal(doc.meshes[0].name, 'sheet');
  assert.ok(doc.extensionsRequired.includes('EXT_meshopt_compression'));
  const prim = doc.meshes[0].primitives[0];
  assert.ok(doc.accessors[prim.indices].count <= 600, `a flat sheet needs few triangles, got ${doc.accessors[prim.indices].count / 3}`);
  await MeshoptDecoder.ready;
  const { count, byteStride, byteOffset, byteLength, mode, filter } = doc.bufferViews[doc.accessors[prim.attributes.POSITION].bufferView].extensions.EXT_meshopt_compression;
  const out = new Uint8Array(count * byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, count, byteStride, bin.subarray(byteOffset, byteOffset + byteLength), mode, filter);
  const p = new Float32Array(out.buffer);
  for (const c of [0, 1]) {
    const along = [...p].filter((_, i) => i % 3 === c);
    assert.ok(Math.abs(Math.min(...along)) < 0.05 && Math.abs(Math.max(...along) - 40) < 0.05);
  }
});

test('a preview texture is averaged down; what is not averaged is kept', async () => {
  const { shrinkPng } = await import('../hwc/pngsmall.mjs');
  // 4 x 2 RGB, rows with filter 0: left half 10, right half 30
  const row = Buffer.from([0, 10, 10, 10, 10, 10, 10, 30, 30, 30, 30, 30, 30]);
  const { deflateSync, inflateSync, crc32 } = await import('node:zlib');
  const chunk = (kind, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.from([0, 0, 0, 4, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))]);
  const small = shrinkPng(png, 2);
  assert.equal(small.readUInt32BE(16), 2);
  assert.equal(small.readUInt32BE(20), 1);
  assert.deepEqual([...inflateSync(small.subarray(41, 41 + small.readUInt32BE(33)))], [0, 10, 10, 10, 30, 30, 30]);
  assert.equal(shrinkPng(png, 64), null);
  assert.equal(shrinkPng(Buffer.from('not a png'), 2), null);
});
