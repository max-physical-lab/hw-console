// A hold that refuses every motion, at the gate, and the words of a motion the host ended (plain.js). The card's own lines for a hold
// are the machine's words and stay with it.
import assert from 'node:assert/strict';
import test from 'node:test';
import './control_power_card.mjs';
import { useVerbRows } from './toy.mjs';
useVerbRows();

const { createGate, reasonOf } = await import('../hwc/web/control/gate/gate.js');
const { heldWords, setWords } = await import('../hwc/web/control/hostwords.js');
const { errorWords, plainRefusal } = await import('../hwc/web/control/plain.js');
const { rowOf } = await import('../hwc/web/control/verbmsg.js');

const facts = (over = {}) => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, playback: null, calibrating: false, held: null, heldModes: ['balance'], row: rowOf, ...over });
test('the hold locks what moves the camera, with its own words, and leaves the ways out open', () => {
  setWords({ powerWords: { rotation_alarm: 'Clear the warning first' } });
  const words = heldWords('rotation_alarm');
  assert.equal(words, 'Clear the warning first');
  const f = facts({ held: words });
  for (const type of ['stream', 'move', 'park', 'script'])
    assert.equal(reasonOf(f, rowOf(type, null)), words, type);
  assert.equal(createGate(() => f).why('mode:balance'), words);
  for (const [type, action] of [['mode', null], ['calrun', 'dismiss'], ['calrun', 'recalibrate'], ['power', 'release'], ['power', 'enable'], ['power', 'stop']])
    assert.equal(reasonOf(f, rowOf(type, action)), null, `${type}.${action}`);
  assert.equal(reasonOf(facts(), rowOf('move', null)), null);
  assert.equal(heldWords(null), null);
});

test('a motion the host ended says the machine stopped and holds, not that something went wrong', () => {
  assert.equal(errorWords({ hold: true }), 'Stopped, motors on');
  assert.equal(errorWords({ hold: false }), 'Stopped', 'the machine lost its power: the motors hold nothing');
  assert.equal(errorWords({}), 'Something went wrong');
  assert.equal(plainRefusal({ re: 'calrun', action: 'dismiss', message: 'an axis\'s position was lost' }).message, 'Calibrate instead');
});
