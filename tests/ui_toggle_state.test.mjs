// toggle's state kinds (hwc/web/ui/controls.js): 'pressed' (default, aria-pressed), 'checked' (role menuitemcheckbox, aria-checked),
// 'expanded' (aria-expanded, and aria-controls when controls is given). The on look covers all three (components.css).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { toggle } = await import('../hwc/web/ui/controls.js');

test("state 'checked': role=menuitemcheckbox with aria-checked, no aria-pressed; a click flips it and fires onChange", () => {
  /** @type {boolean[]} */ const seen = [];
  const t = toggle({ label: 'Grid', state: 'checked', onChange: (on) => seen.push(on) });
  assert.equal(t.root.getAttribute('role'), 'menuitemcheckbox');
  assert.equal(t.root.getAttribute('aria-checked'), 'false');
  assert.equal(t.root.hasAttribute('aria-pressed'), false);
  t.root.click();
  assert.equal(t.root.getAttribute('aria-checked'), 'true');
  assert.deepEqual(seen, [true]);
  t.set(false);
  assert.equal(t.root.getAttribute('aria-checked'), 'false');
  assert.deepEqual(seen, [true], 'set paints without firing');
});

test("state 'expanded': aria-expanded follows the state; controls gives aria-controls", () => {
  const t = toggle({ label: 'Details', state: 'expanded', controls: 'details-panel' });
  assert.equal(t.root.getAttribute('aria-expanded'), 'false');
  assert.equal(t.root.getAttribute('aria-controls'), 'details-panel');
  assert.equal(t.root.hasAttribute('aria-pressed'), false);
  t.root.click();
  assert.equal(t.root.getAttribute('aria-expanded'), 'true');
  assert.equal(t.get(), true);
  const bare = toggle({ label: 'More', state: 'expanded' });
  assert.equal(bare.root.hasAttribute('aria-controls'), false);
});

test("the default state is 'pressed' (aria-pressed, no role)", () => {
  const t = toggle({ label: 'Hold' });
  assert.equal(t.root.getAttribute('aria-pressed'), 'false');
  assert.equal(t.root.hasAttribute('role'), false);
});

test('state and controls are checked, naming the toggle and the fix', () => {
  assert.throws(() => toggle({ label: 'X', state: /** @type {any} */ ('open') }), /toggle\("X"\): state must be 'pressed', 'checked' or 'expanded', got "open"; fix: /);
  assert.throws(() => toggle({ label: 'X', state: 'pressed', controls: 'p' }), /toggle\("X"\): controls is for state 'expanded' only, got state 'pressed'; fix: /);
  assert.throws(() => toggle({ label: 'X', state: 'expanded', controls: /** @type {any} */ (3) }), /toggle\("X"\): controls must be a non-empty id string, got 3; fix: /);
});

test('the on look covers aria-checked and aria-expanded as it does aria-pressed (components.css)', () => {
  const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8');
  const onRule = css.split('\n').slice(css.split('\n').findIndex((l) => l.includes('.btn[aria-pressed="true"]')) - 1, css.split('\n').findIndex((l) => l.includes('.btn[aria-pressed="true"]')) + 3).join('\n');
  assert.match(onRule, /\.btn\[aria-checked="true"\]/, 'the on rule names aria-checked');
  assert.match(onRule, /\.btn\[aria-expanded="true"\]/, 'the on rule names aria-expanded');
  assert.match(css, /\.btn:not\(\.primary, \.danger, \[aria-pressed="true"\], \[aria-checked="true"\], \[aria-expanded="true"\], \.lights > \*\):hover/, "the hover rule leaves on-states and the lights alone");
});
