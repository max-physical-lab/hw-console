// Bind robot.json bodies to meshes and draw them where the host says: a joint vector `q` and a base, composed by
// the tree FK (kin/fk.js). No IK in the browser, no input handling: the agent page and the others draw what they
// are told. A consumer with its own questions to the host (a pose to solve) builds on place() / show().
import { placeParts, rigidSets, followPoint } from './kin/fk.js';
import { batchModel } from './batch.js';

// followCentre: the point (mm, build pose) a following camera keeps in view; default the stage's: the whole model's centre. A walker passes its own
// (boot.js): the whole model includes a floor and a course, and a turn of the base swings the model's centre round it, which is not the robot moving.
export function attachRobot(viewer, byId, robot, { scene = 'default', followCentre = null } = {}) {
  for (const m of byId.values()) m.matrixAutoUpdate = false; // parents are identity
  // the model holds every scene's props: the ones this scene does not place are not drawn
  const offScene = new Map(); // mesh -> was it drawn before the scene took it away
  const showScene = () => {
    const placed = new Set(placeParts(robot, null, undefined, scene).place.keys());
    for (const [id, m] of byId) {
      if (!placed.has(id)) {
        if (!offScene.has(m)) offScene.set(m, m.visible);
        m.visible = false;
      } else if (offScene.has(m)) { m.visible = offScene.get(m); offScene.delete(m); }
    }
  };
  showScene();
  // a rigid set's alike parts drawn as one mesh, checked before every draw (batch.js)
  let batches = batchModel(viewer.THREE, byId, rigidSets(robot, scene));
  viewer.addPass(() => batches.sync(), true);
  viewer.warm(); // the model is complete: its shaders compile while the page loads on

  const put = (m, { R, t }) => {
    m.matrix.set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2],
      0, 0, 0, 1);
    m.matrixWorldNeedsUpdate = true;
  };

  // Put every mesh where `state` (fk.js placeParts) says; the followed point (the model's centre carried by the
  // base) goes to the viewer, which moves its light, ground and, if following, its camera.
  function applyState(state) {
    for (const [id, T] of state.place) {
      const m = byId.get(id);
      if (!m) throw new Error(`robot part missing from model: ${id}`);
      put(m, T);
    }
    if (state.delta) viewer.track(followPoint(state.delta, followCentre ?? viewer.stage.centre().toArray())); // (a state without a base: placed parts only)
    viewer.moved(); // shadows follow
    viewer.render();
  }

  let last = null; // {q, base} drawn
  const fk = (q, base) => placeParts(robot, q, base, scene);
  // The robot at joint vector q (rad, robot.json joints order) and base: drawn as it is.
  function place(q, base) {
    applyState(fk(q, base));
    last = { q: q ? [...q] : null, base };
  }

  // another MJCF scene's static parts in place of this one's: the model holds them all, so nothing is fetched
  function setScene(name = 'default') {
    if (name === scene) return;
    batches.dispose();
    scene = name;
    showScene();
    batches = batchModel(viewer.THREE, byId, rigidSets(robot, scene));
    if (last) place(last.q, last.base); else { viewer.moved(); viewer.render(); }
  }

  return { place, fk, show: applyState, last: () => last, get batches() { return batches; }, setScene, robot, get scene() { return scene; } };
}
