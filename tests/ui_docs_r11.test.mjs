// Round 11's headers (item 10): every builder's header names the options it takes, as implemented. A cheap tripwire beside the
// behaviour tests: each name below must appear in the header of the file that owns it, so a new option cannot ship undocumented.
// It is a tripwire, not a behaviour test: a green run proves the names are in the headers, not that the options work (the behaviour tests do).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const head = (/** @type {string} */ f, /** @type {number} */ n) => readFileSync(new URL(`../hwc/web/ui/${f}`, import.meta.url), 'utf8').split('\n').slice(0, n).join('\n');

/** @type {Array<[string, number, string[]]>} */
const OWNED = [
  ['fields.js', 60, ['textField', "type: 'text' | 'search'", 'placeholder', 'onInput', 'onChange', 'attrs', '{ text, hidden: true }', 'select', 'checkbox', 'BARE', 'no wrapper']],
  ['meter.js', 40, ['meter', 'tone', 'set(frac, text, tone)', 'role=meter', 'tick', 'setTick(frac | null)', 'aria-hidden']],
  ['controls.js', 40, ["state: 'pressed' | 'checked' | 'expanded'", 'controls', 'menuitemcheckbox', 'aria-expanded']],
  ['number.js', 30, ['snap', 'overflow', 'attrs', 'step is only the spinner', 'BARE']],
  ['slider.js', 90, ['precision', 'attrs']],
  ['seg.js', 25, ['attrs', 'Node label']],
  ['format.js', 14, ['round(v, d)', 'sig(v, n)']],
  ['dom.js', 12, ['svgFrom']],
];

for (const [file, lines, names] of OWNED) {
  test(`${file} header names: ${names.join(', ')}`, () => {
    const h = head(file, lines);
    for (const name of names) assert.ok(h.includes(name), `${file} header lacks ${JSON.stringify(name)}`);
  });
}
