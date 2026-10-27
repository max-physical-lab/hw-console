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

test('a stream that comes in late bursts is kept behind by about its longest hold-up, and the picture never goes back', () => {
  const play = makePlayout({ delay: 60 });
  let last = -Infinity, still = 0, shownCount = 0;
  const hz = 50;
  for (let i = 0; i < 200; i++) { // frames 20 ms apart, delivered five at a time when the fifth of them is made (the first waits 80 ms)
    const w = i / hz;
    if (i % 5 === 4) for (let k = i - 4; k <= i; k++) play.push(frame(k / hz, k), 1000 + w * 1000);
    const f = play.at(1000 + w * 1000);
    if (f && i > 100) { shownCount++; if (f.q[0] < last) assert.fail('the picture went back'); if (f.q[0] === last) still++; last = f.q[0]; }
  }
  assert.ok(play.delay() >= 80 && play.delay() <= 140, String(play.delay()));
  assert.ok(still / shownCount < 0.05, `${still}/${shownCount} display frames stood still`);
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
