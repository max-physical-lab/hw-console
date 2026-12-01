// The kit's API details (hwc/web/ui): seg's groups and option titles and refire, numberField's bounds (an omitted end keeps its
// value, null clears it), select's get() giving the option's own value, and the length format rounding before it picks decimals.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');
const { numberField } = await import('../hwc/web/ui/number.js');
const { select } = await import('../hwc/web/ui/controls.js');
const { length } = await import('../hwc/web/ui/format.js');
const { note } = await import('../hwc/web/ui/status.js');

test('seg groups: [] throws (a non-empty array is required), named as groups', () => {
  assert.throws(() => seg({ groups: [] }), /^Error: seg: groups must be a non-empty array, got an empty array; fix: e\.g\. groups: \[\{ caption: "Speed", options: \[\{ id: "slow", label: "Slow" \}\] \}\]$/);
});

test('seg option title: o.title, else the attrs title (kept), else none', () => {
  const s = seg({ options: [
    { id: 'a', label: 'A', title: 'own', attrs: { title: 'attr' } },
    { id: 'b', label: 'B', attrs: { title: 'from attrs' } },
    { id: 'c', label: 'C' },
  ] });
  assert.equal(s.button('a').getAttribute('title'), 'own');
  assert.equal(s.button('b').getAttribute('title'), 'from attrs');
  assert.equal(s.button('c').hasAttribute('title'), false);
});

test('seg refire must be true or false when given; a Node label is still allowed', () => {
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A', refire: /** @type {any} */ ('yes') }] }),
    /^Error: seg: options\[0\]\.refire must be true or false, got "yes"; fix: e\.g\. options: \[\{ id: "a", label: "A" \}\]$/);
  assert.doesNotThrow(() => seg({ options: [{ id: 'a', label: 'A', refire: false }, { id: 'b', label: document.createElement('i') }] }));
});

test('numberField bounds(min, max): an omitted (undefined) end keeps its current value; null clears it', () => {
  const n = numberField({ label: 'k', min: 0, max: 10, step: 1, value: 8 });
  n.bounds(undefined, 6);
  assert.equal(n.get(), 6, 'the max moved, the min (0) kept');
  assert.equal(n.input.getAttribute('min'), '0', 'the min attribute kept');
  assert.equal(n.input.getAttribute('max'), '6');
  n.bounds(null, undefined);
  assert.equal(n.input.hasAttribute('min'), false, 'null clears the min');
  assert.equal(n.input.getAttribute('max'), '6', 'the max kept');
  n.set(-50);
  assert.equal(n.get(), -50, 'no min now');
  n.bounds(-5, undefined);
  assert.equal(n.get(), -5, 'a new min clamps the value; the max (none) kept as none');
  assert.equal(n.input.getAttribute('max'), '6', 'an omitted max keeps the 6 it had');
});

test('numberField bounds: a kept end is checked against the new one (min above the kept max throws)', () => {
  const n = numberField({ label: 'k', min: 0, max: 10, value: 1 });
  assert.throws(() => n.bounds(12, undefined), /numberField\("k"\)\.bounds: min must be below max, got min 12, max 10; fix: e\.g\. bounds\(0, 10\)/);
  assert.equal(n.get(), 1, 'a refused bounds leaves the value');
});

test('select get() returns the option value as given: a number stays a number, a string a string', () => {
  const s = select('speed', [[0.25, '0.25×'], [1, '1×']], 1);
  assert.equal(s.get(), 1);
  assert.equal(typeof s.get(), 'number');
  s.set(0.25);
  assert.equal(s.get(), 0.25);
  s.options([[0.5, 'half'], [1, '1×']], 1);
  assert.equal(s.get(), 1, 'the kept value comes back as the number it was');
  const names = select('run', [['a', 'A']], 'a');
  assert.equal(names.get(), 'a');
});

test('length: rounds to the metre first, then picks the decimals from the rounded value: 9999 is 10.0 m', () => {
  assert.equal(length(9999), '10.0 m');
  assert.equal(length(9996), '10.0 m');
  assert.equal(length(9994), '9.99 m');
  assert.equal(length(-9999), '−10.0 m');
  assert.equal(length(10000), '10.0 m');
  assert.equal(length(1250), '1.25 m');
});

test('note: the title is written only when there is text, and removed when the text is empty (a lines note)', () => {
  const n = note(2);
  n.set('a longer line of words', 'ok');
  assert.equal(n.root.title, 'a longer line of words');
  n.set('');
  assert.equal(n.root.hasAttribute('title'), false, 'an empty text: no title');
  assert.equal(note().root.hasAttribute('title'), false, 'a note with no lines never has one');
});
