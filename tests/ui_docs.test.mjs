// The ui kit's headers say what the files hold, in the words the code keeps (index.js, errors.js, lock.js, slider.js, dom.js).
// A cheap tripwire beside the behaviour tests: the behaviour is tested where it runs; these only keep the headers honest.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const head = (/** @type {string} */ f, /** @type {number} */ n = 40) => readFileSync(new URL(`../hwc/web/ui/${f}`, import.meta.url), 'utf8').split('\n').slice(0, n).join('\n');

test('index.js header: every builder except button, buttons and card returns { root, … }; progressRow is not an options object', () => {
  const h = head('index.js', 12);
  assert.ok(h.includes('every builder except button, buttons and card returns { root, … }'), 'the root sentence');
  const optionsLine = h.split('\n').find((l) => l.includes('takes one options object')) ?? '';
  assert.ok(optionsLine.includes('slider({...})') && !optionsLine.includes('progressRow'), 'progressRow is not in the options-object list');
});

test('index.js header: progressRow({ live }) and note(lines, { live }) are said once, as the opt-in live flag', () => {
  assert.equal(head('index.js', 20).split('take an opt-in live flag.').length - 1, 1);
});

test('index.js header: the error format is the one errors.js states', () => {
  const quoted = '"<who>: <what>; fix: <example>"';
  assert.ok(head('index.js', 12).includes(quoted), 'index.js states the format');
  assert.ok(head('errors.js', 6).includes(quoted), 'errors.js states the format');
});

test('lock.js header: the two ways to lock (aria-disabled buttons with a reason node, native disabled inputs) are written down', () => {
  const h = head('lock.js', 24);
  assert.match(h, /aria-disabled/);
  assert.match(h, /aria-describedby/);
  assert.match(h, /native disabled/);
});

test('slider.js header: relimit is the only non-input path that runs limit; onChange on change; lock rewrites the box only', () => {
  const h = head('slider.js', 80);
  assert.match(h, /relimit\(\)/);
  assert.match(h, /only non-input path/);
  assert.match(h, /onChange\(x\) on change \(enter, or leaving the box\)/);
  assert.match(h, /it does not undo values already applied via onInput/);
});

test('dom.js header lists what the file contains: builders, put, validation helpers, store, fetchJSON', () => {
  const h = head('dom.js', 6);
  for (const word of ['builders', 'put', 'checkAttrs', 'store', 'fetchJSON']) assert.ok(h.includes(word), `header names ${word}`);
  assert.ok(h.includes('localStorage'));
});
