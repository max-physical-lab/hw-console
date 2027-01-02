// The endless axis: the dial asks for unwrapped angles (short way for a press, as far as dragged, whole turns), and the panel
// shows any number of axes, endless and with ends.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../hwc/web/node-resolve.mjs';
import { install } from '../hwc/web/test-dom.mjs';

install();
const { turnDial } = await import('../hwc/web/ui/turndial.js');
const { axesPanel } = await import('../hwc/web/control/panels/axes.js');

// the face is 100 px at the origin: point(d) is where the direction d (0 up, clockwise) touches it
const point = (d) => ({ button: 0, pointerId: 1, clientX: 50 + 40 * Math.sin((d * Math.PI) / 180), clientY: 50 - 40 * Math.cos((d * Math.PI) / 180) });
function made() {
  const asked = [], dial = turnDial({ label: 'pan', onTurn: (v) => asked.push(v) });
  const face = dial.root.querySelector('[role=spinbutton]');
  dial.root.querySelector('svg').getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  const fire = (type, init) => face.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), init));
  return { asked, dial, face, fire };
}

test('a press goes the short way from the target, across the turn boundary', () => {
  const { asked, dial, fire } = made();
  dial.set(0, 710); // two turns less 10°
  fire('pointerdown', point(10));
  assert.deepEqual(asked, [730]);
});

test('a drag goes on for as many turns as it goes round, and a reading meanwhile does not take the aim back', () => {
  const { asked, dial, fire } = made();
  dial.set(0, 0);
  fire('pointerdown', point(0));
  for (let d = 90; d <= 450; d += 90) {
    fire('pointermove', point(d));
    dial.set(5, 0);
  }
  fire('pointerup', point(450));
  assert.equal(asked.at(-1), 450);
});

test('a whole turn by button and key; a locked or unread dial asks nothing', () => {
  const { asked, dial, face, fire } = made();
  fire('pointerdown', point(90));
  assert.deepEqual(asked, []);
  dial.set(20);
  dial.root.querySelectorAll('button')[0].click();
  fire('keydown', { key: 'PageUp' });
  assert.deepEqual(asked, [-340, 20]);
  dial.lock('Power is off');
  fire('keydown', { key: 'ArrowRight' });
  dial.root.querySelectorAll('button')[1].click();
  assert.equal(asked.length, 2);
  assert.equal(face.getAttribute('aria-disabled'), 'true');
});

test('a tilt arc: a degree is a degree from zero, counted the other way, never past its ends; typed, wheeled and keyed', () => {
  const asked = [], dial = turnDial({ label: 'tilt', min: -35, max: 80, zero: 90, ccw: true, onTurn: (v) => asked.push(v) });
  const face = dial.root.querySelector('[role=spinbutton]'), box = dial.root.querySelector('input');
  dial.root.querySelector('svg').getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  const fire = (type, init) => face.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), init));
  dial.set(0);
  fire('pointerdown', point(60)); // 30° above level
  fire('pointerup', point(60));
  fire('pointerdown', point(270)); // behind: the nearer end
  fire('pointerup', point(270));
  fire('keydown', { key: 'Home' });
  box.value = '12.34';
  box.dispatchEvent(new Event('change'));
  assert.deepEqual(asked, [30, 80, -35, 12.3]);
  box.value = '999';
  box.dispatchEvent(new Event('input'));
  box.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(box.value, '12.3', 'Escape drops what was typed');
  assert.equal(dial.root.querySelectorAll('button').length, 0);
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => null });
  fire('wheel', { deltaY: -100, deltaX: 0 });
  assert.equal(asked.length, 4, 'a wheel passing over does nothing');
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => face });
  fire('wheel', { deltaY: -100, deltaX: 0 });
  assert.equal(asked.at(-1), 13.3);
  delete document.activeElement;
});

test('the panel: any number of axes, a a dial each, an arc for one with ends, words only for a fault', () => {
  const body = document.createElement('div'), asked = [];
  let read = null;
  const axes = [{ name: 'a', endless: true }, ...Array.from({ length: 5 }, (_, i) => ({ name: `b${i}`, min: -90, max: 90 }))];
  axesPanel(body, { data: { subscribe: (f) => { read = f; } }, axes, onTarget: (i, v) => asked.push([i, v]) });
  read({ q: [725, 0, 10, 20, 30, 40], fault: ['', '', 'not responding'] });
  assert.equal(body.querySelectorAll('[role=spinbutton]').length, 6);
  assert.equal(body.querySelectorAll('circle.turn-ring').length, 1);
  assert.match(body.textContent, /5\.0°.*\+2 turns/);
  assert.equal(body.textContent.match(/not responding/g).length, 1);
  const input = body.querySelectorAll('input.turn-type')[5];
  input.value = '120';
  input.dispatchEvent(new Event('change'));
  assert.deepEqual(asked, [[5, 90]]);
});

test('why no target may be set is said once for the window, not once per axis', () => {
  const body = document.createElement('div');
  let read = null;
  axesPanel(body, { data: { subscribe: (f) => { read = f; } }, axes: [{ name: 'a', endless: true }, { name: 'b', endless: true }, { name: 'c' }], onTarget: () => {} });
  read({ q: [0, 0, 0], lock: 'Power is off' });
  assert.equal(body.textContent.split('Power is off').length - 1, 1);
});
