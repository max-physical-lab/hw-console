// Reflections per material (look/stage.js): every standard material ends up with the scene's environment as its
// envMap, so its envMapIntensity is its own reflection strength under r163+ (scene.environmentIntensity no longer applies).
// No GPU: the environment is a plain texture; what is under test is which materials point at it and when.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { reflectInto, setEnvironment } from '../hwc/web/look/stage.js';

const envTexture = () => new THREE.Texture();
/** @param {THREE.Mesh} mesh */
const mat = (mesh) => /** @type {THREE.MeshStandardMaterial} */ (mesh.material);
/** @param {THREE.Scene} scene @param {string} name @param {THREE.Material} [material] */
const part = (scene, name, material = new THREE.MeshStandardMaterial({ envMapIntensity: 0.7 })) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.name = name;
  scene.add(mesh);
  return mesh;
};

test('a material made before the environment exists takes it, keeping its envMapIntensity', () => {
  const scene = new THREE.Scene();
  const early = part(scene, 'early');
  setEnvironment(scene, envTexture());
  assert.equal(mat(early).envMap, scene.environment);
  assert.equal(mat(early).envMapIntensity, 0.7);
});

test('a material made after the environment exists takes it on the next reflection pass', () => {
  const scene = new THREE.Scene();
  setEnvironment(scene, envTexture());
  const late = part(scene, 'late');
  assert.equal(mat(late).envMap, null);
  reflectInto(scene);
  assert.equal(mat(late).envMap, scene.environment);
});

test('a part inside a group added later (the batch holder shape) is reached', () => {
  const scene = new THREE.Scene();
  setEnvironment(scene, envTexture());
  const group = new THREE.Group();
  scene.add(group);
  const deep = part(scene, 'deep');
  group.add(deep);
  reflectInto(scene);
  assert.equal(mat(deep).envMap, scene.environment);
});

test('a context restore (a new environment texture) re-points every stage-lit material', () => {
  const scene = new THREE.Scene();
  setEnvironment(scene, envTexture());
  const a = part(scene, 'a'), b = part(scene, 'b');
  const first = scene.environment;
  setEnvironment(scene, envTexture());
  assert.notEqual(scene.environment, first);
  assert.equal(mat(a).envMap, scene.environment);
  assert.equal(mat(b).envMap, scene.environment);
});

test('a material with its own envMap keeps it; non-standard materials are not touched', () => {
  const scene = new THREE.Scene();
  const own = new THREE.Texture();
  const mine = part(scene, 'mine', new THREE.MeshStandardMaterial({ envMap: own }));
  const shadow = part(scene, 'shadow', new THREE.ShadowMaterial());
  setEnvironment(scene, envTexture());
  assert.equal(mat(mine).envMap, own);
  assert.equal(mat(shadow).envMap, undefined);
});

test('an array of materials on one mesh is covered', () => {
  const scene = new THREE.Scene();
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
  scene.add(m);
  setEnvironment(scene, envTexture());
  assert.ok(m.material.every((x) => x.envMap === scene.environment));
});
