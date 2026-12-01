// The replay page (hwc/web/replay/page.js) with a consumer's toolkit whose select refuses null at construction (a value must be a
// listed option, or none is undefined). The page starts with runs, with none, and when a run cannot be read; a failed open clears the
// pick with set(null), which the kit takes as none.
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
const defaultUi = await import('../hwc/web/ui/index.js');

const ROBOT = { id: 'r', joints: [{ name: 'j' }], scenes: { default: {} }, kin: { base: { kind: 'fixed' } } };
const GOOD = { schema: 'hwc.run/1', robot: 'r', scene: 'default', t: [0, 1], q: [[0.1], [0.2]] };
const files = new Map();

// the consumer's select: a value must be a listed option; null is refused (the page passes undefined for none)
const strictUi = {
  ...defaultUi,
  select(label, list, value, onChange) {
    if (value === null) throw new Error(`select("${label}"): null is not a value; pass a listed value`);
    const s = defaultUi.select(label, list, value, onChange);
    const set = s.set;
    s.set = (v) => set(v); // null: none (the kit's select takes it)
    return s;
  },
};

globalThis.fetch = /** @type {any} */ (async (url) => {
  const body = files.get(String(url));
  if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
  if (body === 'HTTP 500') return { ok: false, status: 500, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => body };
});

const fakeBoot = async () => {
  const canvas = document.createElement('canvas');
  const v = {
    camera: new THREE.PerspectiveCamera(), renderer: { domElement: canvas }, target: new THREE.Vector3(),
    view() {}, render() {},
  };
  return { v, drawn: { place() {} }, robot: ROBOT, robotHash: null };
};

const page = () => {
  document.body.innerHTML = '<div id="left"><div class="stack"></div></div><div id="right"></div><div id="bottom"></div>'
    + '<div id="loading"></div><div id="sys-status" hidden></div>';
  /** @type {any} */ (document).fonts = { ready: Promise.resolve() };
};

test('with runs: the page starts on the first playable run, the select shows it, and no null is passed or set', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', GOOD);
  files.set('./runs/b.json', { ...GOOD, t: [1, 0] });
  const ctx = await startReplay({ boot: /** @type {any} */ (fakeBoot), ui: strictUi, runs: './runs/' });
  assert.equal(typeof ctx.open, 'function');
  assert.equal(document.querySelector('select').value, 'a');
  assert.match(document.body.textContent, /2 samples/);
});

test('no runs: the page starts, the status says so, and the select is built with no null', async () => {
  page();
  files.set('./runs/index.json', []);
  await startReplay({ boot: /** @type {any} */ (fakeBoot), ui: strictUi, runs: './runs/' });
  assert.match(document.body.textContent, /No recorded runs yet\./);
});

test('a run that cannot be read: the page starts, the failure stays in the system status, and the pick is cleared (set(null): none)', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }]);
  files.set('./runs/a.json', 'HTTP 500');
  await startReplay({ boot: /** @type {any} */ (fakeBoot), ui: strictUi, runs: './runs/' });
  assert.match(document.getElementById('sys-status').textContent, /a: fetchJSON\("\.\/runs\/a\.json"\): status must be 2xx, got 500/);
  assert.equal(/** @type {HTMLSelectElement} */ (document.querySelector('select')).selectedIndex, -1, 'the pick shows none');
});

test('a single-sample run (t = [0]) opens: the time span is the minimum, the status counts its one sample', async () => {
  page();
  files.set('./runs/one.json', { ...GOOD, t: [0], q: [[0.1]] });
  files.set('./runs/index.json', [{ name: 'one', label: 'One' }]);
  await startReplay({ boot: /** @type {any} */ (fakeBoot), ui: strictUi, runs: './runs/' });
  assert.match(document.body.textContent, /1 samples/);
  assert.equal(document.getElementById('sys-status').hidden, true, 'nothing failed');
});

test('a run whose open() fails keeps the previous run playing and reports the failure', async () => {
  page();
  files.set('./runs/a.json', GOOD);
  files.set('./runs/b.json', { ...GOOD, t: [0], q: [[0.3]] });
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  const ctx = await startReplay({ boot: /** @type {any} */ (fakeBoot), ui: strictUi, runs: './runs/',
    onLoad: (run) => { if (run.t.length === 1) throw new Error('onLoad refused a one-sample run'); return undefined; } });
  await ctx.open('b');
  assert.equal(document.querySelector('select').value, 'a', 'the pick goes back to the run still playing');
  assert.match(document.getElementById('sys-status').textContent, /onLoad refused a one-sample run/);
  assert.match(document.getElementById('sys-status').textContent, /b: fetchJSON|onLoad refused/);
});
