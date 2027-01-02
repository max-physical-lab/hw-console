// A small picture of the loaded model alone, for the app shell's machine switcher: its shape from one view, one tone that reads on a
// light and a dark bar, no stage. Drawn once into its own target; the page's scene and camera are not touched.

const SIZE = 320; // px: sharp as the overview's tile at DPR 2, and smaller in the switcher
const FROM = [1, -1.5, 0.75]; // direction of the eye from the model's centre (Z up)
const TONE = 0x8d96a3;

/** @param {{ THREE: typeof import('three'), renderer: import('three').WebGLRenderer }} viewer @param {import('three').Object3D} root
 * @returns {string | null} a PNG data URL; null with no model */
export function portrait({ THREE, renderer }, root) {
  root.updateMatrixWorld(true);
  const scene = new THREE.Scene(), flat = new THREE.MeshLambertMaterial({ color: TONE });
  const box = new THREE.Box3();
  const own = new THREE.Box3(), size = new THREE.Vector3();
  root.traverseVisible((o) => {
    const m = /** @type {import('three').Mesh} */ (o);
    if (!m.isMesh) return;
    own.setFromObject(m).getSize(size);
    if (Math.min(size.x, size.y, size.z) < 0.005 * Math.max(size.x, size.y, size.z)) return; // a floor or a sheet the scene stands on
    const copy = new THREE.Mesh(m.geometry, flat);
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(m.matrixWorld);
    scene.add(copy);
    box.expandByObject(m);
  });
  if (box.isEmpty()) return null;
  const centre = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  const camera = new THREE.OrthographicCamera(-r, r, r, -r, 0.1, 8 * r);
  camera.up.set(0, 0, 1);
  camera.position.copy(centre).addScaledVector(new THREE.Vector3(...FROM).normalize(), 4 * r);
  camera.lookAt(centre);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(0.3, -0.5, 1);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const was = renderer.getRenderTarget(), scissor = renderer.getScissorTest(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const pixels = new Uint8Array(4 * SIZE * SIZE);
  renderer.setRenderTarget(target);
  renderer.setScissorTest(false);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
  renderer.setRenderTarget(was);
  renderer.setScissorTest(scissor);
  renderer.setClearColor(colour, alpha);
  target.dispose();
  flat.dispose();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) image.data.set(pixels.subarray(4 * SIZE * (SIZE - 1 - y), 4 * SIZE * (SIZE - y)), 4 * SIZE * y); // GL rows run upwards
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}
