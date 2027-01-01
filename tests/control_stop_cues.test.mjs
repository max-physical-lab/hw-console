// An unanswered Stop (stopcue.js): the cue is said in one place, the Machine window's line, until a matching answer comes;
// a Script Stop's through the frames that show the script gone.
import { ON, P, byLabel, card, liveFrame, withoutAsk } from './control_power_card.mjs';
import { fakeClock, laneFor } from './toy.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { createGate } = await import('../hwc/web/control/gate/gate.js');
const { cmd } = await import('../hwc/web/control/proto/cmd.js');
const { inflight } = await import('../hwc/web/control/proto/inflight.js');
const { STOP_UNANSWERED } = await import('../hwc/web/control/proto/confirm.js');
// the cue names its kind (stopcue.js): the E-stop's, the Script Stop's
const CUE = (kind) => `${kind}: ${STOP_UNANSWERED}`;
const { rowOf } = await import('../hwc/web/control/verbmsg.js');

// the assertive nodes (role=alert) of a card, and the text they say
const alertText = (root) => [root, ...root.querySelectorAll("*")].filter((n) => n.getAttribute?.('role') === 'alert').map((n) => n.textContent).join('');
const frameOf = (state) => liveFrame(P(state));
test('silent-dead socket: a Stop on the script card is said after the ask wait (no busy label)', async () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const sent = [];
  const { c: cueArea } = card(); // the Power window says the cue (stopcue.js)
  const sc = scriptCard((m) => { sent.push(withoutAsk(m)); return true; }, createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf })), laneFor());
  sc.routines([]);
  sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'stopScript' }]);
  fk.advance(2100);
  assert.ok(cueArea.root.querySelectorAll("*").some((n) => n.textContent === CUE('Stop')), 'the Stop is said unanswered (in the Power window)');
  } finally { restore(); }
});

test('Stop on the script card: a frame showing nothing running and nothing certifying confirms it (no cue); a dead socket is said in its own assertive node', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: cueArea } = card(); // the Power window: the stop cues are said there (stopcue.js), whatever mode the script card is in
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sent = [];
    const sc = scriptCard((m) => { sent.push(withoutAsk(m)); return true; }, gate, laneFor());
    sc.routines([]);
    const stop = () => sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop');
    stop().dispatchEvent(new Event('click'));
    fk.advance(100);
    const f = { host: { script: null, certifying: null } };
    inflight.arrive(f); inflight.frame(f); sc.frame(f);
    fk.advance(2500);
    assert.equal(alertText(sc.root), '', 'a confirmed Stop is not said unanswered');
    stop().dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(cueArea.root), CUE('Stop'), 'the dead socket: the cue, in the assertive node');
  } finally { restore(); }
});

test('Stop during planning: a frame still showing the cancelled certification keeps the Stop waiting (no cue at the ask wait); the frame with the certification gone confirms it', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: cueArea } = card(); // the Power window: the stop cues are said there (stopcue.js), whatever mode the script card is in
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sc = scriptCard(() => true, gate, laneFor());
    sc.routines([]);
    sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
    fk.advance(100);
    const winding = { host: { script: null, certifying: { kind: 'script', name: 'sway', stage: 'checking', percent: 40 } } };
    inflight.arrive(winding); inflight.frame(winding); sc.frame(winding);
    fk.advance(2500);
    assert.equal(inflight.get('stopScript').state, 'asking', 'the cancelled certification is still winding down: the Stop waits');
    assert.equal(alertText(sc.root), '', 'no cue while the wind-down runs');
    const done = { host: { script: null, certifying: null } };
    fk.advance(100);
    inflight.arrive(done); inflight.frame(done); sc.frame(done);
    assert.equal(inflight.get('stopScript').state, 'shown');
    fk.advance(200000);
    assert.equal(alertText(sc.root), '', 'and no cue later');
  } finally { restore(); }
});

test('Stop during planning that never clears: the cue shows at the planning wait, not at the ask wait', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: cueArea } = card(); // the Power window: the stop cues are said there (stopcue.js), whatever mode the script card is in
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sc = scriptCard(() => true, gate, laneFor());
    sc.routines([]);
    sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
    fk.advance(100);
    const winding = { host: { script: null, certifying: { kind: 'script', name: 'sway', stage: 'checking', percent: 40 } } };
    inflight.arrive(winding); inflight.frame(winding);
    fk.advance(2500);
    assert.equal(alertText(sc.root), '', 'the ask wait is not the end of a wind-down');
    fk.advance(120000 - 2600 - 1);
    assert.equal(alertText(sc.root), '', 'one ms short of the planning wait from the press: no cue');
    fk.advance(2);
    assert.equal(alertText(cueArea.root), CUE('Stop'), 'the planning wait from the press: the cue');
  } finally { restore(); }
});

test('Stop on the script card: the dead-socket cue clears when a frame shows the script gone after the lapse (a late confirmation)', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: cueArea } = card(); // the Power window: the stop cues are said there (stopcue.js), whatever mode the script card is in
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sc = scriptCard(() => true, gate, laneFor());
    sc.routines([]);
    sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(cueArea.root), CUE('Stop'), 'nothing answered: the cue');
    const gone = { host: { script: null, certifying: null } };
    inflight.arrive(gone); inflight.frame(gone); sc.frame(gone);
    assert.equal(inflight.get('stopScript').state, 'shown', 'the frame shows the script gone: the wait ends as shown');
    assert.equal(alertText(sc.root), '', 'the cue clears');
  } finally { restore(); }
});

test('B1 script card: a Stop unanswered past its wait, then a re-press: the cue stays; a shown Stop clears it', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: cueArea } = card(); // the Power window: the stop cues are said there (stopcue.js), whatever mode the script card is in
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sc = scriptCard(() => true, gate, laneFor());
    sc.routines([]);
    const stop = () => sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop');
    stop().dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(cueArea.root), CUE('Stop'), 'the cue after the wait');
    fk.advance(300);
    stop().dispatchEvent(new Event('click'));
    assert.equal(inflight.get('stopScript').state, 'asking', 'the re-press asks again');
    assert.equal(alertText(cueArea.root), CUE('Stop'), 'the re-press does not clear the cue');
    const f = { host: { script: null, certifying: null } };
    inflight.arrive(f); inflight.frame(f); sc.frame(f);
    assert.equal(alertText(sc.root), '', 'a shown Stop clears it');
  } finally { restore(); }
});

// Round 3: every unanswered Stop is said in one place, the Power window's cue area, from one store keyed by the stop kind (stopcue.js).
// A Script-mode Stop cue survives a mode switch (the script card hides; no card owns the cue) and a shown answer clears it.
test('stop cues: one store keyed by stop kind; a Script-mode Stop cue survives a mode switch and a confirmed answer clears it', async () => {
  const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c: pw } = card();
    pw.frame(liveFrame(P('on'), ON));
    const gate = createGate(() => ({ up: true, paused: false, off: false, state: 'on', lead: null, readiness: null, row: rowOf }));
    const sc = scriptCard(() => true, gate, laneFor());
    sc.routines([]);
    sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(pw.root), CUE('Stop'), 'the Script Stop unanswered is said in the Power window');
    sc.root.hidden = true; // a mode switch hides the script card
    assert.equal(alertText(pw.root), CUE('Stop'), 'the cue survives the mode switch');
    const f = { host: { script: null, certifying: null } };
    inflight.arrive(f); inflight.frame(f); // the host shows the script gone: the Stop is answered
    assert.equal(alertText(pw.root), '', 'a confirmed answer clears the cue');
    byLabel(pw.root, 'E-stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    sc.root.hidden = false;
    sc.root.querySelectorAll('button').find((b) => b.textContent === 'Stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(pw.root), `${CUE('E-stop')} · ${CUE('Stop')}`, 'two kinds unanswered: both in the one cue area, by kind');
    const stopped = frameOf('stopped');
    inflight.arrive(stopped); inflight.frame(stopped);
    assert.equal(alertText(pw.root), CUE('E-stop'), 'the frame confirms only the Script Stop');
    inflight.reply('power.stop', inflight.get('power.stop').ask);
    assert.equal(alertText(pw.root), '', 'the E-stop board reply clears its cue');
  } finally { restore(); }
});
