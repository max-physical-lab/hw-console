// follow.js: the camera's point lags a step but converges, is the same at any frame rate, and does not copy a bobbing height.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSmoother } from '../hwc/web/shared/follow.js';

const run = (hz, seconds, raw) => {
  const s = makeSmoother();
  let out = s.step(raw(0), 0);
  for (let i = 1; i <= seconds * hz; i++) out = s.step(raw(i / hz), (i / hz) * 1000);
  return out;
};

test('the first point is itself; a jump is followed with a lag and reaches it', () => {
  const s = makeSmoother();
  assert.deepEqual(s.step([0, 0, 100], 0), [0, 0, 100]);
  const half = s.step([1000, 0, 100], 100); // 100 ms after a 1 m step: some of it, not all
  assert.ok(half[0] > 100 && half[0] < 500, /** @type {any} */ (half[0]));
  const late = s.step([1000, 0, 100], 100 + 3000);
  assert.ok(Math.abs(late[0] - 1000) < 1);
});

test('the lag does not depend on the frame rate', () => {
  const raw = (t) => [t < 1 ? 0 : 500, 0, 100];
  const a = run(20, 1.5, raw), b = run(60, 1.5, raw);
  assert.ok(Math.abs(a[0] - b[0]) < 15, `${a[0]} vs ${b[0]}`);
});

test('a bob of the body height barely moves the camera, a walk moves it fully', () => {
  const bob = run(50, 4, (t) => [0, 0, 100 + 10 * Math.sin(t * 12)]); // 10 mm bob at gait frequency
  assert.ok(Math.abs(bob[2] - 100) < 2, /** @type {any} */ (bob[2]));
  const walk = run(50, 8, (t) => [300 * t, 0, 100]); // 0.3 m/s
  assert.ok(Math.abs(walk[0] - 300 * 8) < 300 * 0.35 * 1.1, /** @type {any} */ (walk[0])); // trails by speed x tau
});

test('reset forgets the past (no swoop when following starts again)', () => {
  const s = makeSmoother();
  s.step([0, 0, 0], 0);
  s.reset();
  assert.deepEqual(s.step([5000, 0, 0], 10), [5000, 0, 0]);
});

// The whole path of the picture at a 60 Hz display: a walker's sway (a 0.3 m/s walk, 10 mm bob, 3 degree lean about the base, a point 0.77 m above it)
// arriving at 50 Hz in bursts of five. Followed raw it shakes; through the playout and the smoother it is a few per cent of that.
import { makePlayout } from '../hwc/web/operator/playout.js';

test('burst-arriving frames of a swaying walker give a camera path far calmer than the raw one', () => {
  const frames = Array.from({ length: 400 }, (_, i) => {
    const t = i / 50, lean = 0.05 * Math.sin(t * 12);
    return { type: 'frame', w: t, q: [0], base: { p: [300 * t, 0, 115 + 10 * Math.sin(t * 24)], quat: [Math.cos(lean / 2), Math.sin(lean / 2), 0, 0] } };
  });
  const lever = 766;
  const point = (b) => [b.p[0], b.p[1] - lever * 2 * b.quat[1] * b.quat[0], b.p[2] + lever * (1 - 2 * b.quat[1] ** 2)];
  const rms = (pts) => Math.sqrt(pts.slice(2).reduce((s, p, i) => s + [0, 1, 2].reduce((a, k) => a + (p[k] - 2 * pts[i + 1][k] + pts[i][k]) ** 2, 0), 0) / (pts.length - 2));
  const raw = [], calm = [], play = makePlayout(), sm = makeSmoother();
  let fi = 0;
  for (let now = 0; now < 7500; now += 1000 / 60) {
    while (fi < frames.length && Math.floor(fi / 5) * 5 * 20 <= now) play.push(frames[fi++], now);
    raw.push(point(frames[Math.max(0, fi - 1)].base));
    const f = play.at(now);
    if (f) calm.push(sm.step(point(f.base), now));
  }
  assert.ok(rms(calm) * 20 < rms(raw), `${rms(calm)} vs ${rms(raw)}`);
});
