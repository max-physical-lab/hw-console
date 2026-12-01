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
