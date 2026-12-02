// The busy cue in the shipped look (look/components.css), read from the CSS text: happy-dom has no cascade, so the test
// compares selector specificities itself. A busy, enabled control must win the cursor over the pointer rule, keep its bar
// and underline, and the dark seg's focus ring must not take the bar away.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** split at commas that are not inside parentheses */
function splitTop(list) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** [ids, classes+attributes+pseudo-classes, types]; :where() is zero, :not()/:is() take their most specific argument */
function spec(sel) {
  const tot = [0, 0, 0];
  const re = /:where\([^()]*\)|:(?:not|is)\(([^()]*)\)|::[\w-]+|:[\w-]+|\[[^\]]*\]|#[\w-]+|\.[\w-]+|\b[a-zA-Z][\w-]*|\*/g;
  for (const m of sel.matchAll(re)) {
    const t = m[0];
    if (t.startsWith(':where(')) continue;
    if (/^:(not|is)\(/.test(t)) {
      const best = splitTop(m[1]).map(spec).reduce((x, y) => (cmp(x, y) >= 0 ? x : y), [0, 0, 0]);
      best.forEach((v, i) => { tot[i] += v; });
    } else if (t.startsWith('::')) tot[2]++;
    else if (t[0] === '#') tot[0]++;
    else if (t[0] === '.' || t[0] === '[' || t[0] === ':') tot[1]++;
    else if (t !== '*') tot[2]++;
  }
  return tot;
}
const cmp = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];

// every selector of every rule, in source order (an @media's inner rules included; its header is not a selector)
const rules = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  for (const sel of splitTop(m[1])) rules.push({ sel, body: m[2], at: m.index, spec: spec(sel) });
}
const rulesWith = (re, body) => rules.filter((r) => re.test(r.sel) && (body === undefined || body.test(r.body)));

test('the busy cursor (progress) beats the enabled pointer rule: a busy enabled control shows the wait cursor, not pointer', () => {
  const busyCursor = rulesWith(/aria-busy/, /cursor:\s*progress/);
  assert.equal(busyCursor.length, 1, 'exactly one rule sets cursor: progress for [aria-busy]');
  const pointer = rulesWith(/:enabled/, /cursor:\s*pointer/);
  assert.ok(pointer.length > 0, 'the enabled pointer rule exists');
  for (const p of pointer) {
    const b = busyCursor[0];
    const wins = cmp(b.spec, p.spec) > 0 || (cmp(b.spec, p.spec) === 0 && b.at > p.at);
    assert.ok(wins, `busy cursor ${JSON.stringify(b.spec)} must beat "${p.sel}" ${JSON.stringify(p.spec)}`);
  }
});

test('the busy cursor rule still leaves a disabled or locked control at its default cursor', () => {
  const busyCursor = rulesWith(/aria-busy/, /cursor:\s*progress/)[0];
  assert.match(busyCursor.sel, /:enabled/);
  assert.match(busyCursor.sel, /aria-disabled="true"\]\)/, 'a locked (aria-disabled) control is excluded');
});

test('the busy cue is a bar in currentColor plus an underline (forced colours keep the underline); the bar is not a colour of its own', () => {
  const cue = rulesWith(/aria-busy="true"\]$/, /text-decoration:\s*underline/)[0];
  assert.ok(cue, 'a busy rule sets text-decoration: underline');
  assert.match(cue.body, /box-shadow:\s*inset 0 -2px 0 currentColor/);
});

test('a busy seg option never wraps: the tab keeps its height while its text is longer than the label', () => {
  const r = rulesWith(/seg/, /white-space:\s*nowrap/).find((x) => /aria-busy/.test(x.sel));
  assert.ok(r, 'a seg busy rule sets white-space: nowrap');
});

test('the dark seg bar uses the ink token, and the dark focus ring is an outline (not a box-shadow that would hide the bar)', () => {
  const dark = rulesWith(/\.seg\.dark button/, /--panel-ink/).find((x) => /aria-busy/.test(x.sel));
  assert.ok(dark, 'a .seg.dark busy rule sets the bar in --panel-ink');
  const focus = rulesWith(/\.seg\.dark button:focus-visible/);
  assert.equal(focus.length, 1);
  assert.doesNotMatch(focus[0].body, /box-shadow/, 'the dark focus ring draws an outline, not a box-shadow');
  assert.match(focus[0].body, /outline:\s*1\.5px solid var\(--accent\)/);
  assert.match(focus[0].body, /outline-offset:\s*-2px/, 'inside the clipped seg');
});

test('the busy rule is motionless and token-only: no raw colour, no transition or animation', () => {
  for (const r of rulesWith(/aria-busy/)) assert.doesNotMatch(r.body, /#|rgb|hsl|animation|transition/, r.sel);
});

test('forced colours (box-shadow dropped) keep a visible busy cue: a 3px foot border with its style and a system colour', () => {
  const r = rulesWith(/aria-busy="true"\]$/, /border-bottom:\s*3px solid CanvasText/);
  assert.ok(r.length >= 1, 'a forced-colours rule sets the 3px foot border with a style and a system colour');
  assert.doesNotMatch(r[0].body, /#|rgb|hsl/, 'no colour of its own (the system colour in forced colours)');
  assert.match(css, /@media \(forced-colors: active\) \{[^}]*aria-busy/, 'the rule sits in the forced-colours media query');
});

test('the forced-colours cue beats the border resets of the dark seg, the segbar tab and the pill (specificity, not source order)', () => {
  const cover = rulesWith(/aria-busy="true"\]$/, /border-bottom:\s*3px solid CanvasText/).map((x) => x.sel);
  const pairs = [['.seg.dark button', '.seg.dark button[aria-busy="true"]'], ['.segbar .seg-b', '.segbar .seg-b[aria-busy="true"]'], ['.opt', '.opt[aria-busy="true"]']];
  for (const [reset, want] of pairs) {
    assert.ok(cover.includes(want), `${want} sets the foot border`);
    assert.ok(cmp(spec(want), spec(reset)) > 0, `${want} ${JSON.stringify(spec(want))} beats ${reset} ${JSON.stringify(spec(reset))}`);
  }
});

test('a dark seg tab may shrink and clip: min-width 0 and an ellipsis, so a busy tab never pushes a later tab out at 400 px', () => {
  const r = rulesWith(/^\.seg\.dark button$/, /min-width:\s*0/);
  assert.equal(r.length, 1, 'the dark seg tab rule sets min-width 0');
  assert.match(r[0].body, /text-overflow:\s*ellipsis/);
  assert.match(r[0].body, /overflow:\s*hidden/);
});

test('a long busy text takes at most half the strip (max-width 50%): its neighbours keep their words at 375 px', () => {
  const r = rulesWith(/aria-busy="true"\]$/, /max-width:\s*50%/);
  assert.ok(r.length >= 1, 'the busy seg tab has a max width');
  assert.match(r[0].body, /text-overflow:\s*ellipsis/);
});
