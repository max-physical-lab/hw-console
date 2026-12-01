// The lock's cost under churn (hwc/web/ui/lock.js): 200 connected controls locked and unlocked for 30 rounds. The sweep threshold holds
// the 200 live reason nodes after the first round's two sweeps, so the later rounds run no sweep, and the box is empty after each unlock.
// The count is lockStats().sweeps (every sweep passes through its one counter, the removal path's entry point).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, lockStats } = await import('../hwc/web/ui/lock.js');
const { button } = await import('../hwc/web/ui/controls.js');
const reasonsBox = () => /** @type {HTMLElement} */ (document.querySelector('[data-kit="reasons"]'));

test('200 controls x 30 lock/unlock rounds: the sweeps are bounded (the first round only), and no node is left after an unlock', () => {
  const ctls = Array.from({ length: 200 }, (_, i) => button(`C${i}`, () => {}));
  for (const c of ctls) document.body.append(c);
  let afterFirst = -1;
  for (let round = 0; round < 30; round++) {
    for (const c of ctls) lockNode(c, `round ${round}`);
    assert.equal(lockStats().reasons, 200, `round ${round}: every control holds its node`);
    if (round === 0) afterFirst = lockStats().sweeps;
    for (const c of ctls) lockNode(c, false);
    assert.equal(reasonsBox().childNodes.length, 0, `round ${round}: unlock took every node out of the box`);
  }
  assert.ok(afterFirst >= 1 && afterFirst <= 3, `sweeps in the first round: ${afterFirst}`);
  assert.equal(lockStats().sweeps, afterFirst, 'rounds 2 to 30 ran no sweep: the threshold holds 200 nodes');
  assert.equal(lockStats().reasons, 0, 'the registry is empty after the last unlock');
});
