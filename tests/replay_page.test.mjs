// The replay page (hwc/web/replay/page.js) under happy-dom: a failed open keeps the run that
// plays playing (the Play/Pause button says so); a run that fails while the player loads it is rolled back to the run it had
// (its time too); a run with times below zero opens on its own span; the page fails naming a missing #left or .stack; the boot
// reads only the run it starts on, the index's invalid runs are never read, and the page holds at most the current run.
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

const fakeBoot = async () => {
  const canvas = document.createElement('canvas');
  const v = { camera: new THREE.PerspectiveCamera(), renderer: { domElement: canvas }, target: new THREE.Vector3(), view() {}, render() {} };
  return { v, drawn: { place() {} }, robot: ROBOT, robotHash: null };
};

const page = () => {
  document.body.innerHTML = '<div id="left"><div class="stack"></div></div><div id="right"></div><div id="bottom"></div>'
    + '<div id="loading"></div><div id="sys-status" hidden></div>';
  /** @type {any} */ (document).fonts = { ready: Promise.resolve() };
  fetched.length = 0;
  files.clear();
};
const runFetches = () => fetched.filter((u) => u.endsWith('.json') && !u.endsWith('index.json'));
const playBtn = () => /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('button')].find((b) => /^(Play|Pause)$/.test(b.textContent ?? '')));
const sysText = () => document.getElementById('sys-status')?.textContent ?? '';
const start = (/** @type {Record<string, any>} */ o = {}) => startReplay({ boot: /** @type {any} */ (fakeBoot), ui, runs: './runs/', ...o });

test('a failed open keeps the run that plays playing: the Play/Pause button still says Pause (read, onLoad, refusal)', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'read', label: 'R1' }, { name: 'boom', label: 'R2' }, { name: 'other', label: 'R3' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/read.json', 'HTTP 500');
  files.set('./runs/boom.json', RUN({ t: [0, 1, 2], q: [[0.1], [0.2], [0.3]] }));
  files.set('./runs/other.json', RUN({ robot: 'elsewhere' }));
  const ctx = await start({ onLoad: (/** @type {any} */ run) => { if (run.t.length === 3) throw new Error('onLoad refused three samples'); return undefined; } });
  playBtn().click();
  assert.equal(playBtn().textContent, 'Pause');
  for (const name of ['read', 'boom', 'other']) {
    await ctx.open(name);
    assert.equal(playBtn().textContent, 'Pause', `after a failed open of ${name}, the run still playing keeps playing`);
    assert.equal(ctx.player.playing(), true);
  }
  assert.match(sysText(), /onLoad refused three samples/);
});

test('a run whose first frame throws while the player loads it is rolled back: the player holds the run it had, at its time', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'bad', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/bad.json', RUN({ marker: 'bad' }));
  /** @type {string[]} */
  const seen = [];
  const ctx = await start({
    onFrame: (/** @type {any} */ s, /** @type {any} */ run) => {
      seen.push(run?.marker ?? 'a');
      if (run?.marker === 'bad' && s.t === 0) throw new Error('onFrame refused the first frame');
    },
  });
  ctx.player.seek(0.5);
  await ctx.open('bad');
  assert.equal(seen[seen.length - 1], 'a', 'the last frame the page drew is the run that was playing');
  assert.equal(ctx.player.now(), 0.5, 'the time it was at');
  assert.match(sysText(), /onFrame refused the first frame/);
  assert.equal(/** @type {HTMLSelectElement} */ (document.querySelector('select')).value, 'a');
});

test('a run whose times are all below zero opens on its own span: the time slider runs from its first sample', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'neg', label: 'N' }]);
  files.set('./runs/neg.json', RUN({ t: [-2, -1] }));
  await start();
  assert.match(document.body.textContent ?? '', /2 samples/);
  assert.equal(sysText(), '', 'nothing failed');
  const t = /** @type {HTMLInputElement} */ (document.querySelector('input[type=range][aria-label="t"]'));
  assert.equal(t.min, '-2');
  assert.equal(t.max, '-1');
});

test('a single sample at t = 0 opens on a span of one time step', async () => {
  page();
  files.set('./runs/one.json', RUN({ t: [0], q: [[0.1]] }));
  files.set('./runs/index.json', [{ name: 'one', label: 'One' }]);
  await start();
  assert.match(document.body.textContent ?? '', /1 samples/);
  const t = /** @type {HTMLInputElement} */ (document.querySelector('input[type=range][aria-label="t"]'));
  assert.equal(t.min, '0');
  assert.equal(t.max, '0.005');
});

test('a page without #left, or without .stack inside #left, fails naming the missing element', async () => {
  document.body.innerHTML = '<div id="right"></div>';
  await assert.rejects(() => start(), /startReplay\(\): element #left is missing/);
  document.body.innerHTML = '<div id="left"></div><div id="right"></div>';
  await assert.rejects(() => start(), /startReplay\(\): element \.stack is missing inside #left/);
});

test('boot reads only the run it starts on; the index\'s invalid runs are disabled with their reason and never read', async () => {
  page();
  files.set('./runs/index.json', [
    { name: 'a', label: 'A' }, { name: 'b', label: 'B' }, { name: 'c', label: 'C' },
    { name: 'broken', label: 'broken', invalid: 'not valid JSON (x): a truncated or half-written file?' },
  ]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN());
  files.set('./runs/c.json', RUN());
  const ctx = await start();
  assert.deepEqual(runFetches(), ['./runs/a.json'], 'only the start run is read at boot');
  const opt = (/** @type {string} */ v) => /** @type {HTMLOptionElement} */ (document.querySelector(`option[value="${v}"]`));
  assert.equal(opt('broken').disabled, true);
  assert.match(opt('broken').title, /not valid JSON/);
  assert.equal(opt('b').disabled, false);
  await ctx.open('b');
  assert.deepEqual(runFetches(), ['./runs/a.json', './runs/b.json'], 'a pick reads the run picked, nothing else');
});

test('the page holds at most the current run: a run picked again is read again only after another was held', async () => {
  page();
  files.set('./runs/index.json', [{ name: 'a', label: 'A' }, { name: 'b', label: 'B' }]);
  files.set('./runs/a.json', RUN());
  files.set('./runs/b.json', RUN());
  const ctx = await start();
  await ctx.open('b');
  await ctx.open('b');
  assert.equal(fetched.filter((u) => u === './runs/b.json').length, 1, 'the held run is not read again');
  await ctx.open('a');
  assert.equal(fetched.filter((u) => u === './runs/a.json').length, 2, 'b was the held run, so a is read again');
});
