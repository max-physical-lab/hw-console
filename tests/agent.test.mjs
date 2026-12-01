// The agent page's URL parameters, and the node resolver hook consumers' node tests use (`hwc path resolver`).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { baseFromParam, numsFromParam, qFromParam, startAgent, viewFromParam } from '../hwc/web/agent.js';

test('?view= is 3 numbers (az, el, dist) or 6 (with the target x,y,z); any other count is a typo', () => {
  assert.deepEqual(viewFromParam('30,-20,1500'), { az: 30, el: -20, dist: 1500, at: null });
  assert.deepEqual(viewFromParam('30,-20,1500,0,0,100'), { az: 30, el: -20, dist: 1500, at: [0, 0, 100] });
  assert.throws(() => viewFromParam('0,0'), /view is az,el,dist .* got 2 numbers/);
  assert.throws(() => viewFromParam('0,0,1000,5'), /got 4 numbers/);
  assert.throws(() => viewFromParam('0,0,1000,1,2'), /got 5 numbers/);
  assert.throws(() => viewFromParam('0,,1000'), /view must be numbers/);
});

test('startAgent: a parse error sets twin.error and leaves twin.ready false; a clean URL sets ready', async () => {
  const saved = { window: globalThis.window, location: globalThis.location, document: globalThis.document };
  globalThis.window = /** @type {any} */ (globalThis); // the page's window.twin is globalThis.twin here
  globalThis.document = /** @type {any} */ ({ body: null, getElementById: () => null }); // startAgent reads document.body for boot
  const robot = { id: 'toy', joints: [{ name: 'j', home: 0 }], kin: { base: { kind: 'fixed' } } };
  // a stand-in for boot (no WebGL in node): only the context startAgent reads
  const fakeBoot = /** @type {any} */ (async () => ({ v: { view() {} }, parts: {}, kin: {}, catalog: {}, raw: {}, robot, drawn: { place() {}, fk: null } }));
  try {
    globalThis.location = /** @type {any} */ ({ search: '?view=0,0' });
    await startAgent({ status: null, boot: fakeBoot });
    assert.match(globalThis.twin.error, /view is az,el,dist/);
    assert.equal(globalThis.twin.ready, false);

    globalThis.location = /** @type {any} */ ({ search: '?view=0,0,1000' });
    await startAgent({ status: null, boot: fakeBoot });
    assert.equal(globalThis.twin.error, null);
    assert.equal(globalThis.twin.ready, true);
  } finally {
    globalThis.window = saved.window;
    globalThis.location = saved.location;
    globalThis.document = saved.document;
  }
});

test('numsFromParam: every field a number; an empty or non-numeric field throws, never 0 or NaN', () => {
  assert.deepEqual(numsFromParam('1,2,3'), [1, 2, 3]);
  assert.deepEqual(numsFromParam(' 1 , -2.5 '), [1, -2.5]);
  assert.throws(() => numsFromParam('1,,2', 'pose'), /pose must be numbers, got 1,,2/);
  assert.throws(() => numsFromParam(''), /value must be numbers, got /);
  assert.throws(() => numsFromParam('1,Infinity'), /value must be numbers/);
});

test('?base= by kind: free (3 or 7 numbers), euler6 (6), fixed takes none', () => {
  assert.deepEqual(baseFromParam('free', '10,20,300'), { p: [10, 20, 300], quat: [1, 0, 0, 0] });
  assert.deepEqual(baseFromParam('free', '0,0,300,0.7071,0,0,0.7071'), { p: [0, 0, 300], quat: [0.7071, 0, 0, 0.7071] });
  assert.deepEqual(baseFromParam('euler6', '1,2,3,4,5,6'), { pose: [1, 2, 3, 4, 5, 6] });
  assert.throws(() => baseFromParam('free', '1,2'), /free base is x,y,z \(mm\) or x,y,z,w,qx,qy,qz, got 2 numbers/);
  assert.throws(() => baseFromParam('euler6', '1,2,3'), /euler6 base is 6 numbers/);
  assert.throws(() => baseFromParam('free', '1,2,x'), /base must be numbers, got 1,2,x/);
  assert.throws(() => baseFromParam('fixed', '1,2,3'), /fixed base takes no \?base=/);
});

test('?q= is numbers (a typo is an error, not a NaN pose)', () => {
  assert.deepEqual(qFromParam('0.1,-2,3e-1'), [0.1, -2, 0.3]);
  assert.throws(() => qFromParam('0.1,x'), /q must be numbers, got 0.1,x/);
  assert.throws(() => qFromParam('1,,2'), /q must be numbers/);
});

test('node --import node-resolve.mjs resolves hwc/… like the importmap does', () => {
  const resolver = fileURLToPath(new URL('../hwc/web/node-resolve.mjs', import.meta.url));
  const code = "const m = await import('hwc/shared/kin/math.js'); console.log(typeof m.poseT, typeof (await import('three')).Scene);";
  const out = execFileSync(process.execPath, ['--import', resolver, '--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(out.trim(), 'function function');
});

test('hwc installed outside the project (a shared venv): its modules take bare packages from the working directory', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'hwc-venv-'));
  try {
    const web = join(tmp, 'web');
    cpSync(fileURLToPath(new URL('../hwc/web/', import.meta.url)), web, { recursive: true });  // no node_modules above it
    const code = "const m = await import('hwc/look/stage.js'); console.log(Object.keys(m).length > 0);";
    const out = execFileSync(process.execPath, ['--import', join(web, 'node-resolve.mjs'), '--input-type=module', '-e', code],
      { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
    assert.equal(out.trim(), 'true');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
