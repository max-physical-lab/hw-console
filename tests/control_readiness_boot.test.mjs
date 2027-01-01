// The readiness routing on the functions the page calls: readinessRouter (hwc/web/control/earlyready.js), adoptHello and newer
// (modebar.js), lockModes and the gate (gate/gate.js): Balance must unlock with no reload when the host's push came in the boot
// window, and a stale session's push must not replay. The same on the real line and page: Stewart's control_readiness_boot.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readinessRouter } from '../hwc/web/control/earlyready.js';
import { adoptHello, lockModes, newer } from '../hwc/web/control/modebar.js';
import { createGate } from '../hwc/web/control/gate/gate.js';
import { rowOf } from '../hwc/web/control/verbmsg.js';
import { useVerbRows } from './toy.mjs';
useVerbRows(); // the page's rows (the mode row is on it)

const OFF = 'Enable first';
const helloOff = { readiness: { rev: 1, modes: { balance: { ok: false, missing: [{ code: 'power', why: OFF }] } } } };
const pushedOn = { rev: 2, modes: { balance: { ok: true, missing: [] } } };

// the page's panels as web/control/main.js drives them: its `ready` variable, set by hello (adoptHello) and by a push (newer)
function panels() {
  let ready = null;
  return {
    hello: (m) => { ready = adoptHello(m); },
    readiness: (r) => { ready = newer(ready, r); },
    lockOf: () => {
      let reason = null;
      const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: ready, row: rowOf }));
      lockModes({ lock: (fn) => { reason = fn; } }, gate.why);
      return reason('balance');
    },
  };
}

test('a push that comes in the boot window is applied once the panels exist: Balance unlocks with no reload', () => {
  const r = readinessRouter();
  const ui = panels();
  r.hello();
  r.push(pushedOn); // the power came on before the panels: kept
  ui.hello(helloOff);
  assert.equal(ui.lockOf(), OFF, 'hello alone is locked');
  r.built(ui);
  assert.equal(ui.lockOf(), null, 'the kept push unlocks it');
});

test('with the panels up a push goes straight to them', () => {
  const r = readinessRouter();
  const ui = panels();
  ui.hello(helloOff);
  r.built(ui);
  r.push(pushedOn);
  assert.equal(ui.lockOf(), null);
});

test('the newest of several boot-window pushes is the one applied; an older one never wins', () => {
  const r = readinessRouter();
  const ui = panels();
  r.hello();
  r.push({ rev: 3, modes: { balance: { ok: false, missing: [{ code: 'busy', why: 'busy' }] } } });
  r.push(pushedOn); // rev 2 after rev 3: older
  ui.hello(helloOff);
  r.built(ui);
  assert.equal(ui.lockOf(), 'Still moving');
});

test('a new session\'s hello drops the old session\'s kept push (a stale page never replays it)', () => {
  const r = readinessRouter();
  const ui = panels();
  r.hello();
  r.push(pushedOn); // session 1 pushed it, then the line dropped
  r.hello(); // session 2
  ui.hello(helloOff);
  r.built(ui);
  assert.equal(ui.lockOf(), OFF, 'the new hello alone decides');
});

test('after a reconnect a hello with a lower rev replaces the stale document (adoptHello; newer keeps the stale one)', () => {
  const stale = { rev: 9, modes: { balance: { ok: true, missing: [] } } };
  const ui = panels();
  ui.readiness(stale);
  assert.equal(ui.lockOf(), null);
  ui.hello(helloOff); // session 2 starts again at rev 1, power off
  assert.equal(ui.lockOf(), OFF);
  assert.equal(newer(stale, helloOff.readiness).rev, 9, 'the hazard: newer would keep rev 9, so the hello must adopt');
});
