// The agent page: window.twin for an operator that is not a person (an agent with a browser tool), and a URL that
// sets the picture up. Read-only by design: no input handlers, no controls, no IK; the page draws the joint vector
// and base it is told. Drive it via window.twin.* or URL params:
//   ?q=a,b,c,…            joint vector, rad, in robot.json joints order (omitted: every joint at its home)
//   ?base=…               free: x,y,z (mm) or x,y,z,w,qx,qy,qz; euler6: x,y,z (mm),roll,pitch,yaw (deg)
//   &view=az,el,dist[,x,y,z]   camera (deg, deg, mm, target mm)      &iso=<pattern>  show only those parts
//   &follow               the camera follows the robot (a walker)    &eye  look through the robot's camera, if it has one
// A page for one robot is this module plus its own pieces: startAgent({ ...boot options, setup, extend, boot }).
// extend(ctx) adds to boot's scene stage (boot.js); `boot` is a consumer's own boot around hwc's (its context is
// what setup gets); setup(ctx, params) places the first picture (it may set more of window.twin) before
// iso/view/eye are applied. window.twin.ready turns true only when the whole URL parsed and was applied; on a failure
// window.twin.error holds the message (an agent reads it from the page object, not from the DOM).
import { boot } from './shared/boot.js';

// A URL parameter as comma-separated numbers, for this page and a consumer's own page. An empty or non-numeric field
// is a typo, so it throws: read as 0 or NaN it would move the picture to another pose.
export function numsFromParam(text, name = 'value') {
  const v = text.split(',').map((x) => (x.trim() === '' ? NaN : Number(x)));
  if (!v.every(Number.isFinite)) throw new Error(`${name} must be numbers, got ${text}`);
  return v;
}

// ?q= as the joint vector (rad / mm, joints order): numbers only
export function qFromParam(text) {
  return numsFromParam(text, 'q');
}

// ?base= as the base value fk.js takes, for the robot's base kind
export function baseFromParam(kind, text) {
  const v = numsFromParam(text, 'base');
  if (kind === 'euler6') {
    if (v.length !== 6) throw new Error(`euler6 base is 6 numbers [x,y,z mm, roll,pitch,yaw deg], got ${v.length}`);
    return { pose: v };
  }
  if (kind === 'free') {
    if (v.length !== 3 && v.length !== 7) throw new Error(`free base is x,y,z (mm) or x,y,z,w,qx,qy,qz, got ${v.length} numbers`);
    return { p: v.slice(0, 3), quat: v.length === 7 ? v.slice(3) : [1, 0, 0, 0] };
  }
  throw new Error(`a fixed base takes no ?base=`);
}

// ?view= as the camera: az, el (deg), dist (mm), and optionally the target x,y,z (mm); 3 or 6 numbers, any other count is a typo
export function viewFromParam(text) {
  const v = numsFromParam(text, 'view');
  if (v.length !== 3 && v.length !== 6) throw new Error(`view is az,el,dist (deg, deg, mm) or az,el,dist,x,y,z (target mm), got ${v.length} numbers`);
  return { az: v[0], el: v[1], dist: v[2], at: v.length === 6 ? v.slice(3) : null };
}

export async function startAgent({ status = document.getElementById('status'), home = true, setup = async (..._a) => {}, boot: bootWith = boot, ...bootOptions } = {}) {
  const ctx = await bootWith(document.body, status, bootOptions); // a consumer's own boot wraps hwc's and returns its context plus more
  const { v, parts, kin, drawn, robot, raw, catalog } = ctx;
  const show = (text) => { if (status) status.textContent = text; };

  // q and base as last drawn; setQ / setBase change one and keep the other
  let q = null, base;
  const place = (nq = q, nb = base) => {
    if (nq && nq.length !== robot.joints.length) {
      throw new Error(`q has ${nq.length} values, the robot has ${robot.joints.length} joints (${robot.joints.map((j) => j.name).join(', ')})`);
    }
    drawn.place(nq, nb);
    [q, base] = [nq, nb];
    show(`${robot.id}  ${robot.joints.length} joints  base ${robot.kin.base.kind}\nq ${(nq ?? robot.joints.map((j) => j.home)).map((x) => x.toFixed(3)).join(' ')}`);
  };
  const eye = () => { if (!robot.camera) throw new Error('this robot has no camera (robot.json camera)'); return v.eye(robot.camera); };

  /** @type {any} */ (window).twin = { ...v, ...parts, catalog, robot, raw, kin, place, setQ: (nq) => place(nq, base), setBase: (nb) => place(q, nb),
    fk: drawn.fk, follow: v.follow, eye, ready: false, error: null };

  const params = new URLSearchParams(location.search);
  let failedWith = null;
  const failed = (e) => {
    failedWith = e.message;
    /** @type {any} */ (window).twin.error = e.message;
    show(`${status?.textContent ?? ''}\nERROR: ${e.message}`);
  };
  try {
    const nq = params.get('q') ? qFromParam(params.get('q')) : null;
    const nb = params.get('base') ? baseFromParam(robot.kin.base.kind, params.get('base')) : undefined;
    if (home || nq || nb) place(nq, nb);
    if (params.has('follow')) v.follow(true);
    await setup(ctx, params);
  } catch (e) { failed(e); }
  if (params.get('iso')) parts.isolate(params.get('iso'));
  if (params.get('view')) {
    try {
      const { az, el, dist, at } = viewFromParam(params.get('view'));
      v.view(az, el, dist, at);
    } catch (e) { failed(e); }
  }
  if (params.has('eye')) { try { eye(); } catch (e) { failed(e); } }
  if (!failedWith) /** @type {any} */ (window).twin.ready = true; // the URL parsed and its view is set up
  return ctx;
}

// the entry of a page that is just this one (a consumer's own page imports startAgent and adds its pieces)
export function main() {
  startAgent().catch((e) => {
    const s = document.getElementById('status');
    if (s) s.textContent = `ERROR: ${e.message}`;
    throw e;
  });
}
