// The routines page joins hwc's own modules and no machine's tables, so what confirms a compile has to be built in. This file must not import
// toy.mjs: a machine's table there would hide a missing built-in entry (a page without one gave a compile the 2 s ask wait: "No answer").
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setVerbs } from '../hwc/web/control/verbmsg.js';
import { inflight } from '../hwc/web/control/proto/inflight.js';
import { makePlan } from '../hwc/web/control/script/compileloop.js';
import { policy } from '../hwc/web/control/policy.js';

test('a compile answered after the ask wait (a cold host, a slow line) is still the answer', () => {
  setVerbs(JSON.parse(readFileSync(new URL('./fixtures/toy_verbs.json', import.meta.url), 'utf8')));
  let now = 0;
  const due = new Set();
  inflight.useClock({ now: () => now, after: (ms, fn) => {
    const t = { at: now + ms, fn };
    due.add(t);
    return () => due.delete(t);
  } });
  const advance = (ms) => {
    now += ms;
    for (const t of [...due])
      if (t.at <= now && due.delete(t)) t.fn();
  };
  let debounced = null;
  const plan = makePlan({ send: () => true, refused: () => {}, changed: () => {}, after: (fn) => (debounced = fn, 1), clear: () => {} });
  plan.edit('sweep', {});
  debounced();
  advance(policy.inflight.ask * 5);
  assert.equal(plan.state.phase, 'compiling', 'no word yet is not "no answer": the host may still be planning');
  plan.message({ type: 'routines', action: 'compiled', req: 1, ok: true, data: {} });
  assert.equal(plan.state.phase, 'ready');
});
