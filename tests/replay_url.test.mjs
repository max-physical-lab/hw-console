// hwc/web/replay/url.js: picking a run rewrites ?run= and keeps the page's other parameters (a consumer's ?vs=).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withRun } from '../hwc/web/replay/url.js';

test('replay_url_keeps_params', () => {
  const u = new URL(withRun('http://h:8730/replay.html?run=a&vs=b&speed=0.5#x', 'c d'));
  assert.equal(u.searchParams.get('run'), 'c d');
  assert.equal(u.searchParams.get('vs'), 'b');
  assert.equal(u.searchParams.get('speed'), '0.5');
  assert.equal(u.pathname, '/replay.html');
  assert.equal(u.hash, '#x');
  assert.equal(new URL(withRun('http://h/replay.html', 'a')).search, '?run=a'); // none before: just the run
});
