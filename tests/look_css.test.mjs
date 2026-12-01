// The look's rules the ui kit leans on (hwc/web/look): accent-color only where it has an effect, the pressed pill styled as
// the .on pill, the grouped choice's .cap scoped to .segs, and the status tones at 4.5:1 on the cards and the system glass.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const LOOK = fileURLToPath(new URL('../hwc/web/look/', import.meta.url));
const components = readFileSync(LOOK + 'components.css', 'utf8');
const tokens = readFileSync(LOOK + 'tokens.css', 'utf8');

// the light theme's value of a colour token (the first definition in tokens.css is the bare :root, the light one)
const token = (/** @type {string} */ name) => {
  const m = tokens.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`));
  if (!m) throw new Error(`no ${name} in tokens.css`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
};
const lin = (/** @type {number} */ c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (/** @type {number[]} */ [r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// an rgba() token over an opaque backdrop: the colour it looks like on screen
const over = (/** @type {string} */ name, /** @type {number[]} */ backdrop) => {
  const m = tokens.match(new RegExp(`${name}:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\)`));
  if (!m) throw new Error(`no rgba ${name} in tokens.css`);
  const a = Number(m[4]);
  return [1, 2, 3].map((k, i) => Math.round(a * Number(m[k]) + (1 - a) * backdrop[i]));
};

test('accent-color: the checkbox takes the accent; the range does not (its thumb is --thumb-fill, see ui_css_stylesheets)', () => {
  const rules = components.split('\n').filter((l) => l.includes('accent-color'));
  assert.ok(rules.length >= 2, 'the checkbox and progress rules');
  assert.ok(rules.some((r) => /input\[type=checkbox\] \{ accent-color/.test(r)), 'the checkbox has the accent');
  assert.ok(!rules.some((r) => /input\[type=range\]/.test(r)), 'the range is not in an accent-color rule');
});

test('a pressed pill (.opt[aria-pressed="true"]) is styled in the same rule as .opt.on, and never hovered like an off one', () => {
  assert.match(components, /\.opt\[aria-pressed="true"\],\s*\.opt\[aria-checked="true"\],\s*\.opt\[aria-expanded="true"\],\s*\.opt\.on\s*\{/);
  assert.match(components, /\.opt:hover:not\(:disabled, \[aria-disabled="true"\]\):not\(\.on\):not\(\[aria-pressed="true"\]\):not\(\[aria-checked="true"\]\):not\(\[aria-expanded="true"\]\)/);
});

test('the grouped choice label is .segs .cap: no bare .cap rule that another surface could collide with', () => {
  assert.doesNotMatch(components, /(^|\n)\.cap\s*\{/);
  assert.match(components, /\.segs \.cap \{/);
});

test('the status tones reach 4.5:1 on the cards and on the system glass (light theme, the glass over the studio edge)', () => {
  const edge = token('--bg-edge');
  const cardBg = over('--card', token('--bg-center'));
  const glass = over('--sys', edge);
  for (const t of ['--ok-ink', '--bad-ink', '--warn-ink']) {
    assert.ok(ratio(token(t), cardBg) >= 4.5, `${t} on a card: ${ratio(token(t), cardBg).toFixed(2)}:1`);
    assert.ok(ratio(token(t), glass) >= 4.5, `${t} on the system glass: ${ratio(token(t), glass).toFixed(2)}:1`);
  }
});

test('the kit has no table caption rule; the page-chrome rules say they are page chrome', () => {
  assert.doesNotMatch(components, /\.ui-table caption/, 'the caption option is gone, so its rule is too');
  assert.match(components, /shared page chrome, not kit builders' output/);
});

test('consumer-side rules are gone from the kit: no .card .hint, .banded or .stale (a consumer styles its own)', () => {
  assert.doesNotMatch(components, /\.card \.hint/);
  assert.doesNotMatch(components, /\.banded|\.stale/);
});

test('[hidden] is display none !important, and an empty .note is hidden: the rules the pages lean on', () => {
  assert.match(components, /(^|\n|\})\s*\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  assert.match(components, /\.note:empty[^{]*\{\s*display:\s*none;?\s*\}/);
});

test('a slider output stays on one line: .line clips and never wraps, min-width 0; .row output is merged into it', () => {
  assert.match(components, /\.line, \.meter \.val \{[^}]*white-space: pre;[^}]*\}/);
  assert.match(components, /\.line, \.meter \.val \{[^}]*overflow: hidden;[^}]*\}/);
  assert.match(components, /\.line, \.meter \.val \{[^}]*min-width: 0;[^}]*\}/);
  assert.doesNotMatch(components, /\.row output \{/);
});
// round 13 (item 6): the aria-expanded lighting is written down once, in one line, as a deliberate kit-wide look.
test('the aria-expanded lighting is one comment line in components.css, a deliberate kit-wide look', () => {
  assert.match(components, /\/\* the on state \(a choice, a pressed toggle; \.on and aria-pressed together\): aria-expanded="true" lights too, a deliberate kit-wide look\. \*\//);
  assert.equal(components.split('\n').filter((l) => l.includes('deliberate kit-wide look')).length, 1, 'one line, not a paragraph');
});
