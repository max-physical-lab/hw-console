// The replay page's open (hwc/web/replay/page.js) under happy-dom: a failed open with no run loaded leaves none loaded (the pick
// shows none, so the same run can be picked again); a switch while playing plays the new run; the URL is written after a
// commit and a failing history call does not fail the open; a refusal puts the pick back; the transport is locked until a run
// is loaded; ?run= naming a missing or invalid run says so; onLoad runs before the run's first frame is drawn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import * as THREE from 'three';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.requestAnimationFrame = () => 0;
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
/** @type {string[]} */
const fetched = [];

globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
  fetched.push(String(url));
  const body = files.get(String(url));
  if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
  if (body === 'HTTP 500') return { ok: false, status: 500, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => body };
});

const fakeBoot = (/** @type {string | null} */ hash = null) => async () => {
  const canvas = document.createElement('canvas');
  const v = { camera: new THREE.PerspectiveCamera(), renderer: { domElement: canvas }, target: new THREE.Vector3(), view() {}, render() {} };
  return { v, drawn: { place() {} }, robot: ROBOT, robotHash: hash };
};

const page = () => {
  document.body.innerHTML = '<div id="left"><div class="stack"></div></div><div id="right"></div><div id="bottom"></div>'
    + '<div id="loading"></div><div id="sys-status" hidden></div>';
  /** @type {any} */ (document).fonts = { ready: Promise.resolve() };
  fetched.length = 0;
  files.clear();
};
const start = (/** @type {Record<string, any>} */ o = {}) => startReplay({ boot: /** @type {any} */ (fakeBoot()), ui, runs: './runs/', ...o });
const flush = () => new Promise((r) => setTimeout(r, 5));
const playBtn = () => /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('button')].find((b) => /^(Play|Pause)$/.test(b.textContent ?? '')));
const sel = () => /** @type {HTMLSelectElement} */ (document.querySelector('select'));
const statusEl = () => /** @type {HTMLElement} */ (document.querySelector('p[role="status"]'));
const statusText = () => statusEl().textContent ?? '';
const reads = (/** @type {string} */ name) => fetched.filter((u) => u === `./runs/${name}.json`).length;
const timeSlider = () => /** @type {HTMLInputElement} */ (document.querySelector('input[type=range]'));

test('a failed open with no run loaded leaves none loaded: the pick shows none, and picking the same run again reads it again', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', 'HTTP 500');
  const ctx = await start();
  assert.equal(ctx.player.playing(), false);
  assert.equal(sel().selectedIndex, -1, 'the pick shows none, so picking a again is a change');
  assert.match(statusText(), /^a did not load/);
  files.set('./runs/a.json', RUN());
  sel().value = 'a';
  sel().dispatchEvent(/** @type {any} */ (new win.Event('change')));
  await flush();
  assert.equal(reads('a'), 2, 'the same run is read again');
  assert.match(statusText(), /2 samples/);
  assert.equal(sel().value, 'a');
});

test('a refused run with no run loaded also leaves none loaded, and says why', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'other', label: 'O' }]);
  files.set('./runs/other.json', RUN({ robot: 'elsewhere' }));
  const ctx = await start();
  assert.equal(sel().selectedIndex, -1);
  assert.equal(ctx.player.playing(), false);
  assert.match(statusText(), /other cannot be replayed: runProblem: "robot" must be "r", got "elsewhere"/);
});

test('a switch while the run plays plays the new run; a failed switch leaves the playing run as it was', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }, { name: 'c', label: 'C' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN({ t: [0, 1, 2], q: [[0.1], [0.2], [0.3]] }));
  const ctx = await start({ onLoad: (/** @type {any} */ run) => { if (run.t.length === 3) throw new Error('refused three samples'); } });
  ctx.player.play();
  ctx.player.seek(0.5);
  await ctx.open('b');
  assert.equal(ctx.player.playing(), true, 'the playing run is refused: a keeps playing');
  assert.equal(ctx.player.now(), 0.5);
  assert.equal(sel().value, 'a');
  files.set('./runs/c.json', RUN());
  await ctx.open('c'); // c is read fresh: the page holds b (refused), not c
  assert.equal(ctx.player.playing(), true, 'accepted: the new run plays');
  assert.equal(ctx.player.now(), 0);
});

test('a successful open writes ?run= into the address; a failed open does not', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }, { name: 'c', label: 'C' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN());
  files.set('./runs/c.json', 'HTTP 500');
  /** @type {string[]} */
  const writes = [];
  globalThis.history = /** @type {any} */ ({ replaceState: (/** @type {any} */ _s, /** @type {any} */ _t, /** @type {string} */ url) => writes.push(url) });
  const ctx = await start();
  await ctx.open('b');
  assert.match(writes[writes.length - 1], /\/replay\.html\?run=b$/);
  const before = writes.length;
  await ctx.open('c');
  assert.equal(writes.length, before, 'no address for a failed open');
  globalThis.history = /** @type {any} */ ({ replaceState() {} });
});

test('a history that refuses the address (a SecurityError) does not fail the open: the run opens and plays its status', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN({ t: [0, 1, 2], q: [[0.1], [0.2], [0.3]] }));
  const ctx = await start();
  globalThis.history = /** @type {any} */ ({ replaceState() { throw Object.assign(new Error('the document is sandboxed'), { name: 'SecurityError' }); } });
  await ctx.open('b');
  assert.match(statusText(), /3 samples/);
  assert.equal(ctx.player.now(), 0);
  globalThis.history = /** @type {any} */ ({ replaceState() {} });
});

test('the transport is locked until a run is loaded: play, restart, the time and the speed say why; the first accepted run unlocks them', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', 'HTTP 500');
  const ctx = await start();
  assert.equal(playBtn().getAttribute('aria-disabled'), 'true');
  assert.equal(playBtn().getAttribute('title'), 'No run is loaded');
  assert.equal(timeSlider().disabled, true);
  assert.equal(sel().disabled, false, 'the pick stays open to choose a run');
  files.set('./runs/a.json', RUN());
  await ctx.open('a');
  assert.equal(playBtn().hasAttribute('aria-disabled'), false);
  assert.equal(playBtn().hasAttribute('title'), false);
  assert.equal(timeSlider().disabled, false);
});

test('a refused pick puts the select back on the run that plays', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'other', label: 'O' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/other.json', RUN({ robot: 'elsewhere' }));
  const ctx = await start();
  await ctx.open('other');
  assert.equal(sel().value, 'a');
  assert.match(statusText(), /other cannot be replayed/);
});

test('?run= naming a missing run says so and shows the first playable run', async () => {
  page();
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html?run=zz'));
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  await start();
  assert.match(statusText(), /run zz is not listed; showing a/);
  assert.equal(sel().value, 'a');
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html'));
});

test('?run= naming an invalid run says why and shows the first playable run', async () => {
  page();
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html?run=bad'));
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'bad', label: 'B', invalid: 'not valid JSON (x)' }]);
  files.set('./runs/a.json', RUN());
  await start();
  assert.match(statusText(), /run bad cannot be replayed \(not valid JSON \(x\)\); showing a/);
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html'));
});

test('?run= naming the run it opens says nothing about a choice', async () => {
  page();
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html?run=b'));
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN());
  await start();
  assert.doesNotMatch(statusText(), /not listed|showing/);
  assert.equal(sel().value, 'b');
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html'));
});

test('onLoad runs before the first frame of the run it is given: what it sets is there when the frame is drawn', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN({ marker: 'A' }));
  files.set('./runs/b.json', RUN({ marker: 'B' }));
  /** @type {any} */
  let ready = null;
  /** @type {any[]} */
  const first = [];
  const ctx = await start({
    onLoad: (/** @type {any} */ run) => { ready = run.marker; },
    onFrame: (/** @type {any} */ s, /** @type {any} */ run) => { if (s.t === 0) first.push([run.marker, ready]); },
  });
  await ctx.open('b');
  assert.deepEqual(first[first.length - 1], ['B', 'B']);
});

test('a run with a huge first time opens on a span that is not empty (its single sample is drawn)', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'big', label: 'Big' }]);
  files.set('./runs/big.json', RUN({ t: [-1e17], q: [[0.1]] }));
  await start();
  assert.match(statusText(), /1 samples/);
  assert.equal(statusEl().className.includes('bad'), false);
});
