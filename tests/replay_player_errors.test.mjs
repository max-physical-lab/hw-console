// The player's failure path (hwc/web/replay/player.js, fix round 9 item 2): a frame that throws during a seek, a play or the tick
// reaches onError (one owner) and stops playback; with no onError the throw goes out. load() keeps its throw for the caller.
import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
const { makePlayer } = await import('../hwc/web/replay/player.js');

const RUN = { t: [0, 1, 2], q: [[0], [0.5], [1]] };

test('a frame that throws during seek goes to onError, not out of seek; seek reports that it did not draw', () => {
  let broken = false;
  const errs = [];
  const p = makePlayer(() => { if (broken) throw new Error('frame broke'); }, { onError: (e) => errs.push(e.message) });
  p.load(RUN);
  broken = true;
  assert.equal(p.seek(1), false);
  assert.deepEqual(errs, ['frame broke']);
});

test('a seek that succeeds reports true', () => {
  const p = makePlayer(() => {}, { onError: () => {} });
  p.load(RUN);
  assert.equal(p.seek(1), true);
});

test('play() after a frame fails in seek does not start the clock', () => {
  let broken = false;
  const p = makePlayer(() => { if (broken) throw new Error('frame broke'); }, { onError: () => {} });
  p.load(RUN);
  broken = true;
  p.seek(0);
  p.play();
  assert.equal(p.playing(), false, 'playback did not start on a frame that throws');
});

test('play() at the end rewinds through the same guard: a throwing frame there is onError, play does not start', () => {
  let broken = false;
  const errs = [];
  const p = makePlayer(() => { if (broken) throw new Error('rewind broke'); }, { onError: (e) => errs.push(e.message) });
  p.load(RUN);
  p.seek(2);
  broken = true;
  p.play();
  assert.deepEqual(errs, ['rewind broke']);
  assert.equal(p.playing(), false);
});

test('with no onError a throwing seek throws out to the caller (the guard only routes, it does not swallow)', () => {
  let broken = false;
  const p = makePlayer(() => { if (broken) throw new Error('no handler'); });
  p.load(RUN);
  broken = true;
  assert.throws(() => p.seek(1), /no handler/);
});

test('load() still throws its frame\'s error to the caller, so an open can roll back (not routed to onError)', () => {
  let broken = false;
  let routed = 0;
  const p = makePlayer(() => { if (broken) throw new Error('first frame broke'); }, { onError: () => { routed++; } });
  broken = true;
  assert.throws(() => p.load(RUN), /first frame broke/);
  assert.equal(routed, 0);
});
