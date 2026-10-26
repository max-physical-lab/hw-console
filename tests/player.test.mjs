// The replay player (hwc/web/replay/player.js): the state of a recorded run (hwc.run/1) at any time, interpolated between its
// samples, and a clock that runs at `speed` × real time while playing.
import assert from 'node:assert/strict';
import test from 'node:test';

let frames = [];
globalThis.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
const { makePlayer } = await import('../hwc/web/replay/player.js');

const close = (a, b, eps = 1e-12) => { assert.equal(a.length, b.length); a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) < eps, `${a} vs ${b}`)); };

// three samples 5 ms apart; a euler6 base; the estimate is lost (null) at the last sample
const euler = {
  t: [0, 0.005, 0.01],
  q: [[0, 0, 0, 0], [1, 2, 3, 4], [2, 4, 6, 8]],
  base: [{ pose: [0, 0, 0, 0, 0, 0] }, { pose: [1, 2, 3, 4, 5, 6] }, { pose: [2, 4, 6, 8, 10, 12] }],
  extra: {
    setpoint_joints: [[[0, 0], [0, 0]], [[0, 0], [0, 0]], [[1, 1], [1, 1]]],
    est: [[0, 0], [10, 0], [null, null]],
    ball_quat: [[1, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0]],
    mode: ['a', 'b', 'c'],
  },
};
const interp = { ball_quat: 'quat', mode: 'step' };

test('seek: the state between two samples is their blend (q, base, extras), the index the one before', () => {
  const got = [];
  const p = makePlayer((s) => got.push(s), { interp });
  p.load(euler);
  assert.equal(got.length, 1); // load shows the first sample
  assert.equal(got[0].t, 0);
  p.seek(0.0075);
  const s = got.at(-1);
  assert.equal(s.i, 1);
  close(s.q, [1.5, 3, 4.5, 6]);
  close(s.base.pose, [1.5, 3, 4.5, 6, 7.5, 9]);
  close(s.extra.setpoint_joints[1], [0.5, 0.5]);
  assert.deepEqual(s.extra.est, [null, null]); // one end has no estimate: no value, not a half one
  assert.equal(s.extra.mode, 'b'); // a step: the sample before
  p.seek(0.0025);
  close(got.at(-1).extra.est, [5, 0]);
});

test('seek clamps to the run; a quaternion blends the short way round, unit length', () => {
  const got = [];
  const p = makePlayer((s) => got.push(s), { interp });
  p.load(euler);
  p.seek(-1);
  assert.equal(got.at(-1).t, 0);
  p.seek(5);
  assert.equal(got.at(-1).t, 0.01);
  assert.equal(p.now(), 0.01);
  p.seek(0.0075);
  assert.ok(Math.abs(Math.hypot(...got.at(-1).extra.ball_quat) - 1) < 1e-12);
  const flipped = { ...euler, extra: { ball_quat: [[1, 0, 0, 0], [1, 0, 0, 0], [-1, 0, 0, 0]] } }; // the same turn, the other sign
  p.load(flipped);
  p.seek(0.0075);
  close(got.at(-1).extra.ball_quat, [1, 0, 0, 0]);
});

test('a free base blends p linearly and quat the short way round; a fixed base has none', () => {
  const got = [];
  const p = makePlayer((s) => got.push(s));
  p.load({ t: [0, 1], q: [[0], [1]],
    base: [{ p: [0, 0, 100], quat: [1, 0, 0, 0] }, { p: [10, 0, 200], quat: [-1, 0, 0, 0] }] });
  p.seek(0.5);
  close(got.at(-1).base.p, [5, 0, 150]);
  close(got.at(-1).base.quat, [1, 0, 0, 0]);
  p.load({ t: [0, 1], q: [[0], [1]] });
  p.seek(0.5);
  assert.equal(got.at(-1).base, undefined);
  assert.deepEqual(got.at(-1).extra, {});
});

test('play runs the clock at speed × real time, ends once at the last sample, and play again restarts', () => {
  frames = [];
  const got = [];
  const p = makePlayer((s) => got.push(s));
  p.load(euler);
  p.speed(0.5);
  p.play();
  assert.ok(p.playing());
  assert.equal(frames.length, 1);
  frames.shift()(1000); // the first frame: no time has passed
  assert.equal(p.now(), 0);
  frames.shift()(1004); // 4 ms of wall time at 0.5×: 2 ms of the run
  assert.ok(Math.abs(p.now() - 0.002) < 1e-12);
  p.pause();
  assert.ok(!p.playing());
  frames.splice(0).forEach((cb) => cb(1008)); // a frame already asked sees it paused: nothing more
  assert.ok(Math.abs(p.now() - 0.002) < 1e-12);
  const n = got.length;
  p.play();
  frames.shift()(2000);
  frames.shift()(2100); // far past the end
  assert.equal(p.now(), 0.01);
  assert.equal(got.at(-1).ended, true);
  assert.ok(!p.playing());
  assert.equal(got.length, n + 3);
  p.play(); // at the end: from the start
  assert.equal(p.now(), 0);
  assert.ok(p.playing());
});

test('nothing loaded: seek and play do nothing', () => {
  frames = [];
  const got = [];
  const p = makePlayer((s) => got.push(s));
  p.seek(1);
  p.play();
  assert.deepEqual(got, []);
  assert.ok(!p.playing());
});
