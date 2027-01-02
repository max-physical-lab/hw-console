// The Machine window's power rows from the host's rules (power.js; frame.power_can): what may run is the
// host's code, its words hello.powerWords; Release takes two presses within ARM_MS; E-stop is never disabled.
// A Script Stop's unanswered cue: control_stop_cues.test.mjs.
import { HELLO, ON, P, byLabel, card, desk, liveFrame, locked, powerCard, withoutAsk } from './control_power_card.mjs';
import { fakeClock, POWER_RIG, laneFor } from './toy.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { policy } = await import('../hwc/web/control/policy.js');
const { ARM_MS } = await import('../hwc/web/control/power.js');
const { createGate } = await import('../hwc/web/control/gate/gate.js');
const { cmd } = await import('../hwc/web/control/proto/cmd.js');
const { inflight } = await import('../hwc/web/control/proto/inflight.js');
const { STOP_UNANSWERED } = await import('../hwc/web/control/proto/confirm.js');
// the cue names its kind (stopcue.js): the E-stop's, the Script Stop's
const CUE = (kind) => `${kind}: ${STOP_UNANSWERED}`;
const { rowOf } = await import('../hwc/web/control/verbmsg.js');
const { setWords } = await import('../hwc/web/control/hostwords.js');
const CUE_NOT_SENT = 'E-stop not sent';

// the assertive nodes (role=alert) of a card, and the text they say
const alertText = (root) => [root, ...root.querySelectorAll("*")].filter((n) => n.getAttribute?.('role') === 'alert').map((n) => n.textContent).join('');
const frameOf = (state) => liveFrame(P(state));
test('what may run is the host\'s: a code disables its button and titles it with the host\'s words', () => {
  const { c } = card();
  c.frame(liveFrame(P('on'), ON));
  assert.equal(locked(byLabel(c.root, 'Enable')), true);
  assert.equal(byLabel(c.root, 'Enable').title, 'the drives are on');
  assert.equal(locked(byLabel(c.root, 'Release')), false);
  c.frame(liveFrame(P('fault'), { ...ON, clear: null }));
  assert.equal(byLabel(c.root, 'Clear').hidden, false, 'a clear the host would take: Clear in Enable\'s place');
  assert.equal(byLabel(c.root, 'Resume').hidden, true);
});

test('Release: the first press arms, a second within ARM_MS sends once; a late second arms again', () => {
  const { c, sent, tick } = card();
  c.frame(liveFrame(P('on'), ON));
  const rel = byLabel(c.root, 'Release');
  rel.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, []);
  assert.equal(rel.textContent, 'Sure?');
  tick(ARM_MS + 1);
  rel.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, []);
  tick(200);
  rel.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'power', action: 'release' }]);
  assert.equal(rel.textContent, 'Releasing…', 'the sending press is busy until the frame shows the drives off (inflight)');
});

test('Release stays locked through the instants a routine rests as it turns round, and opens once the axes have rested', () => {
  const { c, tick } = card();
  const rel = byLabel(c.root, 'Release'), at = (ms, release) => { tick(ms); c.frame(liveFrame(P('on'), { ...ON, release })); return locked(rel); };
  assert.equal(at(0, 'moving'), true);
  assert.equal(at(50, null), true, 'an instant of rest');
  assert.equal(rel.title, 'the camera is moving (stop, let it come to rest)');
  assert.equal(at(50, 'moving'), true);
  assert.equal(at(policy.release.rest - 1, null), true);
  assert.equal(at(1, null), false);
});

test('no Force… on the card: a release has no pose guard to force', () => {
  const { c } = card();
  c.frame(liveFrame(P('on'), { ...ON, release: 'moving' }));
  assert.equal(byLabel(c.root, 'Force…'), undefined);
  assert.equal(byLabel(c.root, 'Force release'), undefined);
});

test('E-stop with the link down: pressable, the refusal is shown where it is pressed, nothing is queued (DV8)', () => {
  const sent = [];
  const down = createGate(() => ({ up: false, paused: false, off: true, state: 'off', lead: null, readiness: null, row: rowOf }));
  const c = powerCard(desk, (m) => { sent.push(withoutAsk(m)); return false; }, { ...POWER_RIG, clock: () => 0, later: () => 0, gate: down });
  c.hello(HELLO);
  c.frame(liveFrame(P('off'), ON));
  const stop = byLabel(c.root, 'E-stop');
  assert.ok(!locked(stop) && !stop.disabled, 'never disabled, whatever the link');
  stop.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'power', action: 'stop' }], 'the press reaches the send, which refuses it (no link)');
  assert.ok(c.root.querySelectorAll("*").some((n) => n.textContent === CUE_NOT_SENT), 'the cue says it on the card, once (the sticky cue is the announcement)');
  assert.equal(c.root.querySelectorAll("*").filter((n) => n.textContent === cmd.NOT_CONNECTED).length, 0, 'no card line repeats the link-down refusal');
  assert.equal(inflight.asking('power.stop'), false, 'nothing is left asking: nothing queued');
});

test('E-stop is never disabled: no frame, any state, any code, any gate', () => {
  const { c, sent } = card();
  const stop = byLabel(c.root, 'E-stop');
  assert.ok(!locked(stop) && !stop.disabled);
  c.frame(liveFrame(P('off'), { ...ON, stop: 'not_on' }));
  c.gate('Not connected to the host', 'Not connected to the host');
  assert.ok(!locked(stop) && !stop.disabled);
  stop.dispatchEvent(new Event('click'));
  assert.deepEqual(sent, [{ type: 'power', action: 'stop' }]);
});

test('a lock is never an empty reason: a host word that is empty gives the fixed one (Enable, Release)', () => {
  const { c } = card();
  setWords({ powerWords: { already_on: '', moving: '' } });
  c.hello(HELLO);
  c.frame(liveFrame(P('on'), ON));
  assert.equal(locked(byLabel(c.root, 'Enable')), true);
  assert.equal(byLabel(c.root, 'Enable').title, 'Not possible now');
  c.frame(liveFrame(P('on'), { ...ON, enable: null, release: 'moving' }));
  assert.equal(locked(byLabel(c.root, 'Release')), true);
  assert.equal(byLabel(c.root, 'Release').title, 'Not possible now');
});

test('silent-dead socket: the E-stop is sent (the send says true), nothing answers: the cue shows after the ask wait; a re-press after 250 ms is sent again', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const sent = [];
    const c = powerCard(desk, (m) => { sent.push(withoutAsk(m)); return true; }, { ...POWER_RIG, clock: () => 0, later: () => 0 });
    c.hello(HELLO);
    c.frame(liveFrame(P('on'), ON));
    const stop = byLabel(c.root, 'E-stop');
    stop.dispatchEvent(new Event('click'));
    assert.equal(sent.length, 1, 'the first press is sent');
    fk.advance(300);
    stop.dispatchEvent(new Event('click')); // a deliberate second press, after stopRepeat (250 ms): sent again, not dropped
    assert.equal(sent.length, 2, 'a re-press after 250 ms is sent');
    assert.ok(![c.root, ...c.root.querySelectorAll("*")].some((n) => n.textContent?.includes('no answer from the host')), 'no cue while the ask runs');
    fk.advance(2100);
    assert.ok([c.root, ...c.root.querySelectorAll("*")].some((n) => n.textContent === CUE('E-stop')), 'the cue shows after the ask wait');
    assert.ok(!locked(stop), 'the E-stop stays pressable (no busy label)');
  } finally { restore(); }
});

test('E-stop: a stopped frame cannot confirm it; its own board reply confirms it', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c, sent } = card();
    c.frame(liveFrame(P('on'), ON));
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    assert.deepEqual(sent, [{ type: 'power', action: 'stop' }]);
    fk.advance(100);
    const f = frameOf('stopped');
    inflight.arrive(f); inflight.frame(f); c.frame(liveFrame(P('stopped'), ON));
    assert.equal(inflight.get('power.stop').state, 'asking');
    inflight.reply('power.stop', inflight.get('power.stop').ask);
    fk.advance(2500);
    assert.equal(inflight.get('power.stop').state, 'shown');
    assert.equal(alertText(c.root), '', 'a successful E-stop is not said unanswered');
  } finally { restore(); }
});

test('E-stop: the timeout cue stays through a stopped frame until its matching reply', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c } = card();
    c.frame(liveFrame(P('on'), ON));
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(c.root), CUE('E-stop'), 'the cue is in an role=alert node');
    const polite = [c.root, ...c.root.querySelectorAll("*")].filter((n) => n.nodeType !== 3 && n.getAttribute?.('role') !== 'alert' && n.textContent === CUE('E-stop'));
    assert.deepEqual(polite, [], 'the polite status line never carries it');
    const f = frameOf('stopped');
    inflight.arrive(f); inflight.frame(f); c.frame(liveFrame(P('stopped'), ON));
    assert.equal(inflight.get('power.stop').state, 'timeout', 'a late frame is not the board reply');
    assert.equal(alertText(c.root), CUE('E-stop'));
    inflight.reply('power.stop', inflight.get('power.stop').ask);
    assert.equal(alertText(c.root), '', 'the matching late reply clears the cue');
  } finally { restore(); }
});

test('E-stop: a frame received before the press confirms nothing (its stamp is not after the press); the dead socket still shows the cue', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c } = card();
    c.frame(liveFrame(P('on'), ON));
    const pre = frameOf('stopped');
    inflight.arrive(pre); // received before the press, handed on after it (playout holds frames)
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    fk.advance(100);
    inflight.frame(pre);
    assert.equal(inflight.get('power.stop').state, 'asking', 'a pre-press frame does not confirm the press');
    fk.advance(2500);
    assert.equal(alertText(c.root), CUE('E-stop'), 'the dead socket: the cue');
  } finally { restore(); }
});

test('reconnect during an unanswered E-stop keeps the cue through a stopped frame', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c } = card();
    c.frame(liveFrame(P('on'), ON));
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(c.root), CUE('E-stop'), 'the cue, before the reconnect');
    inflight.clear(); // a hello: the new session's answers never come for the old asks
    assert.equal(alertText(c.root), CUE('E-stop'), 'the cue persists across the reconnect: the stop is still unconfirmed');
    const f = frameOf('stopped');
    inflight.arrive(f); inflight.frame(f); c.frame(liveFrame(P('stopped'), ON));
    assert.equal(alertText(c.root), CUE('E-stop'), 'a stopped frame after reconnect does not answer this Stop');
  } finally { restore(); }
});

// B1: the cue survives a re-press. It says the stop is unconfirmed; a re-press (asking again) does not clear it, only a shown answer does
test('E-stop: timeout then re-press keeps the cue until that press receives its board reply', () => {
  const fk = fakeClock(), restore = inflight.useClock(fk);
  try {
    const { c, sent } = card();
    c.frame(liveFrame(P('on'), ON));
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    fk.advance(2500);
    assert.equal(alertText(c.root), CUE('E-stop'), 'the cue after the ask wait');
    fk.advance(300); // past stopRepeat: a deliberate re-press is sent again
    byLabel(c.root, 'E-stop').dispatchEvent(new Event('click'));
    assert.equal(sent.length, 2, 'the re-press is sent');
    assert.equal(inflight.get('power.stop').state, 'asking', 'the re-press asks again');
    assert.equal(alertText(c.root), CUE('E-stop'), 'the re-press does not clear the cue: the stop is still unconfirmed');
    const f = frameOf('stopped');
    inflight.arrive(f); inflight.frame(f); c.frame(liveFrame(P('stopped'), ON));
    assert.equal(alertText(c.root), CUE('E-stop'), 'the stopped frame does not answer the new press');
    inflight.reply('power.stop', inflight.get('power.stop').ask);
    assert.equal(alertText(c.root), '', 'the matching reply clears the cue');
  } finally { restore(); }
});

test('an actuator\'s fault word is said on a tap (a finger never sees the title), and its cell outlives the frames under it', () => {
  const { c } = card();
  const frame = () => c.frame(liveFrame({ ...P('fault'), drives: ['on', 'tripped'] }));
  frame();
  const cell = c.root.querySelectorAll('.actcell')[1];
  frame();
  cell.dispatchEvent(new Event('click'));
  assert.match(document.body.querySelector('.why').textContent, /safety stop$/);
});

test('Park waits for a machine a frame says is on: no frame, no motors and drives off all hold it, with no gate from the page', () => {
  const { c } = card();
  const park = byLabel(c.root, 'Park');
  assert.equal(locked(park), true, 'nothing reported yet');
  c.frame(liveFrame(P('on'), ON));
  assert.equal(locked(park), false);
  for (const state of ['off', 'offline']) {
    c.frame(liveFrame(P(state), ON));
    assert.equal(locked(park), true, state);
  }
  c.forget();
  assert.equal(locked(park), true, 'the line went down');
});
