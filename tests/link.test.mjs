// operator/link.js: the line's silence watchdog counts from the hello (a host builds its session for seconds first) and
// is off while frames are not due (paused); frames and other messages reach the pacer in the order the host sent them.
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { makeLink } from '../hwc/web/operator/link.js';

const G = /** @type {any} */ (globalThis);
G.location = { protocol: 'http:', host: 'test' };
const rafQ = [];
const raf = (fn) => rafQ.push(fn);
let t = 0;
const sockets = [];
class FakeSocket {
  onopen = null; onmessage = null; onclose = null; closed = false;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  say(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  close() { this.closed = true; this.readyState = 2; }
  send(s) { this.sent.push(JSON.parse(s)); }
}
const open = /** @type {any} */ ((url) => new FakeSocket(url));
const tick = (ms) => { t += ms; mock.timers.tick(ms); };

// a pacer that keeps frames and messages in one queue, drawn when ticked: the order is the test's subject
function queuePacer(log) {
  return (deliver) => {
    let q = [];
    return {
      push: (f) => q.push(f),
      tick() { while (q.length) { const x = q.shift(); if (x.run) x.run(); else deliver(x); } return false; },
      after: (fn) => (q.length ? q.push({ run: fn }) : fn()),
      flush() { log.push('flush'); },
      reset() { q = []; log.push('reset'); },
    };
  };
}

test('the watchdog starts at the hello: silence before it is the host building its session', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    sockets.length = 0;
    const states = [];
    makeLink({ open, raf, now: () => t, onState: (s) => states.push(s) });
    sockets[0].open();
    tick(30000); // seconds of build, no message: not a dead line
    assert.deepEqual(states, ['up']);
    assert.equal(sockets.length, 1);
    sockets[0].say({ type: 'hello' });
    tick(3000);
    sockets[0].say({ type: 'frame', paused: false });
    tick(3500); // 3.5 s since the frame: within SILENT_MS
    assert.deepEqual(states, ['up']);
    tick(1000);
    assert.deepEqual(states, ['up', 'down']); // 4.5 s silent with frames due: dropped
    assert.ok(sockets[0].closed);
    tick(1000);
    assert.equal(sockets.length, 2, 'redialled after RETRY_MS');
  } finally {
    mock.timers.reset();
  }
});

test('a paused host sends no frames on purpose: its silence is not a dead line', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    sockets.length = 0;
    const states = [];
    makeLink({ open, raf, now: () => t, onState: (s) => states.push(s) });
    sockets[0].open();
    sockets[0].say({ type: 'hello' });
    sockets[0].say({ type: 'frame', paused: true });
    tick(60000);
    assert.deepEqual(states, ['up']);
    sockets[0].say({ type: 'frame', paused: false });
    tick(5000);
    assert.deepEqual(states, ['up', 'down'], 'frames due again: the silence counts');
  } finally {
    mock.timers.reset();
  }
});

test('a line that never opened says so on the next state; one that was up says it went away', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    sockets.length = 0;
    const downs = [];
    makeLink({ open, raf, now: () => t, onState: (s, ever) => { if (s === 'down') downs.push(ever); } });
    sockets[0].onclose(); // refused before it opened
    assert.deepEqual(downs, [false]);
    tick(1000);
    sockets[1].open();
    sockets[1].onclose();
    tick(1000);
    sockets[2].onclose(); // redial failed: it had been up
    assert.deepEqual(downs, [false, true, true]);
  } finally {
    mock.timers.reset();
  }
});

test('frames and other messages go through the pacer in the order the host sent them; a throw costs its own message', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  rafQ.length = 0; // earlier tests' lines ask too
  const log = [], errs = console.error;
  console.error = () => {};
  try {
    sockets.length = 0;
    makeLink({ open, raf, now: () => t, playout: queuePacer(log),
      onFrame: (f) => log.push(`frame ${f.i}`), onMessage: (m) => { log.push(`msg ${m.type}`); if (m.type === 'boom') throw new Error('x'); },
      onHello: () => log.push('hello') });
    const s = sockets[0];
    s.open();
    s.say({ type: 'hello' });
    s.say({ type: 'frame', i: 1, paused: false });
    s.say({ type: 'planned' });
    s.say({ type: 'boom' });
    s.say({ type: 'frame', i: 2, paused: false });
    s.say({ type: 'refused' });
    rafQ.splice(0).forEach((f) => f());
    assert.deepEqual(log, ['reset', 'hello', 'frame 1', 'msg planned', 'msg boom', 'frame 2', 'msg refused']);
  } finally {
    console.error = errs;
    mock.timers.reset();
  }
});

test('a hidden tab: frames and messages as they come, no pacer; the pacer is flushed when the tab hides', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const log = [], listeners = [];
  G.document = { hidden: true, addEventListener: (_e, f) => listeners.push(f) };
  try {
    sockets.length = 0;
    makeLink({ open, raf, now: () => t, playout: queuePacer(log), onFrame: (f) => log.push(`frame ${f.i}`), onMessage: (m) => log.push(m.type) });
    const s = sockets[0];
    s.open();
    s.say({ type: 'frame', i: 1, paused: false });
    s.say({ type: 'refused' });
    G.document.hidden = false;
    s.say({ type: 'frame', i: 2, paused: false });
    listeners.forEach((f) => f());
    assert.deepEqual(log.filter((x) => x !== 'reset').slice(0, 2), ['frame 1', 'refused']);
    G.document.hidden = true;
    listeners.forEach((f) => f());
    assert.ok(log.includes('flush'));
  } finally {
    delete G.document;
    mock.timers.reset();
  }
});

test('send is refused (false, nothing sent) while the line is down, and sends JSON while up', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    sockets.length = 0;
    const link = makeLink({ open, raf, now: () => t });
    assert.equal(link.send({ type: 'mode' }), false);
    assert.equal(link.up(), false);
    const s = sockets[0];
    s.open();
    assert.equal(link.send({ type: 'mode', mode: 'idle' }), true);
    assert.deepEqual(s.sent, [{ type: 'mode', mode: 'idle' }]);
  } finally {
    mock.timers.reset();
  }
});

test('retarget drops the old line (nothing of it is handed on), says moving, and dials the new host at once, once', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    sockets.length = 0;
    const log = [], states = [], hellos = [];
    const line = makeLink({ url: 'ws://h:1/ws', open, raf, playout: queuePacer(log), onHello: (m) => hellos.push(m.n), onState: (s) => states.push(s) });
    sockets[0].open();
    sockets[0].say({ type: 'hello', n: 1 });
    sockets[0].onclose?.(); // the old host went down: a redial is pending
    line.retarget('ws://h:2/ws');
    assert.equal(line.url(), 'ws://h:2/ws');
    assert.deepEqual(states, ['up', 'down', 'moving']);
    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].url, 'ws://h:2/ws');
    assert.ok(log.includes('reset'));
    tick(5000); // the redial the drop scheduled does not dial a third line
    assert.equal(sockets.length, 2);
    sockets[1].open();
    sockets[1].say({ type: 'hello', n: 2 });
    assert.deepEqual(hellos, [1, 2]);
    line.retarget('ws://h:1/ws'); // an up line: closed, its late messages ignored
    assert.ok(sockets[1].closed);
    sockets[1].say({ type: 'hello', n: 99 });
    assert.deepEqual(hellos, [1, 2]);
    assert.equal(sockets[2].url, 'ws://h:1/ws');
  } finally { mock.timers.reset(); }
});
