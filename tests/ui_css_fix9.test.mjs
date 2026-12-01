// The stylesheets (fix round 9): the range takes its colour from --thumb-fill, not accent-color (3); the docs name shape 'pill' (10);
// --heat-line is read by a consumer (kept, a consumer reads it); the two dark palettes declare the same tokens; .row output merges into .line
// and the label column's trade-off is written down; a locked button looks as a disabled one (6); .sr-only exists (6).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (/** @type {string} */ p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const components = read('hwc/web/look/components.css');
const tokens = read('hwc/web/look/tokens.css');
const rule = (/** @type {string} */ css, /** @type {RegExp} */ sel) => css.match(new RegExp(`${sel.source}[^{]*\\{[^}]*\\}`))?.[0] ?? '';

test('accent-color: the checkbox takes the accent; the range does not (its thumb is --thumb-fill)', () => {
  assert.match(components, /input\[type=checkbox\] \{ accent-color: var\(--accent\); \}/);
  assert.doesNotMatch(components, /input\[type=checkbox\], input\[type=range\] \{ accent-color/);
});

test('the range thumb is painted by --thumb-fill in both engines\' thumb rules', () => {
  assert.match(rule(components, /input\[type=range\]::-webkit-slider-thumb/), /background: var\(--thumb-fill\)/);
  assert.match(rule(components, /input\[type=range\]::-moz-range-thumb/), /background: var\(--thumb-fill\)/);
});

test('the component docs name the pill as shape \'pill\' (not variant)', () => {
  assert.doesNotMatch(components, /variant 'pill'/);
  assert.match(components, /shape 'pill'/);
  assert.doesNotMatch(read('tests/test_repo_rules.py'), /variant: 'pill'/);
});

test("--heat-line stays: a consumer's heat map reads it through the token", () => {
  assert.match(tokens, /--heat-line:/);
});

test('the dark palette: the media-query block and the [data-theme=dark] block declare the same tokens with the same values', () => {
  const block = (/** @type {RegExp} */ selector) => {
    const at = tokens.search(selector);
    const body = tokens.slice(tokens.indexOf('{', at) + 1, tokens.indexOf('}', at));
    return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  const media = block(/:root:not\(\[data-theme="light"\]\) \{/);
  const attr = block(/:root\[data-theme="dark"\] \{/);
  assert.ok(media.size > 10, `the media block declares tokens (${media.size})`);
  assert.deepEqual([...media.entries()], [...attr.entries()], 'the two blocks are the same palette');
});

test('.row output merges into .line: the one-line readout rule carries min-width and no duplicate .row output rule', () => {
  assert.doesNotMatch(components, /\.row output \{/);
  assert.match(rule(components, /\.line, \.meter \.val/), /min-width: 0/);
});

test('the row label column\'s minmax(40px, auto) is written down as an accepted trade-off', () => {
  const at = components.indexOf('.row { display: grid');
  const above = components.slice(Math.max(0, at - 400), at);
  assert.match(above, /accepted trade-off/);
});

test('a locked button (aria-disabled) looks as a disabled one: the disabled rules name [aria-disabled="true"] too', () => {
  assert.match(components, /:disabled, \.btn\[aria-disabled="true"\]|\[aria-disabled="true"\]/);
  assert.match(rule(components, /\.btn:not\(\.primary/), /:not\(:disabled, \[aria-disabled="true"\]\)/);
});

test('the .sr-only class is visually hidden and still read by assistive tech', () => {
  const r = rule(components, /\.sr-only/);
  assert.match(r, /position: absolute/);
  assert.match(r, /clip(-path)?:/);
});
