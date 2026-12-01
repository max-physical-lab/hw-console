// The replay page's failure paths (hwc/web/replay/page.js): a throwing frame on Restart and on the time slider reaches #sys-status; a
// failed open after onLoad ran for the refused run puts the consumer's state back to the run still playing (a partial load and a
// restore that throws included); a ?run= start that cannot open keeps the notice as the prefix of its failure status.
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
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
  const body = files.get(String(url));
  if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
  if (body === 'HTTP 500') return { ok: false, status: 500, json: async () => ({}) };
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
const sysText = () => document.getElementById('sys-status')?.textContent ?? '';
const statusText = () => document.querySelector('.stack .note')?.textContent ?? '';
const button = (/** @type {string} */ name) => /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('button')].find((b) => b.textContent === name));
const start = (/** @type {Record<string, any>} */ o = {}) => startReplay({ boot: /** @type {any} */ (fakeBoot), ui, runs: './runs/', ...o });

test('a frame that throws on Restart reaches #sys-status through the player\'s one failure path', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', RUN());
  let broken = false;
  await start({ onFrame: () => { if (broken) throw new Error('restart frame broke'); } });
  broken = true;
  button('Restart').click();
  assert.match(sysText(), /restart frame broke/);
});

test('a frame that throws on the time slider input reaches #sys-status', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', RUN());
  let broken = false;
  await start({ onFrame: () => { if (broken) throw new Error('slider frame broke'); } });
  broken = true;
  const range = /** @type {HTMLInputElement} */ (document.querySelector('input[type=range]'));
  range.value = '0.5';
  range.dispatchEvent(/** @type {any} */ (new win.Event('input')));
  assert.match(sysText(), /slider frame broke/);
});

test('a failed open after onLoad ran for the refused run puts the consumer state back to the run still playing', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'bad', label: 'B' }]);
  files.set('./runs/a.json', RUN({ marker: 'a' }));
  files.set('./runs/bad.json', RUN({ marker: 'bad' }));
  /** @type {string[]} */
  const state = [];
  const ctx = await start({
    onLoad: (/** @type {any} */ run) => { state.push(run.marker); return undefined; },
    onFrame: (/** @type {any} */ s, /** @type {any} */ run) => { if (run?.marker === 'bad' && s.t === 0) throw new Error('first frame refused'); },
  });
  assert.equal(state[state.length - 1], 'a');
  await ctx.open('bad');
  assert.equal(state[state.length - 1], 'a', 'the consumer was given the run still playing last');
  assert.match(sysText(), /first frame refused/);
});

test('a ?run= start that cannot open keeps the notice as the prefix of its failure status', async () => {
  page();
  const realLocation = globalThis.location;
  globalThis.location = /** @type {any} */ (new URL('http://localhost/replay.html?run=inv'));
  try {
    files.set('./runs/index.json', [{ name: 'inv', label: 'I', invalid: 'a bad header' }, { name: 'a', label: 'A' }]);
    files.set('./runs/a.json', 'HTTP 500');
    await start();
    assert.match(statusText(), /^run inv cannot be replayed \(a bad header\); showing a · a did not load/, statusText());
  } finally {
    globalThis.location = realLocation;
  }
});

test('a partial onLoad for the refused run is rolled back too: the consumer state is the run still playing', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'bad', label: 'B' }]);
  files.set('./runs/a.json', RUN({ marker: 'a' }));
  files.set('./runs/bad.json', RUN({ marker: 'bad' }));
  const st = { loaded: /** @type {string | null} */ (null) };
  const ctx = await start({
    onLoad: (/** @type {any} */ run) => { st.loaded = run.marker; if (run.marker === 'bad') throw new Error('half loaded'); },
  });
  assert.equal(st.loaded, 'a');
  await ctx.open('bad');
  assert.equal(st.loaded, 'a', 'the state the half load wrote is put back');
  assert.match(statusText(), /bad cannot be opened: half loaded/);
});

test('a rollback that throws is reported in #sys-status, and the time span and the pick still follow the run still playing', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'bad', label: 'B' }]);
  files.set('./runs/a.json', RUN({ marker: 'a' }));
  files.set('./runs/bad.json', RUN({ t: [0, 5], marker: 'bad' }));
  let restoring = false;
  const ctx = await start({
    onLoad: (/** @type {any} */ run) => {
      if (restoring && run.marker === 'a') throw new Error('restore broke');
      if (run.marker === 'bad') throw new Error('half loaded');
    },
  });
  restoring = true;
  await ctx.open('bad');
  assert.match(sysText(), /restore broke/);
  assert.equal(document.querySelector('input[type=range]')?.getAttribute('max'), '1', 'the time span is the run still playing');
  assert.equal(/** @type {HTMLSelectElement} */ (document.querySelector('select')).value, 'a', 'the pick shows the run still playing');
  assert.match(statusText(), /bad cannot be opened: half loaded/);
});

test('a refused first run leaves the transport locked with its reason, after the Play label is repainted', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', { schema: 'nope' });
  await start();
  const play = button('Play');
  assert.equal(play.getAttribute('aria-disabled'), 'true');
  const reason = document.getElementById(play.getAttribute('aria-describedby') ?? '');
  assert.equal(reason?.textContent, 'No run is loaded');
});
