// A built robot (`hwc build`: model.glb, catalog.json, robot.json) loaded, organised and drawn without a GPU, for the
// Python test (tests/test_web_scene.py):
//   node tests/scene_built.mjs <assets dir> '[{"q": [...], "base": {...}}, …]'
//     -> { parts: n, kinds: {id: kind}, opaque: n, hidden: [ids not drawn in this scene], draws: [{id: [16 matrix elements, column-major]}, …], follow: [[x,y,z], …] }
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { organize } from '../hwc/web/shared/parts.js';
import { attachRobot } from '../hwc/web/shared/robot.js';
import { asRobot } from '../hwc/web/shared/kin/rigv1.js';

const [dir, casesText] = process.argv.slice(2);
const read = (n) => readFileSync(`${dir}/${n}`);
const catalog = JSON.parse(readFileSync(`${dir}/catalog.json`, 'utf8')), robot = asRobot(JSON.parse(readFileSync(`${dir}/robot.json`, 'utf8')));
const glb = read('model.glb');
const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
const meshes = new Map();
gltf.scene.traverse((o) => { if (/** @type {any} */ (o).isMesh) meshes.set(o.name, /** @type {any} */ (o)); });

const follow = [];
const viewer = { THREE, scene: new THREE.Scene(), render() {}, moved() {}, warm() {}, flush() {}, addPass() {}, track: (p) => follow.push(p),
  stage: { centre: () => ({ toArray: () => [0, 0, 0] }) } };
const parts = organize(viewer, meshes, catalog);
const drawn = attachRobot(viewer, parts.byId, robot);

const draws = JSON.parse(casesText).map(({ q, base }) => {
  drawn.place(q, base);
  return Object.fromEntries([...parts.byId].map(([id, m]) => [id, m.matrix.elements.slice()]));
});
const kinds = Object.fromEntries([...parts.byId].map(([id, m]) => [id, m.userData.kind]));
const opaque = [...parts.byId.values()].filter((m) => m.material.color.getHex() !== 0xffffff).length;
const hidden = [...parts.byId].filter(([, m]) => !m.visible).map(([id]) => id);
console.log(JSON.stringify({ parts: parts.byId.size, kinds, opaque, hidden, draws, follow }));
