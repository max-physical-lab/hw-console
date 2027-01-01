import test from 'node:test';
import assert from 'node:assert/strict';
import { install } from './viewcube-dom.mjs';
install();
const { positionPanels } = await import('../hwc/web/operator/position/panels.js');

test('position panels bind named active joints and render host feedback across reconnects', () => {
  const bodies = {}, sent = [];
  const desk = {add: ({id}) => ({body: bodies[id] = document.createElement('div')})};
  const panels = positionPanels(desk, m => sent.push(m));
  const hello = {controls: [
    {name:'turn', joint:'a', unit:'rad', min:-1, max:1},
    {name:'travel', joint:'b', unit:'mm', min:-3, max:3},
  ]};
  panels.onHello(hello);
  panels.onHello(hello);
  const inputs = bodies.targets.querySelectorAll('input[type=range]');
  assert.equal(inputs.length, 2);
  const frame = {t:2, power:'on', paused:false, target:[0,1], actual:[0,0.8]};
  panels.onFrame(frame);
  assert.match(bodies.tracking.textContent, /0\.800/);
  assert.match(bodies.now.textContent, /0\.200 mm/);
  inputs[0].value = '0.3';
  inputs[0].dispatchEvent(new Event('input'));
  assert.deepEqual(sent, [{type:'targets', q:{a:0.3,b:1}}]);
  panels.onFrame({...frame,power:'off'});
  assert.ok(inputs[0].disabled);
});
