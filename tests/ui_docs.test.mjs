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

test('index.js header: progressRow() takes none is said once', () => {
  assert.equal(head('index.js', 20).split('progressRow() takes none.').length - 1, 1);
});

test('index.js header: the error format is the one errors.js states', () => {
  const quoted = '"<who>: <what>; fix: <example>"';
  assert.ok(head('index.js', 12).includes(quoted), 'index.js states the format');
  assert.ok(head('errors.js', 6).includes(quoted), 'errors.js states the format');
});

test('lock.js header: the reason lives in title only, and the interim keyboard and screen-reader note is there', () => {
  const h = head('lock.js', 12);
  assert.match(h, /reason lives in `title` only/);
  assert.match(h, /keyboard/);
  assert.match(h, /screen reader|SR/);
});

test('slider.js header: relimit is the only non-input path that runs limit; onChange on change; lock rewrites the box only', () => {
  const h = head('slider.js', 40);
  assert.match(h, /relimit\(\)/);
  assert.match(h, /only non-input path/);
  assert.match(h, /onChange\(x\) on change \(enter, or leaving the box\)/);
  assert.match(h, /lock rewrites the box to get\(\); it does not undo values already applied via onInput/);
});

test('dom.js header lists what the file contains: builders, put, validation helpers, store, fetchJSON', () => {
  const h = head('dom.js', 6);
  for (const word of ['builders', 'put', 'checkAttrs', 'store', 'fetchJSON']) assert.ok(h.includes(word), `header names ${word}`);
  assert.ok(h.includes('localStorage'));
});
