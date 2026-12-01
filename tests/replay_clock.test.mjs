// The replay clock (hwc/web/replay/player.js): a frame gap (a hidden tab, a page the browser held) moves the playhead at most 100 ms
// of wall time; a pause, a play or a visibility change starts the clock again; a frame that throws stops playing and hands the
// error to onError (or throws out, when no onError is given); unload() leaves no run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
globalThis.document = /** @type {any} */ (win.document);
/** @type {Array<(ms: number) => void>} */
const queue = [];
globalThis.requestAnimationFrame = /** @type {any} */ ((cb) => { queue.push(cb); return queue.length; });
const { makePlayer } = await import('../hwc/web/replay/player.js');

const RUN = { t: [0, 1, 2, 3], q: [[0], [1], [2], [3]] };
// runs the one queued animation frame, at wall time ms
const frame = (/** @type {number} */ ms) => { const cb = queue.shift(); assert.ok(cb, 'a frame is queued'); cb(ms); };

test('a 60 s gap between frames moves the playhead by at most 100 ms of wall time (times the speed)', () => {
  queue.length = 0;
  const p = makePlayer(() => {});
  p.load(RUN);
  p.speed(1);
  p.play();
  frame(1000);
  frame(61000);
  assert.ok(Math.abs(p.now() - 0.1) < 1e-9, `now ${p.now()} after a 60 s gap`);
});

test('an ordinary 50 ms frame gap moves the playhead by 50 ms: only long gaps are capped', () => {
  queue.length = 0;
  const p = makePlayer(() => {});
  p.load(RUN);
  p.speed(1);
  p.play();
  frame(1000);
  frame(1050);
  assert.ok(Math.abs(p.now() - 0.05) < 1e-9, `now ${p.now()}`);
});

test('a pause, then a play, starts the clock again: the first frame after play moves nothing', () => {
  queue.length = 0;
  const p = makePlayer(() => {});
  p.load(RUN);
  p.speed(1);
  p.play();
  frame(1000);
  frame(1016);
  const at = p.now();
  p.pause();
  p.play();
  frame(9000);
  assert.equal(p.now(), at);
});

test('a visibility change starts the clock again: the first frame after the tab is shown again moves nothing', () => {
  queue.length = 0;
  const p = makePlayer(() => {});
  p.load(RUN);
  p.speed(1);
  p.play();
  frame(1000);
  frame(1016);
  const at = p.now();
  win.document.dispatchEvent(new win.Event('visibilitychange'));
  frame(50000);
  assert.equal(p.now(), at);
});

test('a frame that throws stops playing and hands the error to onError; no frame is scheduled after it', () => {
  queue.length = 0;
  /** @type {string[]} */
  const errors = [];
  const p = makePlayer((/** @type {any} */ s) => { if (s.t >= 1) throw new Error('bad extra'); }, { onError: (e) => errors.push(e.message) });
  p.load(RUN);
  p.speed(10);
  p.play();
  frame(1000);
  frame(1100); // 100 ms of wall time at speed 10 moves the playhead to t = 1, where the frame throws
  assert.equal(p.playing(), false);
  assert.deepEqual(errors, ['bad extra']);
  assert.equal(queue.length, 0, 'nothing is scheduled');
});

test('without onError a throwing frame throws out of the frame: nothing is swallowed', () => {
  queue.length = 0;
  const p = makePlayer((/** @type {any} */ s) => { if (s.t >= 1) throw new Error('no handler'); });
  p.load(RUN);
  p.speed(10);
  p.play();
  frame(1000);
  assert.throws(() => frame(1100), /no handler/);
});

test('unload() leaves no run: not playing, the clock at 0, play() does nothing', () => {
  queue.length = 0;
  const p = makePlayer(() => {});
  p.load(RUN);
  p.seek(2);
  p.play();
  p.unload();
  assert.equal(p.playing(), false);
  assert.equal(p.now(), 0);
  p.play();
  assert.equal(p.playing(), false);
});
