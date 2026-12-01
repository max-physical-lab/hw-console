// The replay page's open rollback (hwc/web/replay/page.js) under happy-dom: when loading the new run fails AND putting the previous
// run back throws too, open() still does not reject: the failure is reported, the pick shows the run still playing, and the sync runs.
// (The harness is replay_open.test.mjs's.)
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
const { spanOf } = await import('../hwc/web/replay/time.js');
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

test('a rollback that throws too does not escape open(): the failure is reported, the pick shows the run still playing', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN());
  const ctx = await start();
  assert.equal(sel().value, 'a');
  const player = /** @type {any} */ (ctx.player);
  const load = player.load;
  player.load = () => { throw new Error('viewer refused the run'); }; // the new run and the rollback both throw
  let rejected = null;
  try { await ctx.open('b'); } catch (e) { rejected = e; }
  player.load = load;
  assert.equal(rejected, null, 'open() resolves; a rollback that throws is reported, not thrown');
  assert.equal(sel().value, 'a', 'the pick shows the run still playing');
  assert.match(statusText(), /cannot be opened: viewer refused the run/);
});

// round 12 (item 7): the pick, the transport and the time follow a failed open, and each step of the rollback reports its own failure.
const sysText = () => document.getElementById('sys-status')?.textContent ?? '';

test('a failed open puts the pick back to the run still playing, though the pick was moved to the failing run first', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN({ t: [0, 5] }));
  const ctx = await start();
  const player = /** @type {any} */ (ctx.player);
  player.play(); // a is playing: the transport reads Pause
  const load = player.load;
  let calls = 0;
  player.load = (/** @type {any} */ r) => { if (calls++ === 0) throw new Error('viewer refused the run'); return load.call(player, r); };
  sel().value = 'b'; // the pick is on b when its open fails
  assert.equal(sel().value, 'b');
  await ctx.open('b');
  player.load = load;
  assert.equal(sel().value, 'a', 'the pick is back on the run still playing');
  assert.equal(playBtn().textContent, 'Pause', 'the transport label follows the restored run: it plays');
  assert.match(statusText(), /b cannot be opened: viewer refused the run/);
});

test('an onLoad that throws while the previous run is restored is reported; the time, the pick and the transport still follow', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  const a = RUN(), b = RUN({ t: [0, 5] });
  files.set('./runs/a.json', a);
  files.set('./runs/b.json', b);
  let restoring = false;
  // onLoad refuses the restore of a (its end at 1); the first open and the new run's onLoad pass
  const ctx = await start({ onLoad: (/** @type {any} */ run) => { if (restoring && run.t[1] === 1) throw new Error('consumer restore refused'); return undefined; } });
  const player = /** @type {any} */ (ctx.player);
  const load = player.load;
  let calls = 0;
  player.load = (/** @type {any} */ r) => { if (calls++ === 0) throw new Error('viewer refused the run'); return load.call(player, r); };
  restoring = true;
  await ctx.open('b'); // resolves: the restore's failure is reported, not thrown
  player.load = load;
  assert.match(sysText(), /a: restoring its state failed: consumer restore refused/, 'the restore failure is reported');
  assert.equal(timeSlider().max, String(spanOf(a)[1]), 'the time follows the restored run (its span end, not b\'s)');
  assert.equal(sel().value, 'a', 'the pick follows the restored run');
  assert.equal(playBtn().textContent, 'Play', 'the transport follows the restored run (not playing before the open)');
});

test('a failed first open whose player.unload throws: the failure is reported, the pick shows none, the transport stays locked', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', RUN());
  await start({
    ready: (/** @type {any} */ c) => {
      c.player.load = () => { throw new Error('viewer refused the run'); };
      c.player.unload = () => { throw new Error('unload broke'); };
    },
  });
  assert.equal(sel().selectedIndex, -1, 'no run is shown');
  assert.match(sysText(), /unloading the run failed: unload broke/, 'the unload failure is reported through the page\'s failure line');
  assert.equal(playBtn().getAttribute('aria-disabled'), 'true', 'the transport stays locked: no run is loaded');
});

// round 13 (item 4): the rollback puts the player back at the time the run still playing was at (load alone starts at 0).
test('a failed open puts the player back at the time of the run still playing, not at the start of its reload', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN({ t: [0, 5] }));
  files.set('./runs/b.json', RUN({ t: [0, 5] }));
  const ctx = await start();
  const player = /** @type {any} */ (ctx.player);
  player.seek(2.5);
  assert.equal(player.now(), 2.5, 'a is at 2.5 s before the failing open');
  const load = player.load;
  let calls = 0;
  player.load = (/** @type {any} */ r) => { if (calls++ === 0) throw new Error('viewer refused the run'); return load.call(player, r); };
  await ctx.open('b');
  player.load = load;
  assert.equal(player.now(), 2.5, 'the rollback seeks back to 2.5 s: the run still playing is where it was');
  assert.equal(sel().value, 'a', 'the pick shows the run still playing');
});
