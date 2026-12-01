// The ui kit's headers say what the files hold, in the words the code keeps (index.js, errors.js, lock.js, slider.js, dom.js),
// and the components' .card .hint rule is either gone or names the page that uses it.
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

test('components.css .card .hint: gone, or a comment names the page that uses it (not a deleted rule)', () => {
  const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8').split('\n');
  const at = css.findIndex((l) => l.startsWith('.card .hint {'));
  if (at < 0) return;
  assert.match(css[at - 1], /posecontrol\.js/, 'the rule is kept for the named user');
});
