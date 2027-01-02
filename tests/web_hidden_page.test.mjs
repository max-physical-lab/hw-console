// A page the app shell has behind another one (shell/embed.js) sends nothing that moves the machine (operator/link.js), and lets go of
// what a hand holds as it leaves (blur), while it may still say so.
import assert from 'node:assert/strict';
import test from 'node:test';

const parent = { postMessage() {} };
const win = Object.assign(new EventTarget(), { parent, name: '', requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
const G = /** @type {any} */ (globalThis);
G.window = win;
G.location = new URL('http://h:8730/control.html?embed=1');
G.document = { documentElement: { dataset: {} }, addEventListener() {}, hidden: false };
const { makeLink } = await import('../hwc/web/operator/link.js');

const verbs = [{ type: 'jog', drives: true }, { type: 'power', action: 'stop', drives: true, stop: true }, { type: 'power', action: 'enable', drives: true }, { type: 'runs', action: 'list' }];
const fromShell = (on) => win.dispatchEvent(Object.assign(new Event('message'), { source: parent, data: { hwc: 'shell', type: 'show', on } }));

test('a hidden page moves nothing; a stop and a read still go', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sent = [];
  const socket = { readyState: 1, send: (s) => sent.push(JSON.parse(s)), close() {} };
  const link = makeLink({ url: 'ws://h/ws', open: () => /** @type {any} */ (socket) });
  socket.onopen();
  socket.onmessage({ data: JSON.stringify({ type: 'hello', verbs }) });
  const jog = { type: 'jog', rate: [1] };
  win.addEventListener('blur', () => link.send({ type: 'jog', rate: [0] }));
  assert.equal(link.send(jog), true);
  fromShell(false);
  assert.deepEqual(sent.map((m) => m.rate), [[1], [0]], 'the let-go went before the page went behind');
  sent.length = 0;
  assert.equal(link.send(jog), false);
  assert.equal(link.send({ type: 'power', action: 'enable' }), false);
  assert.equal(link.send({ type: 'power', action: 'stop' }), true);
  assert.equal(link.send({ type: 'runs', action: 'list' }), true);
  fromShell(true);
  assert.equal(link.send(jog), true);
  assert.deepEqual(sent.map((m) => [m.type, m.action]), [['power', 'stop'], ['runs', 'list'], ['jog', undefined]]);
});
