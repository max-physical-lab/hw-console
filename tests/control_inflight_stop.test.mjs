// The two Stops (E-stop, Script Stop) in the in-flight store (hwc/web/control/proto/inflight.js) and their sticky cues (stopcue.js):
// repeats, refusals, replies, a lost link. Fake clocks.
import assert from 'node:assert/strict';
import test from 'node:test';
import { endWord, makeInflight, inflight } from '../hwc/web/control/proto/inflight.js';
import { policy } from '../hwc/web/control/policy.js';
import { makeStopCues } from '../hwc/web/control/stopcue.js';
import { fakeClock } from './toy.mjs';

// Stop and E-stop repeat (rearm) but a burst of presses is one: a repeat is collapsed only while the previous identical one is unanswered
// and younger than policy.inflight.stopRepeat; after that, or once answered or refused, it is sent. No other command's state blocks it.
test('a burst of Stop presses (50 within 100 ms) sends once; a press at stopRepeat is sent again', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  let sent = 0;
  for (let i = 0; i < 50; i++) { clk.advance(i === 0 ? 0 : 2); if (s.begin('stopScript', {})) sent++; }
  assert.equal(sent, 1, '50 presses in 100 ms: one send');
  clk.advance(policy.inflight.stopRepeat - 1 - clk.now()); // the first press was at 0
  assert.equal(s.begin('stopScript', {}), false, 'one ms before stopRepeat from the sent press: collapsed');
  clk.advance(1);
  assert.equal(s.begin('stopScript', {}), true, 'at stopRepeat: sent again (the host brakes again)');
});

test('stopRepeat is 250 ms: a Stop 300 ms after the sent one is sent; a Stop answered before the next press is sent at once', () => {
  assert.equal(policy.inflight.stopRepeat, 250, 'the window a burst collapses in (policy.js): 250 ms');
  const clk = fakeClock(), s = makeInflight(clk);
  assert.equal(s.begin('stopScript', {}), true);
  clk.advance(300);
  assert.equal(s.begin('stopScript', {}), true, '300 ms after a sent Stop still asking: a deliberate second press, sent');
  s.resolve('stopScript', 'shown'); // the host answered
  assert.equal(s.begin('stopScript', {}), true, 'answered: the next press at once is sent (the collapse needs an unanswered press)');
});

test('Stop and E-stop are independent: each repeat window is its own', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  assert.equal(s.begin('stopScript', {}), true);
  assert.equal(s.begin('power.stop', {}), true, 'E-stop is not blocked by a Stop asking');
  assert.equal(s.begin('power.stop', {}), false, 'an E-stop repeat within its window collapses');
  s.resolve('stopScript', 'shown');
  assert.equal(s.begin('stopScript', {}), true, 'a Stop is not blocked by an E-stop asking');
});

test('a Stop is never blocked by another command asking (a Run, a move, a mode change)', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('script', { name: 'sway' }); s.begin('move', { target: [0, 0], speed: 1 }); s.begin('mode', { mode: 'move' });
  assert.equal(s.begin('stopScript', {}), true, 'Stop while Run, Go and the mode ask: sent');
  assert.equal(s.begin('power.stop', {}), true, 'E-stop while they ask: sent');
});

test('a refusal ends a Stop wait, so the next press sends at once (no collapse by a refused one)', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  assert.equal(s.begin('stopScript', {}), true);
  clk.advance(10);
  assert.equal(s.refuse('stopScript', null, s.get('stopScript').ask), true);
  assert.equal(s.begin('stopScript', {}), true, 'refused: the next press is sent');
  clk.advance(5);
  s.reply('power.stop'); // not asking: a reply ends nothing
  s.resolve('stopScript', 'shown');
  assert.equal(s.begin('stopScript', {}), true, 'answered: the next press is sent');
});

test('reconnect (clear) during an unanswered Stop keeps it as a timeout (its cue persists); another ask is dropped', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  const seen = [];
  s.on((key, c) => seen.push([key, c?.state ?? null]));
  s.begin('power.stop', {});
  s.begin('stopScript', {});
  s.begin('sim.pause', { on: true });
  clk.advance(100);
  s.clear();
  assert.equal(s.get('power.stop').state, 'timeout', 'the unanswered E-stop: a timeout, not gone (the operator is told it is unconfirmed)');
  assert.equal(s.get('stopScript').state, 'timeout', 'the unanswered Stop: a timeout');
  assert.equal(s.get('sim.pause'), null, 'a non-stop ask is dropped (no outcome)');
  assert.ok(seen.some(([k, st]) => k === 'power.stop' && st === 'timeout'), 'the subscribers hear the timeout');
});

test('a stopped or off frame cannot answer this E-stop, even after a timeout or reconnect', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('power.stop', {}, 41);
  for (const state of ['stopped', 'off', 'fault', 'on']) {
    s.frame(s.arrive({ host: { power: { state } } }));
    assert.equal(s.get('power.stop').state, 'asking', state);
  }
  clk.advance(policy.inflight.ask + 1);
  s.clear();
  s.frame(s.arrive({ host: { power: { state: 'stopped' } } }));
  assert.equal(s.get('power.stop').state, 'timeout');
  assert.equal(s.reply('power.stop', 41), true, 'the matching late board reply clears the timeout');
  assert.equal(s.get('power.stop').state, 'shown');
});

test('a Script Stop can still be shown by a late frame', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('stopScript', {});
  clk.advance(policy.inflight.ask + 1);
  s.frame({ host: { script: { name: 'sway', elapsed: 1, T: 10 } } });
  assert.equal(s.get('stopScript').state, 'timeout');
  s.frame({ host: { script: null } });
  assert.equal(s.get('stopScript').state, 'shown');
});

test('a Stop whose certification the frame shows winding down waits up to the planning wait from its press, not the ask wait', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('stopScript', {});
  clk.advance(100);
  s.frame({ host: { script: null, certifying: { kind: 'script', name: 'sway' } } });
  clk.advance(policy.inflight.ask + 1000);
  assert.equal(s.get('stopScript').state, 'asking', 'past the ask wait, but the wind-down is shown: still asking');
  clk.advance(policy.inflight.planning - policy.inflight.ask - 1000 - 100 - 1);
  assert.equal(s.get('stopScript').state, 'asking', 'one ms before the planning wait from the press');
  clk.advance(1);
  assert.equal(s.get('stopScript').state, 'timeout', 'at the planning wait from the press: the lapse');
});

test('E-stop matches only its own board reply and ignores older success and refusal', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('power.stop', {}, 1);
  clk.advance(policy.inflight.stopRepeat);
  assert.equal(s.begin('power.stop', {}, 2), true, 'a deliberate repeat is sent immediately');
  assert.equal(s.reply('power.stop', 1), false, 'old success is not the new answer');
  assert.equal(s.reply('power.stop'), false, 'an uncorrelated reply is not the answer');
  assert.equal(s.refuse('power', 'stop', 1, 'old'), false, 'old refusal is not the new answer');
  assert.equal(s.get('power.stop').state, 'asking');
  assert.equal(s.reply('power.stop', 2), true);
  assert.equal(s.get('power.stop').state, 'shown');
});

test('a delayed board refusal is reported after the wait, and does not become a success on an off frame', () => {
  const clk = fakeClock(), s = makeInflight(clk), cues = makeStopCues(s);
  s.begin('power.stop', {}, 3);
  clk.advance(policy.inflight.ask + 1);
  assert.equal(s.get('power.stop').state, 'timeout');
  assert.equal(s.refuse('power', 'stop', 3, 'board rejected Stop'), true);
  assert.deepEqual(cues.list(), ['E-stop refused']);
  s.frame(s.arrive({ host: { power: { state: 'off' } } }));
  assert.equal(s.get('power.stop').state, 'refused');
  assert.deepEqual(cues.list(), ['E-stop refused']);
});

test('a late refusal for the previous Stop cannot replace the new Stop timeout', () => {
  const clk = fakeClock(), s = makeInflight(clk);
  s.begin('power.stop', {}, 10);
  clk.advance(policy.inflight.ask + 1);
  s.begin('power.stop', {}, 11);
  clk.advance(policy.inflight.ask + 1);
  assert.equal(s.refuse('power', 'stop', 10, 'old refusal'), false);
  assert.equal(s.get('power.stop').state, 'timeout');
});

test('a success cannot overwrite the same Stop already refused', () => {
  const s = makeInflight(fakeClock());
  s.begin('power.stop', {}, 12);
  assert.equal(s.refuse('power', 'stop', 12, 'board rejected Stop'), true);
  assert.equal(s.reply('power.stop', 12), false);
  assert.equal(s.get('power.stop').state, 'refused');
});

test('duplicate replies cannot change an already confirmed Stop', () => {
  const s = makeInflight(fakeClock());
  s.begin('power.stop', {}, 13);
  assert.equal(s.reply('power.stop', 13), true);
  assert.equal(s.reply('power.stop', 13), false);
  assert.equal(s.refuse('power', 'stop', 13, 'late refusal'), false);
  assert.equal(s.get('power.stop').state, 'shown');
});

// F2: every outcome of a Stop that is not shown (its wait lapsed, the host refused it, it was never sent) leaves a sticky cue in its kind's
// words. A re-press keeps it; a shown answer clears it; a refusal never clears a cue that already stands.
const STOP_KINDS = [['power.stop', 'power', 'stop', { host: { power: { state: 'off' } } }], ['stopScript', 'stopScript', null, { host: { script: null } }]];
const KIND_WORD = { 'power.stop': 'E-stop', stopScript: 'Stop' };
function stopRig() {
  const clk = fakeClock();
  const I = makeInflight(clk);
  return { clk, I, cues: makeStopCues(I) };
}
function pressStop(I, key, ask) { assert.equal(I.begin(key, {}, ask), true, `${key}: the press is asked`); }
const OUTCOMES = {
  timeout: { run: (r, key, type, action) => r.clk.advance(policy.inflight.ask + 1), text: (k) => `${KIND_WORD[k]}: no answer` },
  refused: { run: (r, key, type, action, ask) => assert.equal(r.I.refuse(type, action, ask, 'the host is busy'), true), text: (k) => `${KIND_WORD[k]} refused` },
  dropped: { run: (r, key) => r.I.drop(key, 'link down'), text: (k) => `${KIND_WORD[k]} not sent` },
};
for (const [key, type, action, shows] of STOP_KINDS) {
  for (const [outcome, o] of Object.entries(OUTCOMES)) {
    test(`${key} ${outcome}: a sticky cue in its words; a re-press keeps it; a shown answer clears it`, () => {
      const r = stopRig();
      pressStop(r.I, key, 1);
      o.run(r, key, type, action, 1);
      assert.deepEqual(r.cues.list(), [o.text(key)], `${key} ${outcome}: the cue`);
      pressStop(r.I, key, 2);
      assert.deepEqual(r.cues.list(), [o.text(key)], `${key} ${outcome}: the re-press (still asking) keeps the cue`);
      if (key === 'power.stop') r.I.reply(key, 2);
      else r.I.frame(r.I.arrive(structuredClone(shows)));
      assert.deepEqual(r.cues.list(), [], `${key} ${outcome}: a shown answer clears it`);
    });
  }
}

test('a refusal never clears a cue that already stands: a re-press refused after a lapse replaces the words, the cue stays', () => {
  const r = stopRig();
  pressStop(r.I, 'power.stop', 1);
  r.clk.advance(policy.inflight.ask + 1);
  assert.equal(r.cues.list().length, 1, 'the lapse sets the cue');
  pressStop(r.I, 'power.stop', 2);
  assert.equal(r.I.refuse('power', 'stop', 2, 'state_not_allowed'), true);
  assert.deepEqual(r.cues.list(), ['E-stop refused'], 'the refusal is in the cue: the stop is still unconfirmed');
});

test('a Stop refused with no reason still says it is refused (no empty words)', () => {
  const r = stopRig();
  pressStop(r.I, 'power.stop', 1);
  r.I.refuse('power', 'stop', 1);
  assert.deepEqual(r.cues.list(), ['E-stop refused']);
});

test('a stopScript frame without host says nothing about the script: the ask stays, no cue is cleared', () => {
  const r = stopRig();
  pressStop(r.I, 'stopScript', 1);
  r.I.frame(r.I.arrive({}));
  assert.equal(r.I.get('stopScript').state, 'asking', 'no info: still asking');
  r.clk.advance(policy.inflight.ask + 1);
  assert.equal(r.I.get('stopScript').state, 'timeout');
});

test('endWord ignores a dropped Stop: nothing to say for it (the next outcome of the same control is the one said)', () => {
  const I = inflight;
  assert.equal(I.begin('power.stop', {}, 9001), true);
  I.drop('power.stop', 'link down');
  assert.equal(I.get('power.stop').state, 'dropped', 'a Stop not sent stays an entry with its reason');
  assert.equal(endWord('power.stop'), 'done', 'dropped is not refused, timed out or done-said');
  I.drop('power.stop');
});

// NIT 5: the link down ends every ask now. A Run or a Move (planning wait) is dropped with its reason, so its busy control says it at once;
// a Stop asking ends as a timeout, its cue sticky until a stopped frame (as clear()).
test('link down: a non-Stop ask ends now as dropped with the reason (its busy control says "not sent: link down", no wait for the lapse)', () => {
  const clk = fakeClock();
  const I = inflight; // endWord reads the page's store
  const restore = I.useClock(clk);
  I.drop('script'); I.drop('move');
  assert.equal(I.begin('script', { name: 'sway' }, 1), true);
  assert.equal(I.begin('move', {}, 2), true);
  I.down('link down');
  assert.equal(I.asking('script'), false, 'the Run is no longer asking');
  assert.equal(I.get('script').state, 'dropped');
  assert.equal(I.get('move').why, 'link down', 'the reason is kept');
  assert.equal(endWord('script'), 'not sent: link down', 'the busy control says why, at once');
  clk.advance(policy.inflight.planning + 1);
  assert.equal(I.get('script').state, 'dropped', 'no lapse can change it after the link is down');
  I.drop('script'); I.drop('move'); restore();
});

test('link down: a Stop asking ends as a timeout and its cue is not cleared by a stopped frame', () => {
  const clk = fakeClock();
  const I = makeInflight(clk);
  const cues = makeStopCues(I);
  assert.equal(I.begin('power.stop', {}, 1), true);
  I.down('link down');
  assert.equal(I.get('power.stop').state, 'timeout', 'a Stop that was asking ends as a timeout');
  assert.deepEqual(cues.list(), ['E-stop: no answer'], 'its cue stays');
  I.frame(I.arrive({ host: { power: { state: 'off' } } }));
  assert.deepEqual(cues.list(), ['E-stop: no answer'], 'a stopped frame cannot clear it');
});
