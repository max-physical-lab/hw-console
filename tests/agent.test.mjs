// The agent page's URL parameters, and the node resolver hook consumers' node tests use (`hwc path resolver`).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { baseFromParam, numsFromParam, qFromParam } from '../hwc/web/agent.js';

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
