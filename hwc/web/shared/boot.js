// Shared bootstrap for the pages: load model + catalog + robot (hwc build's <assets>/model.glb, catalog.json,
// robot.json; a legacy v1 rig file is read through the adapter) and assemble viewer, parts and the robot's
// kinematics. Adds no input handlers: the agent page (read-only) and the operator pages each wire their own
// operation on top, and each tab owns its scene. `progress` hears the stages as they happen (an operator page's
// startup bar): download (the files' bytes, fetchbytes.js), parse, scene.
//
// Options: display, draw the display model (hwc/display.mjs: model_display.glb), its coarse preview (model_preview.glb) first: boot
// resolves with the preview drawn, and the display model's geometry replaces it when it arrives (`parts.detail` resolves then; a
// copy made from a part's geometry is made again there). No preview there: the model as built. Off: the model as built (captures stay exact). robotId, the id a legacy v1 rig is called (kin/rigv1.js; default rig_v1); assets, the directory the files are in (a URL ending in /); files, the names when they are not hwc
// build's ({catalog, robot, model}); scene, the MJCF scene whose static parts are drawn; ground, 'pedestal' (a
// disc under a bounded model) or 'endless' (a walker's grid floor; default: endless for a free base); attach(drawn, ctx)
// -> kin, a consumer's own handle on the drawn robot (`drawn` is attachRobot's; default kin = drawn); extend(ctx),
// what the consumer adds to the scene stage (its result is merged into boot's).
// Returns { v, parts, kin, drawn, robot, raw, catalog, robotHash, …extend's }; robotHash: the build's hash of robot.json from
// provenance.json (provenance.js), null when there is none; it is what a recorded run's robot_hash is compared with.
import { createViewer } from './viewer.js';
import { organize } from './parts.js';
import { attachRobot } from './robot.js';
import { asRobot } from './kin/rigv1.js';
import { fetchBytes, makeTally, parseJson } from './fetchbytes.js';
import { robotHash } from './provenance.js';
import { portrait } from './portrait.js';
import { embedded, report } from '../shell/embed.js';

const SILENT = { begin(..._a) {}, bytes(..._a) {}, end(..._a) {} };
const NAMES = { catalog: 'catalog.json', robot: 'robot.json', model: 'model.glb', provenance: 'provenance.json' };
const DISPLAY = { model: 'model_display.glb', preview: 'model_preview.glb' };

// container: where the canvas goes; status: element a consumer's playback writes its readout into (null: none);
// coalesce: one render per animation frame (viewer.js; the interactive pages); simplify: draw the parts with fewer triangles,
// within this bound relative to each part's extent (simplify.js; 0: as built).
export async function boot(container, status, { coalesce = false, simplify = 0, progress = SILENT, assets = './assets/', files = {}, display = false, scene = 'default',
  ground = undefined, robotId = undefined, attach = (drawn, ..._a) => drawn, extend = (..._a) => ({}) } = {}) {
  const names = { ...NAMES, ...(display ? DISPLAY : {}), ...files };
  const urls = [names.catalog, names.robot, names.preview ?? names.model].map((n) => `${assets}${n}`);
  const hash = robotHash(`${assets}${names.provenance}`); // a few hundred bytes, beside the model's download
  const v = createViewer(container, { coalesce });
  progress.begin('download');
  const tally = makeTally(urls.map((url) => url.split('/').pop()), (loaded, total, done, waiting) =>
    progress.bytes('download', loaded, total,
      `${done}/${urls.length} files${waiting.length ? ` · waiting for ${waiting.join(', ')}` : ''}`));
  // an assets directory without a preview (a model pinned as files, no `hwc build` there) draws the model as built
  let coarse = !!names.preview;
  const [cat, rigBytes, glb] = await Promise.all(urls.map((url, i) => fetchBytes(url, tally.part(i))
    .catch((e) => {
      if (i !== 2 || !coarse) throw e;
      coarse = false;
      console.warn(`no display preview (${e.message}): the model as built is drawn`);
      return fetchBytes(`${assets}${/** @type {{model?: string}} */ (files).model ?? NAMES.model}`, tally.part(i));
    })
    .then((b) => { tally.end(i); return b; })));
  progress.end('download');
  progress.begin('parse');
  const meshes = await v.load(glb.buffer, { simplify });
  const [catalog, raw] = [cat, rigBytes].map(parseJson);
  const robot = asRobot(raw, robotId);
  const lod = v.simplified;
  progress.end('parse', `${meshes.size} meshes${lod ? ` · ${Math.round(lod.before / 1e3)}k → ${Math.round(lod.after / 1e3)}k triangles (${lod.ms} ms)` : ''}`);
  progress.begin('scene');
  if (robot.views?.home) v.setHome(robot.views.home);
  const parts = organize(v, meshes, catalog);
  v.stage.adopt(parts.root); // shadows, reflections, pedestal fitted to the model
  if ((ground ?? (robot.kin.base.kind === 'free' ? 'endless' : 'pedestal')) === 'endless') v.stage.endless();
  // a walker follows itself, not the model's centre (which holds the floor and the props of every scene)
  let followCentre = null;
  if (robot.kin.base.kind === 'free') {
    const box = new v.THREE.Box3();
    for (const b of robot.kin.bodies) for (const id of b.ids) { const m = parts.byId.get(id); if (m) box.expandByObject(m); }
    if (!box.isEmpty()) followCentre = box.getCenter(new v.THREE.Vector3()).toArray();
  }
  const drawn = attachRobot(v, parts.byId, robot, { scene, followCentre });
  const kin = attach(drawn, { v, parts, robot, raw });
  const more = extend({ v, parts, kin, drawn, robot, raw, catalog, status });
  v.settle(); // the model's first draw, also out of sight: shaders and buffers are made before it is looked at
  if (embedded) report({ picture: portrait(v, more?.portrait ?? parts.root) }); // the shell's pictures of the machine (extend marks a prop: userData.portrait = false, or gives `portrait`, the machine's own node)
  progress.end('scene');
  if (coarse) { // a quiet word while the coarse model is on screen
    const mark = container.appendChild(Object.assign(document.createElement('span'), { className: 'detailmark', textContent: 'loading detail' }));
    parts.detail = sharpen(v, parts, drawn, `${assets}${names.model}`).finally(() => mark.remove());
  }
  return { v, parts, kin, drawn, robot, raw, catalog, robotHash: await hash, ...more };
}

// The preview's geometry and textures replaced by the display model's, part for part: same nodes, so nothing moves. A failed download leaves
// the preview, said in the console.
async function sharpen(v, parts, drawn, url) {
  try {
    const full = await v.load((await fetchBytes(url)).buffer);
    for (const [id, part] of parts.byId) {
      const from = full.get(id);
      if (!from) throw new Error(`${url}: part ${id} of the preview is not in it`);
      part.geometry.dispose();
      part.geometry = from.geometry;
      const now = /** @type {any} */ (part.material), sharp = /** @type {any} */ (from.material);
      if (now.map && sharp.map) now.map = sharp.map; // the preview's textures are small
    }
    drawn.batches.refill();
    v.stage.moved();
    v.render();
  } catch (e) {
    console.error(`the display model was not drawn: ${e.message}`);
  }
}
