// A page that set no confirmation table still sends every deliberate E-stop and Stop press (proto/confirm.js BUILT_IN_CONFIRM).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { policy } from '../hwc/web/control/policy.js';
import { makeInflight } from '../hwc/web/control/proto/inflight.js';

test('with no table set, E-stop and Stop pressed twice are each sent twice', () => {
  let now = 0;
  const store = makeInflight({ now: () => now, after: () => () => {} });
  for (const key of ['power.stop', 'stopScript']) {
    assert.equal(store.begin(key), true);
    now += policy.inflight.stopRepeat + 1;
    assert.equal(store.begin(key), true, `the second ${key} is sent`);
  }
});
