// A preview's normals (shared/normals.js): flat faces stay flat across a sharp edge, and the geometry stays indexed.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { creaseNormals } from '../hwc/web/shared/normals.js';

test('a right-angle fold is split into two flat sides', () => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), 3));
  g.setIndex([0, 1, 2, 0, 3, 1]); // the floor and a wall, sharing the edge 0-1
  creaseNormals(THREE, g);
  assert.equal(g.attributes.position.count, 6);
  assert.deepEqual([...g.attributes.normal.array.slice(0, 3)], [0, 0, 1]);
  const wall = /** @type {any} */ (g.index).getX(3);
  assert.deepEqual([...g.attributes.normal.array.slice(3 * wall, 3 * wall + 3)].map((v) => v + 0), [0, 1, 0]);
});
