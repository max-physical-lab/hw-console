// The Target window on happy-dom (tests/control_pose* share it), with the toy gimbal's two axes, pan and tilt.
import { install } from '../hwc/web/test-dom.mjs';
import { HOME, laneFor } from './toy.mjs';

install();
const { posePanel } = await import('../hwc/web/control/pose.js');

export { HOME };
export const Z = HOME[1]; // the home's tilt: the tests' poses are home plus an offset in tilt
export const EXTENT = [[-125.008, -50.75], [123.716, 91.986]]; // its extents (hello.space)

export const tick = () => new Promise((r) => setImmediate(r)); // the host's answers (resolved promises) land
export const J = [[0, 0]];

// host(pose, body) -> the host's /api/place answer, or a Promise of it (default: it closes);
// the clock moves 100 ms a reading: every question is past the gap. The mode is entered (redraw).
export function panel(host = () => ({ ok: true, joints: J }), extent = EXTENT) {
  const calls = { pose: [], settle: [], asked: [], ask: [], shown: [], stream: [] };
  let t = 0;
  const p = posePanel({ reason: laneFor(),
    home: HOME, extent, timing: { now: () => (t += 100) },
    host: (body) => { calls.asked.push(body); return Promise.resolve(host(body.pose, body)); },
    show: (v) => calls.shown.push(v),
    onPose: (x, how) => calls.pose.push([[...x], how.adopted]),
    stream: (x) => { calls.stream.push([...x]); return true; },
    onSettle: (x) => calls.settle.push([...x]),
    onAsk: (x) => calls.ask.push([...x]),
  });
  p.root.prepend(...p.end); // the card's head (mini, hint), where Pose control puts them
  p.redraw();
  const boxes = p.root.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'number'); // pan tilt
  const ranges = p.root.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'range');
  const rest = p.root.querySelectorAll('button').find((b) => b.textContent === 'Rest'); // the Rest button: the rest pose as the target
  return { p, calls, boxes, ranges, rest };
}

export const WALLS = { pose: HOME, lo: [-10, -20], hi: [10, 60], why: { lo: ['p', 't'], hi: ['p', 't'] } };
export const drag = (ranges, k, x) => { ranges[k].value = String(x); ranges[k].dispatchEvent(new Event('input')); };
