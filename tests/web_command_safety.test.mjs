// What protects a command on a shared page (hwc/web): a locked button says why on the press, a line that is down locks the host's
// commands, a finger scrolling over a slider commands nothing, a held key lets go however its key-up is lost.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { install } from '../hwc/web/test-dom.mjs';

const win = install();
const { button, lockNode, slider } = await import('../hwc/web/ui/index.js');
const { makeBar } = await import('../hwc/web/operator/bar.js');
const { holdKeys } = await import('../hwc/web/operator/keys.js');

const point = (node, type, o = {}) => {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { pointerType: 'touch', clientX: 0, clientY: 0, ...o });
  node.dispatchEvent(e);
};

test('a press on a locked button runs nothing and says why', () => {
  let ran = 0;
  const b = button('Go', () => ran++);
  document.body.append(b);
  lockNode(b, 'Power is off');
  b.click();
  assert.equal(ran, 0);
  assert.equal(document.querySelector('.why').textContent, 'Power is off');
});

test('with the line down the host commands are locked and the page\'s own view buttons are not; up again unlocks them', () => {
  const sent = [];
  const bar = makeBar(document.body, { title: 't', send: (m) => sent.push(m) });
  bar.hello({ modes: [], power: 'on' });
  let viewed = 0;
  bar.opt(bar.section('VIEW'), 'Home', () => viewed++);
  const press = (label) => [...bar.root.querySelectorAll('button')].find((b) => b.textContent === label).click();
  bar.link(false);
  for (const label of ['Pause', 'Reset', '1×', 'Power off', 'Home']) press(label);
  assert.deepEqual([sent, viewed], [[], 1]);
  assert.equal(document.body.dataset.link, 'down');
  bar.link(true);
  press('Power off');
  assert.deepEqual(sent, [{ type: 'power', action: 'release' }]);
});

test('a finger that scrolls over a slider commands nothing and leaves it; a sideways drag and a tap do', () => {
  const got = [];
  const s = slider({ label: 'x', min: 0, max: 10, step: 1, value: 2, onInput: (x) => got.push(x), onChange: (x) => got.push(-x) });
  document.body.append(s.root);
  const drag = (to) => { s.range.value = String(to); s.range.dispatchEvent(new Event('input', { bubbles: true })); };
  point(s.range, 'pointerdown');
  drag(9);
  point(s.range, 'pointermove', { clientX: 2, clientY: 40 });
  point(s.range, 'pointercancel');
  assert.deepEqual([got, s.get(), s.range.value], [[], 2, '2']);
  point(s.range, 'pointerdown');
  drag(7);
  point(s.range, 'pointermove', { clientX: 20, clientY: 1 });
  assert.deepEqual(got, [7]);
  point(s.range, 'pointerup');
  point(s.range, 'pointerdown');
  drag(4); // a tap
  point(s.range, 'pointerup');
  s.range.dispatchEvent(new Event('change'));
  assert.deepEqual(got, [7, 4, -4]);
  point(s.range, 'pointerdown');
  drag(9);
  point(s.range, 'pointerup', { clientY: 60 }); // a quick swipe that Safari ends with pointerup, not pointercancel
  s.range.dispatchEvent(new Event('change'));
  assert.deepEqual([got, s.range.value], [[7, 4, -4], '4']);
});

test('a held key lets go when the tab hides or a command key goes down', () => {
  const seen = [];
  holdKeys({ w: { v: 1 } }, (a) => seen.push(a.v));
  const key = (type, k) => window.dispatchEvent(Object.assign(new Event(type), { key: k }));
  key('keydown', 'w');
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new Event('visibilitychange'));
  key('keydown', 'w');
  key('keydown', 'Meta');
  assert.deepEqual(seen, [1, 0, 1, 0]);
});

test('a phone\'s Stop is at the foot of the screen, presses the desk\'s Stop and shows what an unanswered one says', async () => {
  const { stopDock } = await import('../hwc/web/control/win/stopdock.js');
  const desk = document.createElement('div');
  assert.equal(stopDock(desk), null);
  let stops = 0;
  desk.append(button('E-stop', () => stops++, { variant: 'danger', attrs: { 'data-stop': '' } }));
  const dock = stopDock(desk);
  dock.root.querySelector('button').click();
  assert.equal(stops, 1);
  assert.equal(dock.root.querySelector('button').textContent, 'E-stop');
});
