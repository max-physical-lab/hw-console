// The replay page's start (hwc/web/replay/page.js) under happy-dom: a boot that fails or a page without its parts removes the
// loading veil and writes the failure to #sys-status before anything throws; the run list is checked for its shape (an array of
// { name, label }; entries that do not conform are skipped and counted); a frame that throws during playback stops it and says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import * as THREE from 'three';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
/** @type {Array<(ms: number) => void>} */
const queue = [];
globalThis.requestAnimationFrame = /** @type {any} */ ((cb) => { queue.push(cb); return queue.length; });
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = /** @type {any} */ (() => ({ matches: false, addEventListener() {} }));
globalThis.localStorage = win.localStorage;
globalThis.getComputedStyle = /** @type {any} */ ((el) => win.getComputedStyle(el));
globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html'));
globalThis.history = /** @type {any} */ ({ replaceState() {} });
const { startReplay } = await import('../hwc/web/replay/page.js');
const ui = await import('../hwc/web/ui/index.js');

const ROBOT = { id: 'r', joints: [{ name: 'j' }], scenes: { default: {} }, kin: { base: { kind: 'fixed' } } };
const RUN = (/** @type {Record<string, any>} */ over = {}) => ({ schema: 'hwc.run/1', robot: 'r', scene: 'default', t: [0, 1], q: [[0.1], [0.2]], ...over });
/** @type {Map<string, any>} */
const files = new Map();
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
  const body = files.get(String(url));
  if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => body };
});
const fakeBoot = async () => {
  const canvas = document.createElement('canvas');
  const v = { camera: new THREE.PerspectiveCamera(), renderer: { domElement: canvas }, target: new THREE.Vector3(), view() {}, render() {} };
  return { v, drawn: { place() {} }, robot: ROBOT, robotHash: null };
};
const page = () => {
  document.body.innerHTML = '<div id="left"><div class="stack"></div></div><div id="right"></div><div id="bottom"></div>'
    + '<div id="loading"></div><div id="sys-status" hidden></div>';
  /** @type {any} */ (document).fonts = { ready: Promise.resolve() };
  files.clear();
};
const start = (/** @type {Record<string, any>} */ o = {}) => startReplay({ boot: /** @type {any} */ (fakeBoot), ui, runs: './runs/', ...o });
const sysEl = () => /** @type {HTMLElement} */ (document.getElementById('sys-status'));
const statusEl = () => /** @type {HTMLElement} */ (document.querySelector('p[role="status"]'));
const playBtn = () => /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('button')].find((b) => /^(Play|Pause)$/.test(b.textContent ?? '')));

test('a boot that fails removes the loading veil, writes the failure to #sys-status, and then rejects', async () => {
  page();
  await assert.rejects(() => start({ boot: async () => { throw new Error('no WebGL context'); } }), /no WebGL context/);
  assert.ok(!document.getElementById('loading'), 'the veil is gone');
  assert.equal(sysEl().hidden, false);
  assert.match(sysEl().textContent ?? '', /^boot: no WebGL context/);
});

test('a page without #left removes the veil and writes the missing element to #sys-status before it throws', async () => {
  document.body.innerHTML = '<div id="loading"></div><div id="sys-status" hidden></div>';
  await assert.rejects(() => start(), /startReplay\(\): element #left is missing/);
  assert.ok(!document.getElementById('loading'), 'the veil is gone');
  assert.match(sysEl().textContent ?? '', /element #left is missing from the page/);
});

test('a page whose #left has no .stack removes the veil and writes the missing element to #sys-status', async () => {
  document.body.innerHTML = '<div id="left"></div><div id="loading"></div><div id="sys-status" hidden></div>';
  await assert.rejects(() => start(), /element \.stack is missing inside #left/);
  assert.ok(!document.getElementById('loading'), 'the veil is gone');
  assert.match(sysEl().textContent ?? '', /element \.stack is missing inside #left/);
});

test('an index that is not an array is a clear status line (tone bad), and the page starts with no runs', async () => {
  page();
  files.set('./runs/index.json', { runs: [] });
  await start();
  assert.match(statusEl().textContent ?? '', /^run list: index\.json must be an array of \{ name, label \}, got \{"runs":\[\]\}/);
  assert.equal(statusEl().className.includes('bad'), true);
});

test('index entries that are not { name, label } are skipped and counted; the rest list and open', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, 'junk', { name: '', label: 'x' }, { label: 'no name' }, { name: 'b' }]);
  files.set('./runs/a.json', RUN());
  await start();
  const options = [...document.querySelectorAll('select')[0].querySelectorAll('option')].map((o) => o.value);
  assert.deepEqual(options, ['a']);
  assert.match(statusEl().textContent ?? '', /4 run list entries skipped \(each needs \{ name, label \}\): entry 1 is "junk"/);
  assert.match(statusEl().textContent ?? '', /2 samples/);
});

test('a frame that throws during playback stops it: the button says Play, the error is in #sys-status', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', RUN());
  const ctx = await start({ onFrame: (/** @type {any} */ s) => { if (s.t > 0.5) throw new Error('frame 0.5 is bad'); } });
  playBtn().click();
  assert.equal(playBtn().textContent, 'Pause');
  ctx.player.speed(10);
  queue.shift()?.(16);
  queue.shift()?.(116); // 100 ms of wall time at speed 10: the playhead reaches t = 1, where the frame throws
  assert.equal(ctx.player.playing(), false);
  assert.equal(playBtn().textContent, 'Play');
  assert.match(sysEl().textContent ?? '', /frame 0\.5 is bad/);
});

test('a run whose robot_hash is not the build\'s plays with a warning: the status line says so in tone warn', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', RUN({ robot_hash: 'f'.repeat(64) }));
  const canvas = document.createElement('canvas');
  const boot = async () => ({ ...(await fakeBoot()), robotHash: 'a'.repeat(64), v: { camera: new THREE.PerspectiveCamera(), renderer: { domElement: canvas }, target: new THREE.Vector3(), view() {}, render() {} } });
  await start({ boot: /** @type {any} */ (boot) });
  assert.match(statusEl().textContent ?? '', /2 samples · recorded against a different robot build \(run ffffffff, loaded aaaaaaaa\)/);
  assert.equal(statusEl().classList.contains('warn'), true, 'tone warn');
});
