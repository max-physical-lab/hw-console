// shared/provenance.js: the build's hash of robot.json as the page reads it (a string to compare, never computed here).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { robotHash } from '../hwc/web/shared/provenance.js';

const answer = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });
const H = 'ab'.repeat(32);

test('the robot_hash of provenance.json', async () => {
  assert.equal(await robotHash('x/provenance.json', answer(200, { schema: 'hwc.provenance/1', robot_hash: H })), H);
});

test('no hash is null, never an error: absent file, not JSON, a network failure, a malformed value', async () => {
  assert.equal(await robotHash('x', answer(404, null)), null);
  assert.equal(await robotHash('x', answer(200, {})), null);
  assert.equal(await robotHash('x', answer(200, { robot_hash: 'not-a-hash' })), null);
  assert.equal(await robotHash('x', answer(200, null)), null);
  assert.equal(await robotHash('x', async () => { throw new TypeError('offline'); }), null);
  assert.equal(await robotHash('x', async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } })), null);
});
