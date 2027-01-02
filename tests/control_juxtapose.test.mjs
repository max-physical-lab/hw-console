// Both machines on one screen (hwc/web/control/juxtapose/): distance 0 is one place, both are drawn at one moment whatever their
// clocks and delays, the second line is never written, off means no line, and an old picture looks old.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { install } from '../hwc/web/test-dom.mjs';

const win = install();
globalThis.MutationObserver = (win ?? globalThis.window).MutationObserver;
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.location = new URL('http://h:8730/control.html');
const saved = new Map();
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };

document.documentElement.style.setProperty('--stage-simghost', '#f0a35e'); // the sheet's token
const { juxtapose } = await import('../hwc/web/control/juxtapose/index.js');

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const still = { R: I, t: [0, 0, 0] };
const HELLO = { type: 'hello', proto: 'hwc/1', robot: 'toy', robot_hash: 'a', joints: ['j'], kind: 'sim' };

/** the page: one part that stands (`post`) and one that slides 100 mm per unit of q (`arm`) */
function page(o = {}) {
  const part = () => new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial());
  const byId = new Map([['post', part()], ['arm', part()]]);
  const root = new THREE.Group();
  root.add(...byId.values());
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.set(100, -200, 100);
  const v = { THREE, scene, camera, target: new THREE.Vector3(), homeView: [-60, 25, 900], render() {}, addPass() {},
    stage: { ground: new THREE.Group(), watchTheme() {} } };
  const drawn = { fk: (q) => ({ place: new Map([['post', still], ['arm', { R: I, t: [100 * (q?.[0] ?? 0), 0, 0] }]]) }) };
  const sockets = [];
  const open = (url) => {
    const s = { url, sent: [], closed: false, send: (x) => s.sent.push(x), close() { s.closed = true; s.onclose?.(); },
      say: (m) => s.onmessage({ data: JSON.stringify(m) }) };
    sockets.push(s);
    return s;
  };
  const clock = { t: 10_000 };
  const both = juxtapose({ v, parts: { root, byId }, drawn }, { here: { port: () => 8730, origin: () => '' }, open, now: () => clock.t,
    came: (f) => f.came, hubs: async () => ({ hubs: [{ name: 'sim', port: 8730, up: true }, { name: 'real', port: 8731, up: true }] }), ...o });
  const group = () => scene.children.find((c) => c.name === 'juxtapose');
  return { both, sockets, clock, group, arm: () => group().children[1], tick: () => new Promise((r) => setTimeout(r, 0)) };
}

async function running(d, o) {
  saved.clear();
  saved.set('hwc.juxtapose', JSON.stringify({ d }));
  const p = page(o);
  p.both.hello(HELLO);
  p.both.set(true);
  await p.tick();
  p.sockets[0].say(HELLO);
  return p;
}
const frame = (w, q, extra = {}) => ({ type: 'frame', w, q: [q], mode: 'idle', paused: false, ...extra });

test('off there is no line; on there is one; off again it is closed and stays closed', async () => {
  saved.clear();
  const p = page();
  p.both.hello(HELLO);
  p.both.frame(frame(1, 0));
  await p.tick();
  assert.equal(p.sockets.length, 0);
  assert.equal(p.group(), undefined, 'no geometry either');
  p.both.set(true);
  await p.tick();
  assert.equal(p.sockets.length, 1);
  p.both.set(false);
  assert.equal(p.sockets[0].closed, true);
  assert.equal(p.group(), undefined);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(p.sockets.length, 1, 'no redial');
});

test('the second line is read only: nothing is sent, and it never says it is a person\'s page', async () => {
  const p = await running(1);
  const s = p.sockets[0];
  p.both.frame(frame(1, 0));
  s.say(frame(50, 0.2));
  s.say({ ...HELLO, robot_hash: 'b' });
  s.say({ type: 'error', message: 'x' });
  p.both.set(false);
  assert.deepEqual(s.sent, []);
  assert.equal(s.url, 'ws://h:8731/ws');
});

test('distance 0 puts the second machine in the very place of the first, and draws only what differs', async () => {
  const p = await running(0);
  const [post, arm] = [() => p.group().children[0], p.arm];
  p.both.frame(frame(1, 0.3));
  p.sockets[0].say(frame(900, 0.3));
  assert.deepEqual(p.group().position.toArray(), [0, 0, 0]);
  assert.equal(arm().matrix.elements[12], 30);
  assert.deepEqual([post().visible, arm().visible], [false, false], 'two that agree look like one');
  p.sockets[0].say(frame(900.05, 0.31)); // 1 mm
  assert.deepEqual([post().visible, arm().visible], [false, true]);
});

test('both are drawn at the same moment, whatever their clocks, delays and rates', async () => {
  const p = await running(0);
  const s = p.sockets[0];
  const q = (ms) => ms / 1000; // one motion, by the page's clock
  // theirs: another clock, 5 ms on the way, 20 Hz. Own: 15 ms on the way, 50 Hz, shown 100 ms after it was sent
  for (let sent = 10_000; sent <= 10_600; sent += 10) {
    p.clock.t = sent + 5;
    if (sent % 50 === 0) s.say(frame(7000 + sent / 1000, q(sent)));
    const shown = sent - 100;
    if (sent >= 10_100 && sent % 20 === 0) p.both.frame(frame(300 + shown / 1000, q(shown), { came: shown + 15 }));
  }
  // the offsets hold each line's quickest way (5 and 15 ms): the 10 ms between them is what a read-only page cannot know
  const drawn = p.arm().matrix.elements[12] / 100;
  assert.ok(Math.abs(drawn - q(10_500 + 10)) < 0.002, `drawn ${drawn}`);
});

test('a lost or silent machine looks old, and comes back', async () => {
  const p = await running(1.2);
  const s = p.sockets[0], status = () => p.both.strip.querySelector('.jux-status').textContent;
  s.say(frame(1, 0.5));
  const worn = () => [p.arm().material.userData.tint.value, p.arm().material.opacity];
  assert.deepEqual(worn(), [0, 1], 'apart: its own materials, opaque');
  assert.match(status(), /^REAL: connected/);
  p.clock.t += 5000;
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(p.both.peek().state, 'old');
  assert.match(status(), /old picture.* 5 s/);
  assert.deepEqual(worn(), [1, 0.35]);
  assert.equal(p.arm().material.userData.color.getHexString(), '808080');
  s.say(frame(6, 0.5));
  assert.deepEqual(worn(), [0, 1]);
  s.onclose();
  assert.equal(p.both.peek().state, 'lost');
  assert.match(status(), /lost/);
  assert.deepEqual(worn(), [1, 0.35]);
  p.both.set(false);
});

test('framed by the IPv6 spelling, a hub of older software is said to be one and never dialled', async () => {
  const was = globalThis.location;
  globalThis.location = new URL('http://[::ffff:100.1.1.1]:8730/control.html');
  try {
    saved.clear();
    const p = page();
    p.both.hello(HELLO);
    p.both.set(true);
    await p.tick();
    assert.equal(p.sockets.length, 0);
    assert.equal(p.both.strip.querySelector('.jux-status').textContent, 'REAL: older software, not shown');
    p.both.set(false);
  } finally {
    globalThis.location = was;
  }
});
