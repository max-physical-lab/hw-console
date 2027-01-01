// The page's bus (hwc/web/control/bus.js): stages run in order, a stage in registration order; the frame's stages are the
// page's order (the gate before the refusals and the adoption); hello and frame keep their own lists. Also ui.js put and the
// policy's arming time. A machine's own registrations are its own test.
import assert from 'node:assert/strict';
import test from 'node:test';
import './toy.mjs';

const { makeBus, busFrom, FRAME, HELLO } = await import('../hwc/web/control/bus.js');
const { ARM_MS, put } = await import('../hwc/web/control/ui.js');
const { policy } = await import('../hwc/web/control/policy.js');

test('a frame runs its stages in order, and a stage in registration order', () => {
  const bus = makeBus(), log = [];
  bus.add('late-pose', { frame: [FRAME.pose, () => log.push('late-pose')] });
  bus.add('power', { frame: [FRAME.power, () => log.push('power')] });
  bus.add('pose-b', { frame: [FRAME.pose, () => log.push('pose-b')] });
  bus.add('ball', { frame: [FRAME.props, () => log.push('ball')] });
  bus.frame({});
  assert.deepEqual(log, ['power', 'late-pose', 'pose-b', 'ball']);
});

test('hello and frame are two lists: a hello step never runs on a frame, and the other way round', () => {
  const bus = makeBus(), log = [];
  bus.add('h', { hello: [HELLO.page, (m) => log.push(['hello', m.k])] });
  bus.add('f', { frame: [FRAME.lease, (f) => log.push(['frame', f.k])] });
  bus.hello({ k: 1 });
  bus.frame({ k: 2 });
  assert.deepEqual(log, [['hello', 1], ['frame', 2]]);
});

test('the frame stages are the page order: power, lease, mode, pause, gate, refusals, world, sim, pose, props, instruments', () => {
  const order = ['power', 'lease', 'mode', 'pause', 'gate', 'refusals', 'world', 'sim', 'pose', 'props', 'instruments'];
  const stages = order.map((k) => FRAME[k]);
  assert.deepEqual(stages, [...stages].sort((a, b) => a - b));
  assert.equal(new Set(stages).size, stages.length);
  assert.ok(HELLO.page < HELLO.gate);
});

test('the gate runs before the refusals and the adoption, which read what it set', () => {
  assert.ok(FRAME.gate < FRAME.refusals && FRAME.gate < FRAME.pose);
});

test('policy.notice.arm is the kit\'s ARM_MS (the two-press window), so a press arms for the same time on the page and in the kit', () => {
  assert.equal(policy.notice.arm, ARM_MS);
});

test('put writes a node text only when it changes', () => {
  let sets = 0;
  const node = { _t: '', set textContent(v) { sets += 1; this._t = v; }, get textContent() { return this._t; } };
  put(node, 'a');
  put(node, 'a');
  put(node, 'b');
  assert.equal(sets, 2);
});

test('busFrom throws on a missing step, an undeclared step, an unknown stage, no stage, or a duplicate', () => {
  const noop = () => {};
  assert.throws(() => busFrom([{ name: 'a', hello: 'page' }], {}), /a has no hello step/);
  assert.throws(() => busFrom([{ name: 'a', hello: 'page' }], { a: { hello: noop, frame: noop } }), /a\.frame is not declared/);
  assert.throws(() => busFrom([{ name: 'a', hello: 'nope' }], { a: { hello: noop } }), /at no stage nope/);
  assert.throws(() => busFrom([{ name: 'a' }], { a: {} }), /declares no stage/);
  assert.throws(() => busFrom([{ name: 'a', hello: 'page' }], { a: { hello: noop }, b: {} }), /steps\.b is empty/, 'an empty steps entry is an error');
  assert.throws(() => busFrom([{ name: 'a', hello: 'page' }, { name: 'a', hello: 'page' }], { a: { hello: noop } }), /declared twice/);
});

test('a recording plays through the same steps: its frames go to the view steps only, and the live frames skip them meanwhile', () => {
  const log = [];
  const units = [{ name: 'power', frame: 'power' }, { name: 'adopt', frame: 'pose' }, { name: 'kin', frame: 'pose', view: true },
    { name: 'gate', frame: 'gate' }, { name: 'readouts', frame: 'instruments', view: true }];
  const bus = busFrom(units, Object.fromEntries(units.map((u) => [u.name, { frame: (f) => log.push(`${f.src}:${u.name}`) }])));
  bus.play(true);
  bus.show({ src: 'rec' });
  bus.frame({ src: 'live' });
  assert.deepEqual(log.filter((x) => x.startsWith('rec')), ['rec:kin', 'rec:readouts'], 'a recording\'s frame: the view steps, in the page\'s order');
  assert.deepEqual(log.filter((x) => x.startsWith('live')), ['live:power', 'live:gate', 'live:adopt'], 'a live frame skips the view steps while a recording plays, and runs the rest');
  log.length = 0;
  bus.play(false);
  bus.frame({ src: 'live' });
  assert.ok(log.includes('live:kin') && log.includes('live:readouts'), 'a recording over: the live frame draws again');
});
