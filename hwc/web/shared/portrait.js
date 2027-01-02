// A picture of the loaded machine alone, for the app shell (its switcher and its overview): its own materials under the page's own
// lights and tone, from one view, with the same margin for every machine, on nothing. Drawn once into its own target.

const SIDE = 320; // CSS px of the largest tile that shows it
const MARGIN = 1.06;
const FROM = [1, -1.5, 0.75]; // direction of the eye from the model's centre (Z up)

/** @param {{ THREE: typeof import('three'), renderer: import('three').WebGLRenderer, scene: import('three').Scene }} viewer
 * @param {import('three').Object3D} root the machine
 * @returns {string | null} an image data URL; null with no model */
export function portrait({ THREE, renderer, scene: page }, root) {
  const size = Math.min(960, Math.round(SIDE * (globalThis.devicePixelRatio || 1)));
  page.updateMatrixWorld(true);
  root.updateMatrixWorld(true);
  const scene = new THREE.Scene();
  scene.environment = page.environment;
  scene.environmentIntensity = page.environmentIntensity;
  page.traverseVisible((o) => {
    const light = /** @type {any} */ (o);
    if (!light.isLight) return;
    const copy = light.clone();
    copy.castShadow = false;
    light.getWorldPosition(copy.position);
    if (light.target) {
      light.target.getWorldPosition(copy.target.position);
      scene.add(copy.target);
    }
    scene.add(copy);
  });
  const way = new THREE.Vector3(...FROM).normalize();
  const right = new THREE.Vector3(0, 0, 1).cross(way).normalize(), up = way.clone().cross(right);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; // along right, up, way
  const own = new THREE.Box3(), span = new THREE.Vector3(), corner = new THREE.Vector3();
  root.traverseVisible((o) => {
    const m = /** @type {import('three').Mesh} */ (o);
    if (!m.isMesh || m.userData.portrait === false) return; // a scene's prop says so: not part of the machine
    own.setFromObject(m).getSize(span);
    if (Math.min(span.x, span.y, span.z) < 0.005 * Math.max(span.x, span.y, span.z)) return; // a floor or a sheet the scene stands on
    const copy = m.clone(false);
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(m.matrixWorld);
    scene.add(copy);
    m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
    const { min, max } = /** @type {import('three').Box3} */ (m.geometry.boundingBox);
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(m.matrixWorld);
      [right, up, way].forEach((axis, k) => {
        const at = corner.dot(axis);
        lo[k] = Math.min(lo[k], at);
        hi[k] = Math.max(hi[k], at);
      });
    }
  });
  if (!(hi[0] > lo[0])) return null;
  const half = (Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2) * MARGIN, deep = hi[2] - lo[2];
  const centre = new THREE.Vector3();
  [right, up, way].forEach((axis, k) => centre.addScaledVector(axis, (lo[k] + hi[k]) / 2));
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1 * deep, 4 * deep);
  camera.up.set(0, 0, 1);
  camera.position.copy(centre).addScaledVector(way, 2 * deep);
  camera.lookAt(centre);
  const big = 2 * size; // drawn at twice the size and scaled down: smooth edges (a multisampled XR target cannot be read back)
  const target = new THREE.WebGLRenderTarget(big, big, { colorSpace: THREE.SRGBColorSpace });
  /** @type {any} */ (target).isXRRenderTarget = true; // three tone-maps and encodes only the screen and an XR target: the page's look
  const was = renderer.getRenderTarget(), scissor = renderer.getScissorTest(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const pixels = new Uint8Array(4 * big * big);
  renderer.setRenderTarget(target);
  renderer.setScissorTest(false);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.readRenderTargetPixels(target, 0, 0, big, big, pixels);
  renderer.setRenderTarget(was);
  renderer.setScissorTest(scissor);
  renderer.setClearColor(colour, alpha);
  target.dispose();
  const drawn = document.createElement('canvas'), canvas = document.createElement('canvas');
  drawn.width = drawn.height = big;
  canvas.width = canvas.height = size;
  const from = drawn.getContext('2d'), ctx = canvas.getContext('2d');
  if (!from || !ctx) return null;
  const image = from.createImageData(big, big);
  for (let y = 0; y < big; y++) image.data.set(pixels.subarray(4 * big * (big - 1 - y), 4 * big * (big - y)), 4 * big * y); // GL rows run upwards
  from.putImageData(image, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawn, 0, 0, size, size);
  return canvas.toDataURL('image/webp', 0.9); // a browser without WebP writes PNG
}
