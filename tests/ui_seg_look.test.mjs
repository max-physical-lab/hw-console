// seg's look and size are checked like button's: look is light, dark or tabs, size is '' or sm; anything else throws naming the
// argument, the value it got and the fix (hwc/web/ui/seg.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');

const opts = [{ id: 'a', label: 'A' }];

test('look is light, dark or tabs; anything else throws, naming the look and the fix', () => {
  assert.throws(() => seg({ options: opts, look: /** @type {any} */ ('pill') }),
    /^Error: seg: look must be 'light', 'dark' or 'tabs', got "pill"; fix: e\.g\. look: 'tabs'$/);
  assert.throws(() => seg({ options: opts, look: /** @type {any} */ (null) }), /^Error: seg: look must be/);
  for (const look of /** @type {const} */ (['light', 'dark', 'tabs'])) assert.ok(seg({ options: opts, look }).root);
});

test('size is empty or sm; anything else throws, naming the size and the fix', () => {
  assert.throws(() => seg({ options: opts, size: /** @type {any} */ ('lg') }),
    /^Error: seg: size must be '' or 'sm', got "lg"; fix: e\.g\. size: 'sm'$/);
  assert.ok(seg({ options: opts, size: 'sm' }).root.classList.contains('sm'));
});

test('the tabs look takes size sm too: the bar carries .segbar and .sm (components.css sizes it)', () => {
  const bar = seg({ options: opts, look: 'tabs', size: 'sm' }).root;
  assert.equal(bar.className, 'segbar sm');
});
