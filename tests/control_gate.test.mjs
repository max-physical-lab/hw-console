// The page's gate (gate/gate.js: the store, the reasons) and the controls it locks on happy-dom (power.js, move.js): one reason per
// control, Escape drops a pending Go, the out-of-reach format. (The refusals' routing: control_refusal_route.test.mjs.)
import assert from 'node:assert/strict';
import test from 'node:test';
import { install } from '../hwc/web/test-dom.mjs';
import { useVerbRows, POWER_RIG, laneFor, noAsk } from './toy.mjs';
useVerbRows();

install();
const { createGate, LEASED, WHY } = await import('../hwc/web/control/gate/gate.js');
const { rowOf, setVerbs, has } = await import('../hwc/web/control/verbmsg.js');
const { noteOf, OUT_OF_REACH } = await import('../hwc/web/control/verdict.js');
const { pauseControl } = await import('../hwc/web/control/pause.js');
const { powerCard } = await import('../hwc/web/control/power.js');
const { movePanel } = await import('../hwc/web/control/move.js');

// the gate over a set of facts: why(key) asks the verb row (stream, move, sim.disturb, stopScript, power.release …) as the page does
const gateOf = (f) => createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf, ...f }));
const up = { up: true, paused: false, off: false, state: 'on', lead: null };
const desk = { add: (o) => { const root = document.createElement('section'); root.append(...(o.head ?? []), ...(o.body ?? [])); return { root }; } };
const POWER = (state, o = {}) => ({ state, drives: ['on', 'on'], fault: null, clearable: false, ...o });
const byLabel = (root, label) => root.querySelectorAll('button').find((b) => b.textContent === label);
// a lock is aria-disabled (the kit's button stays focusable); the reason sits outside the button, so textContent is the label
const locked = (b) => b.getAttribute('aria-disabled') === 'true';

test('the gate: a move is open when linked, running, powered and nobody else drives; one reason each, the link first', () => {
  assert.equal(gateOf(up).why('move'), null);
  assert.equal(gateOf({ ...up, paused: true }).why('move'), WHY.paused);
  assert.equal(gateOf({ ...up, paused: true }).why('power.release'), null, 'Release: taken while paused');
  assert.equal(gateOf({ ...up, off: true, state: 'off' }).why('move'), WHY.off);
  assert.equal(gateOf({ ...up, off: true, state: 'off' }).why('sim.disturb'), null, 'a push: its world runs without the drives');
  assert.equal(gateOf({ ...up, lead: '#7 agent' }).why('move'), LEASED);
  assert.equal(gateOf({ ...up, lead: '#7 agent' }).why('move'), 'Someone else has control');
  assert.equal(gateOf({ ...up, lead: '#7 agent' }).why('stopScript'), null, 'a free verb (a script\'s Stop) is every page\'s');
  assert.equal(gateOf({ ...up, up: false, paused: true }).why('move'), WHY.down, 'no link is the first reason');
  assert.equal(gateOf({ ...up, up: false, paused: true }).why('stopScript'), null, 'a stop is never locked (DV8): with no link it is refused where it is pressed');
});

test('has: whether this hub takes a verb (hello.verbs), not a kind flag', () => {
  const hello = { verbs: [{ type: 'sim', action: 'disturb' }, { type: 'move', action: null }] };
  setVerbs(hello.verbs); // the rows the hello brought (the verbs step sets them on the page)
  assert.ok(has('sim', 'disturb') && has('move'));
  assert.equal(has('sim', 'pause'), null);
  setVerbs([]); // no rows yet: nothing can be built
  assert.equal(has('move'), null);
  useVerbRows();
});

test('a refused target says it in the one out-of-reach format, whatever axis the host names', () => {
  assert.equal(noteOf({ refused: true, failed: [1], why: null }), 'Out of reach');
  assert.equal(noteOf({ refused: true, failed: [1], why: 'axis 1 out of reach' }), 'Out of reach');
  assert.equal(noteOf({ ok: true }), '');
  assert.equal(OUT_OF_REACH, 'Out of reach');
});

test('P pauses or resumes only where the Pause button is shown (a sim) and the link is up', () => {
  const keys = [], sent = [];
  document.addEventListener = (type, fn) => { if (type === 'keydown') keys.push(fn); };
  document.body.replaceChildren();
  const press = (key) => keys.forEach((fn) => fn({ key, target: document.createElement('div'), preventDefault() {} }));
  let up = true;
  const pc = pauseControl((on) => sent.push(on), { up: () => up });
  press('p');
  assert.deepEqual(sent, [], 'no sim (hello): no button, no P');
  pc.hello({ paused: false, t: 0 });
  up = false;
  press('p');
  assert.deepEqual(sent, [], 'the link is down: nothing sent');
  up = true;
  press('P');
  assert.deepEqual(sent, [true]);
});

test('Resume (Enable while the motors still hold) waits with its reason while gated; Release stays (the host takes it while paused)', () => {
  const sent = [];
  const c = powerCard(desk, (m) => sent.push(m), { ...POWER_RIG, clock: () => 0, later: () => 0 });
  c.frame({ host: { power: POWER('stopped') }, power_can: { enable: null, release: null, stop: null, clear: 'not_clearable' } });
  c.gate(WHY.paused);
  assert.equal(locked(byLabel(c.root, 'Resume')), true);
  assert.equal(byLabel(c.root, 'Resume').title, WHY.paused);
  assert.equal(locked(byLabel(c.root, 'Release')), false);
  byLabel(c.root, 'Release').dispatchEvent(new Event('click'));
  byLabel(c.root, 'Sure?').dispatchEvent(new Event('click')); // two presses (power.js ARM_MS): the second one is labelled Sure?
  assert.deepEqual(sent.map(noAsk), [{ type: 'power', action: 'release' }]);
  c.gate(null);
  assert.equal(locked(byLabel(c.root, 'Resume')), false);
  assert.notEqual(byLabel(c.root, 'Resume').title, WHY.paused);
});

test('Go waits with its reason while gated; Escape drops a pending Go, which is then never sent', () => {
  const sent = [];
  let decided = false;
  const p = movePanel({ reason: laneFor(),  running: () => true, go: (t, s) => sent.push([t, s]), getTarget: () => [0, 0],
    decided: () => decided });
  const go = p.tail[1];
  p.gate(WHY.paused);
  assert.equal(locked(go), true);
  assert.equal(go.title, WHY.paused);
  go.dispatchEvent(new Event('click'));
  assert.equal(sent.length, 0);
  p.gate(null);
  assert.equal(locked(go), false);
  go.dispatchEvent(new Event('click')); // the sliders' pose is not decided yet: Go waits for it
  p.escape();
  decided = true;
  p.decision();
  assert.equal(sent.length, 0, 'the Go Escape dropped is never sent');
});
