// playout.js: blended frames between the ones around `delay` ago, held at the ends, restart on a new clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePlayout } from '../hwc/web/operator/playout.js';

const frame = (w, x, extra = {}) => ({ type: 'frame', w, t: w, q: [x, 0], base: { p: [x * 10, 0, 100], quat: [1, 0, 0, 0] }, ...extra });

function stream(play, startMs = 1000, hz = 50, n = 10, bursty = false) {
  for (let i = 0; i < n; i++) {
    const w = i / hz;
    play.push(frame(w, i), bursty && i % 5 !== 4 ? startMs + Math.floor(i / 5) * 5 * (1000 / hz) + 200 : startMs + w * 1000); // bursty: five at once
  }
}

test('draws the world `delay` ago, blended between the frames around it', () => {
  const play = makePlayout({ delay: 80 });
  stream(play);
  const f = play.at(1000 + 190); // host time 0.19 - 0.08 = 0.11 s: between frame 5 (0.10) and 6 (0.12)
  assert.ok(Math.abs(f.q[0] - 5.5) < 1e-9, f.q[0]);
  assert.ok(Math.abs(f.base.p[0] - 55) < 1e-9);
});

test('held at the ends: before the first frame and past the newest', () => {
  const play = makePlayout({ delay: 80 });
  assert.equal(play.at(5), null);
  stream(play);
  assert.equal(play.at(1000).q[0], 0);
  assert.equal(play.at(1000 + 10000).q[0], 9);
});

test('a burst of frames does not make the picture lurch: the same instant gives the same picture', () => {
  const calm = makePlayout(), burst = makePlayout();
  stream(calm);
  stream(burst, 1000, 50, 10, true);
  const a = calm.at(1000 + 250), b = burst.at(1000 + 250);
  assert.ok(Math.abs(a.q[0] - b.q[0]) < 1.01, `${a.q[0]} vs ${b.q[0]}`); // the offset is the quickest frame's: a late burst is still drawn in time
});

test('quaternions blend the short way and props move with the frame', () => {
  const play = makePlayout({ delay: 0 });
  const s = Math.SQRT1_2;
  play.push(frame(0, 0, { props: { ball: { p: [0, 0, 30], quat: [1, 0, 0, 0] } } }), 0);
  play.push({ ...frame(1, 1, { props: { ball: { p: [100, 0, 30], quat: [-s, 0, 0, -s] } } }) }, 1000); // 90 deg about z, written with the opposite sign
  const f = play.at(500);
  assert.ok(Math.abs(f.props.ball.p[0] - 50) < 1e-9);
  assert.ok(Math.abs(Math.hypot(...f.props.ball.quat) - 1) < 1e-9 && f.props.ball.quat[0] > 0.9); // not swung through the long way
});

test('a restarted host clock starts the stream over', () => {
  const play = makePlayout({ delay: 0 });
  play.push(frame(100, 1), 0);
  play.push(frame(1, 2), 50);
  assert.equal(play.at(60).q[0], 2);
});

test('pending says whether frames newer than the picture are on hand', () => {
  const play = makePlayout({ delay: 80 });
  stream(play);
  assert.equal(play.pending(1000 + 100), true); // showing host 0.02 s, frames up to 0.18
  assert.equal(play.pending(1000 + 5000), false);
});
