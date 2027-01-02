// The display model: a GLB made small for drawing it, from the model as built. Same nodes, meshes, names and materials; each part
// simplified until its surface would move more than a bound in millimetres (the GLB's unit), then packed with EXT_meshopt_compression:
// positions stay float32 (exponential filter), normals become octahedral int8, indices are reordered for the codec. A preview is the
// same at a coarse bound without normals or small parts, its textures small, small enough to draw while the display model downloads.
//   node display.mjs <model.glb> <out.glb> <error mm> [<preview.glb> <preview error mm>]
// Prints one JSON line per file written: triangles before and after, bytes.
// Not gltfpack: it bounds error relative to each mesh, not in millimetres, and its quantization moves the parts' names and transforms.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { MeshoptEncoder as E } from './web/vendor/meshoptimizer/meshopt_encoder.mjs';
import { MeshoptSimplifier as S } from './web/vendor/meshoptimizer/meshopt_simplifier.mjs';
import { shrinkPng } from './pngsmall.mjs';

const GLB_MAGIC = 0x46546c67, MESHOPT = 'EXT_meshopt_compression', QUANT = 'KHR_mesh_quantization';
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const READ = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' };
const SCALE = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;
const BITS = 13, PREVIEW_BITS = 9; // positions' mantissa: under 0.07 mm, and 1 mm, at half a metre from the origin
// A preview is judged by what shows on a screen, where a millimetre is about a pixel:
const PREVIEW_LARGE = 80; // mm: a larger part's circles stay round,
const PREVIEW_ROUND = 0.004; // at most this share of its size off (a circle as wide as the part keeps 24 sides);
const PREVIEW_OFF = 1.5; // mm: a smaller part's surface moves no further;
const PREVIEW_TINY = 32; // mm: a part under this is a few pixels, its holes closed to leave
const PREVIEW_KEPT = 6; // one triangle in this many
const PREVIEW_SMALL = 15; // mm: a part no larger waits for the display model (a preview keeps one triangle of it, for its name)
const PREVIEW_PIXELS = 64; // a preview's textures, longer side: the page swaps the full ones in with the geometry
const NORMAL_WEIGHT = 0.5; // how much a normal's change counts against a collapse, beside millimetres of surface

function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== GLB_MAGIC || buf.readUInt32LE(4) !== 2) throw new Error(`${file}: not a GLB 2.0`);
  const jsonLen = buf.readUInt32LE(12), gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binAt = 20 + jsonLen;
  return { gltf, bin: buf.subarray(binAt + 8, binAt + 8 + buf.readUInt32LE(binAt)) };
}

// an accessor's elements, tightly packed, normalized integers as the floats they stand for
function elements({ gltf, bin }, index) {
  const a = gltf.accessors[index], view = gltf.bufferViews[a.bufferView];
  if (view.extensions?.[MESHOPT]) throw new Error('the input is compressed already: give the model as built');
  const n = COMPONENTS[a.type], size = SIZE[a.componentType], stride = view.byteStride ?? n * size;
  const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = a.componentType === 5126 || a.normalized ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
    const v = dv[READ[a.componentType]](base + k * stride + c * size, true);
    out[k * n + c] = a.normalized ? Math.max(v / SCALE[a.componentType], -1) : v;
  }
  return out;
}

// a primitive's indices simplified within `error` mm; a preview also drops what is smaller than that
// the largest side of the box around a part's positions, mm
function extent(position) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) { lo[i % 3] = Math.min(lo[i % 3], position[i]); hi[i % 3] = Math.max(hi[i % 3], position[i]); }
  return Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

// a primitive's indices simplified within `error` mm; a preview also drops what is smaller than that
function simplify(indices, position, normal, error, coarse) {
  const size = coarse ? extent(position) : Infinity;
  if (size <= PREVIEW_SMALL) return indices.subarray(0, 3);
  if (coarse) error = Math.min(error, size >= PREVIEW_LARGE ? size * PREVIEW_ROUND : PREVIEW_OFF);
  const flags = ['ErrorAbsolute', coarse ? 'Prune' : 'Regularize'];
  const run = (f) => (normal
    ? S.simplifyWithAttributes(indices, position, 3, normal, 3, [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT], null, 0, error, f)
    : S.simplify(indices, position, 3, 0, error, f))[0];
  let out = run(flags);
  // the error bound stops where a shape's holes begin; a tiny part of a preview goes on, through them
  const few = Math.max(36, Math.floor(out.length / PREVIEW_KEPT / 3) * 3);
  if (size < PREVIEW_TINY && out.length > few) out = S.simplifySloppy(Uint32Array.from(out), position, 3, null, few, 0.08)[0];
  return out.length ? out : run(['ErrorAbsolute']); // a part is never dropped whole: it is addressed by name
}

function bake(source, error, coarse) {
  const gltf = structuredClone(source.gltf);
  const chunks = [], views = [], accessors = [];
  let packed = 0, loose = 0, before = 0, after = 0;
  const append = (bytes) => {
    const at = packed;
    const pad = (4 - (bytes.byteLength % 4)) % 4;
    chunks.push(bytes, new Uint8Array(pad));
    packed += bytes.byteLength + pad;
    return at;
  };
  // one meshopt stream: what the view decodes to (buffer 1, never stored) and what is stored (buffer 0)
  const view = (bytes, count, byteStride, mode, filter, target) => {
    const ext = { buffer: 0, byteOffset: append(bytes), byteLength: bytes.byteLength, byteStride, count, mode, ...(filter && { filter }) };
    views.push({ buffer: 1, byteOffset: loose, byteLength: count * byteStride, ...(target === ARRAY_BUFFER && { byteStride }), target, extensions: { [MESHOPT]: ext } });
    loose += Math.ceil((count * byteStride) / 4) * 4;
    return views.length - 1;
  };
  const accessor = (bufferView, componentType, count, type, extra) => accessors.push({ bufferView, componentType, count, type, ...extra }) - 1;

  for (const mesh of gltf.meshes) for (const prim of mesh.primitives) {
    if ((prim.mode ?? 4) !== 4 || prim.indices === undefined || prim.attributes.POSITION === undefined) throw new Error(`mesh ${mesh.name}: indexed triangles expected`);
    if (coarse) delete prim.attributes.NORMAL; // the page computes them: a preview is looked at for a second
    const attributes = Object.fromEntries(Object.entries(prim.attributes).map(([k, i]) => [k, elements(source, i)]));
    const indices = Uint32Array.from(elements(source, prim.indices));
    const out = new Uint32Array(simplify(indices, attributes.POSITION, attributes.NORMAL, error, coarse));
    before += indices.length / 3;
    after += out.length / 3;
    const [remap, count] = E.reorderMesh(out, true, true); // rewrites `out`; remap[old vertex] = new, ~0: unused
    const kept = (values, n) => {
      const res = new Float32Array(count * n);
      for (let v = 0; v < remap.length; v++) if (remap[v] !== 0xffffffff) res.set(values.subarray(v * n, (v + 1) * n), remap[v] * n);
      return res;
    };
    for (const [name, values] of Object.entries(attributes)) {
      const { type } = source.gltf.accessors[prim.attributes[name]], n = COMPONENTS[type], data = kept(values, n);
      if (name === 'NORMAL') {
        const wide = new Float32Array(count * 4);
        for (let v = 0; v < count; v++) wide.set(data.subarray(3 * v, 3 * v + 3), 4 * v);
        const bytes = E.encodeGltfBuffer(E.encodeFilterOct(wide, count, 4, 8), count, 4, 'ATTRIBUTES');
        prim.attributes[name] = accessor(view(bytes, count, 4, 'ATTRIBUTES', 'OCTAHEDRAL', ARRAY_BUFFER), 5120, count, 'VEC3', { normalized: true });
      } else {
        const stride = 4 * n, bytes = E.encodeGltfBuffer(E.encodeFilterExp(data, count, stride, coarse ? PREVIEW_BITS : BITS), count, stride, 'ATTRIBUTES');
        const bounds = name === 'POSITION' && {
          min: [0, 1, 2].map((c) => data.reduce((m, x, i) => (i % 3 === c ? Math.min(m, x) : m), Infinity)),
          max: [0, 1, 2].map((c) => data.reduce((m, x, i) => (i % 3 === c ? Math.max(m, x) : m), -Infinity)),
        };
        prim.attributes[name] = accessor(view(bytes, count, stride, 'ATTRIBUTES', 'EXPONENTIAL', ARRAY_BUFFER), 5126, count, type, bounds);
      }
    }
    const width = count <= 0xffff ? 2 : 4, idx = width === 2 ? Uint16Array.from(out) : out;
    const bytes = E.encodeGltfBuffer(new Uint8Array(idx.buffer), idx.length, width, 'TRIANGLES');
    prim.indices = accessor(view(bytes, idx.length, width, 'TRIANGLES', null, ELEMENT_ARRAY_BUFFER), width === 2 ? 5123 : 5125, idx.length, 'SCALAR');
  }
  for (const image of gltf.images ?? []) {
    if (image.bufferView === undefined) continue;
    const old = source.gltf.bufferViews[image.bufferView], bytes = source.bin.subarray(old.byteOffset ?? 0, (old.byteOffset ?? 0) + old.byteLength);
    const kept = (coarse && shrinkPng(bytes, PREVIEW_PIXELS)) || bytes;
    image.bufferView = views.push({ buffer: 0, byteOffset: append(kept), byteLength: kept.byteLength }) - 1;
  }
  const add = (list) => [...new Set([...(list ?? []), MESHOPT, QUANT])];
  gltf.extensionsUsed = add(gltf.extensionsUsed);
  gltf.extensionsRequired = add(gltf.extensionsRequired);
  gltf.accessors = accessors;
  gltf.bufferViews = views;
  gltf.buffers = [{ byteLength: packed }, { byteLength: loose, extensions: { [MESHOPT]: { fallback: true } } }];
  return { gltf, bin: Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))), before, after };
}

function writeGlb(file, { gltf, bin }) {
  const json = Buffer.from(JSON.stringify(gltf));
  const chunk = (data, kind, pad) => {
    const body = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, pad)]), head = Buffer.alloc(8);
    head.writeUInt32LE(body.length, 0);
    head.write(kind, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const chunks = [chunk(json, 'JSON', 0x20), chunk(bin, 'BIN\0', 0)], head = Buffer.alloc(12);
  head.writeUInt32LE(GLB_MAGIC, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + chunks[0].length + chunks[1].length, 8);
  const glb = Buffer.concat([head, ...chunks]);
  writeFileSync(`${file}.tmp`, glb);
  renameSync(`${file}.tmp`, file);
  return glb.length;
}

const [src, dst, error, preview, previewError] = process.argv.slice(2);
if (!(Number(error) > 0) || (preview && !(Number(previewError) > 0))) throw new Error('usage: display.mjs <model.glb> <out.glb> <error mm> [<preview.glb> <error mm>]');
await Promise.all([E.ready, S.ready]);
const source = readGlb(src);
for (const [file, bound, coarse] of [[dst, Number(error), false], ...(preview ? [[preview, Number(previewError), true]] : [])]) {
  const made = bake(source, bound, coarse);
  console.log(JSON.stringify({ file, triangles_before: made.before, triangles_after: made.after, bytes: writeGlb(file, made) }));
}
