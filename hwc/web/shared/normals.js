// Normals for a geometry that has none (a display preview): smooth across faces that meet at a small angle, sharp at an edge. A vertex on
// an edge is split, one copy for each side; the geometry stays indexed (batch.js merges parts by index).
const SHARP = Math.cos((40 * Math.PI) / 180);

/** @param {typeof import('three')} THREE @param {import('three').BufferGeometry} g  indexed triangles with positions */
export function creaseNormals(THREE, g) {
  const p = /** @type {import('three').BufferAttribute} */ (g.attributes.position), index = /** @type {import('three').BufferAttribute} */ (g.index);
  const at = (/** @type {number} */ v) => new THREE.Vector3().fromBufferAttribute(p, v);
  const position = [], out = new Uint32Array(index.count);
  /** @type {{ seed: import('three').Vector3, sum: import('three').Vector3, id: number }[][]} */
  const sides = [];
  /** @type {{ sum: import('three').Vector3 }[]} */
  const made = [];
  for (let f = 0; f < index.count; f += 3) {
    const corner = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    const [a, b, c] = corner.map(at);
    const area = c.sub(b).cross(a.sub(b)), unit = area.clone().normalize(); // the face's normal, as long as its area says
    for (let k = 0; k < 3; k++) {
      const list = (sides[corner[k]] ??= []);
      let side = list.find((s) => s.seed.dot(unit) > SHARP);
      if (!side) {
        side = { seed: unit, sum: new THREE.Vector3(), id: made.length };
        list.push(side);
        made.push(side);
        position.push(p.getX(corner[k]), p.getY(corner[k]), p.getZ(corner[k]));
      }
      side.sum.add(area);
      out[f + k] = side.id;
    }
  }
  const normal = new Float32Array(3 * made.length);
  made.forEach((s, i) => s.sum.normalize().toArray(normal, 3 * i));
  g.setIndex(new THREE.BufferAttribute(out, 1));
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(position), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
}
