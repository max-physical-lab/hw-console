// toggle (hwc/web/ui/controls.js, fix round 9 item 8): a button with aria-pressed; a click flips it and fires onChange; set() paints
// without firing; the lock is the button's (aria-disabled, no click); exported from the kit's index.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { toggle } = await import('../hwc/web/ui/controls.js');
const kit = await import('../hwc/web/ui/index.js');

test('toggle is exported from the kit index', () => {
  assert.equal(typeof kit.toggle, 'function');
});

test('toggle starts unpressed by default, with aria-pressed and the pressed look', () => {
  const t = toggle({ label: 'Hold' });
  assert.equal(t.root.getAttribute('aria-pressed'), 'false');
  assert.equal(t.get(), false);
  const on = toggle({ label: 'Hold', pressed: true });
  assert.equal(on.root.getAttribute('aria-pressed'), 'true');
  assert.equal(on.root.className, 'btn');
});

test('a click flips the toggle and calls onChange with the new state, once per click', () => {
  /** @type {boolean[]} */
  const seen = [];
  const t = toggle({ label: 'Hold', onChange: (p) => seen.push(p) });
  t.root.click();
  assert.deepEqual(seen, [true]);
  assert.equal(t.get(), true);
  assert.equal(t.root.getAttribute('aria-pressed'), 'true');
  t.root.click();
  assert.deepEqual(seen, [true, false]);
});

test('set(pressed) paints without firing onChange, and refuses a non-boolean naming the toggle', () => {
  /** @type {boolean[]} */
  const seen = [];
  const t = toggle({ label: 'Hold', onChange: (p) => seen.push(p) });
  t.set(true);
  assert.equal(t.root.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(seen, []);
  assert.throws(() => t.set(/** @type {any} */ ('yes')), /toggle\("Hold"\)\.set\(\): .*true or false.*; fix: /);
  assert.throws(() => toggle({ label: 'Hold', pressed: /** @type {any} */ ('no') }), /toggle\("Hold"\): pressed must be true or false, got "no"; fix: /);
});

test('the toggle locks like a button: no flip and no onChange while locked; unlock gives it back', () => {
  let fired = 0;
  const t = toggle({ label: 'Hold', onChange: () => { fired++; } });
  t.lock('Power is off');
  assert.equal(t.root.getAttribute('aria-disabled'), 'true');
  t.root.click();
  assert.equal(t.get(), false);
  assert.equal(fired, 0);
  t.lock(false);
  t.root.click();
  assert.equal(t.get(), true);
  assert.equal(fired, 1);
});

test('the toggle takes shape pill and retitle', () => {
  const t = toggle({ label: 'Mute', shape: 'pill', title: 'Mute the sound' });
  assert.equal(t.root.className, 'opt');
  t.retitle('Mute sound');
  assert.equal(t.root.getAttribute('title'), 'Mute sound');
});

test('toggle refuses a label that is not a non-empty string or a node, naming toggle', () => {
  assert.throws(() => toggle(/** @type {any} */ ({ label: '' })), /toggle\(""\): label must be a non-empty string or a node, got ""; fix: /);
});
