// props.js: a free body is drawn by Tnow · Thome⁻¹ — at its home pose the matrix is the identity, and a moved prop moves its vertices by the pose difference.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { makeProps } from '../hwc/web/operator/props.js';

function fake() {
  const mesh = { matrixAutoUpdate: true, matrix: new THREE.Matrix4(), matrixWorldNeedsUpdate: false };
  const drawn = [];
  const ctx = {
    v: { THREE, moved() { drawn.push('moved'); }, render() { drawn.push('render'); } },
    parts: { find: (pattern) => (pattern === 'ball/**' ? ['ball/ball'] : []), parts: new Map([['ball/ball', { mesh }]]) },
  };
  return { mesh, drawn, props: makeProps(ctx) };
}
const HOME = { p: [160, 0, 30], quat: [1, 0, 0, 0] };
const at = (m, v) => new THREE.Vector3(...v).applyMatrix4(m).toArray();

test('at its home pose the prop is not moved', () => {
  const { mesh, props } = fake();
  props.hello({ props: { ball: { home: HOME } } });
  props.frame({ props: { ball: HOME } });
  assert.equal(mesh.matrixAutoUpdate, false);
  assert.ok(mesh.matrix.equals(new THREE.Matrix4()) || mesh.matrix.elements.every((x, i) => Math.abs(x - new THREE.Matrix4().elements[i]) < 1e-9));
});

test('a moved and turned prop carries its vertices by the pose difference', () => {
  const { mesh, drawn, props } = fake();
  props.hello({ props: { ball: { home: HOME } } });
  const s = Math.SQRT1_2; // 90 degrees about z
  props.frame({ props: { ball: { p: [260, 50, 30], quat: [s, 0, 0, s] } } });
  const top = at(mesh.matrix, [160, 0, 60]); // a vertex 30 mm above the home centre stays 30 mm above the new centre
  assert.deepEqual(top.map((x) => Math.round(x * 1e6) / 1e6), [260, 50, 60]);
  const side = at(mesh.matrix, [190, 0, 30]); // 30 mm ahead of the home centre ends 30 mm to the +y side of the new one (90 deg about z)
  assert.deepEqual(side.map((x) => Math.round(x * 1e6) / 1e6), [260, 80, 30]);
  assert.ok(drawn.includes('render') && mesh.matrixWorldNeedsUpdate);
});

test('a frame without props, or props the hello did not list, draws nothing', () => {
  const { drawn, props } = fake();
  props.hello({ props: { ball: { home: HOME } } });
  props.frame({});
  props.frame({ props: { ghost: HOME } });
  assert.equal(drawn.length, 0);
});
