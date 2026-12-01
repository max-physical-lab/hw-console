// The grouped segmented choice (hwc/web/ui/seg.js, seg({ groups })): one control with a caption per group, one chosen value
// across all groups, the same API as the single row (get, set, lock, retitle, button), each group's flex-grow the count of
// its options, and the options and groups arguments checked (one or the other; ids unique across the groups).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');

const GROUPS = [
  { caption: 'Speed', options: [{ id: 'slow', label: 'Slow' }, { id: 'fast', label: 'Fast' }] },
  { caption: 'Mode', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }] },
];
const on = (/** @type {HTMLElement} */ root) => [...root.querySelectorAll('button.on')].map((b) => b.textContent);

test('groups: root .segs (a role=group with the label); one div.grp per group with span.cap and div.seg; flex-grow is the option count', () => {
  const s = seg({ groups: GROUPS, value: 'b', label: 'settings' });
  assert.equal(s.root.className, 'segs');
  assert.equal(s.root.getAttribute('role'), 'group');
  assert.equal(s.root.getAttribute('aria-label'), 'settings');
  const grps = [...s.root.querySelectorAll(':scope > .grp')];
  assert.equal(grps.length, 2);
  assert.deepEqual(grps.map((g) => g.querySelector(':scope > .cap')?.textContent), ['Speed', 'Mode']);
  assert.deepEqual(grps.map((g) => g.querySelector(':scope > .seg') !== null), [true, true]);
  assert.deepEqual(grps.map((g) => /** @type {HTMLElement} */ (g).style.flexGrow), ['2', '3']);
});

test('one chosen value across the groups: exactly one .on in the whole control; a press in one group moves it', () => {
  const picks = [];
  const s = seg({ groups: GROUPS, value: 'c', onChange: (id) => picks.push(id) });
  assert.deepEqual(on(s.root), ['C']);
  s.button('fast').click();
  assert.deepEqual(picks, ['fast']);
  assert.equal(s.get(), 'fast');
  assert.deepEqual(on(s.root), ['Fast']);
  assert.equal(s.root.querySelectorAll('button[aria-pressed="true"]').length, 1);
});

test('set(id) paints across groups without firing; an id that is no option throws naming the options', () => {
  const picks = [];
  const s = seg({ groups: GROUPS, value: 'slow', onChange: (id) => picks.push(id) });
  s.set('b');
  assert.equal(s.get(), 'b');
  assert.deepEqual(on(s.root), ['B']);
  assert.deepEqual(picks, []);
  assert.throws(() => s.set('zz'), /seg\.set\(\): id must be one of the options \(slow, fast, a, b, c\), got "zz"/);
});

test('the API: lock disables every option, retitle changes a button title, button(id) returns it', () => {
  const s = seg({ groups: GROUPS, value: 'a' });
  s.lock('busy');
  assert.equal(s.button('fast').getAttribute('aria-disabled'), 'true');
  assert.equal(s.button('fast').title, 'busy');
  s.retitle('fast', 'quick');
  s.lock(null);
  assert.equal(s.button('fast').title, 'quick');
  assert.equal(s.button('c').tagName, 'BUTTON');
});

test('options and groups are one or the other, and ids are unique across the groups', () => {
  assert.throws(() => seg({ groups: GROUPS, options: [{ id: 'x', label: 'X' }] }), /seg: pass options or groups, got both; fix: /);
  assert.throws(() => seg({}), /seg: pass options or groups, got neither; fix: /);
  const dup = [{ caption: 'One', options: [{ id: 'x', label: 'X' }] }, { caption: 'Two', options: [{ id: 'x', label: 'Y' }] }];
  assert.throws(() => seg({ groups: dup }), /seg: option id must be unique, got "x" twice/);
});

test('groups: each group is { caption: string, options: non-empty array }; a bad one throws naming groups[i] and shows an example', () => {
  const eg = /e\.g\. groups: \[\{ caption: "Speed", options: \[\{ id: "slow", label: "Slow" \}\] \}\]/;
  assert.throws(() => seg({ groups: [GROUPS[0], /** @type {any} */ ({ caption: 'Mode' })] }), new RegExp(`seg: groups\\[1\\]\\.options must be a non-empty array, got undefined; fix: ${eg.source}`));
  assert.throws(() => seg({ groups: [/** @type {any} */ ({ caption: 3, options: [{ id: 'a', label: 'A' }] })] }), new RegExp(`seg: groups\\[0\\]\\.caption must be a string, got 3; fix: ${eg.source}`));
  assert.throws(() => seg({ groups: [{ caption: 'X', options: [] }] }), new RegExp(`seg: groups\\[0\\]\\.options must be a non-empty array, got an empty array; fix: ${eg.source}`));
  assert.throws(() => seg({ groups: [null] }), new RegExp(`seg: groups\\[0\\] must be \\{ caption, options \\}, got null; fix: ${eg.source}`));
  assert.throws(() => seg({ groups: /** @type {any} */ ({ caption: 'X' }) }), /seg: groups must be an array of \{ caption, options \}, got \{"caption":"X"\}/);
});

test('retitle(unknownId) throws like set(): it names the id and lists the options', () => {
  const s = seg({ groups: GROUPS, value: 'a' });
  assert.throws(() => s.retitle('zz', 'Zed'), /seg\.retitle\(\): id must be one of the options \(slow, fast, a, b, c\), got "zz"/);
  assert.throws(() => s.retitle(null, 'Zed'), /seg\.retitle\(\): id must be one of the options \(slow, fast, a, b, c\), got null/);
});
