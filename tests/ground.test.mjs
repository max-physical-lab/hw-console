// ground.js: a click on screen maps to the floor point under it (mm), looking up maps to none, markers redraw only when the list changes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { makeMarkers, rayToPlane } from '../hwc/web/operator/ground.js';

function camera() {
  const c = new THREE.PerspectiveCamera(35, 1.6, 1, 10000);
  c.up.set(0, 0, 1);
  c.position.set(0, -800, 500);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld(true);
  return c;
}

test('the screen centre looks at the floor point the camera aims at', () => {
  const p = rayToPlane(THREE, camera(), 0, 0);
  assert.ok(Math.abs(p[0]) < 1e-6 && Math.abs(p[1]) < 1e-6);
});

test('right of centre is +x, higher up the screen is farther away (+y here)', () => {
  const c = camera(), centre = rayToPlane(THREE, c, 0, 0);
  assert.ok(rayToPlane(THREE, c, 0.3, 0)[0] > centre[0] + 50);
  assert.ok(rayToPlane(THREE, c, 0, 0.2)[1] > centre[1] + 50);
});

test('a ray that points above the horizon meets no floor', () => {
  const c = camera();
  c.position.set(0, -800, 50);
  c.lookAt(0, 0, 50);
  c.updateMatrixWorld(true);
  assert.equal(rayToPlane(THREE, c, 0, 0.99), null);
});

test('the plane height moves the hit', () => {
  const c = camera();
  assert.ok(rayToPlane(THREE, c, 0, 0, 100)[1] < -1); // a higher plane is met sooner, nearer the camera
});

test('markers draw each point, redraw only when the list changes', () => {
  let renders = 0;
  const v = { THREE, scene: new THREE.Scene(), render: () => { renders++; } };
  const m = makeMarkers(v);
  m.show([[100, 0], [200, 50]]);
  m.show([[100, 0], [200, 50]]);
  assert.equal(v.scene.getObjectByName('markers').children.length, 2);
  assert.equal(renders, 1);
  m.show([]);
  assert.equal(v.scene.getObjectByName('markers').children.length, 0);
});
