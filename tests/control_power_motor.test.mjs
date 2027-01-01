// The Machine window's motor supply switch (control/power.js makeMotor): the CLI's own verb (power.motor), shown while
// frame.host.power.motor says how the switch stands. A cold board boots with the drives' supply off.
import assert from 'node:assert/strict';
import test from 'node:test';
import { desk, byLabel, liveFrame, powerCard, powerView, ON, withoutAsk } from './control_power_card.mjs';
import { useVerbRows, VERB_ROWS, POWER_RIG } from './toy.mjs';

const { setVerbs } = await import('../hwc/web/control/verbmsg.js');
const { stopCues } = await import('../hwc/web/control/stopcue.js');
const HELLO = { powerWords: {}, verbs: [{ type: 'power', action: 'reboot' }] };
const MOTOR = { ...HELLO, verbs: [...HELLO.verbs, { type: 'power', action: 'motor' }] };
const P = (state, motor) => ({ state, drives: ['on', 'on'], fault: null, motor });
const COLD = { state: 'fault', drives: ['off', 'off'], fault: 'motor power off', motor: 'off' };

function card() {
  stopCues.reset();
  let t = 0;
  const sent = [];
  const c = powerCard(desk, (m) => sent.push(withoutAsk(m)), { ...POWER_RIG, clock: () => t, later: () => 0 });
  c.hello(MOTOR);
  return { c, sent, tick: (ms) => { t += ms; } };
}

test('motor off: one press of Motor on sends the verb and the card says the supply is off', () => {
  const { c, sent } = card();
  c.frame(liveFrame(COLD, { ...ON, enable: 'no_motor_power' }));
  c.update({ status: powerView(COLD), progress: null, dist: null, deg: null }); // the frame on show: the state word
  assert.ok(c.root.querySelectorAll('*').some((n) => n.textContent === 'motor off'));
  byLabel(c.root, 'Motor on').dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'power', action: 'motor', state: 'on' }]);
  assert.equal(byLabel(c.root, 'Switching…').hidden, false);
});

test('motor on: Motor off takes two presses; no switch told or no verb: no button', () => {
  const { c, sent, tick } = card();
  c.frame(liveFrame(P('on', 'on'), ON));
  const off = byLabel(c.root, 'Motor off');
  off.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, []);
  tick(200);
  off.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'power', action: 'motor', state: 'off' }]);
  c.frame(liveFrame(P('on', null), ON));
  assert.equal(off.hidden, true);
  setVerbs(VERB_ROWS.filter((r) => !(r.type === 'power' && r.action === 'motor'))); // a hub without the motor verb: the rows are the hello's
  c.hello(HELLO);
  c.frame(liveFrame(P('on', 'on'), ON));
  assert.equal(off.hidden, true);
  setVerbs(VERB_ROWS);
});
