// Scene: renderer, studio stage (look/stage.js), Z-up camera presets, GLB
// loading. Adds no input handlers: the agent page stays read-only
// (window.twin); control.html attaches its own camera controls to `camera`
// and `target`.
// Renders on demand only: nothing animates between API calls, and rAF
// loops stall while the tab is hidden. coalesce: render() asks for a frame
// and the scene is drawn once in it, however many modules redrew for one
// change (the live model, the ghost, the camera); without it (the agent page)
// render() draws at once. flush(): draw a requested frame now (code running
// in an animation frame or a ResizeObserver, already past this frame's draw).
// moved(): the model changed (poses, visibility), so the next render also
// redraws the shadow map — a camera move alone does not. warm(): compile the
// scene's shaders ahead of the first draw that needs them. later(ms): a draw
// that soon (a view that skipped part of this one: shadows, control/eyeview.js).
// addPass(fn, first): fn runs inside every draw, before the main view (a second
// view rendered into the same context: control/eyeview.js); first: before the
// passes added so far (batch.js sync: what every view draws).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStage } from '../look/stage.js';
import { MeshoptDecoder } from '../vendor/meshoptimizer/meshopt_decoder.mjs';
import { createRender } from './render.js';
import { creaseNormals } from './normals.js';
import { loadSimplifier, simplifyMeshes } from './simplify.js';
import { makeSmoother } from './follow.js';
import { onShow, shown } from '../shell/embed.js';

// the interactive page (coalesce) redraws shadows at most every SHADOW_MS while the
// model moves: every other frame at 60 Hz (the shadow trails the model by at
// most a frame); the agent page redraws them with every draw (its captures are exact)
const SHADOW_MS = 29;
// home: [az, el (deg), dist (mm)]: view()'s default, and the operator page's Home (control/camera.js); the
// target it looks at is HOME_TARGET until a robot says its own (setHome, from robot.json views.home)
const HOME_VIEW = [-60, 25, 900]; // the default; a viewer's own is HOME (setHome)
const HOME_TARGET = [0, 0, 60];
// the interactive page draws at most this many device pixels (a 1024x768 window at DPR 2): a larger window or screen gets a pixel
// ratio below its DPR, the 3D softer by what the eye cannot tell at 1.5, the frame time bounded whatever the window (pixel cost
// is most of a draw: MSAA target, occlusion, resolve); ?pr=1.5 sets the ratio, the agent page draws at min(2, DPR) always
const PIXEL_BUDGET = 3.2e6;

/** @param {HTMLElement} container @param {{ coalesce?: boolean }} [options] */
export function createViewer(container, { coalesce = false } = {}) {
  // alpha: the page's CSS background (light/dark theme) shows through. The
  // agent page keeps its last frame readable (canvas read-backs after an API call).
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true,
    preserveDrawingBuffer: !coalesce });
  renderer.debug.checkShaderErrors = false; // (each check waits for its program to link: 0.9 s of a model's first draw on a busy Mac)
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
  camera.up.set(0, 0, 1);
  const target = new THREE.Vector3(...HOME_TARGET);
  const look = createRender(renderer, scene, camera, target, { msaa: coalesce ? 2 : 4 }); // tone mapping, occlusion, quality tier (render.js)
  const HOME = [...HOME_VIEW];
  const stage = createStage(renderer, scene, look.tier); // lights, reflections, shadows, pedestal (look/)
  let frame = 0, timer = /** @type {any} */ (0), due = Infinity;
  const passes = /** @type {(() => void)[]} */ ([]);
  // a draw within ms from now (a view that held back part of this one)
  const later = (/** @type {number} */ ms) => {
    const at = performance.now() + ms;
    if (timer && at >= due) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => { timer = 0; due = Infinity; render(); }, ms);
  };
  const draw = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const wait = stage.shadows(performance.now(), coalesce ? SHADOW_MS : 0);
    if (wait) later(wait);
    stage.reflect(); // materials made since the last draw (parts, batches) take the environment
    for (const pass of passes) pass();
    look.draw(!!lens);
  };
  // a hidden page gets no animation frames: draw at once there. A page behind another in the shell draws nothing once its model
  // has been drawn (`settle`: its shaders are made, so it shows at once), and draws again when it is shown.
  let settled = false;
  const paint = coalesce ? () => { if (document.hidden) draw(); else frame ||= requestAnimationFrame(draw); } : draw;
  const render = () => { if (shown() || !settled) paint(); };
  const settle = () => { draw(); settled = true; };
  onShow(render);
  const flush = () => { if (frame) draw(); };
  stage.watchTheme(render);
  // a restored context: the stage rebuilt its reflections and shadows (look/stage.js)
  renderer.domElement.addEventListener('webglcontextrestored', render);

  let lens = /** @type {{ aspect: number } | null} */ (null); // { aspect } while looking through the rig camera

  // Following a moving robot (a walker leaves any fixed view): track(p) says where the followed point is now (the
  // robot's centre, mm). The stage's light, shadow and ground go with it always; the camera and its target only
  // while follow(true): they move by what the point moved, so the view keeps its angle and distance.
  // The camera follows a smoothed copy of the point (follow.js: the robot's sway and bob are not the camera's); the stage keeps the raw one.
  let following = false, /** @type {THREE.Vector3 | null} */ at = null, /** @type {THREE.Vector3 | null} */ seen = null;
  const smoother = makeSmoother();
  const track = (/** @type {number[]} */ p) => {
    const now = new THREE.Vector3(p[0], p[1], p[2]);
    const [sx, sy, sz] = smoother.step(p, performance.now());
    seen = new THREE.Vector3(sx, sy, sz);
    if (following && at && !lens) {
      const d = seen.clone().sub(at);
      target.add(d);
      camera.position.add(d);
    }
    at = seen;
    stage.track(now);
  };
  // switching it on starts from where the camera is: no swoop, no jump
  const follow = (on = true) => { following = on; smoother.reset(); at = null; };

  // Full window, or the sensor's aspect letterboxed (tinted, so the image
  // edge is visible) while looking through the rig camera.
  function pixelRatio(/** @type {number} */ W, /** @type {number} */ H) {
    const dpr = Math.min(2, window.devicePixelRatio), flag = new URLSearchParams(location.search).get('pr');
    if (flag) return +flag;
    return coalesce ? Math.min(dpr, Math.max(1, Math.sqrt(PIXEL_BUDGET / (W * H)))) : dpr;
  }
  function resize() {
    const W = window.innerWidth, H = window.innerHeight;
    renderer.setPixelRatio(pixelRatio(W, H)); // DPR changes with monitor; a phone's 3 is 2.25× the pixels for no visible gain
    renderer.setSize(W, H);
    renderer.setScissorTest(!!lens);
    renderer.setClearColor(0x808080, lens ? 0.25 : 0);
    if (lens) {
      const w = Math.min(W, H * lens.aspect), h = w / lens.aspect;
      renderer.setViewport((W - w) / 2, (H - h) / 2, w, h);
      renderer.setScissor((W - w) / 2, (H - h) / 2, w, h);
    }
    camera.aspect = lens ? lens.aspect : W / H;
    camera.updateProjectionMatrix();
    render(); // resizing cleared the canvas; resize events come before this frame's draw
  }
  window.addEventListener('resize', resize);
  resize();

  // az/el in degrees, az measured from +X toward +Y; dist in mm.
  /** @param {number} [az] @param {number} [el] @param {number} [dist] @param {number[] | null} [at] */
  function view(az = HOME[0], el = HOME[1], dist = HOME[2], at = null) {
    if (lens) {
      lens = null;
      Object.assign(camera, { fov: 35, near: 1 });
      camera.up.set(0, 0, 1);
      resize();
    }
    if (at) target.set(at[0], at[1], at[2]);
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    camera.position.set(
      target.x + dist * Math.cos(e) * Math.cos(a),
      target.y + dist * Math.cos(e) * Math.sin(a),
      target.z + dist * Math.sin(e));
    camera.lookAt(target);
    render();
  }

  // The robot's own home view (robot.json views.home: [az, el, dist, [x, y, z]]), shown now.
  /** @param {[number, number, number, number[]?]} home */
  function setHome(home) {
    HOME.splice(0, 3, home[0], home[1], home[2]);
    view(home[0], home[1], home[2], home[3]);
  }

  // Look through a pinhole camera (the robot file's `camera`: position, dir, up,
  // fov_v_deg, resolution). Pure pinhole: the refraction of anything in front of
  // the lens is not rendered. view() leaves it.
  /** @param {{ position: number[], dir: number[], up: number[], fov_v_deg: number, resolution: number[] }} rig */
  function eye({ position, dir, up, fov_v_deg: fov, resolution: [w, h] }) {
    lens = { aspect: w / h };
    Object.assign(camera, { fov, near: 0.5 });
    camera.position.set(position[0], position[1], position[2]);
    camera.up.set(up[0], up[1], up[2]);
    camera.lookAt(position[0] + dir[0], position[1] + dir[1], position[2] + dir[2]);
    resize();
  }

  // Load a GLB (its url, or its bytes: an ArrayBuffer, boot.js counts them as
  // they download); returns Map(node name -> Mesh). Node names are part ids.
  // simplify: a bound relative to each part's extent (simplify.js, e.g. 0.003): the parts keep their names and
  // looks, their geometry has fewer triangles; `simplified` says what it saved, and `simplifier` is the library
  // (null: not asked for, or it could not load) for a consumer's own coarser copies.
  let /** @type {Awaited<ReturnType<typeof simplifyMeshes>> | null} */ simplified = null, /** @type {Awaited<ReturnType<typeof loadSimplifier>>} */ simplifier = null;
  /** @param {string | ArrayBuffer} src @param {{ simplify?: number }} [options] */
  async function load(src, { simplify = 0 } = {}) {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); // a display model is packed (hwc/display.mjs)
    const gltf = await (typeof src === 'string' ? loader.loadAsync(src) : loader.parseAsync(src, ''));
    const meshes = /** @type {Map<string, import('./batch.js').Part>} */ (new Map());
    gltf.scene.traverse((o) => { if (/** @type {any} */ (o).isMesh) meshes.set(o.name, /** @type {import('./batch.js').Part} */ (o)); });
    for (const { geometry } of meshes.values()) if (!geometry.attributes.normal) creaseNormals(THREE, geometry); // a preview has none
    if (simplify > 0 && (simplifier = await loadSimplifier())) simplified = await simplifyMeshes(simplifier, THREE, meshes, { error: simplify });
    return meshes;
  }

  // Compile the scene's shaders now, in parallel where the browser can
  // (KHR_parallel_shader_compile), instead of in the first draw that needs them.
  // Fire and forget: a draw before it is done links what is left as before.
  const warm = () => { renderer.compileAsync(scene, camera); };

  view();
  return { get simplified() { return simplified; }, get simplifier() { return simplifier; }, warm, track, follow, setHome, THREE, scene, camera, target, renderer, stage, look, load, view, eye, render, settle, flush, moved: stage.moved,
    later, homeView: HOME, addPass: (/** @type {() => void} */ fn, first = false) => (first ? passes.unshift(fn) : passes.push(fn)) };
}
