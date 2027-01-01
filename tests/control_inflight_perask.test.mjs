// The in-flight store (hwc/web/control/proto/inflight.js) on a fake clock: a refusal of a command with no per-value key is exact, never a prefix;
// a refusal of a Run wins over a later run of that name; endWord never reads an entry still asking.
import assert from 'node:assert/strict';
import test from 'node:test';
import { endWord, inflight, makeInflight } from '../hwc/web/control/proto/inflight.js';
import { fakeClock } from './toy.mjs';

test('a refusal of a command with no per-value key is exact, never a prefix: cal.vision does not end cal.vision.measure', () => {
  const s = makeInflight(fakeClock());
  s.begin('cal.vision.measure', {});
  assert.equal(s.refuse('cal', 'vision'), false, 'cal.vision is not a per-value command');
  assert.equal(s.get('cal.vision.measure').state, 'asking');
});

test('a refusal of a same-name Run still wins: the wait ends refused and the new run does not turn it shown', () => {
  const clk = fakeClock();
  const s = makeInflight(clk);
  s.frame({ host: { script: { name: 'sway', elapsed: 30, T: 60 } } });
  s.begin('script', { name: 'sway' });
  s.refuse('script', null, s.get('script').ask);
  clk.advance(200);
  s.frame({ host: { script: { name: 'sway', elapsed: 0.2, T: 60 } } });
  assert.equal(s.get('script').state, 'refused');
});

test('endWord reads the last ended command, never one still asking (the asking entry is skipped)', () => {
  inflight.begin('claim.take', {});
  assert.equal(endWord('claim.take'), 'done', 'an entry still asking is not an end: the default stands');
  inflight.resolve('claim.take', 'refused');
  assert.equal(endWord('claim.take'), 'refused');
  inflight.begin('script', {});
  assert.equal(endWord('claim.take', 'script'), 'refused', 'the older refused end stands while the newer ask still asks: the asking one is not an end');
  inflight.drop('claim.take');
  inflight.drop('script');
});
