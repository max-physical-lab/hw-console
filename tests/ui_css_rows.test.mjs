// The components' row and size rules (hwc/web/look/components.css): the label column sizes to its label, a slider with no readout
// lets its range span the value column, the small tabs bar is sized, and the .fold and .settling comments name their consumers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8');

test('.row: the label column is auto (at least 40px), so a long label is not cut; the range and the readout keep their columns', () => {
  assert.match(css, /\.row \{[^}]*grid-template-columns: minmax\(40px, auto\) minmax\(0, 1fr\) 58px;/);
});

test('.row.no-readout: the range spans from the second column to the end (the value column too)', () => {
  assert.match(css, /\.row\.no-readout > input\[type=range\] \{[^}]*grid-column: 2 \/ -1;[^}]*\}/);
});

test('.segbar.sm is sized with .seg.sm and .btn.sm (the tabs look at size sm)', () => {
  assert.match(css, /\.btn\.sm, \.seg\.sm, \.segbar\.sm, \.win \{/);
});

test('the .fold and .settling comments name who adds the class (a page\'s own ui module), not the kit, which adds neither', () => {
  assert.match(css, /fold: .*a page's own shut\(\)/, '.fold: its opener');
  assert.match(css, /a page's own settled\(\) in its ui module adds \.settling/, '.settling: settled() adds it');
  assert.doesNotMatch(css, /hwc\/web\/ui\/\*\.js: (shut|settled)/);
});

test('range sliders take their colour from --thumb-fill (the thumb rules), not accent-color (the range is appearance: none)', () => {
  assert.match(css, /input\[type=range\]::-webkit-slider-thumb \{[^}]*background: var\(--thumb-fill\)/);
  assert.match(css, /input\[type=range\]::-moz-range-thumb \{[^}]*background: var\(--thumb-fill\)/);
});
