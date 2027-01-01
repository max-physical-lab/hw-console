// The power-state vocabulary has one owner on the page (gate/powerstate.js): every state it names, a value it does not know, and a
// missing one, read by each consumer (the gate's needs, the stateOf of a frame). Unknown is never stopped: a row that needs
// off/stopped or on/stopped locks on it. A machine pins these states to its host's own copy in its own tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createGate } from '../hwc/web/control/gate/gate.js';
import { STATES, UNKNOWN, machineOn, needKnown, needMet, stateOf, stateValue } from '../hwc/web/control/gate/powerstate.js';
import { CONFIRM_TABLE as CONFIRM, fakeClock } from './toy.mjs';
import { makeInflight } from '../hwc/web/control/proto/inflight.js';

const GARBAGE = ['Stopped', 'on ', 'running', '', 42, null];
const MISSING = [undefined];
const EVERY = [...STATES, ...GARBAGE, ...MISSING];
const frame = (state) => ({ host: { power: { state } } });
const NEEDS = ['any', 'on', 'off', 'off-or-stopped', 'on-or-stopped'];
// the states each need admits (the expected table: a state the host does not name admits no need but any)
const ADMITS = {
  any: () => true,
  on: (s) => s === 'on',
  off: (s) => s === 'off',
  'off-or-stopped': (s) => s === 'off' || s === 'stopped',
  'on-or-stopped': (s) => s === 'on' || s === 'stopped',
};

test('stateValue: a host state is itself; garbage and a missing value are unknown, never stopped', () => {
  for (const s of STATES) assert.equal(stateValue(s), s);
  for (const v of [...GARBAGE, ...MISSING]) assert.equal(stateValue(v), UNKNOWN, String(v));
});

test('stateOf(frame): the frame\'s host.power.state through the same vocabulary; a frame with no power is unknown', () => {
  for (const s of STATES) assert.equal(stateOf(frame(s)), s, s);
  for (const v of GARBAGE) assert.equal(stateOf(frame(v)), UNKNOWN, `garbage ${String(v)}`);
  assert.equal(stateOf({}), UNKNOWN, 'a frame without a host block');
  assert.equal(stateOf({ host: {} }), UNKNOWN, 'a frame without a power block');
});

test('needKnown: any and the four needs the host names; a need the page does not know is not known (fail closed)', () => {
  for (const n of NEEDS) assert.equal(needKnown(n), true, n);
  for (const n of ['off-ish', 'constructor', '', 'ON']) assert.equal(needKnown(n), false, n);
});

test('the gate, every host state x every need: the need admits the states it names; unknown, garbage and missing admit only any', () => {
  for (const v of EVERY) {
    for (const need of NEEDS) {
      const g = createGate(() => ({ up: true, paused: false, off: false, state: stateValue(v), lead: null, readiness: null,
        row: () => ({ lease: 'free', pausedOk: true, power: need }) }));
      const admitted = g.why('drive') === null;
      const want = need === 'any' || (STATES.includes(v) && ADMITS[need](v));
      assert.equal(admitted, want, `state ${String(v)} x need ${need}`);
      if (!want && need !== 'any') assert.notEqual(g.why('drive'), null, 'a locked row names its reason');
    }
  }
});

test('an unknown state locks off-or-stopped and on-or-stopped (it is never read as stopped)', () => {
  for (const need of ['off-or-stopped', 'on-or-stopped']) {
    const g = createGate(() => ({ up: true, paused: false, off: false, state: UNKNOWN, lead: null, readiness: null, row: () => ({ lease: 'free', pausedOk: true, power: need }) }));
    assert.notEqual(g.why('drive'), null, need);
  }
});

test('no power state, garbage or missing frame can confirm a power.stop', () => {
  const I = makeInflight(fakeClock());
  I.begin('power.stop', {}, 1);
  for (const v of EVERY) {
    I.frame(frame(v));
    assert.equal(I.get('power.stop').state, 'asking', `power.stop still waits for its reply: ${String(v)}`);
  }
  assert.equal(CONFIRM['power.stop'].by, 'reply');
  assert.equal(I.reply('power.stop', 1), true, 'the matching board reply confirms it');
});

test('the store starts unknown, not on (wiring pin)', () => {
  assert.match(readFileSync(new URL('../hwc/web/control/state/pageState.js', import.meta.url), 'utf8'), /power: 'unknown'/, 'the store starts unknown, not on');
});

test('a gate whose facts carry no power state at all locks a constrained need (no default of on)', () => {
  const g = createGate(() => ({ up: true, paused: false, off: false, lead: null, readiness: null, row: () => ({ lease: 'free', pausedOk: true, power: 'on' }) }));
  assert.notEqual(g.why('drive'), null, 'an on need with no state is locked');
});

// The page's "machine on" reads the frame's state through the one owner (machineOn), and a frame with no state is not on: a missing power
// block never reads as the machine driving (the page's old `!f.host.power ||` fallback, and the old status-line `h.power &&` one).
test('the machine is on only when the frame says on: no power block, or a state the page does not know, is not on', () => {
  assert.equal(machineOn({ host: {} }), false, 'no power block: not on');
  assert.equal(machineOn({ host: { power: {} } }), false, 'no state: not on');
  assert.equal(machineOn({ host: { power: { state: 'Stopped' } } }), false, 'a state the page does not know: not on');
  assert.equal(machineOn({ host: { power: { state: 'on' } } }), true);
});

// a card built without the page (openGate) reads no state: unknown, never 'on' by default (its rows are power any, so no lock depends on it)
test('the open gate has no default power state: unknown', async () => {
  const { openGate } = await import('../hwc/web/control/gate/gate.js');
  assert.equal(openGate().facts().state, UNKNOWN);
});
